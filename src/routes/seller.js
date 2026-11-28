// Create/edit listings and the seller dashboard (ported from post.php and
// mylisting.php).
import { Hono } from 'hono';
import { currentUser, csrfField, flash, memberGuard, takeFlash, verifyCsrf } from '../lib/session.js';
import {
  CATEGORIES,
  CONTACT_METHODS,
  MAX_LISTING_IMAGES,
  bottomNav,
  e,
  flashHtml,
  fieldError,
  layout,
  peso,
  photoStyle,
  timeAgo,
} from '../lib/html.js';
import { deleteImages, isEmptyFile, storeImages } from '../lib/images.js';
import { deleteListingPhotos, listingImageKeys, listingPhotoKeys } from '../lib/listing-photos.js';
import { count, db, row, rows } from '../lib/supabase.js';

const seller = new Hono();

function priceIsValid(value) {
  if (value === '' || !/^\d+(\.\d{1,2})?$/.test(value)) return false;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 && amount <= 9_999_999;
}

async function existingImagesFor(env, listing) {
  const names = [];
  const primary = String(listing.image_path ?? '').split('/').pop();
  if (primary) names.push(primary);

  const extras = await rows(
    db(env)
      .from('listing_extra_images')
      .select('image_path')
      .eq('listing_id', listing.id)
      .order('sort_order', { ascending: true })
      .order('id', { ascending: true }),
    'load listing photos',
  );

  for (const extra of extras) {
    const name = String(extra.image_path ?? '').split('/').pop();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

function postPage({ mode, old, errors, existingImages, csrf, listingId }) {
  const imageSlotsRemaining = Math.max(0, MAX_LISTING_IMAGES - existingImages.length);
  const photoPrompt = mode === 'edit'
    ? imageSlotsRemaining > 0
      ? `Add up to ${imageSlotsRemaining} more photos`
      : 'Tick Remove on a photo to swap it for a new one'
    : `Add up to ${MAX_LISTING_IMAGES} product photos`;
  const formAction = mode === 'edit' ? `/post/${Number(listingId)}` : '/post';

  const currentPhotos = mode === 'edit' && existingImages.length
    ? `          <div class="current-listing-photos">
            <p>Current photos (${existingImages.length})</p>
            <div class="current-listing-photo-grid">
${existingImages
  .map(
    (image, index) =>
      `              <div class="current-listing-photo">
                <img src="/uploads/listings/${encodeURIComponent(image)}" alt="Current listing photo ${index + 1}" loading="lazy">
                <label class="current-photo-remove">
                  <input type="checkbox" name="removePhoto" value="${e(image)}" />
                  <span>Remove</span>
                </label>
              </div>`,
  )
  .join('\n')}
            </div>
            <span>Tick Remove to delete a photo when you save.</span>
          </div>`
    : '';

  return layout({
    title: mode === 'edit' ? 'Edit listing' : 'Post a listing',
    bodyPage: 'post',
    pageCss: ['post'],
    content: `  <main class="post-shell">
    <button class="back-btn" type="button" data-route="${mode === 'edit' ? '/my-listings' : '/home'}" aria-label="Go back">←</button>

    <header class="page-header">
      <p class="eyebrow">${mode === 'edit' ? 'Manage your item' : 'Sell to your campus'}</p>
      <h1>${mode === 'edit' ? 'Edit listing' : 'Post a listing'}</h1>
    </header>

    <form class="post-form" method="post" action="${e(formAction)}" enctype="multipart/form-data" novalidate>
      ${csrf}
      ${fieldError(errors, 'form')}
      <div>
        <label class="upload-box">
          <input type="file" name="images" accept="image/png,image/jpeg,image/webp" multiple data-max-files="${mode === 'edit' ? imageSlotsRemaining : MAX_LISTING_IMAGES}" />
          <span class="upload-icon">+</span>
          <span class="upload-text" data-default-text="${e(photoPrompt)}" aria-live="polite">${e(photoPrompt)}</span>
          <span class="upload-sub">JPG, PNG or WebP · up to 5 MB each</span>
        </label>
        ${fieldError(errors, 'image')}
${currentPhotos}
      </div>

      <label><span>Listing title</span>
        <input type="text" name="title" maxlength="100" placeholder="What are you selling?" value="${e(old.title)}" />
        ${fieldError(errors, 'title')}
      </label>

      <label><span>Category</span>
        <select name="category">
          <option value="">Choose a category</option>
${Object.entries(CATEGORIES)
  .map(
    ([key, label]) =>
      `          <option value="${e(key)}"${old.category === key ? ' selected' : ''}>${e(label)}</option>`,
  )
  .join('\n')}
        </select>
        ${fieldError(errors, 'category')}
      </label>

      <label><span>Price</span>
        <div class="price-wrap">
          <span class="currency">₱</span>
          <input type="number" name="price" min="0" step="0.01" placeholder="0" value="${e(old.price)}" />
        </div>
        ${fieldError(errors, 'price')}
      </label>

      <label><span>Description</span>
        <textarea name="description" rows="4" maxlength="1000" placeholder="Condition, what’s included, and where to meet">${e(old.description)}</textarea>
        ${fieldError(errors, 'description')}
      </label>

      <label><span>Contact method</span>
        <select name="contact_method">
          <option value="">Choose a contact method</option>
${CONTACT_METHODS.map(
  (method) => `          <option value="${e(method)}"${old.contact_method === method ? ' selected' : ''}>${e(method)}</option>`,
).join('\n')}
        </select>
        ${fieldError(errors, 'contact_method')}
      </label>

      <label><span>Contact details</span>
        <input type="text" name="contact_details" maxlength="150" placeholder="your contact info" value="${e(old.contact_details)}" />
        ${fieldError(errors, 'contact_details')}
      </label>

      <button class="submit-btn" type="submit">${mode === 'edit' ? 'Save changes' : 'Post listing'}</button>
    </form>
  </main>`,
  });
}

seller.get('/post', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  return c.html(
    postPage({
      mode: 'create',
      old: { title: '', category: '', price: '', description: '', contact_method: '', contact_details: '' },
      errors: {},
      existingImages: [],
      csrf: await csrfField(c),
      listingId: null,
    }),
  );
});

seller.get('/post/:id', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('Listing not found.', 404);

  const listing = await row(
    db(c.env)
      .from('listings')
      .select('id,title,category,price,description,contact_method,contact_details,image_path,status')
      .eq('id', id)
      .eq('seller_id', Number(user.id))
      .in('status', ['available', 'sold'])
      .limit(1),
    'load listing for editing',
  );

  if (!listing) return c.text('Listing not found.', 404);

  return c.html(
    postPage({
      mode: 'edit',
      old: {
        title: String(listing.title ?? ''),
        category: String(listing.category ?? ''),
        price: String(listing.price ?? ''),
        description: String(listing.description ?? ''),
        contact_method: String(listing.contact_method ?? ''),
        contact_details: String(listing.contact_details ?? ''),
      },
      errors: {},
      existingImages: await existingImagesFor(c.env, listing),
      csrf: await csrfField(c),
      listingId: id,
    }),
  );
});

async function handleSave(c, user, listingId) {
  const form = await c.req.formData();
  if (!(await verifyCsrf(c, form.get('csrf')))) {
    return c.text('Your session expired. Go back, refresh the page and try again.', 419);
  }

  const mode = listingId === null ? 'create' : 'edit';
  let listing = null;
  let existingImages = [];

  if (listingId !== null) {
    listing = await row(
      db(c.env)
        .from('listings')
        .select('id,image_path')
        .eq('id', listingId)
        .eq('seller_id', Number(user.id))
        .in('status', ['available', 'sold'])
        .limit(1),
      'load listing before saving',
    );

    if (!listing) return c.text('Listing not found.', 404);
    existingImages = await existingImagesFor(c.env, listing);
  }

  // Photos the seller ticked for removal, matched against the photos this
  // listing actually has so a stray value cannot touch another object.
  const removedPhotoNames =
    mode === 'edit'
      ? new Set(
          form
            .getAll('removePhoto')
            .filter((value) => typeof value === 'string')
            .map((value) => String(value).split('/').pop())
            .filter((name) => name && existingImages.includes(name)),
        )
      : new Set();
  const keptImages = mode === 'edit' ? existingImages.filter((name) => !removedPhotoNames.has(name)) : [];
  const removedImages = mode === 'edit' ? existingImages.filter((name) => removedPhotoNames.has(name)) : [];

  const old = {
    title: String(form.get('title') ?? '').trim(),
    category: String(form.get('category') ?? '').trim(),
    price: String(form.get('price') ?? '').trim(),
    description: String(form.get('description') ?? '').trim(),
    contact_method: String(form.get('contact_method') ?? '').trim(),
    contact_details: String(form.get('contact_details') ?? '').trim(),
  };
  const errors = {};

  if (old.title.length < 3 || old.title.length > 100) errors.title = 'Title must be 3–100 characters.';
  if (!CATEGORIES[old.category]) errors.category = 'Choose a category.';
  if (!priceIsValid(old.price)) errors.price = 'Enter a valid price.';
  if (old.description.length > 1000) errors.description = 'Description is too long (max 1000 characters).';
  if (!CONTACT_METHODS.includes(old.contact_method)) errors.contact_method = 'Choose a contact method.';
  if (old.contact_details === '' || old.contact_details.length > 150) {
    errors.contact_details = 'Enter your contact details.';
  }

  if (mode === 'create') {
    const active = await count(
      db(c.env)
        .from('listings')
        .select('id', { count: 'exact', head: true })
        .eq('seller_id', Number(user.id))
        .eq('status', 'available'),
      'count active listings',
    );
    if (active >= 20) errors.title = 'You have reached the limit of 20 active listings.';
  }

  const slots = mode === 'create' ? MAX_LISTING_IMAGES : Math.max(0, MAX_LISTING_IMAGES - keptImages.length);
  const files = form.getAll('images').filter((file) => !isEmptyFile(file));
  let newKeys = [];

  // An edit must leave the listing with a cover photo, and ticking Remove is
  // what frees a slot for a replacement upload.
  if (mode === 'edit' && keptImages.length + files.length === 0) {
    errors.image = 'Keep at least one photo on your listing.';
  } else if (files.length > slots) {
    errors.image =
      slots === 0
        ? 'All photo slots are full. Tick Remove on a photo to add a replacement.'
        : `Choose no more than ${slots} new photo${slots === 1 ? '' : 's'}.`;
  }

  if (Object.keys(errors).length === 0) {
    const stored = await storeImages(c.env, files, 'listings', slots);
    if (stored.error) errors.image = stored.error;
    else newKeys = stored.keys;
  }

  if (Object.keys(errors).length > 0) {
    await deleteImages(c.env, newKeys);
    return c.html(
      postPage({
        mode,
        old,
        errors,
        existingImages,
        csrf: await csrfField(c),
        listingId,
      }),
    );
  }

  try {
    if (mode === 'create') {
      const primary = newKeys[0] ?? null;
      const extras = newKeys.slice(1);

      const inserted = await row(
        db(c.env).from('listings').insert({
          seller_id: Number(user.id),
          title: old.title,
          category: old.category,
          price: Number(old.price),
          description: old.description || null,
          contact_method: old.contact_method,
          contact_details: old.contact_details,
          image_path: primary,
        }).select('id'),
        'create listing',
      );
      const id = Number(inserted.id);

      if (extras.length) {
        await rows(
          db(c.env)
            .from('listing_extra_images')
            .insert(extras.map((key, index) => ({ listing_id: id, image_path: key, sort_order: index + 2 })))
            .select('id'),
          'add listing photos',
        );
      }
    } else {
      // The first photo the seller kept becomes the cover photo; if every photo
      // was ticked for removal, the first new upload takes that place.
      const primary = keptImages.length ? `listings/${keptImages[0]}` : (newKeys[0] ?? null);
      const extras = keptImages.length
        ? [...keptImages.slice(1).map((name) => `listings/${name}`), ...newKeys]
        : newKeys.slice(1);

      await rows(
        db(c.env)
          .from('listings')
          .update({
            title: old.title,
            category: old.category,
            price: Number(old.price),
            description: old.description || null,
            contact_method: old.contact_method,
            contact_details: old.contact_details,
            image_path: primary,
          })
          .eq('id', listingId)
          .eq('seller_id', Number(user.id))
          .in('status', ['available', 'sold'])
          .select('id'),
        'update listing',
      );

      // Rewrite the whole photo list: sort_order stays a compact 2..5 range.
      await rows(
        db(c.env).from('listing_extra_images').delete().eq('listing_id', listingId).select('id'),
        'clear listing photos',
      );

      if (extras.length) {
        await rows(
          db(c.env)
            .from('listing_extra_images')
            .insert(
              extras.map((key, index) => ({
                listing_id: listingId,
                image_path: key,
                sort_order: index + 2,
              })),
            )
            .select('id'),
          'save listing photos',
        );
      }

      await deleteImages(c.env, listingImageKeys(removedImages));
    }
  } catch (error) {
    await deleteImages(c.env, newKeys);
    console.error('Listing save failed.', error);
    errors.form = 'Could not save your listing. Please try again.';
    return c.html(
      postPage({ mode, old, errors, existingImages, csrf: await csrfField(c), listingId }),
    );
  }

  flash(c, mode === 'create' ? 'Your listing is live.' : 'Your listing has been updated.', 'success');
  return c.redirect('/my-listings');
}

seller.post('/post', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;
  return handleSave(c, user, null);
});

seller.post('/post/:id', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('Listing not found.', 404);
  return handleSave(c, user, id);
});

seller.get('/my-listings', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const mine = await rows(
    db(c.env)
      .from('listings')
      .select('id,title,price,status,image_path,created_at')
      .eq('seller_id', Number(user.id))
      .neq('status', 'removed')
      .order('created_at', { ascending: false }),
    'load my listings',
  );

  const csrf = await csrfField(c);
  const list = mine.length
    ? `    <section class="my-list">
${mine
  .map(
    (item) => `      <article class="my-item">
        <div class="my-thumb"${photoStyle(item.image_path)}></div>
        <div class="my-copy">
          <a href="/listing/${Number(item.id)}?from=my-listings">${e(item.title)}</a>
          <p>${e(peso(item.price))} · ${e(item.status.charAt(0).toUpperCase() + item.status.slice(1))} · ${e(timeAgo(item.created_at))}</p>
        </div>
        <form class="my-actions" method="post" action="/my-listings">
          ${csrf}
          <input type="hidden" name="id" value="${Number(item.id)}">
          <a class="edit-listing" href="/post/${Number(item.id)}">Edit</a>
${item.status === 'available'
  ? '          <button type="submit" name="action" value="sold">Mark sold</button>'
  : '          <button type="submit" name="action" value="available">Mark unsold</button>'}
          <button type="submit" name="action" value="delete" class="danger" onclick="return confirm('Delete this listing?')">Delete</button>
        </form>
      </article>`,
  )
  .join('\n')}
    </section>`
    : `    <section class="empty-state">
      <div class="empty-icon"><span>▣</span></div>
      <h2>Your listings will appear here</h2>
      <p>Share something useful with another UV student.</p>
    </section>`;

  return c.html(
    layout({
      title: 'My listings',
      bodyPage: 'my-listings',
      pageCss: ['mylisting'],
      content: `  <main class="page-shell">
    <header class="page-header">
      <p class="eyebrow">Your account</p>
      <h1>My listings</h1>
      <div class="total-badge">${mine.length} total</div>
    </header>

    ${flashHtml(takeFlash(c))}

${list}

${bottomNav('/my-listings')}
  </main>`,
    }),
  );
});

seller.post('/my-listings', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const body = await c.req.parseBody();
  if (!(await verifyCsrf(c, body.csrf))) {
    return c.text('Your session expired. Go back, refresh the page and try again.', 419);
  }

  const id = Number(body.id ?? 0);
  const action = typeof body.action === 'string' ? body.action : '';

  if (action === 'available' || action === 'sold') {
    const update = await rows(
      db(c.env)
        .from('listings')
        .update({ status: action })
        .eq('id', id)
        .eq('seller_id', Number(user.id))
        .in('status', ['available', 'sold'])
        .select('id'),
      'update listing status',
    );

    if (update.length > 0) {
      flash(
        c,
        action === 'sold' ? 'Marked as sold.' : 'Marked as unsold and returned to the dashboard.',
        'success',
      );
    } else {
      const current = await row(
        db(c.env)
          .from('listings')
          .select('status')
          .eq('id', id)
          .eq('seller_id', Number(user.id))
          .in('status', ['available', 'sold'])
          .limit(1),
        'load listing status',
      );

      flash(
        c,
        current?.status === action ? 'This listing already has that status.' : 'Could not update this listing status.',
        current?.status === action ? 'success' : 'error',
      );
    }
  } else if (action === 'delete') {
    const listing = await row(
      db(c.env).from('listings').select('image_path').eq('id', id).eq('seller_id', Number(user.id)).limit(1),
      'load listing before delete',
    );

    if (listing) {
      // Photo keys have to be read while the rows still exist: deleting the
      // listing cascades its listing_extra_images rows away.
      const photoKeys = await listingPhotoKeys(c, id, listing.image_path);

      const removed = await rows(
        db(c.env).from('listings').delete().eq('id', id).eq('seller_id', Number(user.id)).select('id'),
        'delete listing',
      );

      if (removed.length > 0) {
        await deleteListingPhotos(c, photoKeys);
        flash(c, 'Listing deleted.', 'success');
      }
    }
  }

  return c.redirect('/my-listings');
});

export default seller;
