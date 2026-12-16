-- Rebuild Sam Carter, the App Store reviewer account, on its own.
-- First create the login in Supabase: Authentication > Users > Add user > Create new user,
-- email nom.recipeapp+nomreview@gmail.com, the password from App Store Connect, Auto Confirm User on.
-- Then put your own Nom login email on the line marked YOUR EMAIL and run this.
-- Safe to re-run: it wipes and rebuilds only Sam's data. All or nothing.

begin;

create temp table who (k text primary key, email text, id uuid) on commit drop;
insert into who (k, email) values
  ('sam', 'nom.recipeapp+nomreview@gmail.com'),
  ('syd', 'YOUR_EMAIL_HERE');   -- YOUR EMAIL: the one you sign in to Nom with

update who w set id = a.id from auth.users a where lower(a.email) = lower(w.email);

do $$
declare missing text;
begin
  select string_agg(email, ', ') into missing from who where id is null;
  if missing is not null then
    raise exception 'No Nom login found for: %', missing;
  end if;
end $$;

-- 1. Clear anything left over for Sam
delete from likes    where user_id = (select id from who where k = 'sam');
delete from comments where user_id = (select id from who where k = 'sam');
delete from notifications where recipient_id = (select id from who where k = 'sam') or actor_id = (select id from who where k = 'sam');
delete from cooks    where user_id = (select id from who where k = 'sam');
delete from recipes  where user_id = (select id from who where k = 'sam');
delete from follows  where follower_id = (select id from who where k = 'sam') or following_id = (select id from who where k = 'sam');

-- 2. Profile (onboarding done, Terms ticked, private like before)
insert into profiles (id, full_name, username, email, onboarding_complete, is_private, terms_accepted_at)
select id, 'Sam Carter', 'samcarter', email, true, true, now() from who where k = 'sam'
on conflict (id) do update set
  full_name = excluded.full_name, username = excluded.username, email = excluded.email,
  onboarding_complete = true, is_private = true, terms_accepted_at = coalesce(profiles.terms_accepted_at, now());

-- 3. Sam follows you, so the Feed shows your cooks and Cooked with has someone to tag
insert into follows (follower_id, following_id, status)
select (select id from who where k = 'sam'), (select id from who where k = 'syd'), 'approved';

-- 4. Sam's Cookbook
create temp table sam_r (title text, image text, tags text[], status text, days_ago numeric,
  prep_time text, cook_time text, difficulty text, source_name text, ingredients text, instructions text, notes text) on commit drop;
insert into sam_r values
('Lemon Garlic Spaghetti', 'https://images.unsplash.com/photo-1551892374-ecf8754cf8b0?w=1080&q=80&auto=format&fit=crop',
 array['Dinner','Weeknight'], 'cooked', 40, '5 min', '15 min', 'Easy', null,
 E'12 oz spaghetti\n4 tbsp butter\n4 cloves garlic, sliced\n1 lemon, zested and juiced\n1/2 cup parmesan\nParsley and black pepper',
 E'1. Cook the pasta. Save a cup of the water.\n2. Melt butter with the garlic until fragrant.\n3. Toss everything with a splash of pasta water until glossy.', 'Add chili flakes next time.'),
('Salmon Grain Bowls', 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=1080&q=80&auto=format&fit=crop',
 array['Lunch','Meal Prep'], 'cooked', 35, '15 min', '20 min', 'Easy', null,
 E'For the bowls:\n2 salmon fillets\n2 cups cooked farro\n1 cucumber\n1 avocado\n\nFor the dressing:\n2 tbsp miso\n1 tbsp maple syrup\n1 tbsp rice vinegar',
 E'1. Roast the salmon at 400F for 12 minutes.\n2. Whisk the dressing.\n3. Build the bowls and drizzle.', null),
('Big Green Salad', 'https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=1080&q=80&auto=format&fit=crop',
 array['Lunch','Weeknight'], 'want_to_make', 5, '15 min', null, 'Easy', null,
 E'Mixed greens\n1 cucumber\nHandful of herbs\n\nFor the vinaigrette:\n1 lemon\n1 tsp dijon\n1/4 cup olive oil',
 E'1. Shake the vinaigrette in a jar.\n2. Toss right before serving.', null),
('Sunday Roast Chicken', 'https://images.unsplash.com/photo-1616401616927-3c81de22dfa8?w=1080&q=80&auto=format&fit=crop',
 array['Dinner','Date Night'], 'cooked', 30, '15 min', '1 hr 15 min', 'Medium', 'From a cookbook',
 E'1 whole chicken, about 4 lb\n1 lemon\n1 head garlic\n4 tbsp soft butter\nFresh thyme\n1 1/2 lb small potatoes',
 E'1. Dry-brine the chicken overnight if you can.\n2. Rub with butter, stuff with lemon and garlic.\n3. Roast at 425F on the potatoes for about 75 minutes.\n4. Rest 15 minutes before carving.', null),
('Creamy Tomato Soup', 'https://images.unsplash.com/photo-1547592166-23ac45744acd?w=1080&q=80&auto=format&fit=crop',
 array['Lunch','Meal Prep'], 'cooked', 28, '10 min', '35 min', 'Easy', null,
 E'2 tbsp butter\n1 onion, diced\n2 cans whole tomatoes\n2 cups stock\n1/2 cup cream',
 E'1. Soften the onion in butter.\n2. Add tomatoes and stock. Simmer 25 minutes.\n3. Blend, then stir in the cream.', null),
('Carrot Ginger Soup', 'https://images.unsplash.com/photo-1620791144170-8a443bf37a33?w=1080&q=80&auto=format&fit=crop',
 array['Dinner'], 'want_to_make', 2, '15 min', '30 min', 'Easy', null,
 E'2 lb carrots, chopped\n1 onion\n2 tbsp fresh ginger\n4 cups stock\n1 can coconut milk',
 E'1. Soften the onion and ginger.\n2. Add carrots and stock. Simmer until tender.\n3. Blend with the coconut milk.', null),
('Garlicky Herb Pasta', 'https://images.unsplash.com/photo-1627042633145-b780d842ba45?w=1080&q=80&auto=format&fit=crop',
 array['Dinner','Date Night'], 'never_again', 26, '10 min', '20 min', 'Easy', null,
 E'12 oz pasta\n10 cloves garlic\n1 cup mixed herbs\n1/2 cup olive oil',
 E'1. Cook the pasta.\n2. Warm the garlic in oil.\n3. Toss with herbs.', null),
('Jammy Egg Breakfast Plate', 'https://images.unsplash.com/photo-1490645935967-10de6ba17061?w=1080&q=80&auto=format&fit=crop',
 array['Breakfast','Weeknight'], 'cooked', 24, '5 min', '10 min', 'Easy', null,
 E'2 eggs\nCherry tomatoes\nGreens\nToast\nFlaky salt',
 E'1. Boil the eggs 6 1/2 minutes, then ice bath.\n2. Blister the tomatoes.\n3. Plate it all up.', null),
('Easy No-Knead Bread', 'https://images.unsplash.com/photo-1646406535574-5536d65b2185?w=1080&q=80&auto=format&fit=crop',
 array['Baking'], 'want_to_make', 14, '10 min', '45 min', 'Easy', null,
 E'3 cups flour\n1 1/2 tsp salt\n1/2 tsp instant yeast\n1 1/2 cups warm water',
 E'1. Stir together and rest 12 to 18 hours.\n2. Shape and rest 1 hour.\n3. Bake in a hot Dutch oven at 450F.', null),
('Coconut Vegetable Curry', 'https://images.unsplash.com/photo-1671507136750-05ebd0f97843?w=1080&q=80&auto=format&fit=crop',
 array['Dinner','Meal Prep'], 'cooked', 22, '10 min', '30 min', 'Easy', null,
 E'1 onion\n3 cloves garlic\n1 tbsp ginger\n2 tbsp curry powder\n1 can chickpeas\n4 cups mixed vegetables\n1 can coconut milk\nSpinach',
 E'1. Soften the aromatics and spices.\n2. Add chickpeas and coconut milk. Simmer 20 minutes.\n3. Wilt in the spinach.', null),
('Weeknight Beef Tacos', 'https://images.unsplash.com/photo-1648437595587-e6a8b0cdf1f9?w=1080&q=80&auto=format&fit=crop',
 array['Dinner','Weeknight'], 'want_to_make', 12, '10 min', '20 min', 'Easy', null,
 E'1 lb ground beef\n1 tbsp chili powder\n1 tsp cumin\n8 corn tortillas\nLime crema',
 E'1. Brown the beef with the spices.\n2. Warm the tortillas and fill.', null);

insert into recipes (user_id, title, image_url, tags, status, canonical_id, prep_time, cook_time, difficulty,
                     source_name, ingredients, instructions, notes, created_at, updated_at)
select (select id from who where k = 'sam'), r.title, r.image, r.tags, r.status, gen_random_uuid(), r.prep_time, r.cook_time, r.difficulty,
       r.source_name, r.ingredients, r.instructions, r.notes,
       now() - (r.days_ago || ' days')::interval, now() - (r.days_ago || ' days')::interval
from sam_r r;

-- 5. Sam's cooks (verdicts, notes)
create temp table sam_c (title text, verdict text, flavor int, effort int, would_share int, true_to int, notes text, hours_ago numeric) on commit drop;
insert into sam_c values
('Lemon Garlic Spaghetti','would_make_again',5,5,4,5,'Weeknight hero. Added chili flakes.', 200),
('Creamy Tomato Soup','would_make_again',4,4,4,5,'Made a big pot for lunches.', 230),
('Salmon Grain Bowls','would_make_again',5,4,4,4,'Miso dressing is the move.', 290),
('Sunday Roast Chicken','it_was_fine',4,2,3,4,'Good, but a lot of work for a Tuesday. Save it for Sunday.', 380),
('Coconut Vegetable Curry','would_make_again',5,5,5,4,'Better the next day.', 430),
('Jammy Egg Breakfast Plate','would_make_again',4,5,3,5,null, 520),
('Garlicky Herb Pasta','never_again',2,2,1,3,'Way too much raw garlic, even for me.', 600),
('Lemon Garlic Spaghetti','would_make_again',5,5,5,5,'Third time. Officially on repeat.', 900);

insert into cooks (user_id, recipe_id, verdict, flavor, effort, would_share, true_to_recipe, notes, cooked_at)
select r.user_id, r.id, c.verdict, c.flavor, c.effort, c.would_share, c.true_to, c.notes,
       now() - (c.hours_ago || ' hours')::interval
from sam_c c
join recipes r on r.user_id = (select id from who where k = 'sam') and r.title = c.title;

-- 6. Quick check: one row for Sam, about 11 recipes, 8 cooks, following 1
select p.full_name, p.username,
       (select count(*) from recipes r where r.user_id = p.id) as recipes,
       (select count(*) from cooks c where c.user_id = p.id) as cooks,
       (select count(*) from follows f where f.follower_id = p.id and f.status = 'approved') as following
from profiles p where p.id = (select id from who where k = 'sam');

commit;
