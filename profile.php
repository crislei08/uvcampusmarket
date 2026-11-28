<?php
require __DIR__ . '/includes/bootstrap.php';
$user = require_member();

if (array_key_exists('avatar', $_GET)) {
    $avatarInput = $_GET['avatar'];
    $avatarId = is_string($avatarInput)
        ? filter_var($avatarInput, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]])
        : false;

    if ($avatarId === false) {
        http_response_code(404);
        exit('No image.');
    }

    $st = db()->prepare(
        "SELECT profile_image_path FROM users
         WHERE id = ? AND (? = 'admin' OR (is_disabled = 0 AND (status = 'approved' OR role = 'admin')))"
    );
    $st->execute([$avatarId, $user['role']]);
    $storedImage = $st->fetchColumn();
    $filename = profile_image_filename(is_string($storedImage) ? $storedImage : null);
    $path = $filename ? PROFILE_DIR . DIRECTORY_SEPARATOR . $filename : null;

    if (!$path || !is_file($path) || !is_readable($path)) {
        http_response_code(404);
        exit('No image.');
    }

    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($path);
    if (!is_string($mime) || !isset(IMAGE_TYPES[$mime])) {
        http_response_code(404);
        exit('No image.');
    }
    $fileSize = filesize($path);
    if ($fileSize === false) {
        http_response_code(404);
        exit('No image.');
    }

    header('Content-Type: ' . $mime);
    header('Content-Length: ' . $fileSize);
    header('X-Content-Type-Options: nosniff');
    header('Cache-Control: private, max-age=300');
    if (@readfile($path) === false) {
        error_log('Unable to stream a member profile image.');
    }
    exit;
}

$profileIdInput = $_GET['id'] ?? null;
$profileId = $profileIdInput === null
    ? (int) $user['id']
    : (is_string($profileIdInput)
        ? filter_var($profileIdInput, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]])
        : false);
if ($profileId === false) {
    http_response_code(404);
    exit('Profile not found.');
}

$st = db()->prepare(
    "SELECT id, full_name, student_no, program, bio, profile_image_path, status, role, is_disabled, created_at
       FROM users
      WHERE id = ? AND (? = 'admin' OR (is_disabled = 0 AND (status = 'approved' OR role = 'admin')))"
);
$st->execute([$profileId, $user['role']]);
$profile = $st->fetch();
if (!$profile) {
    http_response_code(404);
    exit('Profile not found.');
}

$isOwnProfile = (int) $profile['id'] === (int) $user['id'];
$profileUrl = $isOwnProfile ? 'profile.php' : 'profile.php?id=' . (int) $profile['id'];

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_verify();
    $actionInput = $_POST['action'] ?? '';
    $action = is_string($actionInput) ? $actionInput : '';

    if (in_array($action, ['upload', 'remove', 'save_bio', 'change_password'], true) && !$isOwnProfile) {
        http_response_code(403);
        exit('You cannot edit another member profile.');
    }

    if ($action === 'upload') {
        $file = $_FILES['profilePhoto'] ?? null;
        if (!is_array($file) || ($file['error'] ?? null) === UPLOAD_ERR_NO_FILE) {
            flash('Choose a profile photo to upload.');
        } elseif (
            !is_int($file['error'] ?? null)
            || !is_int($file['size'] ?? null)
            || !is_string($file['tmp_name'] ?? null)
        ) {
            flash('The uploaded image is invalid.');
        } else {
            [$newFilename, $uploadError] = save_image($file, PROFILE_DIR, MAX_IMAGE_UPLOAD_BYTES);
            if ($uploadError || !$newFilename) {
                flash($uploadError ?? 'Choose a profile photo to upload.');
            } else {
                $oldFilename = profile_image_filename($profile['profile_image_path'] ?? null);
                try {
                    db()->prepare('UPDATE users SET profile_image_path = ? WHERE id = ?')
                        ->execute([$newFilename, (int) $profile['id']]);
                } catch (PDOException) {
                    $newPath = PROFILE_DIR . DIRECTORY_SEPARATOR . $newFilename;
                    if (is_file($newPath) && !@unlink($newPath)) {
                        error_log('Unable to remove a profile image after a database update failure.');
                    }
                    error_log('Profile image update failed due to a database error.');
                    flash('Could not update your profile photo. Please try again.');
                    redirect($profileUrl);
                }

                if ($oldFilename && $oldFilename !== $newFilename) {
                    $oldPath = PROFILE_DIR . DIRECTORY_SEPARATOR . $oldFilename;
                    if (is_file($oldPath) && !@unlink($oldPath)) {
                        error_log('Unable to remove an old member profile image.');
                    }
                }
                flash('Your profile photo has been updated.', 'success');
            }
        }
    } elseif ($action === 'remove') {
        $oldFilename = profile_image_filename($profile['profile_image_path'] ?? null);
        try {
            db()->prepare('UPDATE users SET profile_image_path = NULL WHERE id = ?')
                ->execute([(int) $profile['id']]);
        } catch (PDOException) {
            error_log('Profile image removal failed due to a database error.');
            flash('Could not remove your profile photo. Please try again.');
            redirect($profileUrl);
        }

        if ($oldFilename) {
            $oldPath = PROFILE_DIR . DIRECTORY_SEPARATOR . $oldFilename;
            if (is_file($oldPath) && !@unlink($oldPath)) {
                error_log('Unable to remove a member profile image.');
            }
        }
        flash('Your profile photo has been removed.', 'success');
    } elseif ($action === 'save_bio') {
        $bioInput = $_POST['bio'] ?? '';
        if (!is_string($bioInput)) {
            flash('Bio must be text.');
        } elseif (mb_strlen(trim($bioInput)) > 500) {
            flash('Your bio must be 500 characters or fewer.');
        } else {
            $bio = trim($bioInput);
            try {
                db()->prepare('UPDATE users SET bio = ? WHERE id = ?')
                    ->execute([$bio === '' ? null : $bio, (int) $profile['id']]);
                flash('Your bio has been updated.', 'success');
            } catch (PDOException) {
                error_log('Profile bio update failed due to a database error.');
                flash('Could not update your bio. Please try again.');
            }
        }
    } elseif ($action === 'change_password') {
        $currentPasswordInput = $_POST['currentPassword'] ?? '';
        $newPasswordInput = $_POST['newPassword'] ?? '';
        $confirmPasswordInput = $_POST['confirmPassword'] ?? '';
        $currentPassword = is_string($currentPasswordInput) ? $currentPasswordInput : '';
        $newPassword = is_string($newPasswordInput) ? $newPasswordInput : '';
        $confirmPassword = is_string($confirmPasswordInput) ? $confirmPasswordInput : '';

        if ($currentPassword === '') {
            flash('Enter your current password.');
        } elseif (preg_match('/\A.{8,}\z/us', $newPassword) !== 1) {
            flash('Choose a new password with at least 8 characters.');
        } elseif (strlen($newPassword) > 72 || strpos($newPassword, "\0") !== false) {
            flash('Choose a new password no longer than 72 bytes and without unsupported characters.');
        } elseif ($newPassword !== $confirmPassword) {
            flash('The new passwords do not match.');
        } else {
            $pdo = db();
            try {
                $pdo->beginTransaction();
                $passwordQuery = $pdo->prepare('SELECT password_hash FROM users WHERE id = ? FOR UPDATE');
                $passwordQuery->execute([(int) $user['id']]);
                $currentHash = $passwordQuery->fetchColumn();

                if (!is_string($currentHash) || !password_verify($currentPassword, $currentHash)) {
                    $pdo->rollBack();
                    flash('Your current password is incorrect.');
                } elseif (password_verify($newPassword, $currentHash)) {
                    $pdo->rollBack();
                    flash('Choose a new password that is different from your current one.');
                } else {
                    $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?')
                        ->execute([password_hash($newPassword, PASSWORD_DEFAULT), (int) $user['id']]);
                    $pdo->prepare('DELETE FROM password_resets WHERE user_id = ?')
                        ->execute([(int) $user['id']]);
                    $pdo->commit();
                    session_regenerate_id(true);
                    flash('Your password has been changed.', 'success');
                }
            } catch (PDOException) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                error_log('Profile password change failed due to a database error.');
                flash('Could not change your password. Please try again.');
            }
        }
    } elseif ($action === 'review_user') {
        if ($isOwnProfile) {
            flash('You cannot review your own profile.');
        } else {
            $rating = review_rating($_POST['rating'] ?? null);
            $comment = review_comment($_POST['comment'] ?? null);
            if ($rating === null) {
                flash('Choose a rating from 1 to 5 stars.');
            } elseif ($comment === null) {
                flash('Feedback must be 600 characters or fewer.');
            } else {
                try {
                    db()->prepare(
                        'INSERT INTO user_reviews (target_user_id, reviewer_id, rating, comment_text)
                         VALUES (?, ?, ?, ?)
                         ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment_text = VALUES(comment_text), updated_at = CURRENT_TIMESTAMP'
                    )->execute([(int) $profile['id'], (int) $user['id'], $rating, $comment]);
                    flash('Your member feedback has been saved.', 'success');
                } catch (PDOException) {
                    error_log('Member feedback save failed due to a database error.');
                    flash('Could not save your feedback. Please try again.');
                }
            }
        }
    } elseif ($action === 'delete_user_review') {
        $reviewIdInput = $_POST['review_id'] ?? '';
        $reviewId = is_string($reviewIdInput)
            ? filter_var($reviewIdInput, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]])
            : false;
        if ($reviewId === false) {
            flash('That feedback could not be found.');
        } else {
            $delete = db()->prepare(
                'DELETE FROM user_reviews WHERE id = ? AND target_user_id = ? AND reviewer_id = ?'
            );
            $delete->execute([$reviewId, (int) $profile['id'], (int) $user['id']]);
            $deleted = $delete->rowCount() > 0;
            flash($deleted ? 'Your feedback has been removed.' : 'That feedback could not be found.', $deleted ? 'success' : 'error');
        }
    } else {
        http_response_code(400);
        exit('Invalid profile action.');
    }

    redirect($profileUrl);
}

$count = db()->prepare('SELECT COUNT(*) FROM listings WHERE seller_id = ? AND status = ?');
$count->execute([$profile['id'], 'available']);
$activeCount = (int) $count->fetchColumn();
$count->execute([$profile['id'], 'sold']);
$soldCount = (int) $count->fetchColumn();
$profileImage = profile_image_url($profile['profile_image_path'] ?? null, (int) $profile['id']);

$reviewStatsQuery = db()->prepare(
    "SELECT COUNT(*) AS review_count, AVG(r.rating) AS average_rating
       FROM user_reviews r
       JOIN users reviewer ON reviewer.id = r.reviewer_id
      WHERE r.target_user_id = ?
        AND reviewer.is_disabled = 0
        AND (reviewer.status = 'approved' OR reviewer.role = 'admin')"
);
$reviewStatsQuery->execute([(int) $profile['id']]);
$reviewStats = $reviewStatsQuery->fetch();
$reviewQuery = db()->prepare(
    "SELECT r.id, r.reviewer_id, r.rating, r.comment_text, r.created_at, r.updated_at,
            reviewer.full_name AS reviewer_name, reviewer.profile_image_path AS reviewer_image
       FROM user_reviews r
       JOIN users reviewer ON reviewer.id = r.reviewer_id
      WHERE r.target_user_id = ?
        AND reviewer.is_disabled = 0
        AND (reviewer.status = 'approved' OR reviewer.role = 'admin')
      ORDER BY r.updated_at DESC
      LIMIT 50"
);
$reviewQuery->execute([(int) $profile['id']]);
$userReviews = $reviewQuery->fetchAll();
$myReview = null;
if (!$isOwnProfile) {
    $myReviewQuery = db()->prepare(
        'SELECT id, rating, comment_text FROM user_reviews WHERE target_user_id = ? AND reviewer_id = ?'
    );
    $myReviewQuery->execute([(int) $profile['id'], (int) $user['id']]);
    $myReview = $myReviewQuery->fetch() ?: null;
}

$pageTitle = $isOwnProfile ? 'Profile' : $profile['full_name'] . ' | Profile';
$bodyPage = 'profile';
$pageCss = ['profile'];
require __DIR__ . '/includes/header.php';
?>
  <main class="page-shell">
    <header class="page-header">
      <p class="eyebrow"><?= $isOwnProfile ? 'Your account' : 'Campus member' ?></p>
      <h1><?= $isOwnProfile ? 'My profile' : 'Member profile' ?></h1>
    </header>

    <?php render_flash(); ?>

    <section class="profile-card">
      <div class="profile-avatar-wrap">
        <?php if ($isOwnProfile): ?>
          <button class="avatar avatar-trigger<?= $profileImage ? ' has-image' : '' ?>" type="button" data-dialog-open="profile-edit-dialog" aria-label="Edit profile photo and bio">
            <?php if ($profileImage): ?><img src="<?= e($profileImage) ?>" alt=""><?php else: ?><?= e(initial($profile['full_name'])) ?><?php endif; ?>
          </button>
          <button class="profile-menu-trigger" type="button" data-dialog-open="profile-edit-dialog" aria-label="Open profile settings">⋯</button>
        <?php else: ?>
          <div class="avatar<?= $profileImage ? ' has-image' : '' ?>">
            <?php if ($profileImage): ?><img src="<?= e($profileImage) ?>" alt=""><?php else: ?><?= e(initial($profile['full_name'])) ?><?php endif; ?>
          </div>
        <?php endif; ?>
      </div>
      <div class="identity">
        <div class="name-row"><h2><?= e($profile['full_name']) ?></h2></div>
        <div class="meta"><?= e($profile['program']) ?></div>
        <?php if ($isOwnProfile): ?><div class="student-id">UV ID: <?= e($profile['student_no']) ?></div><?php endif; ?>
        <div class="verified">✓ <?= $profile['role'] === 'admin' ? 'Administrator' : 'Verified student' ?></div>
      </div>
    </section>

    <section class="profile-bio-panel">
      <h2>About</h2>
      <?php if (trim((string) $profile['bio']) !== ''): ?>
        <p><?= nl2br(e($profile['bio'])) ?></p>
      <?php elseif ($isOwnProfile): ?>
        <button class="add-bio-button" type="button" data-dialog-open="profile-edit-dialog">Add a short bio</button>
      <?php else: ?>
        <p class="empty-note">No bio added yet.</p>
      <?php endif; ?>
    </section>

    <?php if ($isOwnProfile): ?>
      <dialog class="profile-edit-dialog" id="profile-edit-dialog" aria-labelledby="profile-edit-title">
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
          <form class="compact-photo-form" method="post" action="profile.php" enctype="multipart/form-data">
            <?= csrf_field() ?>
            <input type="hidden" name="action" value="upload">
            <label class="photo-file-choice">
              <span>Choose photo</span>
              <input type="file" name="profilePhoto" accept="image/jpeg,image/png,image/webp" required>
            </label>
            <button class="profile-photo-submit" type="submit">Save photo</button>
          </form>
          <?php if ($profileImage): ?>
            <form method="post" action="profile.php">
              <?= csrf_field() ?>
              <input type="hidden" name="action" value="remove">
              <button class="profile-photo-remove" type="submit">Remove photo</button>
            </form>
          <?php endif; ?>
        </section>
        <section class="dialog-section">
          <h3>Bio</h3>
          <form class="bio-form" method="post" action="profile.php">
            <?= csrf_field() ?>
            <input type="hidden" name="action" value="save_bio">
            <label for="profile-bio">Tell members a little about yourself</label>
            <textarea id="profile-bio" name="bio" maxlength="500" rows="4" placeholder="Your program, interests, or what you are looking for..."><?= e((string) $profile['bio']) ?></textarea>
            <span class="bio-character-limit">Up to 500 characters</span>
            <button class="profile-photo-submit" type="submit">Save bio</button>
          </form>
        </section>
        <section class="dialog-section">
          <h3>Change password</h3>
          <p>Confirm your current password before choosing a new one.</p>
          <form class="password-change-form" method="post" action="profile.php">
            <?= csrf_field() ?>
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
      </dialog>
    <?php endif; ?>

    <section class="community-feedback">
      <header class="feedback-heading">
        <div>
          <p class="eyebrow">Community feedback</p>
          <h2>Member ratings</h2>
        </div>
        <div class="feedback-average">
          <strong><?= (int) $reviewStats['review_count'] ? e(number_format((float) $reviewStats['average_rating'], 1)) . ' / 5' : 'No ratings' ?></strong>
          <span><?= (int) $reviewStats['review_count'] ?> <?= (int) $reviewStats['review_count'] === 1 ? 'review' : 'reviews' ?></span>
        </div>
      </header>
      <p class="feedback-disclaimer">Community feedback is not verified proof of a completed transaction. Please keep comments honest and respectful.</p>

      <?php if (!$isOwnProfile): ?>
        <form class="feedback-form" method="post" action="<?= e($profileUrl) ?>">
          <?= csrf_field() ?>
          <input type="hidden" name="action" value="review_user">
          <h3><?= $myReview ? 'Update your feedback' : 'Rate this member' ?></h3>
          <fieldset class="rating-fieldset">
            <legend>Your rating</legend>
            <div class="rating-options">
              <?php for ($star = 5; $star >= 1; $star--): ?>
                <label data-rating="<?= $star ?>">
                  <input type="radio" name="rating" value="<?= $star ?>"<?= (int) ($myReview['rating'] ?? 0) === $star ? ' checked' : '' ?> required>
                  <span aria-hidden="true">★</span>
                  <span class="screen-reader-only"><?= $star ?> <?= $star === 1 ? 'star' : 'stars' ?></span>
                </label>
              <?php endfor; ?>
            </div>
          </fieldset>
          <label class="feedback-comment-label" for="member-feedback-comment">Comment <span>(optional, 600 characters max)</span></label>
          <textarea id="member-feedback-comment" name="comment" maxlength="600" rows="3" placeholder="Share respectful, useful feedback..."><?= e((string) ($myReview['comment_text'] ?? '')) ?></textarea>
          <button class="feedback-submit" type="submit"><?= $myReview ? 'Update feedback' : 'Post feedback' ?></button>
        </form>
      <?php endif; ?>

      <div class="feedback-list">
        <?php if (!$userReviews): ?>
          <p class="empty-note">No member feedback yet.</p>
        <?php endif; ?>
        <?php foreach ($userReviews as $review): ?>
          <?php $reviewerImage = profile_image_url($review['reviewer_image'], (int) $review['reviewer_id']); ?>
          <article class="feedback-card">
            <header class="feedback-author">
              <a class="reviewer-link" href="profile.php?id=<?= (int) $review['reviewer_id'] ?>">
                <span class="reviewer-avatar<?= $reviewerImage ? ' has-image' : '' ?>">
                  <?php if ($reviewerImage): ?><img src="<?= e($reviewerImage) ?>" alt=""><?php else: ?><?= e(initial($review['reviewer_name'])) ?><?php endif; ?>
                </span>
                <span><?= e($review['reviewer_name']) ?></span>
              </a>
              <time datetime="<?= e($review['updated_at']) ?>"><?= e(time_ago($review['updated_at'])) ?></time>
            </header>
            <div class="feedback-stars" aria-label="<?= (int) $review['rating'] ?> out of 5 stars">
              <?= str_repeat('★', (int) $review['rating']) . str_repeat('☆', 5 - (int) $review['rating']) ?>
            </div>
            <?php if ($review['comment_text'] !== ''): ?>
              <p class="feedback-comment"><?= nl2br(e($review['comment_text'])) ?></p>
            <?php endif; ?>
            <?php if ((int) $review['reviewer_id'] === (int) $user['id']): ?>
              <form class="feedback-delete-form" method="post" action="<?= e($profileUrl) ?>">
                <?= csrf_field() ?>
                <input type="hidden" name="action" value="delete_user_review">
                <input type="hidden" name="review_id" value="<?= (int) $review['id'] ?>">
                <button type="submit">Delete your feedback</button>
              </form>
            <?php endif; ?>
          </article>
        <?php endforeach; ?>
      </div>
    </section>

    <section class="stats-grid">
      <div class="stat-box"><div class="stat-number"><?= $activeCount ?></div><div class="stat-label">Active listings</div></div>
      <div class="stat-box"><div class="stat-number"><?= $soldCount ?></div><div class="stat-label">Items sold</div></div>
      <div class="stat-box"><div class="stat-number"><?= e(date('Y', strtotime($profile['created_at']))) ?></div><div class="stat-label">Member since</div></div>
    </section>

    <section class="info-panel">
      <?php if ($isOwnProfile): ?>
        <a class="row-link" href="mylisting.php"><span>My listings</span><span class="arrow">→</span></a>
      <?php endif; ?>
      <div class="row-link muted">
        <span>About UV CampusMarket</span>
        <span class="sub">Student marketplace · v1.0</span>
      </div>
      <?php if ($isOwnProfile): ?>
        <form method="post" action="logout.php" class="signout-form">
          <?= csrf_field() ?>
          <button class="signout" type="submit">Sign out</button>
        </form>
      <?php endif; ?>
    </section>

<?php $active = 'profile.php'; require __DIR__ . '/includes/bottom_nav.php'; ?>
  </main>
<?php require __DIR__ . '/includes/footer.php';
