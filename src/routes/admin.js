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
import { deleteImages, serveImage } from '../lib/images.js';
import { deleteListingPhotos, listingPhotoKeys } from '../lib/listing-photos.js';
import { isMailConfigured } from '../lib/mail.js';
import { isAutoApproveOn, setAutoApprove } from '../lib/settings.js';
import { emailReset, issueReset } from '../lib/password-resets.js';
import { count, db, row, rows } from '../lib/supabase.js';
import { UNIVERSITY_EMAIL_HINT, isUniversityEmail } from '../lib/university-email.js';

const admin = new Hono();
const RESET_NOTICE_COOKIE = 'cm_admin_reset';
const STUDENT_FILTERS = {
  all: 'All',
  approved: 'Approved',
  pending: 'Pending',
  rejected: 'Rejected',
  disabled: 'Disabled',
};

function mailFailureNote(mailed) {
  const reason = String(mailed?.reason ?? '');
  if (reason === 'not-configured') return ' (email delivery is not configured)';
  if (reason.startsWith('provider-')) {
    return ` (the mail provider rejected it with status ${reason.slice('provider-'.length)})`;
  }
  if (reason === 'network') return ' (the mail provider could not be reached)';
  return '';
}

async function logAction(env, adminId, action, userId = null, listingId = null) {
  await rows(
    db(env).from('admin_actions').insert({
      admin_id: adminId,
      action,
      target_user_id: userId,
      target_listing_id: listingId,
    }).select('id'),
    'log admin action',
  );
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

  const owner = await row(
    db(c.env).from('users').select('student_id_path').eq('id', id).limit(1),
    'load student ID path',
  );
  const filename = String(owner?.student_id_path ?? '').split('/').pop();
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

  if (action === 'approve') {
    const result = await rows(
      db(c.env)
        .from('users')
        .update({ status: 'approved' })
        .eq('id', id)
        .eq('role', 'student')
        .in('status', ['pending', 'rejected'])
        .select('id'),
      'approve student',
    );
    if (result.length > 0) await logAction(c.env, adminId, 'approve_user', id);
  } else if (action === 'reject') {
    const result = await rows(
      db(c.env)
        .from('users')
        .update({ status: 'rejected' })
        .eq('id', id)
        .eq('role', 'student')
        .eq('status', 'pending')
        .select('id'),
      'reject student',
    );
    if (result.length > 0) await logAction(c.env, adminId, 'reject_user', id);
  } else if (action === 'delete_user') {
    const target = await row(
      db(c.env).from('users').select('student_id_path,profile_image_path').eq('id', id).eq('role', 'student').limit(1),
      'load student for delete',
    );
    const ownKeys = [];
    for (const value of [target?.student_id_path, target?.profile_image_path]) {
      if (value) {
        const filename = String(value).split('/').pop();
        const prefix = String(value).startsWith('profiles/') ? 'profiles' : 'ids';
        if (/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename)) ownKeys.push(`${prefix}/${filename}`);
      }
    }
    const listings = await rows(
      db(c.env).from('listings').select('id,image_path').eq('seller_id', id),
      'load student listings for delete',
    );
    const photoKeys = [];
    for (const listing of listings) {
      photoKeys.push(...(await listingPhotoKeys(c, listing.id, listing.image_path)));
    }
    await deleteImages(c.env, [...ownKeys, ...photoKeys]);
    await db(c.env).from('users').delete().eq('id', id).eq('role', 'student');
    flash(c, 'Student account deleted.', 'success');
  } else if (action === 'disable' || action === 'enable') {
    if (result.length > 0) {
      await logAction(c.env, adminId, `${action}_user`, id);
    }
  } else if (action === 'disable' || action === 'enable') {
    const flag = action === 'disable';
    const result = await rows(
      db(c.env)
        .from('users')
        .update({ is_disabled: flag })
        .eq('id', id)
        .eq('role', 'student')
        .eq('is_disabled', !flag)
        .select('id'),
      'change account status',
    );
    if (result.length > 0) {
      await logAction(c.env, adminId, `${action}_user`, id);
    }
  } else if (action === 'issue_password_reset') {
    const student = await row(
      db(c.env)
        .from('users')
        .select('id,full_name,student_no,email')
        .eq('id', id)
        .eq('role', 'student')
        .eq('is_disabled', false)
        .limit(1),
      'load student for reset',
    );

    if (!student) {
      flash(c, 'This student account cannot receive a reset link. Check that it is enabled.');
    } else {
      const reset = await issueReset(c, Number(student.id));
      await logAction(c.env, adminId, 'reset_password', Number(student.id));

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
            ? `Could not email ${student.email}${mailFailureNote(mailed)}. Copy the link below and send it manually.`
            : 'This student has no email on file. Copy the link below and send it manually.',
        mailed.sent ? 'success' : 'error',
      );
    }
  } else if (action === 'set_student_email') {
    const email = String(body.email ?? '').trim().toLowerCase();
    const student = await row(
      db(c.env)
        .from('users')
        .select('id,full_name')
        .eq('id', id)
        .eq('role', 'student')
        .limit(1),
      'load student for email',
    );

    if (!student) {
      flash(c, 'That student account could not be found.');
    } else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 150) {
      flash(c, 'Enter a valid email address, for example student@uv.edu.ph.');
    } else if (!isUniversityEmail(email)) {
      flash(c, UNIVERSITY_EMAIL_HINT);
    } else {
      const clash = await row(
        db(c.env).from('users').select('id').eq('email', email).neq('id', id).limit(1),
        'check recovery email',
      );

      if (clash) {
        flash(c, 'That email address is already used by another account.');
      } else {
        await rows(
          db(c.env).from('users').update({ email }).eq('id', id).select('id'),
          'save student email',
        );
        flash(c, `Password recovery email for ${student.full_name} saved as ${email}.`, 'success');
      }
    }
  } else if (action === 'toggle_auto_approve') {
    const next = !(await isAutoApproveOn(c.env));
    try {
      await setAutoApprove(c.env, next, adminId);
      flash(
        c,
        next
          ? 'Automatic approval is on. New signups can post right away.'
          : 'Automatic approval is off. New signups wait in the verification queue.',
        'success',
      );
    } catch (error) {
      console.error('Unable to toggle automatic approval.', error);
      flash(c, 'Could not save the setting. Has the site_settings migration been run?');
    }
  } else if (action === 'flag' || action === 'unflag') {
    const result = await rows(
      db(c.env)
        .from('listings')
        .update({ is_flagged: action === 'flag' })
        .eq('id', id)
        .neq('status', 'removed')
        .select('id'),
      'flag listing',
    );
    if (result.length > 0) {
      await logAction(c.env, adminId, `${action}_listing`, null, id);
    }
  } else if (action === 'remove') {
    // Read the photo path first: the update below clears it.
    const target = await row(
      db(c.env)
        .from('listings')
        .select('id,image_path')
        .eq('id', id)
        .eq('is_flagged', true)
        .neq('status', 'removed')
        .limit(1),
      'load listing for removal',
    );

    if (target) {
      const result = await rows(
        db(c.env)
          .from('listings')
          .update({ status: 'removed', is_flagged: false, image_path: null })
          .eq('id', id)
          .eq('is_flagged', true)
          .select('id'),
        'remove listing',
      );

      if (result.length > 0) {
        // The row stays for the audit trail, so its photos are the only thing
        // left to clean out: the objects and the rows that pointed at them.
        await deleteListingPhotos(c, await listingPhotoKeys(c, id, target.image_path));
        await rows(
          db(c.env).from('listing_extra_images').delete().eq('listing_id', id).select('id'),
          'clear removed listing photos',
        );
        await logAction(c.env, adminId, 'remove_listing', null, id);
      }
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

  const pending = await rows(
    db(c.env)
      .from('users')
      .select('id,full_name,student_no,program,student_id_path,created_at')
      .eq('status', 'pending')
      .eq('role', 'student')
      .order('created_at', { ascending: true }),
    'load verification queue',
  );
  const pendingCount = pending.length;
  const csrf = await csrfField(c);

  let panel = '';
  let students = [];

  if (view === 'dashboard') {
    const activeListings = await count(
      db(c.env)
        .from('listings')
        .select('id,users!inner(is_disabled)', { count: 'exact', head: true })
        .eq('status', 'available')
        .eq('users.is_disabled', false),
      'count active listings',
    );
    const verified = await count(
      db(c.env)
        .from('users')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'approved')
        .eq('role', 'student'),
      'count approved students',
    );

    const autoApprove = await isAutoApproveOn(c.env);
    const recentRows = await rows(
      db(c.env)
        .from('listings')
        .select('id,title,price,status,is_flagged,image_path,created_at,seller_id')
        .neq('status', 'removed')
        .order('created_at', { ascending: false })
        .limit(20),
      'load recent listings',
    );
    const sellerNames = new Map();
    const sellerIds = [...new Set(recentRows.map((listing) => Number(listing.seller_id)))];
    if (sellerIds.length) {
      const sellerRows = await rows(
        db(c.env).from('users').select('id,full_name').in('id', sellerIds),
        'load listing sellers',
      );
      for (const seller of sellerRows) sellerNames.set(Number(seller.id), seller.full_name);
    }
    const recent = recentRows.map((listing) => ({
      ...listing,
      full_name: sellerNames.get(Number(listing.seller_id)) ?? '',
    }));

    panel = `    <section class="admin-panel dashboard-panel" aria-label="Admin dashboard">
      <div class="stats-grid">
        <a class="stat-card" href="/admin?view=dashboard#recent-listings">
          <strong>${activeListings}</strong><span>Active listings</span>
        </a>
        <a class="stat-card" href="/admin?view=students&amp;status=approved">
          <strong>${verified}</strong><span>Approved students</span>
        </a>
        <a class="stat-card" href="/admin?view=queue">
          <strong>${pendingCount}</strong><span>Pending reviews</span>
        </a>
        <a class="stat-card" href="/home#categories">
          <strong>${Object.keys(CATEGORIES).length}</strong><span>Categories</span>
        </a>
      </div>

      <section class="auto-approve-card" aria-label="Automatic approval for new signups">
        <div>
          <h2>New signups</h2>
          <p>${autoApprove
            ? 'Automatic approval is <strong>on</strong>. New students can post the moment they register.'
            : 'Automatic approval is <strong>off</strong>. New students wait in the verification queue.'}</p>
        </div>
        <form method="post" action="/admin">
          ${csrf}
          <input type="hidden" name="view" value="dashboard">
          <button type="submit" class="auto-approve-button${autoApprove ? ' is-on' : ''}" name="action" value="toggle_auto_approve">Turn ${autoApprove ? 'off' : 'on'}</button>
        </form>
      </section>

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
    let studentQuery = db(c.env)
      .from('users')
      .select('id,full_name,student_no,program,email,status,is_disabled,created_at')
      .eq('role', 'student');

    if (statusFilter === 'disabled') {
      studentQuery = studentQuery.eq('is_disabled', true);
    } else if (statusFilter !== 'all') {
      studentQuery = studentQuery.eq('status', statusFilter);
    }

    students = await rows(
      studentQuery.order('created_at', { ascending: false }),
      'load student accounts',
    );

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
        <h2 id="reset-link-title">${notice.emailed ? 'Reset email sent' : 'Password reset link ready'}${
          notice.name ? ` for ${e(notice.name)}` : ''
        }</h2>
        <p>Student ID ${e(notice.student_no ?? 'not recorded')}. ${
          notice.emailed
            ? `A 6-digit code and this link were emailed to ${e(notice.email)}.`
            : notice.email
              ? `It could not be emailed to ${e(notice.email)}, so copy it and send it manually.`
              : 'This student has no email on file, so copy it and send it manually.'
        } It expires in ${Number(notice.minutes ?? 15)} minutes and works once.</p>
        <div class="reset-link-copy-row">
          <input type="text" value="${e(notice.url)}" readonly aria-label="Single-use password reset link for ${e(notice.name ?? 'the student')}" autocomplete="off" spellcheck="false">
          <button type="button" class="copy-reset-link" data-copy="${e(notice.url)}" aria-live="polite">Copy link</button>
        </div>
${notice.code
  ? `        <p class="reset-link-code-row">Code for the student: <strong class="reset-link-code">${e(notice.code)}</strong>
          <button type="button" class="copy-reset-link" data-copy="${e(notice.code)}" aria-live="polite">Copy code</button></p>
`
  : ''}        <p class="reset-link-help">If automatic copying does not work, select the link above and copy it manually.</p>
        <div class="reset-link-actions">
          <button type="button" class="reset-link-done" data-dismiss-reset-link>Done</button>
        </div>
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
${student.is_disabled ? '            <span class="disabled-label">Disabled</span>\n' : ''}          </div>
        </header>
        <form class="account-actions" method="post" action="/admin">
          ${csrf}
          <input type="hidden" name="id" value="${Number(student.id)}">
          <input type="hidden" name="view" value="students">
          <input type="hidden" name="status" value="${e(statusFilter)}">
${!student.is_disabled
  ? `          <button type="submit" class="reset-password-button" name="action" value="issue_password_reset" onclick="return confirm('Verify this student identity before creating a reset link. Any previous reset link will stop working.')">Create reset link</button>\n`
  : '          <p class="reset-disabled-note">Enable the account before creating a reset link.</p>\n'}${student.is_disabled
  ? '          <button type="submit" class="enable-button" name="action" value="enable">Enable account</button>'
  : '          <button type="submit" class="disable-button" name="action" value="disable" onclick="return confirm(\'Disable this student account?\')">Disable account</button>'}
${student.status === 'rejected'
  ? `          <button type="submit" class="approve-button" name="action" value="approve" onclick="return confirm('Approve this student account?')">Approve account</button>
          <button type="submit" class="remove-button" name="action" value="delete_user" onclick="return confirm('Delete this student account permanently? This also removes their listings.')">Delete account</button>`
  : ''}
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
