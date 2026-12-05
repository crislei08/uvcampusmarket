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
import { count, db, row, rows, rowsAndCount } from '../lib/supabase.js';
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

const QUEUE_SORTS = {
  oldest: 'Oldest first',
  newest: 'Newest first',
  name: 'Name (A-Z)',
  program: 'Program (A-Z)',
};
const DASHBOARD_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  'price-high': 'Price (high to low)',
  'price-low': 'Price (low to high)',
  title: 'Title (A-Z)',
};
const STUDENT_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  name: 'Name (A-Z)',
  program: 'Program (A-Z)',
  'student-no': 'Student ID (A-Z)',
};
const ACTIVITY_SORTS = {
  newest: 'Newest first',
  oldest: 'Oldest first',
};
const SORTS_BY_VIEW = { queue: QUEUE_SORTS, dashboard: DASHBOARD_SORTS, students: STUDENT_SORTS, activity: ACTIVITY_SORTS };

// The audit log is read-only, so it only needs readable names for its actions.
const ACTIVITY_ACTIONS = {
  approve_user: 'Approved account',
  reject_user: 'Rejected account',
  disable_user: 'Disabled account',
  enable_user: 'Enabled account',
  delete_user: 'Deleted account',
  reset_password: 'Created a reset link for',
  flag_listing: 'Flagged listing',
  unflag_listing: 'Unflagged listing',
  remove_listing: 'Removed listing',
};

// The queue and student lists page 20 accounts at a time; the database returns
// one slice instead of every account, and the totals come back with it.
const LIST_PAGE_SIZE = 20;
const LIST_MAX_PAGE = 200;
// How many seller ids one search word may expand to in the dashboard query. The
// filter goes in a URL, and a name that matches hundreds of accounts is already
// too broad to narrow the list usefully.
const SELLER_MATCH_LIMIT = 300;

// Sort keys mapped to the columns each list orders by, so sorting happens in
// Postgres rather than on a full in-memory list.
const LIST_ORDERS = {
  dashboard: {
    newest: [['created_at', false], ['id', false]],
    oldest: [['created_at', true], ['id', true]],
    title: [['title', true], ['id', true]],
    'price-high': [['price', false], ['id', false]],
    'price-low': [['price', true], ['id', true]],
  },
  queue: {
    oldest: [['created_at', true], ['id', true]],
    newest: [['created_at', false], ['id', false]],
    name: [['full_name', true], ['id', true]],
    program: [['program', true], ['full_name', true], ['id', true]],
  },
  students: {
    newest: [['created_at', false], ['id', false]],
    oldest: [['created_at', true], ['id', true]],
    name: [['full_name', true], ['id', true]],
    program: [['program', true], ['full_name', true], ['id', true]],
    'student-no': [['student_no', true], ['full_name', true], ['id', true]],
  },
  activity: {
    newest: [['created_at', false], ['id', false]],
    oldest: [['created_at', true], ['id', true]],
  },
};

function listPage(raw) {
  const page = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isInteger(page) || page < 1) return 1;
  return Math.min(page, LIST_MAX_PAGE);
}

function listRange(page) {
  return { from: (page - 1) * LIST_PAGE_SIZE, to: page * LIST_PAGE_SIZE - 1 };
}

/**
 * The list search: every word must appear in one of the columns. Each word
 * becomes its own `or(...)` filter, which PostgREST ANDs with the other filters
 * on the query, so "maria 2021" needs both words without any nested logic.
 *
 * PostgREST reads `,` `(` `)` `"` as syntax and `%`/`_` as wildcards, so each
 * word is reduced to letters, digits and a little punctuation first.
 */
/** The search's words, reduced to characters PostgREST reads as plain text. */
function searchWords(query) {
  return normalizeSearch(query)
    .toLowerCase()
    .split(' ')
    .map((term) => term.replace(/[^\p{L}\p{N}.'-]/gu, ''))
    .filter(Boolean);
}

function searchFilters(columns, query) {
  return searchWords(query).map((term) =>
    columns.map((column) => `${column}.ilike.%${term}%`).join(','),
  );
}

/** Applies one ANDed `or(...)` filter per search word. */
function applySearch(builder, columns, query) {
  return searchFilters(columns, query).reduce(
    (current, filter) => current.or(filter),
    builder,
  );
}

function applyOrder(query, orders) {
  return orders.reduce(
    (builder, [column, ascending]) => builder.order(column, { ascending }),
    query,
  );
}

/** Ids of the student accounts whose name contains one search word. */
async function sellerIdsMatching(env, term) {
  const found = await rows(
    db(env)
      .from('users')
      .select('id')
      .eq('role', 'student')
      .ilike('full_name', `%${term}%`)
      .limit(SELLER_MATCH_LIMIT),
    'search listing sellers',
  );
  return found.map((seller) => Number(seller.id));
}

/**
 * The dashboard's listing list, filtered and counted in PostgREST.
 *
 * A word matches a listing when it appears in the title, in the status or in the
 * seller's name. The seller's name lives in another table, so each word is first
 * resolved to the ids of the sellers it names and the listing query gets that id
 * list as another alternative. One `or(...)` per word is ANDed by PostgREST, so
 * every word still has to match, and the sort and page happen in SQL too.
 *
 * Resolving the seller ids means this function has to be async, and a PostgREST
 * builder is itself thenable: awaiting it would run the query. The builder is
 * therefore handed back inside a plain object.
 */
async function dashboardListings(env, query) {
  let listings = db(env)
    .from('listings')
    .select('id,title,price,status,is_flagged,image_path,created_at,seller_id', { count: 'exact' })
    .neq('status', 'removed');

  for (const term of searchWords(query)) {
    const sellerIds = await sellerIdsMatching(env, term);
    const alternatives = [`title.ilike.%${term}%`, `status.ilike.%${term}%`];
    if (sellerIds.length) alternatives.push(`seller_id.in.(${sellerIds.join(',')})`);
    listings = listings.or(alternatives.join(','));
  }

  return { builder: listings };
}

function normalizeSearch(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function normalizeSort(raw, options) {
  const key = String(raw ?? '');
  return Object.prototype.hasOwnProperty.call(options, key) ? key : Object.keys(options)[0];
}

// Empty form inputs that keep the current search, sort and page after an action.
function keepFields(query, sort, indent, page = 1) {
  const pad = ' '.repeat(indent);
  const pageField = page > 1 ? `${pad}<input type="hidden" name="page" value="${Number(page)}">\n` : '';
  return `${pad}<input type="hidden" name="q" value="${e(query)}">\n${pad}<input type="hidden" name="sort" value="${e(sort)}">\n${pageField}`;
}

function mailFailureNote(mailed) {
  const reason = String(mailed?.reason ?? '');
  if (reason === 'not-configured') return ' (email delivery is not configured)';
  if (reason.startsWith('provider-')) {
    return ` (the mail provider rejected it with status ${reason.slice('provider-'.length)})`;
  }
  if (reason === 'network') return ' (the mail provider could not be reached)';
  return '';
}

async function logAction(env, adminId, action, userId = null, listingId = null, label = null) {
  const entry = {
    admin_id: adminId,
    action,
    target_user_id: userId,
    target_listing_id: listingId,
  };
  // target_user_id has no foreign key, so a deletion would leave only a dangling
  // id: keep a readable snapshot of who the row was about. Sent only when there
  // is one, so the panel keeps working before migrations 006/007 are applied.
  if (label) entry.target_label = label;

  try {
    await rows(db(env).from('admin_actions').insert(entry).select('id'), 'log admin action');
  } catch (error) {
    // The action itself already happened; a schema mismatch or a rejected value
    // in the audit table must not turn it into a 500 page.
    console.error(`Could not record ${action} in admin_actions:`, error);
  }
}

function adminUrl({ view, status = 'all', q = '', sort = '', page = 1 }) {
  const params = new URLSearchParams({ view });
  if (view === 'students') params.set('status', status);
  if (q) params.set('q', q);
  if (sort) params.set('sort', sort);
  if (page > 1) params.set('page', String(page));
  return `/admin?${params.toString()}`;
}

/** Pager for a paged list: counts first, then Previous/Next links. */
function adminPager({ view, status, q, sort, page, total }) {
  const pages = Math.max(1, Math.ceil(total / LIST_PAGE_SIZE));
  if (pages <= 1) return '';
  const first = (page - 1) * LIST_PAGE_SIZE + 1;
  const last = Math.min(page * LIST_PAGE_SIZE, total);
  const step = (target, label, rel, disabled) =>
    disabled
      ? `          <span class="admin-page-link is-disabled">${label}</span>`
      : `          <a class="admin-page-link" href="${e(adminUrl({ view, status, q, sort, page: target }))}" rel="${rel}">${label}</a>`;
  return `      <nav class="admin-pager" aria-label="Pages of results">
        <p class="admin-pager-count">Showing ${first}–${last} of ${total}</p>
        <div class="admin-pager-links">
${step(page - 1, 'Previous', 'prev', page <= 1)}
          <span class="admin-pager-page">Page ${page} of ${pages}</span>
${step(page + 1, 'Next', 'next', page >= pages)}
        </div>
      </nav>`;
}

function adminToolbar({ view, status, q, sort, options, placeholder }) {
  const statusField =
    view === 'students' ? `\n        <input type="hidden" name="status" value="${e(status)}">` : '';
  const optionMarkup = Object.entries(options)
    .map(
      ([value, label]) =>
        `            <option value="${e(value)}"${value === sort ? ' selected' : ''}>${e(label)}</option>`,
    )
    .join('\n');
  const clearLink = q
    ? `\n        <a class="admin-toolbar-clear" href="${e(adminUrl({ view, status, sort }))}">Clear search</a>`
    : '';
  return `      <form class="admin-toolbar" method="get" action="/admin" role="search" data-admin-search>
        <input type="hidden" name="view" value="${e(view)}">${statusField}
        <label class="admin-search">
          <span class="admin-toolbar-label">Search</span>
          <input type="search" name="q" value="${e(q)}" placeholder="${e(placeholder)}" autocomplete="off" spellcheck="false">
        </label>
        <label class="admin-sort">
          <span class="admin-toolbar-label">Sort</span>
          <select name="sort">
${optionMarkup}
          </select>
        </label>
        <button class="admin-toolbar-submit" type="submit">Search</button>${clearLink}
      </form>`;
}

function resultsNote(shown, total, q, noun) {
  if (!q) return '';
  return `      <p class="admin-result-count">Showing ${shown} of ${total} ${e(noun)} for “${e(q)}”.</p>`;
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
  const view = ['dashboard', 'students', 'activity'].includes(requestedView) ? requestedView : 'queue';
  const requestedStatus = String(body.status ?? 'all');
  const statusFilter = STUDENT_FILTERS[requestedStatus] ? requestedStatus : 'all';

  const id = Number.parseInt(String(body.id ?? ''), 10) || 0;
  const action = typeof body.action === 'string' ? body.action : '';
  const adminId = Number(user.id);
  const searchText = normalizeSearch(body.q);
  const sortKey = normalizeSort(body.sort, SORTS_BY_VIEW[view]);
  // Actions keep the page the admin was looking at, so approving one student
  // does not send them back to the top of a long list.
  const page = listPage(body.page);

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
      db(c.env)
        .from('users')
        .select('id,full_name,student_no,student_id_path,profile_image_path')
        .eq('id', id)
        .eq('role', 'student')
        .limit(1),
      'load student for delete',
    );
    if (!target) {
      flash(c, 'That student account could not be found. Refresh the page and try again.');
      return c.redirect(adminUrl({ view, status: statusFilter, q: searchText, sort: sortKey, page }));
    }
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
    const removed = await rows(
      db(c.env).from('users').delete().eq('id', id).eq('role', 'student').select('id'),
      'delete student account',
    );
    if (removed.length > 0) {
      const label = `${target.full_name}${target.student_no ? ` (${target.student_no})` : ''}`;
      await logAction(c.env, adminId, 'delete_user', id, null, label);
    }
    flash(
      c,
      removed.length > 0
        ? 'Student account deleted.'
        : 'That student account could not be deleted. It may already be gone.',
      removed.length > 0 ? 'success' : 'error',
    );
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
      flash(c, `Could not save the setting. ${error?.message || 'Has the site_settings migration been run?'}`);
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

  return c.redirect(adminUrl({ view, status: statusFilter, q: searchText, sort: sortKey, page }));
});

admin.get('/admin', async (c) => {
  const user = await currentUser(c);
  const guard = await adminGuard(c, user);
  if (guard) return guard;

  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');

  const requestedView = c.req.query('view') ?? 'queue';
  const view = ['dashboard', 'students', 'activity'].includes(requestedView) ? requestedView : 'queue';
  const requestedStatus = c.req.query('status') ?? 'all';
  const statusFilter = STUDENT_FILTERS[requestedStatus] ? requestedStatus : 'all';
  const searchQuery = normalizeSearch(c.req.query('q'));
  const sortParam = c.req.query('sort');
  const queueSort = normalizeSort(sortParam, QUEUE_SORTS);
  const dashboardSort = normalizeSort(sortParam, DASHBOARD_SORTS);
  const studentSort = normalizeSort(sortParam, STUDENT_SORTS);
  const activitySort = normalizeSort(sortParam, ACTIVITY_SORTS);
  const page = listPage(c.req.query('page'));

  // The header and the dashboard counter need the total number pending; the
  // queue rows themselves are only fetched when the queue view is open.
  const pendingCount = await count(
    db(c.env)
      .from('users')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'pending')
      .eq('role', 'student'),
    'count pending verifications',
  );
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
    // Only one page of listings travels to the Worker; the search, the sort and
    // the total come back from PostgREST with it.
    const { from, to } = listRange(page);
    const { builder: recentQuery } = await dashboardListings(c.env, searchQuery);
    const { rows: recentRows, total: listingTotal } = await rowsAndCount(
      applyOrder(recentQuery, LIST_ORDERS.dashboard[dashboardSort]).range(from, to),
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
    for (const listing of recentRows) {
      listing.full_name = sellerNames.get(Number(listing.seller_id)) ?? '';
    }
    // Where the dashboard's profile links send the admin back to.
    const dashboardBack = adminUrl({
      view: 'dashboard',
      q: searchQuery,
      sort: dashboardSort,
      page,
    });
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
${adminToolbar({ view: 'dashboard', status: statusFilter, q: searchQuery, sort: dashboardSort, options: DASHBOARD_SORTS, placeholder: 'Search title or seller' })}
      <div id="admin-results" aria-live="polite">
${resultsNote(recentRows.length, listingTotal, searchQuery, 'listings')}
      <div class="admin-listings">
${recentRows.length === 0 ? `        <p class="queue-empty">${searchQuery ? 'No listings match your search.' : 'No listings yet.'}</p>\n` : ''}${recentRows
      .map(
        (row) => `        <article class="admin-listing${row.is_flagged ? ' is-flagged' : ''}">
          <div class="admin-thumb"${photoStyle(row.image_path)} aria-hidden="true"></div>
          <div class="admin-listing-copy">
            <h3><a class="plain-link" href="/listing/${Number(row.id)}?from=admin">${e(row.title)}</a></h3>
            <p><a class="plain-link" href="/profile/${Number(row.seller_id)}?back=${e(encodeURIComponent(dashboardBack))}">${e(row.full_name)}</a> · ${e(peso(row.price))}</p>
            <span class="listing-status">${e(row.status.charAt(0).toUpperCase() + row.status.slice(1))}</span>
          </div>
          <form class="listing-actions" method="post" action="/admin">
            ${csrf}
            <input type="hidden" name="id" value="${Number(row.id)}">
            <input type="hidden" name="view" value="dashboard">
${keepFields(searchQuery, dashboardSort, 12, page)}            <button type="submit" class="flag-button" name="action" value="${row.is_flagged ? 'unflag' : 'flag'}">${row.is_flagged ? 'Flagged' : 'Flag'}</button>
${row.is_flagged
  ? `            <button type="submit" class="remove-button" name="action" value="remove" data-confirm=\"Remove this post?\">Remove post</button>\n`
  : ''}          </form>
        </article>`,
      )
      .join('\n')}
      </div>
${adminPager({ view: 'dashboard', status: statusFilter, q: searchQuery, sort: dashboardSort, page, total: listingTotal })}
      </div>
    </section>`;
  } else if (view === 'activity') {
    const { from, to } = listRange(page);
    let activityQuery = db(c.env)
      .from('admin_actions')
      .select('id,admin_id,action,target_user_id,target_listing_id,target_label,created_at', {
        count: 'exact',
      });
    activityQuery = applySearch(activityQuery, ['action', 'target_label'], searchQuery);
    const { rows: activityRows, total: activityTotal } = await rowsAndCount(
      applyOrder(activityQuery, LIST_ORDERS.activity[activitySort]).range(from, to),
      'load admin activity',
    );

    // One query each for the admins, the accounts the actions were about and the
    // listings they were about, instead of one lookup per row.
    const people = new Map();
    const userIds = [
      ...new Set(
        activityRows
          .flatMap((entry) => [Number(entry.admin_id), Number(entry.target_user_id)])
          .filter((id) => Number.isInteger(id) && id > 0),
      ),
    ];
    if (userIds.length) {
      const found = await rows(
        db(c.env).from('users').select('id,full_name,student_no').in('id', userIds),
        'load activity accounts',
      );
      for (const person of found) people.set(Number(person.id), person);
    }

    const listingTitles = new Map();
    const listingIds = [
      ...new Set(activityRows.map((entry) => Number(entry.target_listing_id)).filter(Boolean)),
    ];
    if (listingIds.length) {
      const found = await rows(
        db(c.env).from('listings').select('id,title').in('id', listingIds),
        'load activity listings',
      );
      for (const listing of found) listingTitles.set(Number(listing.id), listing.title);
    }

    const describeTarget = (entry) => {
      if (entry.target_listing_id) {
        return listingTitles.get(Number(entry.target_listing_id)) ?? `listing #${entry.target_listing_id}`;
      }
      // Deletions keep a snapshot in target_label because the account is gone.
      if (entry.target_label) return entry.target_label;
      const person = people.get(Number(entry.target_user_id));
      if (person) return `${person.full_name}${person.student_no ? ` (${person.student_no})` : ''}`;
      return entry.target_user_id ? `account #${entry.target_user_id}` : '—';
    };

    panel = `    <section class="admin-panel" aria-label="Admin activity">
      <p class="activity-intro">Every approve, reject, disable, reset, flag and removal an admin makes is recorded here, newest first.</p>
${adminToolbar({ view: 'activity', status: statusFilter, q: searchQuery, sort: activitySort, options: ACTIVITY_SORTS, placeholder: 'Search action or target' })}
      <div id="admin-results" aria-live="polite">
${resultsNote(activityRows.length, activityTotal, searchQuery, 'actions')}${activityRows.length === 0 ? '      <p class="queue-empty">' + (searchQuery ? 'No actions match your search.' : 'No admin activity recorded yet.') + '</p>\n' : ''}${activityRows
      .map((entry) => {
        const actor = people.get(Number(entry.admin_id));
        const action = ACTIVITY_ACTIONS[entry.action] ?? String(entry.action).replace(/_/g, ' ');
        return `      <article class="activity-row">
        <div class="activity-copy">
          <h2 class="activity-action">${e(action)}</h2>
          <p class="activity-target">${e(describeTarget(entry))}</p>
        </div>
        <p class="activity-meta"><span>${e(actor?.full_name ?? `Admin #${entry.admin_id}`)}</span><time datetime="${e(entry.created_at)}" title="${e(entry.created_at)}">${e(timeAgo(entry.created_at))}</time></p>
      </article>`;
      })
      .join('\n')}
${adminPager({ view: 'activity', q: searchQuery, sort: activitySort, page, total: activityTotal })}
      </div>
    </section>`;
  } else if (view === 'students') {
    let studentQuery = db(c.env)
      .from('users')
      .select('id,full_name,student_no,program,email,status,is_disabled,created_at', {
        count: 'exact',
      })
      .eq('role', 'student');

    if (statusFilter === 'disabled') {
      studentQuery = studentQuery.eq('is_disabled', true);
    } else if (statusFilter !== 'all') {
      studentQuery = studentQuery.eq('status', statusFilter);
    }

    // Search, the status filter, the sort and the page all run in PostgREST, so
    // a few thousand accounts no longer travel to the Worker to be narrowed.
    studentQuery = applySearch(
      studentQuery,
      ['full_name', 'student_no', 'program', 'email', 'status'],
      searchQuery,
    );

    const { from, to } = listRange(page);
    const { rows: studentPage, total: studentTotal } = await rowsAndCount(
      applyOrder(studentQuery, LIST_ORDERS.students[studentSort]).range(from, to),
      'load student accounts',
    );
    students = studentPage;
    // Profiles opened from here come back to this exact list.
    const studentsBack = adminUrl({
      view: 'students',
      status: statusFilter,
      q: searchQuery,
      sort: studentSort,
      page,
    });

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
${adminToolbar({ view: 'students', status: statusFilter, q: searchQuery, sort: studentSort, options: STUDENT_SORTS, placeholder: 'Search name, student ID, program or email' })}
      <div id="admin-results" aria-live="polite">
${resultsNote(students.length, studentTotal, searchQuery, 'student accounts')}
      <nav class="student-filters" aria-label="Filter student accounts">
${Object.entries(STUDENT_FILTERS)
  .map(
    ([filter, label]) =>
      `        <a class="student-filter${statusFilter === filter ? ' active' : ''}" href="${e(adminUrl({ view: 'students', status: filter, q: searchQuery, sort: studentSort }))}" aria-current="${statusFilter === filter ? 'page' : 'false'}">${e(label)}</a>`,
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
  : ''}${students.length === 0 ? `      <p class="queue-empty">${searchQuery ? 'No student accounts match your search.' : 'No student accounts yet.'}</p>\n` : ''}${students
      .map(
        (student) => `      <article class="student-account-card">
        <header class="queue-person">
          <a class="student-profile-link" href="/profile/${Number(student.id)}?back=${e(encodeURIComponent(studentsBack))}" aria-label="View profile for ${e(student.full_name)}">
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
${keepFields(searchQuery, studentSort, 10, page)}${!student.is_disabled
  ? `          <button type="submit" class="reset-password-button" name="action" value="issue_password_reset" data-confirm=\"Verify this student identity before creating a reset link. Any previous reset link will stop working.\">Create reset link</button>\n`
  : '          <p class="reset-disabled-note">Enable the account before creating a reset link.</p>\n'}${student.is_disabled
  ? '          <button type="submit" class="enable-button" name="action" value="enable">Enable account</button>'
  : '          <button type="submit" class="disable-button" name="action" value="disable" data-confirm=\"Disable this student account?\">Disable account</button>'}
${student.status === 'rejected'
  ? `          <button type="submit" class="approve-button" name="action" value="approve" data-confirm=\"Approve this student account?\">Approve account</button>\n`
  : ''}${student.status === 'rejected' || student.is_disabled
  ? `          <button type="submit" class="remove-button" name="action" value="delete_user" data-confirm=\"Delete this student account permanently? This removes their listings, photos and reset links too.\">Delete account</button>`
  : ''}
        </form>
        <form class="account-email" method="post" action="/admin">
          ${csrf}
          <input type="hidden" name="id" value="${Number(student.id)}">
          <input type="hidden" name="view" value="students">
          <input type="hidden" name="status" value="${e(statusFilter)}">
${keepFields(searchQuery, studentSort, 10, page)}          <label>Password recovery email
            <input type="email" name="email" value="${e(student.email ?? '')}" placeholder="student@uv.edu.ph" autocomplete="off" spellcheck="false" />
          </label>
          <button type="submit" class="save-email-button" name="action" value="set_student_email">Save email</button>
        </form>
      </article>`,
      )
      .join('\n')}
${adminPager({ view: 'students', status: statusFilter, q: searchQuery, sort: studentSort, page, total: studentTotal })}
      </div>
    </section>`;
  } else {
    let queueQuery = db(c.env)
      .from('users')
      .select('id,full_name,student_no,program,student_id_path,created_at', { count: 'exact' })
      .eq('status', 'pending')
      .eq('role', 'student');
    queueQuery = applySearch(queueQuery, ['full_name', 'student_no', 'program'], searchQuery);

    const { from, to } = listRange(page);
    const { rows: pending, total: pendingTotal } = await rowsAndCount(
      applyOrder(queueQuery, LIST_ORDERS.queue[queueSort]).range(from, to),
      'load verification queue',
    );

    const idAvailability = await Promise.all(
      pending.map(async (person) => {
        const filename = String(person.student_id_path ?? '').split('/').pop();
        if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename)) return false;
        const object = await c.env.FILES.head(`ids/${filename}`);
        return Boolean(object);
      }),
    );

    panel = `    <section class="admin-panel" aria-label="Verification queue">
${adminToolbar({ view: 'queue', status: statusFilter, q: searchQuery, sort: queueSort, options: QUEUE_SORTS, placeholder: 'Search name, student ID or program' })}
      <div id="admin-results" aria-live="polite">
${resultsNote(pending.length, pendingTotal, searchQuery, 'pending verifications')}
${pending.length === 0 ? `      <p class="queue-empty">${searchQuery ? 'No pending verifications match your search.' : 'All caught up. No pending verifications.'}</p>\n` : ''}${pending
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
${keepFields(searchQuery, queueSort, 10, page)}          <button class="reject-button" type="submit" name="action" value="reject">Reject</button>
          <button class="approve-button" type="submit" name="action" value="approve">Approve</button>
        </form>
      </article>`,
      )
      .join('\n')}
${adminPager({ view: 'queue', status: statusFilter, q: searchQuery, sort: queueSort, page, total: pendingTotal })}
      </div>
    </section>`;
  }

  const titles = {
    queue: 'Verification queue',
    dashboard: 'Dashboard',
    students: 'Student accounts',
    activity: 'Admin activity',
  };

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
      <button class="admin-tab${view === 'activity' ? ' active' : ''}" type="button" data-route="/admin?view=activity" aria-current="${view === 'activity' ? 'page' : 'false'}">
        <span class="tab-icon" aria-hidden="true">≡</span><span>Activity</span>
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
