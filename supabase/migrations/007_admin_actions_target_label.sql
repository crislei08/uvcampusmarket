-- 007: keep a readable copy of who an admin_actions row refers to.
--
-- admin_actions.target_user_id has no foreign key (deliberately: the row must
-- outlive the account), so after a deletion it is only a dangling number. The
-- Worker now stores the account's name and student number in target_label.
--
-- Run this in the Supabase SQL editor for both the production and preview
-- projects. Until it runs, the account is still deleted and only the audit row
-- is skipped, with a warning in the Worker log. Safe to re-run.

alter table public.admin_actions
  add column if not exists target_label text;
