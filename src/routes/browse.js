// Browse feed and listing detail (ported from home.php and detail.php).
import { Hono } from 'hono';
import { currentUser, csrfField, flash, memberGuard, takeFlash, verifyCsrf } from '../lib/session.js';
import {
  deleteListingReview,
  findListingReview,
  listListingReviews,
  saveListingReview,
} from '../lib/listing-reviews.js';
import {
  PAGE_SIZE,
  browseCategory,
  browsePage,
  browseRange,
  browseSearch,
  browseUrl,
} from '../lib/browse-feed.js';
import { db, row, rows as selectRows, rowsAndCount } from '../lib/supabase.js';
import {
  CATEGORIES,
  bottomNav,
  e,
  flashHtml,
  initial,
  layout,
  listingImageUrl,
  nl2br,
  peso,
  photoStyle,
  profileImageUrl,
  stars,
  timeAgo,
} from '../lib/html.js';

const browse = new Hono();

// Where the detail page's back button points. Explicit ?from= wins, then the
// referring page (so an admin browsing the student view returns to /home),
// then the role default.
const BACK_TARGETS = {
  home: '/home',
  admin: '/admin?view=dashboard',
  'my-listings': '/my-listings',
  profile: '/profile',
};

// Contact details are free text, so only turn values that can actually open
// somewhere into a link. Messenger display names with spaces stay copy-only.
function contactHref(method, details) {
  const value = String(details ?? '').trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;

  if (method === 'Messenger') {
    const handle = value.replace(/^https?:\/\/(?:www\.)?m\.me\//i, '').replace(/^@/, '');
    return /^[A-Za-z0-9._-]{3,}$/.test(handle) ? `https://m.me/${handle}` : null;
  }
  if (method === 'Phone') {
    const digits = value.replace(/[^\d+]/g, '');
    return digits.replace(/\D/g, '').length >= 7 ? `tel:${digits}` : null;
  }
  if (method === 'Email') {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? `mailto:${value}` : null;
  }
  return null;
}

function listingBackRoute(c, user) {
  const requested = BACK_TARGETS[c.req.query('from')];
  if (requested) return requested;

  const referer = c.req.header('Referer');
  if (referer) {
    try {
      const origin = new URL(c.req.url).origin;
      const ref = new URL(referer);
      if (
        ref.origin === origin &&
        !ref.pathname.startsWith('/listing/') &&
        /^\/(home|my-listings|profile|admin)(\/|$)/.test(ref.pathname)
      ) {
        return `${ref.pathname}${ref.search}`;
      }
    } catch {
      // Ignore malformed referers.
    }
  }

  return user.role === 'admin' ? '/admin?view=dashboard' : '/home';
}

function reviewRating(value) {
  const rating = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;
}

function reviewComment(value) {
  if (typeof value !== 'string') return null;
  const comment = value.trim();
  return comment.length <= 600 ? comment : null;
}

const CATEGORY_ICONS = { all: '▣', books: '📚', electronics: '⚡', uniforms: '🧥', food: '🍽' };

function renderListingCards(listings) {
  return listings
    .map(
      (listing) => `      <a class="listing-card" href="/listing/${Number(listing.id)}?from=home" data-listing-id="${Number(listing.id)}" data-category="${e(listing.category)}">
        <div class="card-image${listing.image_path ? '' : ' no-photo'}"${photoStyle(listing.image_path)}></div>
        <div class="card-body">
          <div class="label">${e(CATEGORIES[listing.category] ?? listing.category)}</div>
          <h3>${e(listing.title)}</h3>
          <div class="price-row">
            <span class="price">${e(peso(listing.price))}</span>
            <span class="time">${e(timeAgo(listing.created_at))}</span>
          </div>
        </div>
      </a>`,
    )
    .join('\n');
}

// Category chips are links so the filter works (and is shareable) without
// JavaScript; the page upgrades them to an in-place fetch. They keep the active
// search term, which the no-JS form would otherwise drop.
function renderCategoryChips(activeCategory, searchQuery) {
  const options = [['all', 'All'], ...Object.entries(CATEGORIES)];
  return options
    .map(([key, label]) => {
      const active = key === activeCategory;
      return `      <a class="chip${active ? ' active' : ''}" href="${e(browseUrl({ q: searchQuery, category: key }, 1))}" data-category="${e(key)}"${active ? ' aria-current="page"' : ''}><span class="chip-icon">${CATEGORY_ICONS[key] ?? ''}</span>${e(label)}</a>`;
    })
    .join('\n');
}

browse.get('/home', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const searchQuery = browseSearch(c.req.query('q'));
  const activeCategory = browseCategory(c.req.query('category'), CATEGORIES);
  const page = browsePage(c.req.query('page'));
  const partial = c.req.query('partial') === '1';
  const filters = { q: searchQuery, category: activeCategory };
  const { from, to } = browseRange(page, partial);

  // Search, category and order run here rather than in the browser, so the feed
  // pages through every available listing instead of the newest handful.
  let feed = db(c.env)
    .from('listings')
    .select('id,title,category,price,image_path,created_at,users!inner(status,is_disabled)', {
      count: 'exact',
    })
    .eq('status', 'available')
    .eq('users.status', 'approved')
    .eq('users.is_disabled', false);

  if (activeCategory !== 'all') feed = feed.eq('category', activeCategory);
  if (searchQuery) {
    const term = `%${searchQuery}%`;
    feed = feed.or(`title.ilike.${term},description.ilike.${term}`);
  }

  const { rows: listings, total } = await rowsAndCount(
    feed.order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, to),
    'load browse feed',
  );

  const cards = renderListingCards(listings);
  const hasMore = page * PAGE_SIZE < total;
  const emptyMessage = searchQuery
    ? 'No listings match your search.'
    : activeCategory === 'all'
      ? 'No listings yet. Be the first to post!'
      : 'No listings in this category yet.';

  // The fetch behind "Load more" only needs the cards; the totals travel in
  // headers so the page can update its counter and the button in place.
  if (partial) {
    c.header('Cache-Control', 'no-store');
    c.header('X-Total-Count', String(total));
    c.header('X-Has-More', hasMore ? '1' : '0');
    return c.html(cards);
  }

  const profileImage = profileImageUrl(user.profile_image_path, user.id);

  return c.html(
    layout({
      title: 'Browse listings',
      bodyPage: 'home',
      pageCss: ['home'],
      content: `  <main class="home-shell">
    <header class="topbar">
      <div class="brand-mini">
        <span class="mini-logo">UV</span>
        <span class="mini-title">CampusMarket</span>
      </div>
      <div class="topbar-actions">
${user.role === 'admin' ? '        <a class="admin-return" href="/admin?view=dashboard">Admin panel</a>\n' : ''}        <button class="profile-badge${profileImage ? ' has-image' : ''}" type="button" data-route="/profile" aria-label="Profile">
          ${profileImage ? `<img src="${e(profileImage)}" alt="">` : e(initial(user.full_name))}
        </button>
      </div>
    </header>

    ${flashHtml(takeFlash(c))}

    <form class="search-wrap" role="search" method="get" action="/home">
      <span class="search-icon">⌕</span>
      <input type="search" name="q" value="${e(searchQuery)}" placeholder="Search books, uniforms, more" aria-label="Search listings" aria-controls="listing-grid" enterkeyhint="search" />
      <button class="search-clear" type="button" aria-label="Clear search"${searchQuery ? '' : ' hidden'}>×</button>
${activeCategory === 'all' ? '' : `      <input type="hidden" name="category" value="${e(activeCategory)}" />\n`}    </form>

    <nav class="category-bar" id="categories" aria-label="Categories">
${renderCategoryChips(activeCategory, searchQuery)}
    </nav>

    <section class="listings-header">
      <h2>Recently posted</h2>
      <span class="listing-count" aria-live="polite">${total} ${total === 1 ? 'item' : 'items'}</span>
    </section>

    <section class="listing-grid" id="listing-grid" data-page="${page}" aria-live="polite">
${cards}
    </section>
    <p class="empty-state"${total ? ' hidden' : ''}>${emptyMessage}</p>
    <a class="load-more" href="${e(browseUrl(filters, page + 1))}#listing-grid" data-load-more${hasMore ? '' : ' hidden'}>Load more listings</a>

    <button class="fab" type="button" data-route="/post" aria-label="Add listing">+</button>

${bottomNav('/home')}
  </main>`,
    }),
  );
});

async function loadListing(c, id, user) {
  const item = await row(
    db(c.env).from('listings').select('*').eq('id', id).limit(1),
    'load listing',
  );
  if (!item) return null;

  const seller = await row(
    db(c.env)
      .from('users')
      .select('id,full_name,program,profile_image_path,status,is_disabled,reach_contact')
      .eq('id', item.seller_id)
      .limit(1),
    'load listing seller',
  );
  // The page only shows listings from approved sellers: admins may still open
  // one whose account was disabled.
  if (!seller || seller.status !== 'approved') return null;
  if (seller.is_disabled && user.role !== 'admin') return null;

  return {
    ...item,
    seller_name: seller.full_name,
    seller_program: seller.program,
    seller_profile_image: seller.profile_image_path,
    seller_disabled: seller.is_disabled,
    seller_reach_contact: seller.reach_contact,
  };
}

browse.get('/listing/:id', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const backRoute = listingBackRoute(c, user);
  const fromSuffix = c.req.query('from') ? `?from=${encodeURIComponent(c.req.query('from'))}` : '';
  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('Listing not found.', 404);

  const item = await loadListing(c, id, user);
  const canSeeRemoved = item && (user.role === 'admin' || Number(item.seller_id) === Number(user.id));
  if (!item || (item.status === 'removed' && !canSeeRemoved)) {
    flash(c, 'That listing is no longer available.');
    return c.redirect(backRoute);
  }

  const extraImages = await selectRows(
    db(c.env)
      .from('listing_extra_images')
      .select('image_path')
      .eq('listing_id', id)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true }),
    'load listing photos',
  );

  const listingImages = [];
  for (const file of [item.image_path, ...extraImages.map((row) => row.image_path)]) {
    const name = String(file ?? '').split('/').pop();
    if (name && !listingImages.includes(name)) listingImages.push(name);
  }

  // Listing feedback lives in Prisma Postgres; the reviewer's name and avatar
  // still come from the D1 users table.
  const storedReviews = await listListingReviews(c.env, id);
  const reviewerIds = [...new Set(storedReviews.map((review) => Number(review.reviewer_id)))];
  const reviewers = new Map();
  if (reviewerIds.length) {
    const reviewerRows = await selectRows(
      db(c.env)
        .from('users')
        .select('id,full_name,profile_image_path,status,role,is_disabled')
        .in('id', reviewerIds),
      'load review authors',
    );
    for (const reviewer of reviewerRows) reviewers.set(Number(reviewer.id), reviewer);
  }

  const visibleReviews = storedReviews.filter((review) => {
    const reviewer = reviewers.get(Number(review.reviewer_id));
    return (
      reviewer &&
      !reviewer.is_disabled &&
      (reviewer.status === 'approved' || reviewer.role === 'admin')
    );
  });
  const reviewCount = visibleReviews.length;
  const averageRating = reviewCount
    ? visibleReviews.reduce((total, review) => total + Number(review.rating), 0) / reviewCount
    : null;
  const listingReviews = visibleReviews.slice(0, 50).map((review) => {
    const reviewer = reviewers.get(Number(review.reviewer_id));
    return {
      ...review,
      reviewer_name: reviewer.full_name,
      reviewer_image: reviewer.profile_image_path,
    };
  });

  let myReview = null;
  if (Number(item.seller_id) !== Number(user.id)) {
    myReview = await findListingReview(c.env, id, Number(user.id));
  }

  const isSold = item.status !== 'available';
  const canReview =
    Number(item.seller_id) !== Number(user.id) && item.status !== 'removed' && !item.seller_disabled;
  const csrf = await csrfField(c);
  const sellerImage = profileImageUrl(item.seller_profile_image, item.seller_id);
  const imageCount = listingImages.length;
  const contactLink = contactHref(item.contact_method, item.contact_details);

  const gallery = listingImages.length
    ? `        <div class="listing-gallery-stage">
${listingImages
  .map(
    (image, index) => `          <button class="listing-gallery-slide" type="button" data-gallery-open${index > 0 ? ' hidden' : ''} aria-label="Enlarge photo ${index + 1} of ${imageCount}">
            <img src="${e(listingImageUrl(image))}" alt="${e(item.title)} - photo ${index + 1} of ${imageCount}"${index === 0 ? '' : ' loading="lazy"'}>
          </button>`,
  )
  .join('\n')}
        </div>
${imageCount > 1 ? `        <div class="listing-gallery-controls" role="group" aria-label="Photo navigation">
          <button type="button" data-gallery-previous aria-label="Previous photo">‹</button>
          <span data-gallery-counter aria-live="polite">1 / ${imageCount}</span>
          <button type="button" data-gallery-next aria-label="Next photo">›</button>
        </div>
` : ''}        <dialog class="photo-viewer" data-gallery-viewer aria-label="Enlarged listing photo">
          <header class="photo-viewer-toolbar">
            <span data-viewer-counter aria-live="polite">1 / ${imageCount}</span>
            <button type="button" data-gallery-close aria-label="Close photo viewer">×</button>
          </header>
          <div class="photo-viewer-stage">
${imageCount > 1 ? `            <button type="button" class="photo-viewer-arrow" data-viewer-previous aria-label="Previous photo">‹</button>
` : ''}            <img data-viewer-image src="${e(listingImageUrl(listingImages[0]))}" alt="${e(item.title)} - photo 1 of ${imageCount}">
${imageCount > 1 ? `            <button type="button" class="photo-viewer-arrow" data-viewer-next aria-label="Next photo">›</button>
` : ''}          </div>
        </dialog>`
    : '        <div class="listing-gallery-empty">No photo provided</div>';

  const reviewForm = canReview
    ? `      <form class="listing-feedback-form" method="post" action="/listing/${id}${fromSuffix}">
        ${csrf}
        <input type="hidden" name="action" value="save_listing_review">
        <h3>${myReview ? 'Update your feedback' : 'Rate this listing'}</h3>
        <fieldset class="listing-rating-fieldset">
          <legend>Your rating</legend>
          <div class="rating-options">
${[5, 4, 3, 2, 1]
  .map(
    (star) => `            <label data-rating="${star}">
              <input type="radio" name="rating" value="${star}"${Number(myReview?.rating ?? 0) === star ? ' checked' : ''} required>
              <span aria-hidden="true">★</span>
              <span class="screen-reader-only">${star} ${star === 1 ? 'star' : 'stars'}</span>
            </label>`,
  )
  .join('\n')}
          </div>
        </fieldset>
        <label class="listing-comment-label" for="listing-feedback-comment">Comment <span>(optional, 600 characters max)</span></label>
        <textarea id="listing-feedback-comment" name="comment" maxlength="600" rows="3" placeholder="Share useful feedback about this listing...">${e(myReview?.comment_text ?? '')}</textarea>
        <button class="listing-feedback-submit" type="submit">${myReview ? 'Update feedback' : 'Post feedback'}</button>
      </form>`
    : Number(item.seller_id) === Number(user.id)
      ? '      <p class="listing-feedback-note">You cannot review your own listing.</p>'
      : '';

  return c.html(
    layout({
      title: item.title,
      bodyPage: 'detail',
      pageCss: ['detail'],
      content: `  <main class="detail-shell">
    ${flashHtml(takeFlash(c))}
    <button class="back-btn" type="button" data-route="${e(backRoute)}" aria-label="Go back">←</button>

    <section class="listing-gallery" data-image-gallery aria-label="Listing photos">
${gallery}
    </section>

    <div class="status-row">
      <span class="status-pill${isSold ? ' sold' : ''}">${e(item.status.charAt(0).toUpperCase() + item.status.slice(1))}</span>
    </div>

    <div class="meta-line">${e(CATEGORIES[item.category] ?? item.category)} · Posted ${e(timeAgo(item.created_at))}</div>
    <h1>${e(item.title)}</h1>
    <div class="price">${e(peso(item.price))}</div>

${String(item.description ?? '').trim() !== '' ? `    <section class="info-box">
      <h3>About this item</h3>
      <p>${nl2br(item.description)}</p>
    </section>
` : ''}
    <section class="seller-row">
      <div class="seller-avatar${sellerImage ? ' has-image' : ''}">
        ${sellerImage ? `<img src="${e(sellerImage)}" alt="" loading="lazy">` : e(initial(item.seller_name))}
      </div>
      <div class="seller-info">
        <a class="seller-name" href="/profile/${Number(item.seller_id)}">${e(item.seller_name)}</a>
        <div class="seller-program">${e(item.seller_program)}</div>
      </div>
      <span class="verified" title="Verified student">✓</span>
    </section>

${!isSold ? `    <section class="contact-panel">
      <h3>Contact seller</h3>
      <p>Reach out directly and arrange to meet on campus.</p>
      <div class="contact-box">
        <div class="contact-icon">◌</div>
        <div class="contact-text">
          <span class="contact-label">via ${e(item.contact_method)}</span>
          <span class="contact-handle">${contactLink ? `<a href="${e(contactLink)}" target="_blank" rel="noopener noreferrer">${e(item.contact_details)}</a>` : e(item.contact_details)}</span>
        </div>
        <button type="button" class="copy-btn" data-copy="${e(item.contact_details)}">Copy</button>
      </div>
${item.seller_reach_contact ? `      <div class="contact-box">
        <div class="contact-icon">◌</div>
        <div class="contact-text">
          <span class="contact-label">reach me</span>
          <span class="contact-handle">${/^https?:\/\//i.test(String(item.seller_reach_contact).trim()) ? `<a href="${e(String(item.seller_reach_contact).trim())}" target="_blank" rel="noopener noreferrer">${e(String(item.seller_reach_contact).trim())}</a>` : e(item.seller_reach_contact)}</span>
        </div>
        <button type="button" class="copy-btn" data-copy="${e(item.seller_reach_contact)}">Copy</button>
      </div>
` : ''}    </section>
` : ''}
    <section class="listing-feedback" aria-labelledby="listing-feedback-title">
      <header class="listing-feedback-heading">
        <div>
          <p class="meta-line">Community feedback</p>
          <h2 id="listing-feedback-title">Listing ratings</h2>
        </div>
        <div class="listing-feedback-average">
          <strong>${averageRating === null ? 'No ratings' : `${e(averageRating.toFixed(1))} / 5`}</strong>
          <span>${reviewCount} ${reviewCount === 1 ? 'review' : 'reviews'}</span>
        </div>
      </header>
      <p class="listing-feedback-note">Community feedback is not verified proof of a completed transaction. Keep comments honest and respectful.</p>

${reviewForm}

      <div class="listing-feedback-list">
${listingReviews.length === 0 ? '        <p class="empty-feedback">No listing feedback yet.</p>\n' : ''}${listingReviews
  .map((review) => {
    const reviewerImage = profileImageUrl(review.reviewer_image, review.reviewer_id);
    return `        <article class="listing-feedback-card">
          <header class="listing-feedback-author">
            <a href="/profile/${Number(review.reviewer_id)}">
              <span class="listing-reviewer-avatar${reviewerImage ? ' has-image' : ''}">
                ${reviewerImage ? `<img src="${e(reviewerImage)}" alt="">` : e(initial(review.reviewer_name))}
              </span>
              <span>${e(review.reviewer_name)}</span>
            </a>
            <time datetime="${e(review.updated_at)}">${e(timeAgo(review.updated_at))}</time>
          </header>
          <div class="listing-feedback-stars" aria-label="${Number(review.rating)} out of 5 stars">
            ${stars(review.rating)}
          </div>
${String(review.comment_text ?? '') !== '' ? `          <p class="listing-feedback-comment">${nl2br(review.comment_text)}</p>\n` : ''}${
      Number(review.reviewer_id) === Number(user.id)
        ? `          <form class="listing-feedback-delete" method="post" action="/listing/${id}${fromSuffix}">
            ${csrf}
            <input type="hidden" name="action" value="delete_listing_review">
            <input type="hidden" name="review_id" value="${Number(review.id)}">
            <button type="submit">Delete your feedback</button>
          </form>
`
        : ''
    }        </article>`;
  })
  .join('\n')}
      </div>
    </section>
  </main>`,
    }),
  );
});

browse.post('/listing/:id', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('Listing not found.', 404);

  const body = await c.req.parseBody();
  if (!(await verifyCsrf(c, body.csrf))) {
    return c.text('Your session expired. Go back, refresh the page and try again.', 419);
  }

  const action = typeof body.action === 'string' ? body.action : '';
  const item = await loadListing(c, id, user);
  if (!item) return c.text('Listing not found.', 404);

  if (action === 'save_listing_review') {
    if (Number(item.seller_id) === Number(user.id)) {
      flash(c, 'You cannot review your own listing.');
    } else if (item.status === 'removed' || item.seller_disabled) {
      flash(c, 'Feedback is unavailable for this listing.');
    } else {
      const rating = reviewRating(body.rating);
      const comment = reviewComment(body.comment);
      if (rating === null) {
        flash(c, 'Choose a rating from 1 to 5 stars.');
      } else if (comment === null) {
        flash(c, 'Feedback must be 600 characters or fewer.');
      } else {
        await saveListingReview(c.env, {
          listingId: id,
          reviewerId: Number(user.id),
          rating,
          commentText: comment,
        });
        flash(c, 'Your listing feedback has been saved.', 'success');
      }
    }
  } else if (action === 'delete_listing_review') {
    const reviewId = Number.parseInt(String(body.review_id ?? ''), 10);
    if (!Number.isInteger(reviewId) || reviewId < 1) {
      flash(c, 'That feedback could not be found.');
    } else {
      const deleted = await deleteListingReview(c.env, {
        reviewId,
        listingId: id,
        reviewerId: Number(user.id),
      });
      flash(
        c,
        deleted ? 'Your feedback has been removed.' : 'That feedback could not be found.',
        deleted ? 'success' : 'error',
      );
    }
  } else {
    return c.text('Invalid listing action.', 400);
  }

  const from = c.req.query('from');
  return c.redirect(`/listing/${id}${from ? `?from=${encodeURIComponent(from)}` : ''}`);
});

export default browse;
