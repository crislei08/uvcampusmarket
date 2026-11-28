// Database bootstrap. D1 has no shell access from the Worker, so the schema and
// sample data are applied on the first request of each isolate (idempotent).
import { SCHEMA_SQL, SEED_SQL } from './sql.generated.js';

/** Splits a SQL script into statements, respecting quoted strings and comments. */
export function splitStatements(sql) {
  const statements = [];
  let current = '';
  let inString = false;

  for (let i = 0; i < sql.length; i += 1) {
    const char = sql[i];

    if (inString) {
      current += char;
      if (char === "'") {
        if (sql[i + 1] === "'") {
          current += sql[i + 1];
          i += 1;
        } else {
          inString = false;
        }
      }
      continue;
    }

    if (char === "'") {
      inString = true;
      current += char;
      continue;
    }

    if (char === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      current += '\n';
      continue;
    }

    if (char === ';') {
      const statement = current.trim();
      if (statement) statements.push(statement);
      current = '';
      continue;
    }

    current += char;
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

async function runScript(db, sql) {
  const statements = splitStatements(sql);
  for (let i = 0; i < statements.length; i += 40) {
    await db.batch(statements.slice(i, i + 40).map((statement) => db.prepare(statement)));
  }
}

async function columns(db, table) {
  const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all();
  return new Set((results ?? []).map((column) => column.name));
}

/**
 * Adds columns introduced after a database was first created. D1 has no shell
 * migrations for the deployed database, and CREATE TABLE IF NOT EXISTS never
 * alters an existing table, so the additions are applied here.
 */
async function upgradeSchema(env) {
  const db = env.DB;

  if (!(await columns(db, 'users')).has('email')) {
    await db.prepare('ALTER TABLE users ADD COLUMN email TEXT').run();
    // The old form stored the address in `contact`; reuse it for recovery mail.
    await db
      .prepare(
        "UPDATE users SET email = LOWER(TRIM(contact)) WHERE instr(contact, '@') > 0 AND instr(contact, '.') > 0",
      )
      .run();
  }

  const resetColumns = await columns(db, 'password_resets');
  if (!resetColumns.has('code_hash')) {
    await db.prepare('ALTER TABLE password_resets ADD COLUMN code_hash TEXT').run();
  }
  if (!resetColumns.has('attempts')) {
    await db.prepare('ALTER TABLE password_resets ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0').run();
  }

  // Created here rather than in schema.sql: those statements reference columns
  // that older databases only gain above.
  for (const statement of [
    'CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email ON users (email)',
    'CREATE INDEX IF NOT EXISTS idx_password_resets_code_hash ON password_resets (code_hash)',
  ]) {
    try {
      await db.prepare(statement).run();
    } catch (error) {
      // Imported rows may share an address; password recovery still works.
      console.error('Could not create an index for password recovery.', error);
    }
  }
}

async function bootstrap(env) {
  await runScript(env.DB, SCHEMA_SQL);
  await upgradeSchema(env);

  const row = await env.DB.prepare('SELECT COUNT(*) AS total FROM users').first();
  if (Number(row?.total ?? 0) === 0) {
    await runScript(env.DB, SEED_SQL);
  }
}

const ready = new WeakMap();

/** Waits until the schema exists; cheap after the first call per isolate. */
export function ensureDb(env) {
  let pending = ready.get(env);
  if (!pending) {
    pending = bootstrap(env).catch((error) => {
      ready.delete(env);
      throw error;
    });
    ready.set(env, pending);
  }
  return pending;
}
