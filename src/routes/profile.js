// Member profiles, avatars, bio, password change and member feedback
// (ported from profile.php).
import { Hono } from 'hono';
import {
  currentUser,
  csrfField,
  flash,
  hashPassword,
  memberGuard,
  takeFlash,
  verifyCsrf,
  verifyPassword,
} from '../lib/session.js';
import {
  bottomNav,
  e,
  flashHtml,
  initial,
  layout,
  nl2br,
  profileImageUrl,
  stars,
  timeAgo,
  yearOf,
} from '../lib/html.js';
import { deleteImages, isEmptyFile, serveImage, storeImage } from '../lib/images.js';

const profile = new Hono();

function reviewRating(value) {
  const rating = Number.parseInt(String(value ?? ''), 10);
  return Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;
}

function reviewComment(value) {
  if (typeof value !== 'string') return null;
  const comment = value.trim();
  return comment.length <= 600 ? comment : null;
}

function validFilename(value) {
  return typeof value === 'string' && /^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(value) ? value : null;
}

profile.get('/profile/avatar/:id', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.text('No image.', 404);

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('No image.', 404);

  const row = await c.env.DB.prepare(
    `SELECT profile_image_path FROM users
      WHERE id = ? AND (? = 'admin' OR (is_disabled = 0 AND (status = 'approved' OR role = 'admin')))`,
  )
    .bind(id, user.role)
    .first();

  const filename = validFilename(row?.profile_image_path);
  if (!filename) return c.text('No image.', 404);

  return serveImage(c, `profiles/${filename}`, {
    cacheControl: 'private, max-age=300',
    seedBase: '/seed/profile_photos',
  });
});

async function handleProfilePost(c, user, profileRow) {
  const form = await c.req.formData();
  if (!(await verifyCsrf(c, form.get('csrf')))) {
    return c.text('Your session expired. Go back, refresh the page and try again.', 419);
  }

  const isOwnProfile = Number(profileRow.id) === Number(user.id);
  const profileUrl = isOwnProfile ? '/profile' : `/profile/${Number(profileRow.id)}`;
  const action = typeof form.get('action') === 'string' ? form.get('action') : '';

  const ownActions = ['upload', 'remove', 'save_bio', 'save_email', 'change_password'];
  if (ownActions.includes(action) && !isOwnProfile) {
    return c.text('You cannot edit another member profile.', 403);
  }

  if (action === 'upload') {
    const file = form.get('profilePhoto');
    if (isEmptyFile(file)) {
      flash(c, 'Choose a profile photo to upload.');
    } else {
      const { key, error } = await storeImage(c.env, file, 'profiles');
      if (error || !key) {
        flash(c, error ?? 'Choose a profile photo to upload.');
      } else {
        const previous = validFilename(profileRow.profile_image_path);
        try {
          await c.env.DB.prepare('UPDATE users SET profile_image_path = ? WHERE id = ?')
            .bind(key.split('/').pop(), Number(profileRow.id))
            .run();
        } catch (dbError) {
          console.error('Profile image update failed.', dbError);
          await deleteImages(c.env, [key]);
          flash(c, 'Could not update your profile photo. Please try again.');
          return c.redirect(profileUrl);
        }

        if (previous && previous !== key.split('/').pop()) {
          await deleteImages(c.env, [`profiles/${previous}`]);
        }
        flash(c, 'Your profile photo has been updated.', 'success');
      }
    }
  } else if (action === 'remove') {
    const previous = validFilename(profileRow.profile_image_path);
    await c.env.DB.prepare('UPDATE users SET profile_image_path = NULL WHERE id = ?')
      .bind(Number(profileRow.id))
      .run();
    if (previous) await deleteImages(c.env, [`profiles/${previous}`]);
    flash(c, 'Your profile photo has been removed.', 'success');
  } else if (action === 'save_bio') {
    const bio = String(form.get('bio') ?? '').trim();
    if (bio.length > 500) {
      flash(c, 'Your bio must be 500 characters or fewer.');
    } else {
      await c.env.DB.prepare('UPDATE users SET bio = ? WHERE id = ?')
        .bind(bio === '' ? null : bio, Number(profileRow.id))
        .run();
      flash(c, 'Your bio has been updated.', 'success');
    }
  } else if (action === 'save_email') {
    const email = String(form.get('email') ?? '').trim().toLowerCase();

    if (email === '') {
      await c.env.DB.prepare('UPDATE users SET email = NULL WHERE id = ?')
        .bind(Number(profileRow.id))
        .run();
      flash(c, 'Your password recovery email has been removed.', 'success');
    } else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 150) {
      flash(c, 'Enter a valid email address, for example student@uv.edu.ph.');
    } else {
      const clash = await c.env.DB.prepare('SELECT id FROM users WHERE LOWER(email) = ? AND id <> ?')
        .bind(email, Number(profileRow.id))
        .first();

      if (clash) {
        flash(c, 'That email address is already used by another account.');
      } else {
        await c.env.DB.prepare('UPDATE users SET email = ? WHERE id = ?')
          .bind(email, Number(profileRow.id))
          .run();
        flash(
          c,
          `Password recovery email saved as ${email}. You can now reset your own password from the sign-in page.`,
          'success',
        );
      }
    }
  } else if (action === 'change_password') {
    const currentPassword = String(form.get('currentPassword') ?? '');
    const newPassword = String(form.get('newPassword') ?? '');
    const confirmPassword = String(form.get('confirmPassword') ?? '');

    if (currentPassword === '') {
      flash(c, 'Enter your current password.');
    } else if (newPassword.length < 8) {
      flash(c, 'Choose a new password with at least 8 characters.');
    } else if (new TextEncoder().encode(newPassword).length > 72 || newPassword.includes('\0')) {
      flash(c, 'Choose a new password no longer than 72 bytes and without unsupported characters.');
    } else if (newPassword !== confirmPassword) {
      flash(c, 'The new passwords do not match.');
    } else {
      const row = await c.env.DB.prepare('SELECT password_hash FROM users WHERE id = ?')
        .bind(Number(user.id))
        .first();

      if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
        flash(c, 'Your current password is incorrect.');
      } else if (await verifyPassword(newPassword, row.password_hash)) {
        flash(c, 'Choose a new password that is different from your current one.');
      } else {
        await c.env.DB.batch([
          c.env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(
            await hashPassword(newPassword),
            Number(user.id),
          ),
          c.env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(Number(user.id)),
        ]);
        flash(c, 'Your password has been changed.', 'success');
      }
    }
  } else if (action === 'review_user') {
    if (isOwnProfile) {
      flash(c, 'You cannot review your own profile.');
    } else {
      const rating = reviewRating(form.get('rating'));
      const comment = reviewComment(form.get('comment'));
      if (rating === null) {
        flash(c, 'Choose a rating from 1 to 5 stars.');
      } else if (comment === null) {
        flash(c, 'Feedback must be 600 characters or fewer.');
      } else {
        await c.env.DB.prepare(
          `INSERT INTO user_reviews (target_user_id, reviewer_id, rating, comment_text)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (target_user_id, reviewer_id) DO UPDATE SET
             rating = excluded.rating,
             comment_text = excluded.comment_text,
             updated_at = CURRENT_TIMESTAMP`,
        )
          .bind(Number(profileRow.id), Number(user.id), rating, comment)
          .run();
        flash(c, 'Your member feedback has been saved.', 'success');
      }
    }
  } else if (action === 'delete_user_review') {
    const reviewId = Number.parseInt(String(form.get('review_id') ?? ''), 10);
    if (!Number.isInteger(reviewId) || reviewId < 1) {
      flash(c, 'That feedback could not be found.');
    } else {
      const result = await c.env.DB.prepare(
        'DELETE FROM user_reviews WHERE id = ? AND target_user_id = ? AND reviewer_id = ?',
      )
        .bind(reviewId, Number(profileRow.id), Number(user.id))
        .run();
      const deleted = Number(result.meta?.changes ?? 0) > 0;
      flash(
        c,
        deleted ? 'Your feedback has been removed.' : 'That feedback could not be found.',
        deleted ? 'success' : 'error',
      );
    }
  } else {
    return c.text('Invalid profile action.', 400);
  }

  return c.redirect(profileUrl);
}

async function renderProfile(c, user, profileRow) {
  const isOwnProfile = Number(profileRow.id) === Number(user.id);
  const profileUrl = isOwnProfile ? '/profile' : `/profile/${Number(profileRow.id)}`;
  const csrf = await csrfField(c);

  const activeCount = await c.env.DB.prepare(
    'SELECT COUNT(*) AS total FROM listings WHERE seller_id = ? AND status = ?',
  )
    .bind(Number(profileRow.id), 'available')
    .first();
  const soldCount = await c.env.DB.prepare(
    'SELECT COUNT(*) AS total FROM listings WHERE seller_id = ? AND status = ?',
  )
    .bind(Number(profileRow.id), 'sold')
    .first();

  const profileImage = profileImageUrl(profileRow.profile_image_path, profileRow.id);
  const reviewFilter = `reviewer.is_disabled = 0 AND (reviewer.status = 'approved' OR reviewer.role = 'admin')`;

  const reviewStats = await c.env.DB.prepare(
    `SELECT COUNT(*) AS review_count, AVG(r.rating) AS average_rating
       FROM user_reviews r JOIN users reviewer ON reviewer.id = r.reviewer_id
      WHERE r.target_user_id = ? AND ${reviewFilter}`,
  )
    .bind(Number(profileRow.id))
    .first();

  const { results: userReviews } = await c.env.DB.prepare(
    `SELECT r.id, r.reviewer_id, r.rating, r.comment_text, r.created_at, r.updated_at,
            reviewer.full_name AS reviewer_name, reviewer.profile_image_path AS reviewer_image
       FROM user_reviews r JOIN users reviewer ON reviewer.id = r.reviewer_id
      WHERE r.target_user_id = ? AND ${reviewFilter}
      ORDER BY r.updated_at DESC LIMIT 50`,
  )
    .bind(Number(profileRow.id))
    .all();

  let myReview = null;
  if (!isOwnProfile) {
    myReview =
      (await c.env.DB.prepare(
        'SELECT id, rating, comment_text FROM user_reviews WHERE target_user_id = ? AND reviewer_id = ?',
      )
        .bind(Number(profileRow.id), Number(user.id))
        .first()) ?? null;
  }

  const reviewCount = Number(reviewStats?.review_count ?? 0);

  const avatarBlock = isOwnProfile
    ? `        <button class="avatar avatar-trigger${profileImage ? ' has-image' : ''}" type="button" data-dialog-open="profile-edit-dialog" aria-label="Edit profile photo and bio">
          ${profileImage ? `<img src="${e(profileImage)}" alt="">` : e(initial(profileRow.full_name))}
        </button>
        <button class="profile-menu-trigger" type="button" data-dialog-open="profile-edit-dialog" aria-label="Open profile settings">⋯</button>`
    : `        <div class="avatar${profileImage ? ' has-image' : ''}">
          ${profileImage ? `<img src="${e(profileImage)}" alt="">` : e(initial(profileRow.full_name))}
        </div>`;

  const editDialog = isOwnProfile
    ? `      <dialog class="profile-edit-dialog" id="profile-edit-dialog" aria-labelledby="profile-edit-title">
        <header class="dialog-heading">
          <div>
            <p class="eyebrow">Your account</p>
            <h2 id="profile-edit-title">Edit profile</h2>
          </div>
          <button class="dialog-close" type="button" data-dialog-close aria-label="Close profile editor">×</button>
        </header>
        <section class="dialog-section">
          <h3>Profile photo</h3>
          <p>Shown to signed-in members. JPG, PNG, or WebP · maximum 5 MB.</p>
          <form class="compact-photo-form" method="post" action="/profile" enctype="multipart/form-data">
            ${csrf}
            <input type="hidden" name="action" value="upload">
            <label class="photo-file-choice">
              <span>Choose photo</span>
              <input type="file" name="profilePhoto" accept="image/jpeg,image/png,image/webp" required>
            </label>
            <button class="profile-photo-submit" type="submit">Save photo</button>
          </form>
${profileImage
  ? `          <form method="post" action="/profile">
            ${csrf}
            <input type="hidden" name="action" value="remove">
            <button class="profile-photo-remove" type="submit">Remove photo</button>
          </form>
`
  : ''}        </section>
        <section class="dialog-section">
          <h3>Bio</h3>
          <form class="bio-form" method="post" action="/profile">
            ${csrf}
            <input type="hidden" name="action" value="save_bio">
            <label for="profile-bio">Tell members a little about yourself</label>
            <textarea id="profile-bio" name="bio" maxlength="500" rows="4" placeholder="Your program, interests, or what you are looking for...">${e(profileRow.bio ?? '')}</textarea>
            <span class="bio-character-limit">Up to 500 characters</span>
            <button class="profile-photo-submit" type="submit">Save bio</button>
          </form>
        </section>
        <section class="dialog-section">
          <h3>Password recovery email</h3>
          <p>${
            profileRow.email
              ? `A reset code is sent to ${e(profileRow.email)} when you use “Forgot password?”.`
              : 'Add an email so you can reset your own password from the sign-in page.'
          } Only you and the admins see it; other members never do.</p>
          <form class="recovery-email-form" method="post" action="/profile">
            ${csrf}
            <input type="hidden" name="action" value="save_email">
            <label for="profile-email">Email address</label>
            <input id="profile-email" name="email" type="email" autocomplete="email" maxlength="150" placeholder="you@uv.edu.ph" value="${e(profileRow.email ?? '')}">
            <span class="bio-character-limit">Leave it empty and save to remove your address.</span>
            <button class="profile-photo-submit" type="submit">Save email</button>
          </form>
        </section>
        <section class="dialog-section">
          <h3>Change password</h3>
          <p>Confirm your current password before choosing a new one.</p>
          <form class="password-change-form" method="post" action="/profile">
            ${csrf}
            <input type="hidden" name="action" value="change_password">
            <label for="current-password">Current password</label>
            <span class="password-input-wrap">
              <input id="current-password" name="currentPassword" type="password" autocomplete="current-password" required>
              <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="current-password" aria-pressed="false">Show</button>
            </span>
            <label for="new-profile-password">New password</label>
            <span class="password-input-wrap">
              <input id="new-profile-password" name="newPassword" type="password" autocomplete="new-password" minlength="8" required>
              <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="new-profile-password" aria-pressed="false">Show</button>
            </span>
            <label for="confirm-profile-password">Confirm new password</label>
            <span class="password-input-wrap">
              <input id="confirm-profile-password" name="confirmPassword" type="password" autocomplete="new-password" minlength="8" required>
              <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="confirm-profile-password" aria-pressed="false">Show</button>
            </span>
            <span class="password-change-hint">Use at least 8 characters. Your current reset links will stop working.</span>
            <button class="profile-photo-submit" type="submit">Change password</button>
          </form>
        </section>
      </dialog>`
    : '';

  const feedbackForm = !isOwnProfile
    ? `        <form class="feedback-form" method="post" action="${e(profileUrl)}">
          ${csrf}
          <input type="hidden" name="action" value="review_user">
          <h3>${myReview ? 'Update your feedback' : 'Rate this member'}</h3>
          <fieldset class="rating-fieldset">
            <legend>Your rating</legend>
            <div class="rating-options">
${[5, 4, 3, 2, 1]
  .map(
    (star) => `              <label data-rating="${star}">
                <input type="radio" name="rating" value="${star}"${Number(myReview?.rating ?? 0) === star ? ' checked' : ''} required>
                <span aria-hidden="true">★</span>
                <span class="screen-reader-only">${star} ${star === 1 ? 'star' : 'stars'}</span>
              </label>`,
  )
  .join('\n')}
            </div>
          </fieldset>
          <label class="feedback-comment-label" for="member-feedback-comment">Comment <span>(optional, 600 characters max)</span></label>
          <textarea id="member-feedback-comment" name="comment" maxlength="600" rows="3" placeholder="Share respectful, useful feedback...">${e(myReview?.comment_text ?? '')}</textarea>
          <button class="feedback-submit" type="submit">${myReview ? 'Update feedback' : 'Post feedback'}</button>
        </form>
`
    : '';

  return layout({
    title: isOwnProfile ? 'Profile' : `${profileRow.full_name} | Profile`,
    bodyPage: 'profile',
    pageCss: ['profile'],
    content: `  <main class="page-shell">
    <header class="page-header">
      <p class="eyebrow">${isOwnProfile ? 'Your account' : 'Campus member'}</p>
      <h1>${isOwnProfile ? 'My profile' : 'Member profile'}</h1>
    </header>

    ${flashHtml(takeFlash(c))}

    <section class="profile-card">
      <div class="profile-avatar-wrap">
${avatarBlock}
      </div>
      <div class="identity">
        <div class="name-row"><h2>${e(profileRow.full_name)}</h2></div>
        <div class="meta">${e(profileRow.program)}</div>
${isOwnProfile ? `        <div class="student-id">UV ID: ${e(profileRow.student_no)}</div>\n` : ''}        <div class="verified">✓ ${profileRow.role === 'admin' ? 'Administrator' : 'Verified student'}</div>
      </div>
    </section>

    <section class="profile-bio-panel">
      <h2>About</h2>
${String(profileRow.bio ?? '').trim() !== ''
  ? `      <p>${nl2br(profileRow.bio)}</p>`
  : isOwnProfile
    ? '      <button class="add-bio-button" type="button" data-dialog-open="profile-edit-dialog">Add a short bio</button>'
    : '      <p class="empty-note">No bio added yet.</p>'}
    </section>

${editDialog}

    <section class="community-feedback">
      <header class="feedback-heading">
        <div>
          <p class="eyebrow">Community feedback</p>
          <h2>Member ratings</h2>
        </div>
        <div class="feedback-average">
          <strong>${reviewCount ? `${e(Number(reviewStats.average_rating).toFixed(1))} / 5` : 'No ratings'}</strong>
          <span>${reviewCount} ${reviewCount === 1 ? 'review' : 'reviews'}</span>
        </div>
      </header>
      <p class="feedback-disclaimer">Community feedback is not verified proof of a completed transaction. Please keep comments honest and respectful.</p>

${feedbackForm}
      <div class="feedback-list">
${userReviews.length === 0 ? '        <p class="empty-note">No member feedback yet.</p>\n' : ''}${userReviews
    .map((review) => {
      const reviewerImage = profileImageUrl(review.reviewer_image, review.reviewer_id);
      return `        <article class="feedback-card">
          <header class="feedback-author">
            <a class="reviewer-link" href="/profile/${Number(review.reviewer_id)}">
              <span class="reviewer-avatar${reviewerImage ? ' has-image' : ''}">
                ${reviewerImage ? `<img src="${e(reviewerImage)}" alt="">` : e(initial(review.reviewer_name))}
              </span>
              <span>${e(review.reviewer_name)}</span>
            </a>
            <time datetime="${e(review.updated_at)}">${e(timeAgo(review.updated_at))}</time>
          </header>
          <div class="feedback-stars" aria-label="${Number(review.rating)} out of 5 stars">
            ${stars(review.rating)}
          </div>
${String(review.comment_text ?? '') !== '' ? `          <p class="feedback-comment">${nl2br(review.comment_text)}</p>\n` : ''}${
        Number(review.reviewer_id) === Number(user.id)
          ? `          <form class="feedback-delete-form" method="post" action="${e(profileUrl)}">
            ${csrf}
            <input type="hidden" name="action" value="delete_user_review">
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

    <section class="stats-grid">
      <div class="stat-box"><div class="stat-number">${Number(activeCount?.total ?? 0)}</div><div class="stat-label">Active listings</div></div>
      <div class="stat-box"><div class="stat-number">${Number(soldCount?.total ?? 0)}</div><div class="stat-label">Items sold</div></div>
      <div class="stat-box"><div class="stat-number">${e(yearOf(profileRow.created_at))}</div><div class="stat-label">Member since</div></div>
    </section>

    <section class="info-panel">
${isOwnProfile ? '      <a class="row-link" href="/my-listings"><span>My listings</span><span class="arrow">→</span></a>\n' : ''}      <div class="row-link muted">
        <span>About UV CampusMarket</span>
        <span class="sub">Student marketplace · v1.0</span>
      </div>
${isOwnProfile
  ? `      <form method="post" action="/logout" class="signout-form">
        ${csrf}
        <button class="signout" type="submit">Sign out</button>
      </form>
`
  : ''}    </section>

${bottomNav('/profile')}
  </main>`,
  });
}

async function loadProfileRow(c, user, id) {
  return c.env.DB.prepare(
    `SELECT id, full_name, student_no, program, email, bio, profile_image_path, status, role, is_disabled, created_at
       FROM users
      WHERE id = ? AND (? = 'admin' OR (is_disabled = 0 AND (status = 'approved' OR role = 'admin')))`,
  )
    .bind(id, user.role)
    .first();
}

profile.get('/profile', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const row = await loadProfileRow(c, user, Number(user.id));
  if (!row) return c.text('Profile not found.', 404);
  return c.html(await renderProfile(c, user, row));
});

profile.get('/profile/:id', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('Profile not found.', 404);

  const row = await loadProfileRow(c, user, id);
  if (!row) return c.text('Profile not found.', 404);

  if (id === Number(user.id)) return c.redirect('/profile');
  return c.html(await renderProfile(c, user, row));
});

profile.post('/profile', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const row = await loadProfileRow(c, user, Number(user.id));
  if (!row) return c.text('Profile not found.', 404);
  return handleProfilePost(c, user, row);
});

profile.post('/profile/:id', async (c) => {
  const user = await currentUser(c);
  const guard = await memberGuard(c, user);
  if (guard) return guard;

  const id = Number.parseInt(c.req.param('id'), 10);
  if (!Number.isInteger(id) || id < 1) return c.text('Profile not found.', 404);

  const row = await loadProfileRow(c, user, id);
  if (!row) return c.text('Profile not found.', 404);
  return handleProfilePost(c, user, row);
});

export default profile;
