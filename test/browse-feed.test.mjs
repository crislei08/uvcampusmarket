// Route tests for the paged browse feed, run against a mocked PostgREST.
//
// The feed used to select the newest 100 listings and filter them in the
// browser, so older listings could not be reached at all. These tests pin the
// server-side behaviour: 24 cards per page, a working "Load more" link, the
// partial fragment the button fetches, and category/search filtering in SQL.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createHmac } from 'node:crypto';
import { createMockSupabase } from './helpers/mock-supabase.mjs';

const SESSION_SECRET = 'test-session-secret';
const STUDENT = {
  id: 2,
  full_name: 'Test Student',
  student_no: '2021001',
  program: 'BS Computer Science',
  email: null,
  password_hash: 'x',
  status: 'approved',
  role: 'student',
  is_disabled: false,
  student_id_path: null,
  profile_image_path: null,
  created_at: '2026-01-01T00:00:00Z',
};

// 30 listings, oldest first in the fixture: "Item 29" is the newest.
const LISTINGS = Array.from({ length: 30 }, (_, index) => ({
  id: 100 + index,
  seller_id: 2,
  title: index === 0 ? 'Rare Vintage Uniform Guide' : `Item ${index}`,
  category: index % 2 === 0 ? 'books' : 'electronics',
  price: '150.00',
  description: index === 0 ? 'A hand-bound guide from 1998.' : `Description ${index}`,
  contact_method: 'Messenger',
  contact_details: 'test.student',
  image_path: null,
  status: 'available',
  created_at: new Date(Date.UTC(2026, 0, 1, 0) + index * 3_600_000).toISOString(),
}));

let mock;
let app;
let env;

function sessionCookie() {
  const payload = Buffer.from(
    JSON.stringify({ csrf: 'test-csrf', uid: STUDENT.id, exp: Math.floor(Date.now() / 1000) + 3600 }),
  ).toString('base64url');
  const signature = createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `cm_session=${payload}.${signature}`;
}

function getHome(path = '/home') {
  return app.fetch(
    new Request(`http://localhost${path}`, { headers: { cookie: sessionCookie() } }),
    env,
  );
}

function cardCount(html) {
  return (html.match(/class="listing-card"/g) ?? []).length;
}

before(async () => {
  mock = createMockSupabase({
    tables: {
      users: [STUDENT],
      listings: LISTINGS,
      listing_extra_images: [],
      listing_reviews: [],
      user_reviews: [],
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

test('the first page renders 24 newest listings and a Load more link', async () => {
  const response = await getHome();
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(cardCount(html), 24);
  assert.match(html, /30 items/);
  // Newest first: listing 129 (fixture index 29) heads the grid.
  assert.match(html, /\/listing\/129\?from=home/);
  assert.match(html, /data-load-more(?![^>]*hidden)/);
  assert.doesNotMatch(html, /\/listing\/100\?from=home/);
});

test('the Load more link opens a page that keeps the earlier listings', async () => {
  const response = await getHome('/home?page=2');
  const html = await response.text();

  assert.equal(response.status, 200);
  // A full page render is cumulative, so the link works without JavaScript.
  assert.equal(cardCount(html), 30);
  assert.match(html, /data-load-more[^>]*hidden/);
  // The page tells the script how deep it already is, so Load more continues
  // from here instead of appending page 2 again.
  assert.match(html, /id="listing-grid" data-page="2"/);
});

test('the partial fetch behind the button returns only its own page', async () => {
  const response = await getHome('/home?page=2&partial=1');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(cardCount(html), 6);
  assert.equal(response.headers.get('X-Total-Count'), '30');
  assert.equal(response.headers.get('X-Has-More'), '0');
  assert.doesNotMatch(html, /<main|<html/i);
});

test('a category filter runs in SQL and resets the page', async () => {
  const response = await getHome('/home?category=books');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(cardCount(html), 15);
  assert.match(html, /15 items/);
  assert.match(html, /data-category="books"[^>]*aria-current="page"/);
});

test('search finds a listing older than the newest page', async () => {
  const response = await getHome('/home?q=Vintage');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(cardCount(html), 1);
  assert.match(html, /Rare Vintage Uniform Guide/);
  assert.match(html, /1 item\b/);
  // Nothing left to load, so the button is not offered.
  assert.match(html, /data-load-more[^>]*hidden/);
});

test('search text is cleaned so PostgREST syntax cannot break the query', async () => {
  // Commas, parentheses and wildcards are or()/ilike syntax; none may reach the
  // database as written.
  const response = await getHome('/home?q=books%2C%20%28cheap%29%25');
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(cardCount(html), 0);
  assert.match(html, /No listings match your search/);
});
