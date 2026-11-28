// Listing feedback: the star rating and comment a member leaves on a listing
// (the "Listing ratings" block on /listing/:id). Stored in Supabase.
import { db, isoNow, row, rows } from './supabase.js';

const COLUMNS = 'id,listing_id,reviewer_id,rating,comment_text,created_at,updated_at';

/** Every feedback row for one listing, most recently updated first. */
export async function listListingReviews(env, listingId, { limit = 200 } = {}) {
  return rows(
    db(env)
      .from('listing_reviews')
      .select(COLUMNS)
      .eq('listing_id', listingId)
      .order('updated_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit),
    'load listing reviews',
  );
}

/** The member's own feedback for this listing, or null when they have none. */
export async function findListingReview(env, listingId, reviewerId) {
  return row(
    db(env)
      .from('listing_reviews')
      .select(COLUMNS)
      .eq('listing_id', listingId)
      .eq('reviewer_id', reviewerId)
      .limit(1),
    'load own listing review',
  );
}

/** Saves the member's rating and comment, replacing an earlier one. */
export async function saveListingReview(env, { listingId, reviewerId, rating, commentText }) {
  await rows(
    db(env).from('listing_reviews').upsert(
      {
        listing_id: listingId,
        reviewer_id: reviewerId,
        rating,
        comment_text: commentText,
        updated_at: isoNow(),
      },
      { onConflict: 'listing_id,reviewer_id' },
    ).select('id'),
    'save listing review',
  );
  return findListingReview(env, listingId, reviewerId);
}

/** Removes one feedback row; false when it was not the member's own. */
export async function deleteListingReview(env, { reviewId, listingId, reviewerId }) {
  const removed = await rows(
    db(env)
      .from('listing_reviews')
      .delete()
      .eq('id', reviewId)
      .eq('listing_id', listingId)
      .eq('reviewer_id', reviewerId)
      .select('id'),
    'delete listing review',
  );
  return removed.length > 0;
}
