# UV CampusMarket (Freebuff / Cloudflare Workers + D1 + R2)

The original XAMPP app (PHP 8.2 + MySQL) has been converted to run on Freebuff's
built-in cloud database. Every page and backend action now lives in one Worker:
server-rendered HTML, D1 (SQLite) for data and R2 for uploaded images.

The untouched PHP sources are kept in `legacy/` for reference only; nothing in
that folder is served or executed.

## Stack

| Concern | Before (XAMPP) | Now |
| --- | --- | --- |
| Pages | `*.php` files | Hono routes in `src/routes/*` |
| Database | MySQL / phpMyAdmin | D1 (`env.DB`) |
| Schema + sample rows | `uv-campusmarket.sql` | `db/schema.sql`, `db/seed.sql` |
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

All form posts keep the same field names as the PHP version, so the validation
rules, messages, review upserts, five-photo limit and admin actions behave the
same. CSRF protection is still per-session and every write is checked.

## Database

The schema is applied automatically on the first request in a new environment
(`src/lib/sql.js`), and the sample rows from the dump are inserted when `users`
is empty. MySQL types were mapped as follows:

* `INT UNSIGNED … AUTO_INCREMENT` → `INTEGER PRIMARY KEY AUTOINCREMENT`
* `ENUM(...)` → `TEXT` with a `CHECK` constraint
* `DECIMAL(10,2)` → `REAL`
* `TIMESTAMP` → `TEXT` holding `YYYY-MM-DD HH:MM:SS` (UTC), the SQLite default
* indexes and `ON DELETE CASCADE` foreign keys are preserved

`db/schema.sql` and `db/seed.sql` are the source of truth. `npm run build` embeds
them into `src/lib/sql.generated.js` (do not edit that file).

### Optional Prisma Postgres for listing feedback

`src/lib/listing-reviews.js` runs the same parameterised statements against
Prisma Postgres when `DATABASE_URL` is set, and against D1 otherwise
(`src/lib/postgres.js`). The Worker - hosted **and** `wrangler dev`, which is also
workerd - always takes the D1 path, because a `pg` socket opened there never
answers and the runtime cancels the request. Postgres is used by Node tooling
only:

```bash
# .env (git-ignored): DATABASE_URL=postgres://…
npm run db:migrate      # applies db/migrations/*.sql, records each file
```

Because preview and production serve from D1, keep `db/schema.sql` in step with
any migration you add, or the live pages will not have the table.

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
npx wrangler dev        # http://localhost:8787, local D1 + R2
```

Local state lives in `.wrangler/`; delete `.wrangler/state` to start from an
empty database and re-run the automatic schema + seed import.

A `.env` file with `DATABASE_URL` is ignored by `wrangler dev` (see the Postgres
section above), so local pages always read the local D1 database.

## Deployment

`deploy.json` describes the bundle (`dist/index.js`) and `public/` assets for
Freebuff Sites. Bindings:

* `DB` — D1 database (created with `sites_add_storage`, kind `d1`)
* `FILES` — R2 bucket (kind `r2`)
* `ASSETS` — static assets from `public/`
* `SESSION_SECRET` — Worker secret used to sign session cookies. Without it the
  app falls back to a development-only value, so set it for any real deployment.
* `RESEND_API_KEY` — Resend API key for password-reset email (Sites → Secrets).
* `MAIL_FROM` — verified Resend sender, e.g. `CampusMarket <no-reply@yourdomain>`
  (Sites → Secrets). Until both are set, reset links are only written to the
  Worker log and the admin panel keeps its copyable link.

### Password-reset email (Resend)

Students can recover their own password from `/login?mode=forgot`: they enter the
email on their account, and the Worker mails a 6-digit code plus a single-use
link. The same message is sent automatically when an admin clicks
**Create reset link** in Admin → Students, and the link and code stay visible in
the panel so they can be copied and sent by hand if mail fails.

`src/lib/mail.js` posts to `https://api.resend.com/emails`; `src/lib/password-resets.js`
owns the token/code issuing shared by both flows. Codes and links expire after 30
minutes, are stored only as SHA-256 hashes in `password_resets`, and are cleared
when the password changes or a new one is requested.

A typed code is checked against the account it was issued to, so the reset form
asks for the email as well. Five wrong codes retire that code
(`password_resets.attempts`) and requesting a new one re-arms it, so an account
gets five tries per issued code and at most one code per minute. Link tokens are
64 hex characters and need no counter.

Setup:

1. Create a Resend account and verify the sending domain (Resend → Domains →
   add the DNS records it shows). Without a verified domain Resend only delivers
   to the account owner's own address.
2. Add the two keys in **Sites → Secrets** for this site (not in a file):
   `RESEND_API_KEY` and `MAIL_FROM`.
3. Redeploy, then request a reset from `/login?mode=forgot`.

For local testing add the same two names to `.dev.vars` (git-ignored);
`MAIL_API_BASE` may point at a stub endpoint if you do not want to send real mail.

Existing accounts get an `email` from their old `contact` value the first time
the new schema is applied. Students set or change their own address from
**Profile → Edit profile → Password recovery email**; admins can do the same for
anyone from **Admin → Students → Save email**. Duplicates are refused and the
address is only shown to its owner and admins, never on a public member profile. Until an address is set,
that student can only be helped with an admin-issued link.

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
