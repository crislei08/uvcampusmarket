// Supabase is the application's database (Postgres + PostgREST).
//
// The Worker talks to it with @supabase/supabase-js, which is plain HTTPS and
// therefore works inside workerd. Every table has Row Level Security enabled
// and no policies for `anon`, so the public publishable key can read nothing;
// the server key (service_role) used here is the only way in and must live in
// Sites -> Secrets (or .env for local development), never in the browser.
//
// SQL for `from('table')` lives in the route handlers; this module only owns
// the client, the timestamp helpers and small result helpers, so a missing or
// failing query produces one readable error instead of silent empty pages.
import { createClient } from '@supabase/supabase-js';

const clients = new WeakMap();

export function supabaseUrl(env) {
  return env.SUPABASE_URL || '';
}

/**
 * The server key: a Supabase secret key (`sb_secret_...`) or the legacy
 * `service_role` JWT. `SUPABASE_KEY` is accepted as a fallback name.
 */
export function supabaseKey(env) {
  return env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_KEY || '';
}

export function isSupabaseConfigured(env) {
  return Boolean(supabaseUrl(env) && supabaseKey(env));
}

/** One client per environment (per isolate), reused across requests. */
export function db(env) {
  if (!isSupabaseConfigured(env)) {
    throw new Error(
      'Supabase is not configured: set SUPABASE_URL and SUPABASE_SECRET_KEY (see README).',
    );
  }

  let client = clients.get(env);
  if (!client) {
    client = createClient(supabaseUrl(env), supabaseKey(env), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { 'X-Client-Info': 'uv-campusmarket-worker' } },
    });
    clients.set(env, client);
  }
  return client;
}

function fail(error, label) {
  console.error(`Supabase ${label} failed.`, {
    code: error?.code,
    message: error?.message,
    details: error?.details,
    hint: error?.hint,
  });
  const message = error?.message || 'Database request failed.';
  const wrapped = new Error(message);
  wrapped.code = error?.code;
  wrapped.details = error?.details;
  throw wrapped;
}

/** Rows from a builder, or `[]`. Throws a readable error on failure. */
export async function rows(builder, label = 'query') {
  const { data, error } = await builder;
  if (error) fail(error, label);
  return data ?? [];
}

/** The first row of a builder, or `null`. */
export async function row(builder, label = 'query') {
  const list = await rows(builder, label);
  return list[0] ?? null;
}

/** Runs a write and returns the rows it touched (empty when nothing matched). */
export function affected(builder, label = 'write') {
  return rows(builder, label);
}

/**
 * Rows plus the exact count in one request, for `{ count: 'exact' }` builders that
 * return data: `{ rows, total }`.
 */
export async function rowsAndCount(builder, label = 'query') {
  const { data, error, count: total } = await builder;
  if (error) fail(error, label);
  return { rows: data ?? [], total: Number(total ?? 0) };
}

/** Rows plus the exact count, for `{ count: 'exact', head: true }` builders. */
export async function count(builder, label = 'count') {
  const { count: total, error } = await builder;
  if (error) fail(error, label);
  return Number(total ?? 0);
}

/** Current time as an ISO string, optionally shifted, for timestamp filters. */
export function isoNow(offsetMs = 0) {
  return new Date(Date.now() + offsetMs).toISOString();
}

const MESSAGES = {
  duplicate: 'That record already exists.',
  missing: 'The record no longer exists.',
};

/** Maps a Postgres error code/constraint to a message the pages can show. */
export function uniqueViolation(error, indexName) {
  if (!error) return false;
  const text = `${error.message ?? ''} ${error.details ?? ''}`;
  return error.code === '23505' || (indexName ? text.includes(indexName) : text.includes('duplicate key'));
}

export { MESSAGES };
