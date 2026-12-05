-- 006: let admin_actions record account deletions ('delete_user').
--
-- Run this in the Supabase SQL editor for both the production and preview
-- projects. Until it runs, the Worker still performs the action and only logs a
-- warning instead of writing the audit row, because the check constraint below
-- rejects the value. Safe to re-run.
--
-- The constraint is dropped by definition rather than by name, so it works even
-- if this project created it under a different name.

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

-- Make PostgREST pick up the new column immediately instead of after its cache
-- expires.
notify pgrst, 'reload schema';
