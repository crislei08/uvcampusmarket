// Prisma Postgres access for the features that keep their records outside D1.
//
// Server-only: import it from route handlers, never from browser code. One Pool
// lives on globalThis per server process (per Worker isolate on Cloudflare), and
// every value travels as a query parameter - no SQL is built from user input.
//
// The connection string comes from DATABASE_URL in the environment. `node
// --env-file=.env` supplies it for scripts; the module also tries the local .env
// once at startup for Node runs without that flag.

try {
  globalThis.process?.loadEnvFile?.();
} catch {
  // No .env file; DATABASE_URL may still be in the process environment.
}

const POOL_KEY = Symbol.for('campusmarket.postgres.pool');
const WARNED_KEY = Symbol.for('campusmarket.postgres.warned');

function databaseUrl() {
  try {
    // Wrapped because a runtime without the nodejs_compat flag has no process.
    return process.env.DATABASE_URL ?? '';
  } catch {
    return '';
  }
}

/**
 * True inside the Workers runtime. `wrangler dev` is workerd too, and a `pg`
 * socket opened there never answers - the request hangs until the runtime kills
 * it. Both the hosted Worker and local development therefore use D1, which is
 * what production serves; Postgres stays available to Node scripts.
 */
function runningInWorkers() {
  if (typeof WebSocketPair === 'object') return true;
  return typeof navigator !== 'undefined' && navigator.userAgent === 'Cloudflare-Workers';
}

/** True when this process has a Postgres connection string outside a Worker. */
export function hasPostgres() {
  return !runningInWorkers() && databaseUrl() !== '';
}

async function getPool() {
  if (!hasPostgres()) return null;


  if (!globalThis[POOL_KEY]) {
    try {
      const { Pool } = await import('pg');
      globalThis[POOL_KEY] = new Pool({ connectionString: databaseUrl(), max: 4 });
    } catch (error) {
      // The hosted Worker has no Postgres driver, so features that offer one
      // keep their D1 path instead of failing the page.
      if (!globalThis[WARNED_KEY]) {
        console.warn('Postgres unavailable, using D1 instead:', error?.message ?? error);
        globalThis[WARNED_KEY] = true;
      }
      return null;
    }
  }

  return globalThis[POOL_KEY];
}

function d1Statement(env, text, params) {
  if (!env?.DB) throw new Error('No database is configured for this feature.');
  // The feature writes its SQL once with Postgres placeholders ($1, $2, ...);
  // D1 binds the same parameters positionally.
  return env.DB.prepare(text.replace(/\$(\d+)/g, '?')).bind(...params);
}

/** Runs a SELECT and returns its rows. */
export async function queryRows(env, text, params = []) {
  const pool = await getPool();
  if (pool) {
    const result = await pool.query(text, params);
    return result.rows;
  }

  const { results } = await d1Statement(env, text, params).all();
  return results ?? [];
}

/** Runs an INSERT, UPDATE or DELETE and returns how many rows it changed. */
export async function queryCount(env, text, params = []) {
  const pool = await getPool();
  if (pool) {
    const result = await pool.query(text, params);
    return result.rowCount ?? 0;
  }

  const result = await d1Statement(env, text, params).run();
  return Number(result.meta?.changes ?? 0);
}
