-- 009: indexes for the paged admin queue and student lists.
--
-- /admin?view=queue and /admin?view=students now filter, search, sort and page
-- in SQL (20 rows at a time) instead of loading every account into the Worker.
-- These are the indexes those two queries actually use. Idempotent: paste the
-- whole file into the SQL editor.
--
-- Run it in every Supabase project the app uses (production and preview).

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

-- The list search is a leading-wildcard ilike. pg_trgm is created by migration
-- 008; repeating it here keeps this file runnable on its own. Only the two
-- columns the panel searches hardest get a trigram index: program and email
-- search run over the handful of rows the role/status index already narrowed.
create extension if not exists pg_trgm;

create index if not exists idx_users_full_name_trgm
  on public.users using gin (full_name gin_trgm_ops);

create index if not exists idx_users_student_no_trgm
  on public.users using gin (student_no gin_trgm_ops);

-- The Activity view pages admin_actions newest first, so it needs the date and
-- its tiebreaker in one index.
create index if not exists idx_actions_created
  on public.admin_actions (created_at desc, id desc);

notify pgrst, 'reload schema';
