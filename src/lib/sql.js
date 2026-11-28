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

async function bootstrap(env) {
  await runScript(env.DB, SCHEMA_SQL);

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
