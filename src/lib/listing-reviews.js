// Listing feedback: the star rating and comment a member leaves on a listing
// (the "Listing ratings" block on /listing/:id).
//
// The records are stored in Prisma Postgres. When DATABASE_URL is missing - the
// hosted Worker cannot open a Postgres connection - the same parameterized
// statements run against D1 so the feature keeps working there.
import { queryCount, queryRows } from './postgres.js';

const COLUMNS = 'id, listing_id, reviewer_id, rating, comment_text, created_at, updated_at';

/** "YYYY-MM-DD HH:MM:SS" in UTC, the timestamp format db/schema.sql uses. */
export function utcTimestamp(date = new Date()) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

/** Every feedback row for one listing, most recently updated first. */
export async function listListingReviews(env, listingId, { limit = 200 } = {}) {
  return queryRows(
    env,
    `SELECT ${COLUMNS} FROM listing_reviews WHERE listing_id = $1
      ORDER BY updated_at DESC, id DESC LIMIT $2`,
    [listingId, limit],
  );
}

/** The member's own feedback for this listing, or null when they have none. */
export async function findListingReview(env, listingId, reviewerId) {
  const rows = await queryRows(
    env,
    `SELECT ${COLUMNS} FROM listing_reviews WHERE listing_id = $1 AND reviewer_id = $2`,
    [listingId, reviewerId],
  );
  return rows[0] ?? null;
}

/** Saves the member's rating and comment, replacing an earlier one. */
export async function saveListingReview(env, { listingId, reviewerId, rating, commentText }) {
  const now = utcTimestamp();
  await queryCount(
    env,
    `INSERT INTO listing_reviews (listing_id, reviewer_id, rating, comment_text, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (listing_id, reviewer_id) DO UPDATE SET
       rating = excluded.rating,
       comment_text = excluded.comment_text,
       updated_at = excluded.updated_at`,
    [listingId, reviewerId, rating, commentText, now, now],
  );
  return findListingReview(env, listingId, reviewerId);
}

/** Removes one feedback row; false when it was not the member's own. */
export async function deleteListingReview(env, { reviewId, listingId, reviewerId }) {
  const removed = await queryCount(
    env,
    'DELETE FROM listing_reviews WHERE id = $1 AND listing_id = $2 AND reviewer_id = $3',
    [reviewId, listingId, reviewerId],
  );
  return removed > 0;
}
