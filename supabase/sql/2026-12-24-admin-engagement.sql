-- Admin Metrics tab: who's opening Nom, what they do, and who's gone quiet.
-- Run once in the Supabase SQL Editor, before opening the Metrics tab. Safe to run again.
--
-- What this adds:
--   1. usage_days: one row per person per day they opened Nom, and per recipe or part of the app
--      (Cookbook, search, a friend's profile) they opened that day.
--      Locked, so only the Admin functions can read it. Deleted with the person's account.
--   2. Two quiet recorders in the database, so tracking starts today in the app version people
--      already have: opening a recipe, and opening Nom on a phone with notifications on.
--   3. log_open() and log_screen(): the 1.0.5 app calls these once a day, so everyone is counted.
--   4. admin_engagement(): what the Metrics tab reads. Admins only.
-- It never changes recipes, cooks or profiles.

-- ── 0. Dates on likes, comments and follows ──
-- Does nothing if the column is already there. If it isn't, old rows stay blank
-- (they won't show in a date range) and new ones get a date from now on.
alter table public.likes    add column if not exists created_at timestamptz;
alter table public.likes    alter column created_at set default now();
alter table public.comments add column if not exists created_at timestamptz;
alter table public.comments alter column created_at set default now();
alter table public.follows  add column if not exists created_at timestamptz;
alter table public.follows  alter column created_at set default now();

-- ── 1. The usage table ──
create table if not exists public.usage_days (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('open', 'view')),
  recipe_id uuid,                          -- only for 'view'
  day date not null,                       -- Chicago day, same as the rest of Admin
  at timestamptz not null default now()
);
alter table public.usage_days drop constraint if exists usage_days_kind_check;
alter table public.usage_days add constraint usage_days_kind_check
  check (kind in ('open', 'view', 'cookbook', 'find', 'friendpage'));
-- Where they opened it: 'app' or 'web' (blank = not known). Only for 'open'.
alter table public.usage_days add column if not exists platform text check (platform in ('app', 'web'));
drop index if exists public.usage_days_once;
create unique index usage_days_once on public.usage_days
  (user_id, kind, day, coalesce(recipe_id, '00000000-0000-0000-0000-000000000000'::uuid), coalesce(platform, ''));
create index if not exists usage_days_at on public.usage_days (at);
-- Locked: no policies, so nobody can read or change it from the app.
alter table public.usage_days enable row level security;

drop function if exists public.record_usage(uuid, text, uuid, timestamptz);
create or replace function public.record_usage(p_user uuid, p_kind text, p_recipe uuid, p_at timestamptz, p_platform text)
returns void language sql security definer set search_path = '' as $$
  insert into public.usage_days (user_id, kind, recipe_id, day, at, platform)
  values (p_user, p_kind, p_recipe, (p_at at time zone 'America/Chicago')::date, p_at, p_platform)
  on conflict do nothing;
$$;
revoke all on function public.record_usage(uuid, text, uuid, timestamptz, text) from public, anon, authenticated;

-- ── 2. Recorders. If one ever fails, it's skipped, so it can't break the app. ──
create or replace function public.on_recipe_view()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin perform public.record_usage(new.user_id, 'view', new.recipe_id, now(), null);
  exception when others then null; end;
  return new;
end $$;
revoke all on function public.on_recipe_view() from public, anon, authenticated;
drop trigger if exists record_recipe_view on public.recipe_views;
create trigger record_recipe_view after insert or update on public.recipe_views
  for each row execute function public.on_recipe_view();

create or replace function public.on_device_seen()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin perform public.record_usage(new.user_id, 'open', null, now(), 'app');
  exception when others then null; end;
  return new;
end $$;
revoke all on function public.on_device_seen() from public, anon, authenticated;
drop trigger if exists record_device_seen on public.device_tokens;
create trigger record_device_seen after insert or update on public.device_tokens
  for each row execute function public.on_device_seen();

-- What we already know: the last time each person opened each recipe
insert into public.usage_days (user_id, kind, recipe_id, day, at)
select v.user_id, 'view', v.recipe_id, (v.viewed_at at time zone 'America/Chicago')::date, v.viewed_at
from public.recipe_views v
join auth.users u on u.id = v.user_id
where v.viewed_at is not null
on conflict do nothing;

-- ── 3. The app calls this when Nom opens (1.0.5 and the website) ──
drop function if exists public.log_open();
create or replace function public.log_open(p_platform text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then return; end if;
  perform public.record_usage(auth.uid(), 'open', null, now(),
    case when p_platform in ('app', 'web') then p_platform end);
end $$;
revoke all on function public.log_open(text) from public, anon;
grant execute on function public.log_open(text) to authenticated;

-- And this when they open their Cookbook, search, or a friend's profile
create or replace function public.log_screen(p_screen text, p_platform text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_screen is null or p_screen not in ('cookbook', 'find', 'friendpage') then return; end if;
  perform public.record_usage(auth.uid(), p_screen, null, now(),
    case when p_platform in ('app', 'web') then p_platform end);
end $$;
revoke all on function public.log_screen(text, text) from public, anon;
grant execute on function public.log_screen(text, text) to authenticated;

-- ── 4. Reading it ──
-- Supabase remembers when each phone last renewed its sign-in, which only happens while Nom is
-- open. That's a "last opened" for people on older versions. Returns nothing if Supabase hides it.
-- App or website is a good guess from the browser name: real browsers name themselves, the app doesn't.
drop function if exists public.session_opens();
create or replace function public.session_opens()
returns table (u uuid, at timestamptz, platform text) language plpgsql stable security definer set search_path = '' as $$
begin
  return query execute
    'select s.user_id, max(coalesce(s.refreshed_at at time zone ''utc'', s.created_at)),
       case when s.user_agent ~ ''(Safari|Chrome|CriOS|Firefox|FxiOS|Edg)/'' then ''web''
            when s.user_agent ~ ''AppleWebKit'' then ''app'' end
     from auth.sessions s group by 1, 3';
exception when others then return;
end $$;
revoke all on function public.session_opens() from public, anon, authenticated;

-- Everything anyone did, one row each. k = what kind, x = the recipe or person it was about
-- (for opens: app or web).
create or replace function public.nom_activity()
returns table (u uuid, k text, at timestamptz, x text, n bigint)
language sql stable security definer set search_path = '' as $$
  select distinct on (o.u, (o.at at time zone 'America/Chicago')::date, o.platform) o.u, 'open', o.at, o.platform, 1::bigint
  from (
    select d.user_id as u, d.at, d.platform from public.usage_days d where d.kind = 'open'
    union all select s.u, s.at, s.platform from public.session_opens() s
  ) o
  union all
  select d.user_id, 'view', d.at, r.title::text, 1
  from public.usage_days d left join public.recipes r on r.id = d.recipe_id where d.kind = 'view'
  union all
  select d.user_id, d.kind, d.at, null, 1
  from public.usage_days d where d.kind in ('cookbook', 'find', 'friendpage')
  union all -- 'save' = added it themselves, 'friendsave' = saved it from someone on Nom
  select r.user_id,
    case when r.saved_from_recipe_id is not null or r.imported_from = 'log_it_too' then 'friendsave' else 'save' end,
    r.created_at, r.title::text, 1
  from public.recipes r where r.imported_from is null or r.imported_from not in ('paprika', 'links')
  union all -- a bulk import is one thing they did, not 200 saves
  select r.user_id, 'bulk', max(r.created_at), null, count(*)
  from public.recipes r where r.imported_from in ('paprika', 'links')
  group by r.user_id, (r.created_at at time zone 'America/Chicago')::date
  union all
  select c.user_id, 'cook', c.cooked_at, r.title::text, 1
  from public.cooks c left join public.recipes r on r.id = c.recipe_id
  union all
  select i.user_id, 'import', i.created_at, null, 1 from public.import_usage i
  union all
  select l.user_id, 'like', l.created_at, coalesce(cr.title, sr.title)::text, 1
  from public.likes l
  left join public.cooks c on l.target_type = 'cook' and c.id::text = l.target_id::text
  left join public.recipes cr on cr.id = c.recipe_id
  left join public.recipes sr on l.target_type = 'save' and sr.id::text = l.target_id::text
  union all
  select m.user_id, 'comment', m.created_at, coalesce(cr.title, sr.title)::text, 1
  from public.comments m
  left join public.cooks c on m.target_type = 'cook' and c.id::text = m.target_id::text
  left join public.recipes cr on cr.id = c.recipe_id
  left join public.recipes sr on m.target_type = 'save' and sr.id::text = m.target_id::text
  union all
  select t.tagged_by, 'tag', t.created_at, coalesce(p.full_name, p.username)::text, 1
  from public.cook_tags t left join public.profiles p on p.id = t.user_id
  union all -- only the latest time each recipe or cook was shared is known
  select r.user_id, 'share', r.link_shared_at, r.title::text, 1 from public.recipes r where r.link_shared_at is not null
  union all
  select c.user_id, 'share', c.link_shared_at, r.title::text, 1
  from public.cooks c left join public.recipes r on r.id = c.recipe_id where c.link_shared_at is not null
  union all
  select f.follower_id, 'follow', f.created_at, coalesce(p.full_name, p.username)::text, 1
  from public.follows f left join public.profiles p on p.id = f.following_id;
$$;
revoke all on function public.nom_activity() from public, anon, authenticated;

-- Events between two Chicago days (both included), plus where every member stands overall.
create or replace function public.admin_engagement(p_from date, p_to date, p_user uuid default null)
returns json language plpgsql stable security definer set search_path = '' as $$
declare
  result json;
begin
  perform public.require_admin();

  with acts as materialized (
    select a.* from public.nom_activity() a where a.at is not null and (p_user is null or a.u = p_user)
  )
  select json_build_object(
    'opens_since', (select min(d.at) from public.usage_days d where d.kind = 'open'),
    'screens_since', (select min(d.at) from public.usage_days d where d.kind in ('cookbook', 'find', 'friendpage')),
    'events', (select coalesce(json_agg(e order by e.at desc), '[]'::json) from (
      select a.u, a.k, a.at, a.x, a.n from acts a
      where a.at >= (p_from::timestamp at time zone 'America/Chicago')
        and a.at < ((p_to + 1)::timestamp at time zone 'America/Chicago')) e),
    'users', (select coalesce(json_agg(x order by x.joined_at desc), '[]'::json) from (
      select p.id, p.full_name::text as full_name, p.username::text as username, p.email::text as email,
        u.created_at as joined_at, coalesce(p.onboarding_complete, false) as onboarded,
        -- You, plus the reviewer and demo accounts
        (exists (select 1 from public.admins ad where ad.user_id = p.id)
          or p.email ilike 'nom.recipeapp+%' or p.email ilike 'nom.recipeapp@%') as internal,
        (select count(*) from public.recipes r where r.user_id = p.id) as recipes,
        (select count(*) from public.cooks c where c.user_id = p.id) as cooks,
        (select max(a.at) from acts a where a.u = p.id) as last_seen,
        (select a.k from acts a where a.u = p.id order by a.at desc limit 1) as last_kind,
        (select max(a.at) from acts a where a.u = p.id and a.k not in ('open', 'view', 'cookbook', 'find', 'friendpage')) as last_did,
        exists (select 1 from public.device_tokens t where t.user_id = p.id) as has_push,
        -- Which weeks after joining they came back in (1 = days 7 to 13)
        (select coalesce(json_agg(distinct floor(extract(epoch from a.at - u.created_at) / 604800)::int), '[]'::json)
           from acts a where a.u = p.id and a.at >= u.created_at + interval '7 days') as weeks
      from public.profiles p join auth.users u on u.id = p.id
      where p_user is null or p.id = p_user) x)
  ) into result;
  return result;
end;
$$;
revoke all on function public.admin_engagement(date, date, uuid) from public, anon;
grant execute on function public.admin_engagement(date, date, uuid) to authenticated;

-- Quick check: views is how many recipe opens we already knew about, sessions is how many people
-- we have a "last opened Nom" for.
select
  (select count(*) from public.usage_days where kind = 'view') as views,
  (select count(distinct s.u) from public.session_opens() s) as sessions,
  (select count(*) from public.nom_activity()) as everything;
