-- 009: indexes for the paged admin queue and student lists.
--
-- /admin?view=queue and /admin?view=students now filter, search, sort and page
-- in SQL (20 rows at a time) instead of loading every account into the Worker,
-- so the users table needs indexes that match those queries. Idempotent: paste
-- the whole file into the SQL editor.
--
-- Run it in every Supabase project the app uses (production and preview).

-- Queue and student list, newest/oldest first. Both views pin role and status,
-- and the route orders by created_at then id.
create index if not exists idx_users_admin_created
  on public.users (role, status, created_at desc, id desc);

-- Name (A-Z) sort in both views.
create index if not exists idx_users_admin_name
  on public.users (role, status, full_name, id);

-- Program (A-Z) sort in both views.
create index if not exists idx_users_admin_program
  on public.users (role, status, program, full_name, id);

-- Student ID (A-Z) sort in the student list.
create index if not exists idx_users_admin_student_no
  on public.users (role, status, student_no, full_name, id);

-- The student list's "Disabled" filter matches on is_disabled without a status.
create index if not exists idx_users_admin_disabled
  on public.users (role, is_disabled, created_at desc, id desc);

-- The list search is a leading-wildcard ilike, which only a trigram index can
-- answer. pg_trgm is created by migration 008; repeating it here keeps this
-- file runnable on its own.
create extension if not exists pg_trgm;

create index if not exists idx_users_full_name_trgm
  on public.users using gin (full_name gin_trgm_ops);

create index if not exists idx_users_student_no_trgm
  on public.users using gin (student_no gin_trgm_ops);

create index if not exists idx_users_program_trgm
  on public.users using gin (program gin_trgm_ops);

create index if not exists idx_users_email_trgm
  on public.users using gin (email gin_trgm_ops)
  where email is not null;

notify pgrst, 'reload schema';
