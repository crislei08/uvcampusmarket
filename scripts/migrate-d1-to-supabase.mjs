#!/usr/bin/env node
// One-time D1 -> Supabase data migration.
//
// The old rows live in a D1 database that only the deployed Worker can reach
// (it still holds the binding; Cloudflare credentials for that account are not
// available to a script). So this script signs in as an admin on the running
// site, downloads a JSON export from the temporary /admin/d1-export route, and
// writes the rows into Supabase with their original ids. Reading from the live
// app never changes D1.
//
// Usage
//   node scripts/migrate-d1-to-supabase.mjs \
//     --source https://uv-campusmarket-5l0pgl-preview.freebuff.site \
//     --student-no admin --password '...'
//
//   node scripts/migrate-d1-to-supabase.mjs --input .secrets/d1-export.json
//   node scripts/migrate-d1-to-supabase.mjs --dry-run --input .secrets/d1-export.json
//
// Options
//   --source URL        deployed site that still has the D1 binding
//   --student-no ID     admin student number (default: $ADMIN_STUDENT_NO)
//   --password PW       admin password      (default: $ADMIN_PASSWORD)
//   --input FILE        use an already saved export instead of downloading one
//   --save FILE         where to keep the download (default .secrets/d1-export.json)
//   --dry-run           normalize and report, write nothing
//   --batch N           rows per upsert request (default 250)
//
// Environment (or .env): SUPABASE_URL, SUPABASE_SECRET_KEY.
//
// Run supabase/003_reset_identity_sequences.sql first; the import keeps the old
// ids, and the last step moves the Postgres identity sequences past them.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/* ------------------------------------------------------------------ schema */

// Copy order matters: parents before children so foreign keys are satisfied.
const ORDER = [
  'users',
  'listings',
  'listing_extra_images',
  'listing_reviews',
  'user_reviews',
  'admin_actions',
  'password_resets',
];

const SCHEMA = {
  users: {
    pk: 'id',
    booleans: ['is_disabled'],
    columns: [
      'id', 'full_name', 'student_no', 'program', 'bio', 'contact', 'email',
      'password_hash', 'student_id_path', 'profile_image_path', 'status',
      'is_disabled', 'role', 'created_at',
    ],
  },
  listings: {
    pk: 'id',
    booleans: ['is_flagged'],
    numbers: ['price'],
    columns: [
      'id', 'seller_id', 'title', 'category', 'price', 'description',
      'contact_method', 'contact_details', 'image_path', 'status', 'is_flagged',
      'created_at',
    ],
  },
  listing_extra_images: {
    pk: 'id',
    numbers: ['sort_order'],
    columns: ['id', 'listing_id', 'image_path', 'sort_order', 'created_at'],
  },
  listing_reviews: {
    pk: 'id',
    numbers: ['rating'],
    columns: ['id', 'listing_id', 'reviewer_id', 'rating', 'comment_text', 'created_at', 'updated_at'],
  },
  user_reviews: {
    pk: 'id',
    numbers: ['rating'],
    columns: ['id', 'target_user_id', 'reviewer_id', 'rating', 'comment_text', 'created_at', 'updated_at'],
  },
  password_resets: {
    pk: 'user_id',
    numbers: ['attempts'],
    columns: ['user_id', 'token_hash', 'code_hash', 'attempts', 'expires_at', 'created_at'],
  },
  admin_actions: {
    pk: 'id',
    columns: ['id', 'admin_id', 'action', 'target_user_id', 'target_listing_id', 'created_at'],
  },
};

const TIMESTAMP_COLUMNS = new Set(['created_at', 'updated_at', 'expires_at']);

/* -------------------------------------------------------------------- args */

const args = new Map();
for (let i = 2; i < process.argv.length; i += 1) {
  const token = process.argv[i];
  if (!token.startsWith('--')) continue;
  const [key, inline] = token.slice(2).split('=');
  const next = process.argv[i + 1];
  if (inline !== undefined) args.set(key, inline);
  else if (next && !next.startsWith('--')) {
    args.set(key, next);
    i += 1;
  } else {
    args.set(key, true);
  }
}

const dryRun = args.has('dry-run');
const batchSize = Number(args.get('batch') ?? 250);
const exportPath = String(args.get('save') ?? join(root, '.secrets/d1-export.json'));

/* --------------------------------------------------------------------- env */

async function loadDotEnv() {
  try {
    const text = await readFile(join(root, '.env'), 'utf8');
    for (const line of text.split('\n')) {
      const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/.exec(line);
      if (!match) continue;
      const value = match[2].replace(/^["']|["']$/g, '');
      if (!process.env[match[1]] && value) process.env[match[1]] = value;
    }
  } catch {
    // No .env file; the variables may already be in the environment.
  }
}

function fail(message) {
  console.error(`\n✖ ${message}`);
  process.exit(1);
}

/* ------------------------------------------------------------------ source */

function cookieJar() {
  const jar = new Map();
  return {
    header: () => [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; '),
    absorb(response) {
      for (const cookie of response.headers.getSetCookie?.() ?? []) {
        const pair = cookie.split(';')[0];
        const split = pair.indexOf('=');
        if (split > 0) jar.set(pair.slice(0, split), pair.slice(split + 1));
      }
    },
  };
}

async function downloadExport() {
  const source = String(args.get('source') ?? process.env.SOURCE_URL ?? '').replace(/\/$/, '');
  const studentNo = String(args.get('student-no') ?? process.env.ADMIN_STUDENT_NO ?? '');
  const password = String(args.get('password') ?? process.env.ADMIN_PASSWORD ?? '');

  if (!source) fail('Pass --source https://your-site-url (or set SOURCE_URL).');
  if (!studentNo || !password) {
    fail('Pass --student-no and --password, or set ADMIN_STUDENT_NO / ADMIN_PASSWORD.');
  }

  const jar = cookieJar();

  console.log(`Signing in to ${source} as ${studentNo}…`);
  const loginPage = await fetch(`${source}/login`);
  jar.absorb(loginPage);
  const csrf = /name="csrf" value="([^"]+)"/.exec(await loginPage.text())?.[1];
  if (!csrf) fail('Could not read a CSRF token from the sign-in page.');

  const login = await fetch(`${source}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: jar.header() },
    body: new URLSearchParams({ csrf, studentNo, password }),
  });
  jar.absorb(login);
  if (login.status !== 302) {
    fail(`Sign-in failed (${login.status}). Check the admin credentials.`);
  }

  console.log('Downloading the D1 export…');
  const response = await fetch(`${source}/admin/d1-export`, {
    headers: { cookie: jar.header(), accept: 'application/json' },
  });
  if (!response.ok) {
    fail(
      `The site did not return an export (${response.status}). ` +
        'Deploy the version that still has the /admin/d1-export route and the D1 binding.',
    );
  }

  const dump = await response.json();
  await writeFile(exportPath, `${JSON.stringify(dump, null, 2)}\n`, 'utf8');
  console.log(`Saved to ${exportPath}`);
  return dump;
}

/* --------------------------------------------------------------- transform */

function toTimestamp(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString();
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${text}T00:00:00Z`;
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(text)) {
    return `${text.replace(' ', 'T')}Z`;
  }
  return text;
}

function normalize(table, row) {
  const config = SCHEMA[table];
  const out = {};

  for (const column of config.columns) {
    if (!(column in row)) continue;
    let value = row[column];
    if (value === undefined) value = null;

    if (TIMESTAMP_COLUMNS.has(column)) {
      value = toTimestamp(value);
    } else if (config.booleans?.includes(column)) {
      value = Boolean(Number(value ?? 0));
    } else if (config.numbers?.includes(column)) {
      value = value === null ? null : Number(value);
    } else if (/^(id|.*_id)$/.test(column) && value !== null) {
      value = Number(value);
    }

    out[column] = value;
  }

  return out;
}

/* ------------------------------------------------------------------ writer */

async function upsertRows(db, table, rows) {
  const config = SCHEMA[table];
  let written = 0;
  const problems = [];

  for (let start = 0; start < rows.length; start += batchSize) {
    const chunk = rows.slice(start, start + batchSize);
    const { error } = await db.from(table).upsert(chunk, { onConflict: config.pk });
    if (!error) {
      written += chunk.length;
      continue;
    }

    // Isolate the offending rows so one bad record does not hide the rest.
    for (const row of chunk) {
      const single = await db.from(table).upsert(row, { onConflict: config.pk });
      if (single.error) problems.push(`${config.pk}=${row[config.pk]}: ${single.error.message}`);
      else written += 1;
    }
  }

  return { written, problems };
}

/* -------------------------------------------------------------------- main */

async function main() {
  await loadDotEnv();

  if (!process.env.SUPABASE_URL || !(process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_KEY)) {
    fail('Set SUPABASE_URL and SUPABASE_SECRET_KEY (in .env or the environment).');
  }

  const dump = args.has('input')
    ? JSON.parse(await readFile(String(args.get('input')), 'utf8'))
    : await downloadExport();

  const sourceTables = dump.tables ?? dump;
  if (!sourceTables || !sourceTables.users) {
    fail('The export has no users table; refusing to import a partial dump.');
  }

  const db = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_KEY,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const report = [];
  let failures = 0;

  for (const table of ORDER) {
    const raw = sourceTables[table];
    if (!Array.isArray(raw)) {
      report.push({ table, source: 0, written: 0, remote: 0, note: 'not in export' });
      continue;
    }
    if (!raw.length) {
      report.push({ table, source: 0, written: 0, remote: 0, note: 'empty' });
      continue;
    }

    const rows = raw.map((row) => normalize(table, row));

    if (dryRun) {
      report.push({ table, source: rows.length, written: 0, remote: '-', note: 'dry run' });
      continue;
    }

    const { written, problems } = await upsertRows(db, table, rows);
    const { count: remote, error: countError } = await db
      .from(table)
      .select('*', { count: 'exact', head: true });

    if (countError) fail(`Could not count ${table}: ${countError.message}`);
    if (problems.length) failures += 1;

    report.push({
      table,
      source: rows.length,
      written,
      remote: remote ?? 0,
      note: problems.length ? `${problems.length} rejected: ${problems[0]}` : '',
    });
  }

  if (!dryRun) {
    console.log('\nResetting identity sequences…');
    const reset = await db.rpc('reset_identity_sequences');
    if (reset.error) {
      failures += 1;
      console.error(
        `✖ ${reset.error.message}\n  Run supabase/003_reset_identity_sequences.sql in the SQL editor first.`,
      );
    } else {
      for (const row of reset.data ?? []) {
        console.log(`  ${String(row.table_name).padEnd(22)} next id > ${row.last_id}`);
      }
    }
  }

  const width = Math.max(...report.map((row) => row.table.length), 5);
  console.log('');
  console.log(`${'table'.padEnd(width)}  d1   sent  postgres  note`);
  console.log(`${'-'.repeat(width)}  ----  ----  --------  ----`);
  for (const row of report) {
    console.log(
      `${row.table.padEnd(width)}  ${String(row.source).padStart(4)}  ${String(row.written).padStart(4)}  ${String(row.remote).padStart(8)}  ${row.note}`,
    );
  }

  const mismatched = report.filter(
    (row) => row.source > 0 && row.note !== 'dry run' && row.remote < row.source,
  );
  if (mismatched.length) {
    failures += 1;
    console.error(`\n✖ ${mismatched.length} table(s) have fewer rows in Supabase than in D1.`);
  }

  if (failures) {
    console.error('\n✖ Migration finished with problems. Fix them and run it again (it is idempotent).');
    process.exit(1);
  }

  console.log(
    dryRun
      ? '\n✔ Dry run complete. Nothing was written.'
      : '\n✔ Migration complete. Re-running is safe: rows are upserted by id.',
  );
}

main().catch((error) => {
  fail(error?.stack ?? String(error));
});
