// Image uploads and delivery. Replaces the PHP upload folders:
//   uploads/listings      -> R2 "listings/"   (public to signed-in members)
//   storage/profile_photos -> R2 "profiles/"  (signed-in members only)
//   storage/ids           -> R2 "ids/"        (admins only)
import { newImageFilename } from './session.js';

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_LABEL = '5 MB';

const EXTENSIONS = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export function sniffImage(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function isEmptyFile(file) {
  return !file || typeof file === 'string' || typeof file.arrayBuffer !== 'function' || file.size === 0;
}

/** @returns {{ key: string|null, error: string|null }} */
export async function storeImage(env, file, prefix) {
  if (isEmptyFile(file)) return { key: null, error: null };
  if (file.size > MAX_IMAGE_BYTES) {
    return { key: null, error: `Image must be ${MAX_IMAGE_LABEL} or smaller.` };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  if (!mime) return { key: null, error: 'Only JPG, PNG, or WebP images are allowed.' };

  const key = `${prefix}/${newImageFilename(EXTENSIONS[mime])}`;
  await env.FILES.put(key, bytes, { httpMetadata: { contentType: mime } });
  return { key, error: null };
}

/** Saves several files, rolling back the ones already stored if one fails. */
export async function storeImages(env, files, prefix, maxFiles) {
  const list = files.filter((file) => !isEmptyFile(file));
  if (list.length > maxFiles) {
    return { keys: [], error: `Choose no more than ${maxFiles} photos.` };
  }

  const keys = [];
  for (const file of list) {
    const { key, error } = await storeImage(env, file, prefix);
    if (error || !key) {
      await deleteImages(env, keys);
      return { keys: [], error: error ?? 'Could not save the selected images.' };
    }
    keys.push(key);
  }
  return { keys, error: null };
}

export async function deleteImages(env, keys) {
  const valid = keys.filter((key) => typeof key === 'string' && key.includes('/'));
  for (const key of valid) {
    try {
      await env.FILES.delete(key);
    } catch (error) {
      console.error('Unable to remove a stored image.', key, error);
    }
  }
}

/**
 * Streams an R2 object. Seeded sample photos fall back to the bundled
 * /seed assets so the imported rows keep their pictures.
 */
export async function serveImage(c, key, { cacheControl, seedBase = null }) {
  if (!key) return c.text('No image.', 404);

  const object = await c.env.FILES.get(key);
  if (object) {
    return new Response(object.body, {
      headers: {
        'Content-Type': object.httpMetadata?.contentType || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': cacheControl,
      },
    });
  }

  if (seedBase) {
    const name = key.split('/').pop();
    const asset = await c.env.ASSETS.fetch(new URL(`${seedBase}/${name}`, c.req.url));
    if (asset.ok) {
      return new Response(asset.body, {
        headers: {
          'Content-Type': asset.headers.get('content-type') || 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': cacheControl,
        },
      });
    }
  }

  return c.text('No image.', 404);
}
