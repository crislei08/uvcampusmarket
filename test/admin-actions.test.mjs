// Route tests for the admin POST actions, run against a mocked PostgREST.
//
// These exist because the panel once answered "Service unavailable" for every
// approve, disable and delete: the routes wrote a column the deployed database
// did not have yet, and nothing below the UI caught it. Each test signs a real
// session cookie and calls the Worker's fetch handler directly.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { createHmac } from 'node:crypto';
import { createMockSupabase } from './helpers/mock-supabase.mjs';

const ADMIN = {
  id: 1,
  full_name: 'Site Admin',
  student_no: 'A-1',
  program: 'Faculty',
  email: 'admin@uv.edu.ph',
  status: 'approved',
  role: 'admin',
  is_disabled: false,
  student_id_path: null,
  profile_image_path: null,
  created_at: '2026-01-01T00:00:00Z',
};

const STUDENTS = [
  {
    id: 2,
    full_name: 'Maria Santos',
    student_no: '2021001',
    program: 'BS Computer Science',
    email: null,
    status: 'pending',
    role: 'student',
    is_disabled: false,
    student_id_path: null,
    profile_image_path: null,
    created_at: '2026-11-02T00:00:00Z',
  },
  {
    id: 3,
    full_name: 'Juan Dela Cruz',
    student_no: '2021002',
    program: 'BS Accountancy',
    email: null,
    status: 'pending',
    role: 'student',
    is_disabled: false,
    student_id_path: null,
    profile_image_path: null,
    created_at: '2026-11-01T00:00:00Z',
  },
  {
    id: 5,
    full_name: 'Bad Student',
    student_no: '2020006',
    program: 'BS Education',
    email: null,
    status: 'approved',
    role: 'student',
    is_disabled: true,
    student_id_path: null,
    profile_image_path: null,
    created_at: '2026-10-02T00:00:00Z',
  },
];

const CSRF = 'test-csrf';
const SESSION_SECRET = 'test-session-secret';

let mock;
let app;
let env;

function sessionCookie({ uid = 1, csrf = CSRF } = {}) {
  const payload = Buffer.from(
    JSON.stringify({ csrf, uid, exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString('base64url');
  const signature = createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `cm_session=${payload}.${signature}`;
}

function postAdmin(fields, { cookie = sessionCookie() } = {}) {
  const body = new URLSearchParams({ csrf: CSRF, ...fields });
  const headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (cookie) headers.cookie = cookie;
  return app.fetch(
    new Request('http://localhost/admin', { method: 'POST', headers, body }),
    env,
  );
}

/** The audit row the route tried to write, or undefined. */
function auditInsert() {
  const writes = mock.writesTo('admin_actions').filter((write) => write.method === 'POST');
  return writes.at(-1)?.body;
}

function assertNoErrorPage(status, text) {
  assert.equal(status, 302, `expected a redirect, got ${status}: ${text.slice(0, 200)}`);
  assert.doesNotMatch(text, /Service unavailable/);
}

before(async () => {
  mock = createMockSupabase({
    tables: {
      users: [ADMIN, ...STUDENTS],
      listings: [],
      listing_photos: [],
      reviews: [],
      password_resets: [],
      admin_actions: [],
      site_settings: [],
    },
  });
  const url = await mock.start();
  env = {
    SUPABASE_URL: url,
    SUPABASE_SECRET_KEY: 'test-key',
    SESSION_SECRET,
    FILES: { delete: async () => {}, get: async () => null, head: async () => null },
    ASSETS: { fetch: async () => new Response('', { status: 404 }) },
  };
  app = (await import('../src/index.js')).default;
});

after(async () => {
  await mock.stop();
});

beforeEach(() => {
  mock.reset();
});

test('approve redirects to the queue and records approve_user', async () => {
  const response = await postAdmin({ action: 'approve', id: '2', view: 'queue' });
  const text = await response.text();

  assertNoErrorPage(response.status, text);
  assert.match(response.headers.get('location') ?? '', /^\/admin\?/);

  const audit = auditInsert();
  assert.equal(audit.action, 'approve_user');
  assert.equal(audit.target_user_id, 2);
  assert.equal(audit.admin_id, 1);
});

test('disable redirects and records disable_user without the migration-only column', async () => {
  const response = await postAdmin({ action: 'disable', id: '3', view: 'students' });
  const text = await response.text();

  assertNoErrorPage(response.status, text);

  const audit = auditInsert();
  assert.equal(audit.action, 'disable_user');
  assert.equal(audit.target_user_id, 3);
  // The snapshot column is only needed for deletions; sending it everywhere is
  // what broke the panel on a database that had not run migration 007 yet.
  assert.equal('target_label' in audit, false);
});

test('delete redirects and records delete_user with a readable target_label', async () => {
  const response = await postAdmin({
    action: 'delete_user',
    id: '5',
    view: 'students',
    status: 'disabled',
  });
  const text = await response.text();

  assertNoErrorPage(response.status, text);
  assert.match(response.headers.get('location') ?? '', /status=disabled/);

  const audit = auditInsert();
  assert.equal(audit.action, 'delete_user');
  assert.equal(audit.target_user_id, 5);
  assert.equal(audit.target_label, 'Bad Student (2020006)');
});

test('a rejected audit insert never turns a finished action into a 500', async (t) => {
  // Exactly the PGRST204 the deployed database returned before migration 007.
  mock.rejectTable('admin_actions', {
    code: 'PGRST204',
    message: "Could not find the 'target_label' column of 'admin_actions' in the schema cache",
  });
  const errors = t.mock.method(console, 'error', () => {});

  for (const fields of [
    { action: 'approve', id: '2', view: 'queue' },
    { action: 'disable', id: '3', view: 'students' },
    { action: 'delete_user', id: '5', view: 'students', status: 'disabled' },
  ]) {
    const response = await postAdmin(fields);
    const text = await response.text();
    assertNoErrorPage(response.status, text);
  }

  assert.equal(auditInsert() !== undefined, true);
  assert.equal(errors.mock.callCount() > 0, true, 'the failed audit should be logged');
});

test('a signed-out POST is redirected to the login page', async () => {
  const response = await postAdmin({ action: 'approve', id: '2' }, { cookie: null });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/login');
  assert.equal(auditInsert(), undefined);
});

test('a POST with the wrong CSRF token is refused before it touches the database', async () => {
  const response = await postAdmin({ action: 'approve', id: '2' }, { cookie: sessionCookie({ csrf: 'other' }) });
  await response.text();

  assert.equal(response.status, 419);
  assert.equal(mock.writes.length, 0);
});
