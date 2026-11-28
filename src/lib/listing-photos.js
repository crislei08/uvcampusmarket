// Listing photos live in the FILES bucket under listings/<name>. These helpers
// turn stored paths (imported rows keep them with or without the prefix) into
// object keys and remove a listing's photos once the listing is gone.
import { deleteImages } from './images.js';
import { db, rows } from './supabase.js';

/** Accepts paths or bare filenames and returns only valid listings/ object keys. */
export function listingImageKeys(paths) {
  return [
    ...new Set(
      paths
        .flat()
        .filter(Boolean)
        .map((path) => String(path).trim())
        .filter((path) => path !== '')
        .map((path) => (path.includes('/') ? path : `listings/${path}`))
        .filter((key) => /^listings\/[A-Za-z0-9._-]+$/.test(key)),
    ),
  ];
}

/**
 * Collects the keys for a listing's main image and every extra shot.
 * Read these BEFORE deleting the listing row: listing_extra_images cascades,
 * so its rows are gone once the listing itself is deleted.
 */
export async function listingPhotoKeys(c, listingId, imagePath = null) {
  const extra = await rows(
    db(c.env).from('listing_extra_images').select('image_path').eq('listing_id', Number(listingId)),
    'load listing photos before delete',
  );

  return listingImageKeys([imagePath, extra.map((photo) => photo.image_path)]);
}

/** Removes the objects. Objects that are already gone are ignored. */
export function deleteListingPhotos(c, keys) {
  return deleteImages(c.env, keys);
}
