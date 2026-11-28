-- UV CampusMarket — migration 003: identity sequence reset.
--
-- Rows copied from D1 keep their original ids, which leaves every identity
-- sequence behind. Without this, the first new account or listing would try to
-- reuse an id that already exists and fail with a duplicate key error.
--
-- Run once in Supabase -> SQL Editor, then call it after the data import:
--   select * from public.reset_identity_sequences();
-- The migration script (scripts/migrate-d1-to-supabase.mjs) calls it through
-- RPC, so you normally do not need to run the select by hand.

create or replace function public.reset_identity_sequences()
returns table (table_name text, last_id bigint)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target text;
  highest bigint;
begin
  foreach target in array array[
    'users',
    'listings',
    'listing_extra_images',
    'listing_reviews',
    'user_reviews',
    'admin_actions'
  ]
  loop
    execute format('select coalesce(max(id), 0) from public.%I', target) into highest;

    if highest > 0 then
      -- Next id becomes highest + 1.
      perform setval(pg_get_serial_sequence('public.' || target, 'id'), highest, true);
    else
      -- Empty table: start again at 1.
      perform setval(pg_get_serial_sequence('public.' || target, 'id'), 1, false);
    end if;

    table_name := target;
    last_id := highest;
    return next;
  end loop;
end;
$$;

-- Server key only: this function rewrites sequence state. Postgres grants
-- EXECUTE to PUBLIC on every new function, so PUBLIC is revoked explicitly.
revoke all on function public.reset_identity_sequences() from public, anon, authenticated;
grant execute on function public.reset_identity_sequences() to service_role;
