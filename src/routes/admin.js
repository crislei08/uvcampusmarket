// Admin panel: verification queue, dashboard and student accounts
// (ported from admin.php and id_image.php).
import { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { adminGuard, currentUser, csrfField, flash, takeFlash, verifyCsrf } from '../lib/session.js';
import {
  CATEGORIES,
  e,
  flashHtml,
  initial,
  layout,
  peso,
  photoStyle,
  timeAgo,
} from '../lib/html.js';
import { serveImage } from '../lib/images.js';
import { isMailConfigured } from '../lib/mail.js';
import { emailReset, issueReset } from '../lib/password-resets.js';

const admin = new Hono();
const RESET_NOTICE_COOKIE = 'cm_admin_reset';
const STUDENT_FILTERS = {
  all: 'All',
  approved: 'Approved',
  pending: 'Pending',
  rejected: 'Rejected',
  disabled: 'Disabled',
};

function logAction(db, adminId, action, userId = null, listingId = null) {
  return db
    .prepare(
      'INSERT INTO admin_actions (admin_id, action, target_user_id, target_listing_id) VALUES (?, ?, ?, ?)',
    )
    .bind(adminId, action, userId, listingId);
}

function viewUrl(view, statusFilter) {
  return `/admin?view=${view}${view === 'students' ? `&status=${encodeURIComponent(statusFilter)}` : ''}`;
}

admin.get('/admin/id-image/:id', async (c) => {
  const user = await currentUser(c);
  const guard = await adminGuard(c, user);
  if (guard) return guard;

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('No image.', 404);

  const row = await c.env.DB.prepare('SELECT student_id_path FROM users WHERE id = ?').bind(id).first();
  const filename = String(row?.student_id_path ?? '').split('/').pop();
  if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename)) return c.text('No image.', 404);

  return serveImage(c, `ids/${filename}`, { cacheControl: 'private, max-age=300' });
});

admin.post('/admin', async (c) => {
  const user = await currentUser(c);
  const guard = await adminGuard(c, user);
  if (guard) return guard;

  const body = await c.req.parseBody();
  if (!(await verifyCsrf(c, body.csrf))) {
    return c.text('Your session expired. Go back, refresh the page and try again.', 419);
  }

  const requestedView = String(body.view ?? 'queue');
  const view = ['dashboard', 'students'].includes(requestedView) ? requestedView : 'queue';
  const requestedStatus = String(body.status ?? 'all');
  const statusFilter = STUDENT_FILTERS[requestedStatus] ? requestedStatus : 'all';

  const id = Number.parseInt(String(body.id ?? ''), 10) || 0;
  const action = typeof body.action === 'string' ? body.action : '';
  const adminId = Number(user.id);

  if (action === 'approve' || action === 'reject') {
    const status = action === 'approve' ? 'approved' : 'rejected';
    const result = await c.env.DB.prepare(
      "UPDATE users SET status = ? WHERE id = ? AND role = 'student' AND status = 'pending'",
    )
      .bind(status, id)
      .run();
    if (Number(result.meta?.changes ?? 0) > 0) {
      await logAction(c.env.DB, adminId, `${action}_user`, id).run();
    }
  } else if (action === 'disable' || action === 'enable') {
    const flag = action === 'disable' ? 1 : 0;
    const result = await c.env.DB.prepare(
      "UPDATE users SET is_disabled = ? WHERE id = ? AND role = 'student' AND is_disabled = ?",
    )
      .bind(flag, id, flag === 1 ? 0 : 1)
      .run();
    if (Number(result.meta?.changes ?? 0) > 0) {
      await logAction(c.env.DB, adminId, `${action}_user`, id).run();
    }
  } else if (action === 'issue_password_reset') {
    const student = await c.env.DB.prepare(
      "SELECT id, full_name, student_no, email FROM users WHERE id = ? AND role = 'student' AND is_disabled = 0",
    )
      .bind(id)
      .first();

    if (!student) {
      flash(c, 'This student account cannot receive a reset link. Check that it is enabled.');
    } else {
      const reset = await issueReset(c, Number(student.id));
      await logAction(c.env.DB, adminId, 'reset_password', Number(student.id)).run();

      const mailed =
        student.email && isMailConfigured(c.env)
          ? await emailReset(c, { user: student, ...reset })
          : { sent: false, reason: student.email ? 'not-configured' : 'no-email' };

      const origin = new URL(c.req.url).origin;
      setCookie(
        c,
        RESET_NOTICE_COOKIE,
        JSON.stringify({
          name: student.full_name,
          student_no: student.student_no,
          email: student.email ?? '',
          url: reset.url,
          code: reset.code,
          minutes: reset.minutes,
          emailed: mailed.sent,
          reason: mailed.reason ?? '',
        }),
        { path: '/', httpOnly: true, sameSite: 'Lax', maxAge: 300, secure: origin.startsWith('https:') },
      );

      flash(
        c,
        mailed.sent
          ? `Reset link and code emailed to ${student.email}. You can also copy the link below.`
          : student.email
            ? `Could not email ${student.email}${
                mailed.reason === 'not-configured' ? ' (email delivery is not configured)' : ''
              }. Copy the link below and send it manually.`
            : 'This student has no email on file. Copy the link below and send it manually.',
        mailed.sent ? 'success' : 'error',
      );
    }
  } else if (action === 'set_student_email') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const student = await c.env.DB.prepare(
      "SELECT id, full_name FROM users WHERE id = ? AND role = 'student'",
    )
      .bind(id)
      .first();

    if (!student) {
      flash(c, 'That student account could not be found.');
    } else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 150) {
      flash(c, 'Enter a valid email address, for example student@uv.edu.ph.');
    } else {
      const clash = await c.env.DB.prepare(
        'SELECT id FROM users WHERE LOWER(email) = ? AND id <> ?',
      )
        .bind(email, id)
        .first();

      if (clash) {
        flash(c, 'That email address is already used by another account.');
      } else {
        await c.env.DB.prepare('UPDATE users SET email = ? WHERE id = ?').bind(email, id).run();
        flash(c, `Password recovery email for ${student.full_name} saved as ${email}.`, 'success');
      }
    }
  } else if (action === 'flag' || action === 'unflag') {
    const result = await c.env.DB.prepare(
      "UPDATE listings SET is_flagged = ? WHERE id = ? AND status <> 'removed'",
    )
      .bind(action === 'flag' ? 1 : 0, id)
      .run();
    if (Number(result.meta?.changes ?? 0) > 0) {
      await logAction(c.env.DB, adminId, `${action}_listing`, null, id).run();
    }
  } else if (action === 'remove') {
    const result = await c.env.DB.prepare(
      "UPDATE listings SET status = 'removed', is_flagged = 0 WHERE id = ? AND is_flagged = 1",
    )
      .bind(id)
      .run();
    if (Number(result.meta?.changes ?? 0) > 0) {
      await logAction(c.env.DB, adminId, 'remove_listing', null, id).run();
    }
  }

  return c.redirect(viewUrl(view, statusFilter));
});

admin.get('/admin', async (c) => {
  const user = await currentUser(c);
  const guard = await adminGuard(c, user);
  if (guard) return guard;

  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');

  const requestedView = c.req.query('view') ?? 'queue';
  const view = ['dashboard', 'students'].includes(requestedView) ? requestedView : 'queue';
  const requestedStatus = c.req.query('status') ?? 'all';
  const statusFilter = STUDENT_FILTERS[requestedStatus] ? requestedStatus : 'all';

  const { results: pending } = await c.env.DB.prepare(
    "SELECT id, full_name, student_no, program, student_id_path, created_at FROM users WHERE status = 'pending' AND role = 'student' ORDER BY created_at ASC",
  ).all();
  const pendingCount = pending.length;
  const csrf = await csrfField(c);

  let panel = '';
  let students = [];

  if (view === 'dashboard') {
    const activeListings = await c.env.DB.prepare(
      `SELECT COUNT(*) AS total FROM listings l JOIN users u ON u.id = l.seller_id
        WHERE l.status = 'available' AND u.is_disabled = 0`,
    ).first();
    const verified = await c.env.DB.prepare(
      "SELECT COUNT(*) AS total FROM users WHERE status = 'approved' AND role = 'student'",
    ).first();
    const { results: recent } = await c.env.DB.prepare(
      `SELECT l.id, l.title, l.price, l.status, l.is_flagged, l.image_path, u.full_name
         FROM listings l JOIN users u ON u.id = l.seller_id
        WHERE l.status <> 'removed' ORDER BY l.created_at DESC LIMIT 20`,
    ).all();

    panel = `    <section class="admin-panel dashboard-panel" aria-label="Admin dashboard">
      <div class="stats-grid">
        <a class="stat-card" href="/admin?view=dashboard#recent-listings">
          <strong>${Number(activeListings?.total ?? 0)}</strong><span>Active listings</span>
        </a>
        <a class="stat-card" href="/admin?view=students&amp;status=approved">
          <strong>${Number(verified?.total ?? 0)}</strong><span>Approved students</span>
        </a>
        <a class="stat-card" href="/admin?view=queue">
          <strong>${pendingCount}</strong><span>Pending reviews</span>
        </a>
        <a class="stat-card" href="/home#categories">
          <strong>${Object.keys(CATEGORIES).length}</strong><span>Categories</span>
        </a>
      </div>

      <h2 class="recent-heading" id="recent-listings" tabindex="-1">Recent listings</h2>
      <div class="admin-listings">
${recent.length === 0 ? '        <p class="queue-empty">No listings yet.</p>\n' : ''}${recent
      .map(
        (row) => `        <article class="admin-listing${row.is_flagged ? ' is-flagged' : ''}">
          <div class="admin-thumb"${photoStyle(row.image_path)} aria-hidden="true"></div>
          <div class="admin-listing-copy">
            <h3><a class="plain-link" href="/listing/${Number(row.id)}?from=admin">${e(row.title)}</a></h3>
            <p>${e(row.full_name)} · ${e(peso(row.price))}</p>
            <span class="listing-status">${e(row.status.charAt(0).toUpperCase() + row.status.slice(1))}</span>
          </div>
          <form class="listing-actions" method="post" action="/admin">
            ${csrf}
            <input type="hidden" name="id" value="${Number(row.id)}">
            <input type="hidden" name="view" value="dashboard">
            <button type="submit" class="flag-button" name="action" value="${row.is_flagged ? 'unflag' : 'flag'}">${row.is_flagged ? 'Flagged' : 'Flag'}</button>
${row.is_flagged
  ? `            <button type="submit" class="remove-button" name="action" value="remove" onclick="return confirm('Remove this post?')">Remove post</button>\n`
  : ''}          </form>
        </article>`,
      )
      .join('\n')}
      </div>
    </section>`;
  } else if (view === 'students') {
    const baseQuery =
      "SELECT id, full_name, student_no, program, email, status, is_disabled, created_at FROM users WHERE role = 'student'";
    const result =
      statusFilter === 'disabled'
        ? await c.env.DB.prepare(`${baseQuery} AND is_disabled = 1 ORDER BY created_at DESC`).all()
        : statusFilter === 'all'
          ? await c.env.DB.prepare(`${baseQuery} ORDER BY created_at DESC`).all()
          : await c.env.DB.prepare(`${baseQuery} AND status = ? ORDER BY created_at DESC`)
              .bind(statusFilter)
              .all();
    students = result.results;

    let notice = null;
    const rawNotice = getCookie(c, RESET_NOTICE_COOKIE);
    if (rawNotice) {
      deleteCookie(c, RESET_NOTICE_COOKIE, { path: '/' });
      try {
        notice = JSON.parse(rawNotice);
      } catch {
        notice = null;
      }
    }

    panel = `    <section class="admin-panel" aria-label="Student accounts">
      <nav class="student-filters" aria-label="Filter student accounts">
${Object.entries(STUDENT_FILTERS)
  .map(
    ([filter, label]) =>
      `        <a class="student-filter${statusFilter === filter ? ' active' : ''}" href="/admin?view=students&amp;status=${e(filter)}" aria-current="${statusFilter === filter ? 'page' : 'false'}">${e(label)}</a>`,
  )
  .join('\n')}
      </nav>
${notice?.url
  ? `      <section class="reset-link-notice" aria-labelledby="reset-link-title">
        <h2 id="reset-link-title">${notice.emailed ? 'Reset email sent' : 'Password reset link ready'}</h2>
        <p>For ${e(notice.name ?? 'the student')} (ID ${e(notice.student_no ?? '')}). ${
          notice.emailed
            ? `A 6-digit code and this link were emailed to ${e(notice.email)}.`
            : notice.email
              ? `It could not be emailed to ${e(notice.email)}, so copy it and send it manually.`
              : 'This student has no email on file, so copy it and send it manually.'
        } It expires in ${Number(notice.minutes ?? 30)} minutes and works once.</p>
        <div class="reset-link-copy-row">
          <input type="text" value="${e(notice.url)}" readonly aria-label="Single-use password reset link" autocomplete="off" spellcheck="false">
          <button type="button" class="copy-reset-link" data-copy="${e(notice.url)}" aria-live="polite">Copy link</button>
        </div>
${notice.code
  ? `        <p class="reset-link-code-row">Code for the student: <strong class="reset-link-code">${e(notice.code)}</strong>
          <button type="button" class="copy-reset-link" data-copy="${e(notice.code)}" aria-live="polite">Copy code</button></p>
`
  : ''}        <p class="reset-link-help">If automatic copying does not work, select the link above and copy it manually.</p>
      </section>
`
  : ''}${students.length === 0 ? '      <p class="queue-empty">No student accounts yet.</p>\n' : ''}${students
      .map(
        (student) => `      <article class="student-account-card">
        <header class="queue-person">
          <a class="student-profile-link" href="/profile/${Number(student.id)}" aria-label="View profile for ${e(student.full_name)}">
            <div class="person-avatar" aria-hidden="true">${e(initial(student.full_name))}</div>
            <div class="person-copy">
              <h2>${e(student.full_name)}</h2>
              <p>${e(student.program)}</p>
              <small>ID ${e(student.student_no)} · ${e(timeAgo(student.created_at))}${
                student.email ? ` · ${e(student.email)}` : ' · no email on file'
              }</small>
            </div>
          </a>
          <div class="account-labels">
            <span class="account-status status-${e(student.status)}">${e(student.status.charAt(0).toUpperCase() + student.status.slice(1))}</span>
${Number(student.is_disabled) === 1 ? '            <span class="disabled-label">Disabled</span>\n' : ''}          </div>
        </header>
        <form class="account-actions" method="post" action="/admin">
          ${csrf}
          <input type="hidden" name="id" value="${Number(student.id)}">
          <input type="hidden" name="view" value="students">
          <input type="hidden" name="status" value="${e(statusFilter)}">
${Number(student.is_disabled) === 0
  ? `          <button type="submit" class="reset-password-button" name="action" value="issue_password_reset" onclick="return confirm('Verify this student identity before creating a reset link. Any previous reset link will stop working.')">Create reset link</button>\n`
  : '          <p class="reset-disabled-note">Enable the account before creating a reset link.</p>\n'}${Number(student.is_disabled) === 1
  ? '          <button type="submit" class="enable-button" name="action" value="enable">Enable account</button>'
  : '          <button type="submit" class="disable-button" name="action" value="disable" onclick="return confirm(\'Disable this student account?\')">Disable account</button>'}
        </form>
        <form class="account-email" method="post" action="/admin">
          ${csrf}
          <input type="hidden" name="id" value="${Number(student.id)}">
          <input type="hidden" name="view" value="students">
          <input type="hidden" name="status" value="${e(statusFilter)}">
          <label>Password recovery email
            <input type="email" name="email" value="${e(student.email ?? '')}" placeholder="student@uv.edu.ph" autocomplete="off" spellcheck="false" />
          </label>
          <button type="submit" class="save-email-button" name="action" value="set_student_email">Save email</button>
        </form>
      </article>`,
      )
      .join('\n')}
    </section>`;
  } else {
    const idAvailability = await Promise.all(
      pending.map(async (person) => {
        const filename = String(person.student_id_path ?? '').split('/').pop();
        if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename)) return false;
        const object = await c.env.FILES.head(`ids/${filename}`);
        return Boolean(object);
      }),
    );

    panel = `    <section class="admin-panel" aria-label="Verification queue">
${pending.length === 0 ? '      <p class="queue-empty">All caught up. No pending verifications.</p>\n' : ''}${pending
      .map(
        (person, index) => `      <article class="queue-card">
        <header class="queue-person">
          <div class="person-avatar">${e(initial(person.full_name))}</div>
          <div class="person-copy">
            <h2>${e(person.full_name)}</h2>
            <p>${e(person.program)}</p>
            <small>ID ${e(person.student_no)} · ${e(timeAgo(person.created_at))}</small>
          </div>
          <span class="pending-label">Pending</span>
        </header>
        <div class="id-preview">
${idAvailability[index]
  ? `          <img src="/admin/id-image/${Number(person.id)}" alt="Student ID of ${e(person.full_name)}" loading="lazy" />`
  : '          No ID photo'}
        </div>
        <form class="review-actions" method="post" action="/admin">
          ${csrf}
          <input type="hidden" name="id" value="${Number(person.id)}">
          <input type="hidden" name="view" value="queue">
          <button class="reject-button" type="submit" name="action" value="reject">Reject</button>
          <button class="approve-button" type="submit" name="action" value="approve">Approve</button>
        </form>
      </article>`,
      )
      .join('\n')}
    </section>`;
  }

  const titles = { queue: 'Verification queue', dashboard: 'Dashboard', students: 'Student accounts' };

  return c.html(
    layout({
      title: 'Admin panel',
      bodyPage: 'admin',
      pageCss: ['admin'],
      content: `  <main class="admin-shell">
    <header class="admin-header">
      <div>
        <p class="admin-eyebrow">Admin panel</p>
        <h1>${e(titles[view])}</h1>
      </div>
      <button class="header-action" type="button" data-route="${view === 'queue' ? '/admin?view=dashboard' : '/admin?view=queue'}">
        ${view === 'queue' ? `${pendingCount} pending` : `Review queue · ${pendingCount}`}
      </button>
    </header>

    ${flashHtml(takeFlash(c))}

${panel}

    <nav class="admin-nav" aria-label="Admin navigation">
      <button class="admin-tab${view === 'queue' ? ' active' : ''}" type="button" data-route="/admin?view=queue" aria-current="${view === 'queue' ? 'page' : 'false'}">
        <span class="tab-icon" aria-hidden="true">◷</span><span>Queue</span>
      </button>
      <button class="admin-tab${view === 'dashboard' ? ' active' : ''}" type="button" data-route="/admin?view=dashboard" aria-current="${view === 'dashboard' ? 'page' : 'false'}">
        <span class="tab-icon" aria-hidden="true">▥</span><span>Dashboard</span>
      </button>
      <button class="admin-tab${view === 'students' ? ' active' : ''}" type="button" data-route="/admin?view=students" aria-current="${view === 'students' ? 'page' : 'false'}">
        <span class="tab-icon" aria-hidden="true">♙</span><span>Students</span>
      </button>
      <button class="admin-tab student-view-tab" type="button" data-route="/home" aria-label="Open student dashboard">
        <span class="tab-icon" aria-hidden="true">⌂</span><span>Student view</span>
      </button>
      <form method="post" action="/logout" class="contents-form">
        ${csrf}
        <button class="admin-tab" type="submit"><span class="tab-icon" aria-hidden="true">↪</span><span>Sign out</span></button>
      </form>
    </nav>
  </main>`,
    }),
  );
});

export default admin;
