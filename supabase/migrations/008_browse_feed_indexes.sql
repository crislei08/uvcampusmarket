-- 008: indexes for the paged browse feed.
--
-- /home now filters, searches and pages in SQL instead of loading the newest
-- 100 listings and filtering them in the browser, so it needs indexes that
-- match those queries. Idempotent: paste the whole file into the SQL editor.
--
-- Run it in every Supabase project the app uses (production and preview).

-- The feed always filters on status and orders newest first, with id as the
-- tiebreaker the route orders by. A partial index keeps it to the feed's rows.
create index if not exists idx_listings_feed_created
  on public.listings (created_at desc, id desc)
  where status = 'available';

-- Category pages apply the same filter with a category in front.
create index if not exists idx_listings_feed_category
  on public.listings (category, created_at desc, id desc)
  where status = 'available';

-- Search is `title ilike '%term%' or description ilike '%term%'`. A leading
-- wildcard cannot use a btree index; pg_trgm's trigram operator classes can
-- answer it.
create extension if not exists pg_trgm;

create index if not exists idx_listings_title_trgm
  on public.listings using gin (title gin_trgm_ops);

create index if not exists idx_listings_description_trgm
  on public.listings using gin (description gin_trgm_ops)
  where description is not null;

notify pgrst, 'reload schema';
