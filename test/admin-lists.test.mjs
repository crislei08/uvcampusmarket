// Route tests for the paged admin lists, run against a mocked PostgREST.
//
// The queue and student views used to load every account and narrow the list in
// JavaScript. They now ask PostgREST for 20 rows with the search, status filter
// and sort applied in SQL, so these tests pin the page size, the pager, the
// preserved filters and the multi-word search.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHmac } from 'node:crypto';
import { createMockSupabase } from './helpers/mock-supabase.mjs';

const SESSION_SECRET = 'test-session-secret';
const ADMIN = {
  id: 1,
  full_name: 'Site Admin',
  student_no: 'A-1',
  program: 'Faculty',
  email: 'admin@uv.edu.ph',
  password_hash: 'x',
  status: 'approved',
  role: 'admin',
  is_disabled: false,
  student_id_path: null,
  profile_image_path: null,
  created_at: '2026-01-01T00:00:00Z',
};

function person(id, { name, status, program = 'BS Computer Science', studentNo }) {
  return {
    id,
    full_name: name,
    student_no: studentNo ?? `2021${String(id).padStart(4, '0')}`,
    program,
    email: null,
    password_hash: 'x',
    status,
    role: 'student',
    is_disabled: false,
    student_id_path: null,
    profile_image_path: null,
    created_at: new Date(Date.UTC(2026, 0, 1, 0) + id * 60_000).toISOString(),
  };
}

function listing(id, sellerId, title, createdAt) {
  return {
    id,
    seller_id: sellerId,
    title,
    category: 'books',
    price: '100.00',
    description: null,
    contact_method: 'Messenger',
    contact_details: 'seller.account',
    image_path: null,
    status: 'available',
    is_flagged: false,
    created_at: createdAt,
  };
}

const PENDING = Array.from({ length: 25 }, (_, index) =>
  person(index + 2, {
    name: `Queue Student ${String(index + 1).padStart(2, '0')}`,
    status: 'pending',
    studentNo: `2021${String(index + 1).padStart(4, '0')}`,
    program: index % 2 === 0 ? 'BS Computer Science' : 'BS Accountancy',
  }),
);
const APPROVED = Array.from({ length: 25 }, (_, index) =>
  person(index + 100, {
    name: `Approved Student ${String(index + 1).padStart(2, '0')}`,
    status: 'approved',
    studentNo: `2022${String(index + 1).padStart(4, '0')}`,
  }),
);

let mock;
let app;
let env;

function sessionCookie() {
  const payload = Buffer.from(
    JSON.stringify({ csrf: 'test-csrf', uid: ADMIN.id, exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString('base64url');
  const signature = createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `cm_session=${payload}.${signature}`;
}

function getAdmin(query) {
  return app.fetch(
    new Request(`http://localhost/admin${query}`, { headers: { cookie: sessionCookie() } }),
    env,
  );
}

function countClass(html, name) {
  return (html.match(new RegExp(`class="${name}"`, 'g')) ?? []).length;
}

before(async () => {
  mock = createMockSupabase({
    tables: {
      users: [ADMIN, ...PENDING, ...APPROVED],
      listings: [
        listing(500, 100, 'Calculus textbook', '2026-11-01T00:00:00Z'),
        ...Array.from({ length: 24 }, (_, index) =>
          listing(
            400 - index,
            101 + index,
            `Second hand item ${index + 1}`,
            new Date(Date.UTC(2026, 9, 1) + index * 60_000).toISOString(),
          ),
        ),
      ],
      listing_extra_images: [],
      listing_reviews: [],
      user_reviews: [],
      password_resets: [],
      admin_actions: [
        {
          id: 1,
          admin_id: 1,
          action: 'delete_user',
          target_user_id: 999,
          target_listing_id: null,
          target_label: 'Gone Student (2020-9)',
          created_at: '2026-11-28T10:00:00Z',
        },
        {
          id: 2,
          admin_id: 1,
          action: 'flag_listing',
          target_user_id: null,
          target_listing_id: 500,
          target_label: null,
          created_at: '2026-11-29T10:00:00Z',
        },
        {
          id: 3,
          admin_id: 1,
          action: 'approve_user',
          target_user_id: 100,
          target_listing_id: null,
          target_label: null,
          created_at: '2026-11-30T10:00:00Z',
        },
      ],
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

test('the queue loads 20 accounts and offers the next page', async () => {
  const response = await getAdmin('?view=queue');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(countClass(html, 'queue-card'), 20);
  assert.match(html, /Showing 1–20 of 25/);
  assert.match(html, /Page 1 of 2/);
  assert.match(html, /rel="next"/);
  assert.match(html, /class="admin-page-link is-disabled">Previous/);
  assert.match(html, /25 pending/);
});

test('the second page holds the remaining queue rows', async () => {
  const response = await getAdmin('?view=queue&page=2');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(countClass(html, 'queue-card'), 5);
  assert.match(html, /Showing 21–25 of 25/);
  assert.match(html, /rel="prev"/);
  assert.match(html, /class="admin-page-link is-disabled">Next/);
});

test('queue search filters in SQL and keeps every word', async () => {
  const response = await getAdmin('?view=queue&q=queue%20student%2007');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(countClass(html, 'queue-card'), 1);
  assert.match(html, /Queue Student 07/);
  assert.match(html, /Showing 1 of 1 pending verifications/);
});

test('search sends one or() filter per word and no nested logic', async () => {
  await getAdmin('?view=queue&q=queue%20student%2007');

  // PostgREST ANDs repeated filters, so "queue", "student" and "07" are three
  // separate or(...) params. Nothing is nested inside another logic group.
  const params = new URLSearchParams(mock.lastQuery('users'));
  const filters = params.getAll('or');
  assert.equal(filters.length, 3);
  assert.equal(filters.some((filter) => /\b(and|or)\(/.test(filter)), false);
  assert.equal(params.has('and'), false);
});

test('the admin lists link to a profile with a way back', async () => {
  const dashboard = await (await getAdmin('?view=dashboard')).text();
  assert.match(dashboard, /\/profile\/100\?back=%2Fadmin%3Fview%3Ddashboard/);

  const students = await (await getAdmin('?view=students&status=approved&page=2')).text();
  // The back target keeps the filters and page the admin was looking at.
  assert.match(
    students,
    /\/profile\/\d+\?back=%2Fadmin%3Fview%3Dstudents%26status%3Dapproved%26sort%3Dnewest%26page%3D2/,
  );
});

test('a profile opened from the panel shows a back link to that list', async () => {
  const back = encodeURIComponent('/admin?view=students&status=approved&page=2');
  const response = await app.fetch(
    new Request(`http://localhost/profile/100?back=${back}`, {
      headers: { cookie: sessionCookie() },
    }),
    env,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /class="profile-back" href="\/admin\?view=students&amp;status=approved&amp;page=2"/);
});

test('a profile link without a safe back target falls back to the student list', async () => {
  const response = await app.fetch(
    new Request('http://localhost/profile/100?back=https%3A%2F%2Fevil.example%2Fsteal', {
      headers: { cookie: sessionCookie() },
    }),
    env,
  );
  const html = await response.text();

  assert.equal(response.status, 200);
  // A URL is not an app path, so the link falls back to the student list.
  assert.match(html, /class="profile-back" href="\/admin\?view=students"/);
  assert.doesNotMatch(html, /class="profile-back" href="[^"]*evil/);
});

test('a search with no matches explains the empty list', async () => {
  const response = await getAdmin('?view=queue&q=nobodyhere');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(countClass(html, 'queue-card'), 0);
  assert.match(html, /No pending verifications match your search/);
});

test('the student list keeps its status filter while paging', async () => {
  const response = await getAdmin('?view=students&status=approved&sort=name');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(countClass(html, 'student-account-card'), 20);
  assert.match(html, /Page 1 of 2/);
  // The pager and the filter chips both carry the filter forward.
  assert.match(html, /href="\/admin\?view=students&amp;status=approved[^"]*page=2"/);
});

test('the dashboard pages recent listings in SQL', async () => {
  const response = await getAdmin('?view=dashboard');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(countClass(html, 'admin-listing'), 20);
  assert.match(html, /Showing 1–20 of 25/);
  assert.match(html, /Page 1 of 2/);
  assert.match(html, /rel="next"/);

  // One page of rows and its count, newest first, instead of a 200-row load.
  const params = new URLSearchParams(mock.lastQuery('listings'));
  assert.equal(params.get('limit'), '20');
  assert.equal(params.get('offset'), '0');
  assert.equal(params.get('order'), 'created_at.desc,id.desc');
});

test('the second dashboard page holds the remaining listings', async () => {
  const response = await getAdmin('?view=dashboard&page=2');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(countClass(html, 'admin-listing'), 5);
  assert.match(html, /Showing 21–25 of 25/);
  assert.match(html, /rel="prev"/);
});

test('dashboard search matches the seller name in SQL', async () => {
  const response = await getAdmin('?view=dashboard&q=approved%20student%2001');
  const html = await response.text();

  assert.equal(response.status, 200);
  // Listing 500 belongs to "Approved Student 01"; its title has neither word.
  assert.match(html, /Calculus textbook/);
  assert.equal(countClass(html, 'admin-listing'), 1);
  assert.match(html, /Showing 1 of 1 listings/);

  const params = new URLSearchParams(mock.lastQuery('listings'));
  assert.equal(params.getAll('or').length, 3);
  assert.equal(params.get('limit'), '20');
});

test('the activity view shows who did what and when, newest first', async () => {
  const response = await getAdmin('?view=activity');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(countClass(html, 'activity-row'), 3);
  // Action, target and actor are all readable, not raw ids.
  assert.match(html, /Approved account/);
  assert.match(html, /Approved Student 01 \(20220001\)/);
  assert.match(html, /Flagged listing/);
  assert.match(html, /Calculus textbook/);
  // A deletion keeps the snapshot of the account that is now gone.
  assert.match(html, /Deleted account/);
  assert.match(html, /Gone Student \(2020-9\)/);
  assert.match(html, /<span>Site Admin<\/span>/);

  const approve = html.indexOf('Approved account');
  const flagged = html.indexOf('Flagged listing');
  const deleted = html.indexOf('Deleted account');
  assert.ok(approve < flagged && flagged < deleted, 'newest action comes first');

  const params = new URLSearchParams(mock.lastQuery('admin_actions'));
  assert.equal(params.get('limit'), '20');
  assert.equal(params.get('order'), 'created_at.desc,id.desc');
});

test('the student list searches names and student numbers together', async () => {
  const response = await getAdmin('?view=students&q=approved%20student%2024');
  const html = await response.text();

  assert.equal(response.status, 200);
  // Every word must appear in the same account: "Approved Student 24".
  assert.equal(countClass(html, 'student-account-card'), 1);
  assert.match(html, /Approved Student 24/);
  assert.match(html, /Showing 1 of 1 student accounts/);
});
