-- Migrations 006 to 009 in one paste-ready block.
--
-- This is the four migration files in supabase/migrations/ joined in order, with
-- the repeated `notify pgrst` calls collected into one at the end. It changes no
-- row of data. Every statement is idempotent, so running it twice (or running it
-- after one of the single files) is harmless.
--
-- Before running it, note which code depends on what:
--   * 006/007 (admin_actions.action check constraint and target_label) make the
--     audit rows for account deletions writable. Without them the panel still
--     performs every action and only logs a warning instead of the audit row.
--   * 008/009 are indexes only. The paged browse feed and the paged admin queue,
--     student and dashboard lists work without them, but fall back to sequential
--     scans as the data grows.
--
-- Run it in the Supabase SQL editor of every project the app uses (production
-- and preview).


-- ---------------------------------------------------------------------------
-- 006: let admin_actions record account deletions ('delete_user').
--
-- The constraint is dropped by definition rather than by name, so it works even
-- if this project created it under a different name.
-- ---------------------------------------------------------------------------

alter table public.admin_actions
  add column if not exists target_label text;

do $$
declare
  found record;
begin
  for found in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'admin_actions'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%approve_user%'
  loop
    execute format('alter table public.admin_actions drop constraint %I', found.conname);
  end loop;
end $$;

alter table public.admin_actions
  add constraint admin_actions_action_check check (action in (
    'approve_user', 'reject_user', 'disable_user', 'enable_user', 'delete_user',
    'reset_password', 'flag_listing', 'unflag_listing', 'remove_listing'
  ));


-- ---------------------------------------------------------------------------
-- 007: keep a readable copy of who an admin_actions row refers to.
--
-- target_user_id has no foreign key (deliberately: the row must outlive the
-- account), so after a deletion it is only a dangling number. The Worker stores
-- the account's name and student number in target_label.
-- ---------------------------------------------------------------------------

alter table public.admin_actions
  add column if not exists target_label text;


-- ---------------------------------------------------------------------------
-- 008: indexes for the paged browse feed.
--
-- /home filters, searches and pages in SQL, so it needs indexes that match those
-- queries.
-- ---------------------------------------------------------------------------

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


-- ---------------------------------------------------------------------------
-- 009: indexes for the paged admin lists.
--
-- /admin?view=queue, ?view=students and the dashboard's recent listings filter,
-- search, sort and page in SQL (20 rows at a time). These are the indexes those
-- queries actually use.
-- ---------------------------------------------------------------------------

-- Queue and student list, newest/oldest first: both views pin role + status and
-- order by created_at then id. Backward scans serve the ascending sorts.
create index if not exists idx_users_admin_created
  on public.users (role, status, created_at desc, id desc);

-- Name (A-Z) sort in both views, and the fallback order for the other sorts.
create index if not exists idx_users_admin_name
  on public.users (role, status, full_name, id);

-- Student ID (A-Z) sort in the student list.
create index if not exists idx_users_admin_student_no
  on public.users (role, status, student_no, full_name, id);

-- The student list's "Disabled" filter matches is_disabled without a status.
create index if not exists idx_users_admin_disabled
  on public.users (role, is_disabled, created_at desc, id desc);

-- The list search is a leading-wildcard ilike. pg_trgm is created above;
-- repeating it here keeps this section runnable on its own. Only the two columns
-- the panel searches hardest get a trigram index: program and email search run
-- over the handful of rows the role/status index already narrowed.
create extension if not exists pg_trgm;

create index if not exists idx_users_full_name_trgm
  on public.users using gin (full_name gin_trgm_ops);

create index if not exists idx_users_student_no_trgm
  on public.users using gin (student_no gin_trgm_ops);

-- The Activity view pages admin_actions newest first, so it needs the date and
-- its tiebreaker in one index.
create index if not exists idx_actions_created
  on public.admin_actions (created_at desc, id desc);


-- Make PostgREST pick up the new column and constraint immediately instead of
-- after its cache expires.
notify pgrst, 'reload schema';
