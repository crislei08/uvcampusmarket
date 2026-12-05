// Browse feed paging helpers.
//
// The feed used to load the 100 newest listings and filter them in the browser,
// so anything older was unreachable. These helpers keep the page maths, the
// search-term cleanup and the URLs in one place so the route and its tests agree
// on them.

export const PAGE_SIZE = 24;

// A deep page renders every row before it (see browseRange), so the feed stops
// well short of anything that would be expensive.
const MAX_PAGE = 200;
const MAX_SEARCH_LENGTH = 80;

/** `1` for junk, negative or missing values; capped at MAX_PAGE. */
export function browsePage(value) {
  const page = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isInteger(page) || page < 1) return 1;
  return Math.min(page, MAX_PAGE);
}

/**
 * A literal search term. PostgREST's `or()` grammar reads `,` `(` `)` and `"`
 * as syntax and `%`/`_` as ilike wildcards, so anything outside letters, digits
 * and a few punctuation marks becomes a space.
 */
export function browseSearch(value) {
  return String(value ?? '')
    .replace(/[^\p{L}\p{N} .'-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_SEARCH_LENGTH);
}

/** Only a category the app knows narrows the feed; anything else means "all". */
export function browseCategory(value, categories) {
  const category = String(value ?? '').trim();
  return Object.prototype.hasOwnProperty.call(categories, category) ? category : 'all';
}

/**
 * The rows to ask for.
 *
 * A normal request renders every listing up to the end of the page, so the
 * plain "Load more" link (which works without JavaScript) still shows the
 * earlier pages after a reload. A partial request is the fetch behind the
 * button and needs only that page's slice, which the page appends.
 */
export function browseRange(page, partial) {
  return {
    from: partial ? (page - 1) * PAGE_SIZE : 0,
    to: page * PAGE_SIZE - 1,
  };
}

/** Feed URL carrying the active filters. Page 1 is the bare URL. */
export function browseUrl({ q = '', category = 'all' } = {}, page = 1) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (category !== 'all') params.set('category', category);
  if (page > 1) params.set('page', String(page));
  const query = params.toString();
  return `/home${query ? `?${query}` : ''}`;
}
