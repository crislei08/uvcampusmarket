-- 005: site-wide, auditable settings (replaces the R2 marker object).
--
-- Run this in the Supabase SQL editor for both the production and preview
-- projects before deploying code that reads site_settings.

create table if not exists public.site_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now(),
  updated_by bigint
    constraint site_settings_updated_by_fkey references public.users (id) on delete set null
);

create index if not exists idx_site_settings_updated_at
  on public.site_settings (updated_at desc);

alter table public.site_settings enable row level security;

-- No policies for anon/authenticated: only the service role (used by the Worker)
-- can read or write these rows, same as the other application tables.
revoke all on table public.site_settings from anon, authenticated;

-- The Worker authenticates as service_role, so it must hold table privileges
-- (RLS is bypassed, but Postgres still checks table-level grants).
grant all on table public.site_settings to service_role;

-- Seed the default so the row is visible and auditable from day one.
insert into public.site_settings (key, value)
values ('auto_approve_signups', 'false')
on conflict (key) do nothing;
