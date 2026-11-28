// Applies db/migrations/*.sql to the Prisma Postgres database in file-name
// order. The connection string comes from the environment:
//
//   node --env-file=.env scripts/db-migrate.mjs      (or: npm run db:migrate)
//
// Applied files are recorded in db_migrations, so re-running only adds what is
// missing. Only additive statements belong in these files - no drops, no resets.
import { readdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

try {
  process.loadEnvFile();
} catch {
  // No .env file next to package.json; DATABASE_URL has to be set already.
}

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Add it to .env or pass --env-file=.env.');
  process.exit(1);
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = join(root, 'db/migrations');

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const client = await pool.connect();

try {
  await client.query(
    'create table if not exists db_migrations (name text primary key, applied_at timestamptz not null default now())',
  );

  const { rows } = await client.query('select name from db_migrations');
  const applied = new Set(rows.map((row) => row.name));
  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();

  for (const file of files) {
    if (applied.has(file)) {
      console.log(`skipped ${file} (already applied)`);
      continue;
    }

    const sql = await readFile(join(migrationsDir, file), 'utf8');
    await client.query('begin');
    try {
      await client.query(sql);
      await client.query('insert into db_migrations (name) values ($1)', [file]);
      await client.query('commit');
      console.log(`applied ${file}`);
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  }
} finally {
  client.release();
  await pool.end();
}
