-- 006: let admin_actions record account deletions ('delete_user').
--
-- Run this in the Supabase SQL editor for both the production and preview
-- projects. Until it runs, the Worker still deletes the account and only logs a
-- warning instead of writing the audit row, because the check constraint below
-- rejects the value. Safe to re-run.

alter table public.admin_actions
  drop constraint if exists admin_actions_action_check;

alter table public.admin_actions
  add constraint admin_actions_action_check check (action in (
    'approve_user', 'reject_user', 'disable_user', 'enable_user', 'delete_user',
    'reset_password', 'flag_listing', 'unflag_listing', 'remove_listing'
  ));
