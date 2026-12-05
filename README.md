# UV CampusMarket (Freebuff / Cloudflare Workers + Supabase + R2)

The original XAMPP app (PHP 8.2 + MySQL) now runs as one Worker on Freebuff
Sites: server-rendered HTML, Supabase (PostgreSQL) for data through
`@supabase/supabase-js`, and R2 for uploaded images.

The untouched PHP sources are kept in `legacy/` for reference only; nothing in
that folder is served or executed.

## Stack

| Concern | Before (XAMPP) | Now |
| --- | --- | --- |
| Pages | `*.php` files | Hono routes in `src/routes/*` |
| Database | MySQL / phpMyAdmin | Supabase Postgres (`@supabase/supabase-js`) |
| Schema + sample rows | `uv-campusmarket.sql` | `supabase/schema.sql`, `supabase/seed.sql` |
| Sessions | PHP `session_start()` | HMAC-signed cookie (`SESSION_SECRET`) |
| Passwords | `password_hash()` (bcrypt) | PBKDF2-SHA256 via WebCrypto (`pbkdf2$…`) |
| Uploads | `uploads/`, `storage/` folders | R2 bucket (`env.FILES`) |
| CSS / JS / logo | `css/`, `app.js`, `img/` | `public/` static assets |

## Routes

| Old page | New route |
| --- | --- |
| `index.php` | `/` (redirects by account state) |
| `login.php` (`?mode=login\|forgot\|reset`) | `/login?mode=…` |
| `register.php` | `/register` |
| `pending.php` | `/pending` |
| `home.php` | `/home` |
| `detail.php?id=N` | `/listing/N` |
| `post.php`, `post.php?id=N` | `/post`, `/post/N` |
| `mylisting.php` | `/my-listings` |
| `profile.php`, `profile.php?id=N` | `/profile`, `/profile/N` |
| `profile.php?avatar=N` | `/profile/avatar/N` |
| `admin.php?view=…` | `/admin?view=queue\|dashboard\|students` |
| `id_image.php?id=N` | `/admin/id-image/N` (admin only) |
| `uploads/listings/<file>` | `/uploads/listings/<file>` (signed-in members) |
| `logout.php` | `POST /logout` |
| — (new) | `/privacy`, `/terms` (public) |
| — (new) | `POST /consent` (records the privacy/cookie acknowledgement) |

All form posts keep the same field names as the PHP version, so the validation
rules, messages, review upserts, five-photo limit and admin actions behave the
same. CSRF protection is still per-session and every write is checked.

### Privacy, terms and cookie notice

A first-time visitor gets a blocking notice about privacy, terms and cookies on
any HTML page, and must press **I understand** to carry on. Accepting stores the
HttpOnly `cm_consent` cookie for one year, so it does not return; the button
posts to `/consent` and redirects back to the page the visitor was on. The two
legal pages stay readable before accepting, which is what the links inside the
notice point to. The notice lives in `src/lib/consent.js` and is injected by the
middleware in `src/index.js`, so it covers every page without touching each
template. The sign-in card also links to both pages.

## Database (Supabase)

All data lives in Supabase. `src/lib/supabase.js` creates one client per
environment with `@supabase/supabase-js`; every route queries it directly
(`from('users')…`, `from('listings')…`), so there is no SQL string building and
no second database.

Two files in `supabase/` are the source of truth:

| File | Purpose |
| --- | --- |
| `supabase/schema.sql` | tables, indexes, `CHECK` constraints, foreign keys with `ON DELETE CASCADE`, and Row Level Security |
| `supabase/seed.sql` | the sample accounts and listings (demo password `campusmarket`) |

Apply them in **Supabase → SQL Editor**: run `schema.sql` first, then (only if
you want the sample data) `seed.sql`. Both are safe to re-run.

Two migrations make account deletions auditable:
`supabase/migrations/006_admin_action_delete_user.sql` widens the
`admin_actions.action` check constraint so a deletion can be recorded as
`delete_user`, and `supabase/migrations/007_admin_actions_target_label.sql` adds
`admin_actions.target_label`, the readable name and student number kept alongside
the id. The id needs a snapshot because `target_user_id` has no foreign key and
would otherwise dangle once the account is gone. Run both once in the SQL editor
of the production and preview projects; until then every admin action still
takes effect and only logs a warning instead of writing the audit row.

`supabase/migrations/008_browse_feed_indexes.sql` adds the indexes the paged
browse feed queries need (available listings by date, by category, and pg_trgm
trigram indexes for the title/description search). The feed works without it but
falls back to sequential scans.

`supabase/migrations/009_admin_list_indexes.sql` does the same for the paged
admin queue and student lists: `(role, status, …)` indexes for the date, name
and student-ID sorts, one for the Disabled filter, and trigram indexes on the
name and student-number columns. The dashboard's recent listings are paged the
same way and reuse 008's listing indexes.

`supabase/combined_migrations_006_to_009.sql` is migrations 006–009 joined in
order, for pasting into the SQL editor as a single block instead of four files.
It changes no data and every statement is idempotent.

`supabase/004_add_reach_contact.sql` adds the optional `users.reach_contact`
column behind the "Where to reach me" field: a member fills it in from their own
profile, and other members see it on that member's profile page. Run it once in
the SQL editor on a database created before it existed; `schema.sql` already
contains the column for new databases. `users.contact` is not used for this —
it holds the sign-in email, which is also the private password-recovery address.

The MySQL dump mapped to Postgres as follows:

* `INT UNSIGNED … AUTO_INCREMENT` → `bigint generated by default as identity`
* `ENUM(...)` → `text` with a `CHECK` constraint
* `TINYINT(1)` flags → `boolean`
* `DECIMAL(10,2)` → `numeric(10,2)`
* `TIMESTAMP` → `timestamptz` (UTC)
* `password_resets` upserts on `user_id`; reviews upsert on their unique
  `(listing_id, reviewer_id)` / `(target_user_id, reviewer_id)` pair

Email uniqueness is enforced on `lower(email)` so `Juan@UV.edu.ph` and
`juan@uv.edu.ph` cannot both be registered.

### Row Level Security

RLS is enabled on every table and **no policies are granted to `anon` or
`authenticated`**, and their table privileges are revoked. The publishable key
can therefore read nothing, which is what the browser holds.

The Worker uses a server key (`SUPABASE_SECRET_KEY`, i.e. the Supabase secret
key or the legacy `service_role` JWT). That role bypasses RLS, so every read and
write still goes through the app's own pages, CSRF checks and cookie sessions.
If you later add a browser client with Supabase Auth, grant only the columns a
page needs and add a policy for it - `supabase/schema.sql` ends with a commented
example. Never grant `contact_details`, `email`, `password_hash`,
`student_id_path` or the `password_resets` table.

### Configuration

| Variable | Where | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | `.env` / Sites | `https://<project>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | `.env` / Sites | public key, used as documentation only |
| `SUPABASE_SECRET_KEY` | **Sites → Secrets** | server key that bypasses RLS - keep it out of git and out of the browser |

`SUPABASE_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are accepted as aliases for the
server key. `.env` is git-ignored and is read by `wrangler dev`; the deployed
Worker gets the values from Sites → Secrets.

### One-time import from the old D1 database

`scripts/migrate-d1-to-supabase.mjs` copied the rows that still lived in D1 into
Supabase. It has to run through the deployed Worker, because the D1 binding is
the only thing that can read that database, so the Worker briefly exposed an
admin-only `GET /admin/d1-export` for the one-time import.

1. Run `supabase/003_reset_identity_sequences.sql` once in the SQL editor.
2. Run the import:

```bash
node scripts/migrate-d1-to-supabase.mjs \
  --source https://uv-campusmarket-5l0pgl-preview.freebuff.site \
  --student-no admin --password '...'
```

The script signs in as that admin, downloads the export to
`.secrets/d1-export.json` (git-ignored), upserts every row by its original id in
foreign-key order, then calls `reset_identity_sequences()` so new rows continue
after the imported ids instead of colliding with them. It is idempotent - run it
again if a table reports a problem - and it prints a D1/Supabase row count per
table. `--dry-run` reports without writing; `--input FILE` replays a saved
export.

**The import has been run** against the live database and the `/admin/d1-export`
route has been removed from `src/routes/admin.js`, so no D1 code is left in the
app. Re-running the script would mean temporarily restoring that route; the old
`DB` binding can now be deleted from the site, leaving Supabase as the only
database.

## Seeded accounts

Every sample account uses the demo password **`campusmarket`**:

* `admin` — administrator
* `143888`, `12345`, `2026-0102`, `24020223` — students

Passwords were bcrypt hashes in the MySQL dump and cannot be verified in a
Worker, so the seed uses PBKDF2 hashes of the demo password. Any users imported
from the old database will need an admin-issued reset link.

## Local development

```bash
npm install
npm run build           # regenerate SQL module + bundle dist/index.js
npm test                # route tests, no database needed
npx wrangler dev        # http://localhost:8787, local D1 + R2
```

`npm test` runs `test/*.test.mjs` with Node's built-in test runner. The suites
import `src/index.js` and call its `fetch` handler with a real signed session
cookie against a throwaway PostgREST stand-in (`test/helpers/mock-supabase.mjs`),
so they need no Supabase project, no network and no browser: approve, disable and
delete are covered, including the case where the database rejects the
`admin_actions` insert, and the browse feed is covered for its 24-card page,
the "Load more" fragment, category/search filtering and search sanitising.

Uploaded images still go to the local R2 emulation under `.wrangler/state`.
Database reads and writes go to your real Supabase project, so put
`SUPABASE_URL` and `SUPABASE_SECRET_KEY` in `.env` before `wrangler dev`.

Without the server key every page answers with a database error, which is the
expected sign that `SUPABASE_SECRET_KEY` is missing.

## Deployment

`deploy.json` describes the bundle (`dist/index.js`) and `public/` assets for
Freebuff Sites. Bindings:

* `SUPABASE_URL` — Supabase project URL (Sites → Secrets)
* `SUPABASE_SECRET_KEY` — server key that bypasses RLS (Sites → Secrets)
* `FILES` — R2 bucket (kind `r2`)
* `ASSETS` — static assets from `public/`
* `SESSION_SECRET` — Worker secret used to sign session cookies. Without it the
  app falls back to a development-only value, so set it for any real deployment.
* `BREVO_API_KEY` — Brevo API key for password-reset email (Sites → Secrets).
* `MAIL_FROM` — verified Brevo sender, e.g. `CampusMarket <no-reply@yourdomain>`
  (Sites → Secrets). Until both are set, reset links are only written to the
  Worker log and the admin panel keeps its copyable link.

### Password-reset email (Brevo)

Students can recover their own password from `/login?mode=forgot`: they enter the
email on their account, and the Worker mails a 6-digit code plus a single-use
link. The same message is sent automatically when an admin clicks
**Create reset link** in Admin → Students, and the link and code stay visible in
the panel so they can be copied and sent by hand if mail fails.

`src/lib/mail.js` posts to `https://api.brevo.com/v3/smtp/email` with the
`api-key` header; `src/lib/password-resets.js`
owns the token/code issuing shared by both flows. Codes and links expire after 15
minutes, are stored only as SHA-256 hashes in `password_resets`, and are cleared
when the password changes or a new one is requested.

A typed code is checked against the account it was issued to, so the reset form
asks for the email as well. Five wrong codes retire that code
(`password_resets.attempts`) and requesting a new one re-arms it, so an account
gets five tries per issued code and at most one code per minute. Link tokens are
64 hex characters and need no counter.

Setup:

1. In Brevo, add the sending address under **Senders, Domains & Dedicated IPs**
   (or verify the whole domain). A sender that is not verified is rejected by
   the API with a 400 response.
2. Add the two keys in **Sites → Secrets** for this site (not in a file):
   `BREVO_API_KEY` and `MAIL_FROM`.
3. Redeploy, then request a reset from `/login?mode=forgot`.

For local testing add the same two names to `.dev.vars` (git-ignored);
`MAIL_API_BASE` may point at a stub endpoint if you do not want to send real mail.

Existing accounts get an `email` from their old `contact` value the first time
the new schema is applied. Students set or change their own address from
**Profile → Edit profile → Password recovery email**; admins can do the same for
anyone from **Admin → Students → Save email**. Duplicates are refused and the
address is only shown to its owner and admins, never on a public member profile. Until an address is set,
that student can only be helped with an admin-issued link.

## Browse feed

`/home` is paged in SQL: 24 available listings per request, newest first, with
`?q=` (title or description, `ilike`) and `?category=` applied by the database
instead of the browser. The search box and the category chips filter in place
through `public/app.js` (query runs 300 ms after typing stops), and each filter change resets to the
first page and updates the URL with `replaceState`, so a reload shows the same
view. The **Load more** button is a real link to `?page=2`, which renders the
rows up to the end of that page; with JavaScript it fetches only the new page
(`?partial=1`) and appends the cards, keeping the scroll position. Listing
number 25 and older are therefore reachable, which the old fixed `limit(100)`
feed could not do. Migration `008` adds the indexes behind those queries.

## Admin panel

`/admin` is for `role = 'admin'` accounts and has four views, chosen by the
bottom tabs: **Queue** (`?view=queue`) for pending verifications with the
uploaded student ID, **Dashboard** (`?view=dashboard`) for the counters, the
auto-approve switch and the most recent listings, **Students**
(`?view=students`) for account management, and **Activity** (`?view=activity`)
for the `admin_actions` audit log.

The Activity view pages the log 20 rows at a time, newest first, and reads each
row as plain language: the action ("Approved account"), the account or listing
it was about, which admin did it and how long ago. Deleted accounts show the
name and student number kept in `target_label`, because the account itself is
gone. It is read-only, and the rows need migrations `006`/`007` for deletions to
appear at all.

Each view has a search box and a sort dropdown. Search matches every word, in
any order, against the fields that view shows (name, student ID, program, email,
listing title or seller), and the list updates as you type: `public/app.js`
refetches the page after a 300 ms pause and swaps only the results area, so the
box keeps focus and no Enter press is needed. The URL updates with `replaceState`
and the form still works normally without JavaScript. Sorting is per view —
oldest/newest, name A-Z, program, student ID, price high/low or title — and the
Students view adds Approved/Pending/Rejected/Disabled filters that keep the
current search.

The Queue and Students lists are paged in SQL: 20 accounts per request, with the
search words, status filter and sort applied by the database and a
Previous/Next pager carrying `?page=` (the last action's page is kept too).
Each search word becomes its own `or(...)` filter (one per word, ANDed by
PostgREST) across the view's columns, so "maria 2021" finds a student whose name
and student number each hold one word.

Opening a student from the dashboard or the Students list shows their ordinary
profile with a **Back** link above it that returns to the exact list the admin
left (same view, search, status filter, sort and page).

From **Students** an admin can disable or re-enable an account, create a
password-reset link, save a recovery email, approve a rejected account, or delete
one. A disabled student cannot sign in, is hidden from browse, profile pages and
reviews, and their listings stop showing. Deleting removes the account, its
listings, photos, reviews and reset links (the foreign keys cascade), so it is
offered only for rejected or already-disabled accounts. Every approve, reject,
disable, enable, reset, flag and removal is written to `admin_actions`; deletions
are recorded once migrations `006` (allow `delete_user`) and `007` (snapshot the
target's name and student number) have been applied.

## Notes and differences

* **Password recovery.** Lives in the app now (see “Password-reset email”
  above). Registration stores the address in `users.email`; the recovery form
  matches on it case-insensitively and always answers the same way, so it does
  not reveal which addresses have accounts. Accounts imported without an address
  fall back to an admin-issued link until one is added.
* **Sample photos.** Listing and profile photos from the dump were optimised to
  fit the static asset budget (`scripts/seed-images.mjs`). Requests for those
  files fall back to `public/seed/…` when the object is not in R2.
  Student ID images were deliberately **not** published as static files: they
  live only in the private `ids/` prefix of R2 and are streamed to admins.
  Seeded students therefore show "No ID photo" until a real ID is uploaded.
* `MAX_IMAGE_BYTES` (5 MB), the 5-photo limit, 20 active listings per seller and
  all review limits are unchanged.
* Profile photos and listing photos are only served to signed-in members; student
  IDs only to admins.
