-- No "tagged you" notification when a friend's Log It Too tags you back (run Dec 16, 2026).
-- When you tag Josh and he taps Log It Too, his cook tags you back automatically.
-- You already logged it, so that notification (and its push) is skipped when:
--   1. you tagged him on this recipe (same recipe or same canonical recipe) in the last 14 days, and
--   2. this is his first cook of that recipe since your tag.
-- A later cook (his second one, or anything after 14 days) still notifies you.
-- Works in every app version, since it runs in the database. The exact fix would be
-- for Log It Too to mark its cook as a reply in the app (1.0.5 task).

create or replace function public.skip_tag_back_notification()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.type = 'cook_tag' and exists (
    select 1
    from cook_tags t
    join cooks c on c.id = t.cook_id
    join recipes r on r.id = c.recipe_id
    join recipes nr on nr.id = new.recipe_id
    where t.user_id = new.actor_id
      and t.tagged_by = new.recipient_id
      and t.created_at > now() - interval '14 days'
      and (r.id = nr.id or (r.canonical_id is not null and r.canonical_id = nr.canonical_id))
      and not exists (
        select 1
        from cooks jc
        join recipes jr on jr.id = jc.recipe_id
        where jc.user_id = new.actor_id
          and jc.id <> new.target_id
          and jc.cooked_at >= t.created_at
          and (jr.id = nr.id or (nr.canonical_id is not null and jr.canonical_id = nr.canonical_id))
      )
  ) then
    return null;
  end if;
  return new;
end $$;

drop trigger if exists skip_tag_back_notification on public.notifications;
create trigger skip_tag_back_notification
  before insert on public.notifications
  for each row execute function public.skip_tag_back_notification();
