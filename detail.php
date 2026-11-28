<?php
require __DIR__ . '/includes/bootstrap.php';
$user = require_member();
$backRoute = $user['role'] === 'admin' ? 'admin.php?view=dashboard' : 'home.php';

$listingIdInput = $_GET['id'] ?? '';
$id = is_string($listingIdInput)
    ? filter_var($listingIdInput, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]])
    : false;
if ($id === false) {
    http_response_code(404);
    exit('Listing not found.');
}

$st = db()->prepare(
    "SELECT l.*, u.full_name AS seller_name, u.program AS seller_program,
            u.profile_image_path AS seller_profile_image, u.is_disabled AS seller_disabled
       FROM listings l JOIN users u ON u.id = l.seller_id
      WHERE l.id = ? AND u.status = 'approved' AND (u.is_disabled = 0 OR ? = 'admin')"
);
$st->execute([$id, $user['role']]);
$item = $st->fetch();

$canSeeRemoved = $item && ($user['role'] === 'admin' || (int) $item['seller_id'] === (int) $user['id']);
if (!$item || ($item['status'] === 'removed' && !$canSeeRemoved)) {
    http_response_code(404);
    flash('That listing is no longer available.');
    redirect($backRoute);
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_verify();
    $actionInput = $_POST['action'] ?? '';
    $action = is_string($actionInput) ? $actionInput : '';

    if ($action === 'save_listing_review') {
        if ((int) $item['seller_id'] === (int) $user['id']) {
            flash('You cannot review your own listing.');
        } elseif ($item['status'] === 'removed' || (int) $item['seller_disabled'] === 1) {
            flash('Feedback is unavailable for this listing.');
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
                        'INSERT INTO listing_reviews (listing_id, reviewer_id, rating, comment_text)
                         VALUES (?, ?, ?, ?)
                         ON DUPLICATE KEY UPDATE rating = VALUES(rating), comment_text = VALUES(comment_text), updated_at = CURRENT_TIMESTAMP'
                    )->execute([$id, (int) $user['id'], $rating, $comment]);
                    flash('Your listing feedback has been saved.', 'success');
                } catch (PDOException) {
                    error_log('Listing feedback save failed due to a database error.');
                    flash('Could not save your feedback. Please try again.');
                }
            }
        }
    } elseif ($action === 'delete_listing_review') {
        $reviewIdInput = $_POST['review_id'] ?? '';
        $reviewId = is_string($reviewIdInput)
            ? filter_var($reviewIdInput, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]])
            : false;
        if ($reviewId === false) {
            flash('That feedback could not be found.');
        } else {
            $delete = db()->prepare(
                'DELETE FROM listing_reviews WHERE id = ? AND listing_id = ? AND reviewer_id = ?'
            );
            $delete->execute([$reviewId, $id, (int) $user['id']]);
            $deleted = $delete->rowCount() > 0;
            flash($deleted ? 'Your feedback has been removed.' : 'That feedback could not be found.', $deleted ? 'success' : 'error');
        }
    } else {
        http_response_code(400);
        exit('Invalid listing action.');
    }

    redirect('detail.php?id=' . $id);
}

$listingImages = [];
if (is_string($item['image_path']) && $item['image_path'] !== '') {
    $listingImages[] = basename($item['image_path']);
}
$extraImagesQuery = db()->prepare(
    'SELECT image_path FROM listing_extra_images WHERE listing_id = ? ORDER BY sort_order ASC, id ASC'
);
$extraImagesQuery->execute([$id]);
foreach ($extraImagesQuery->fetchAll() as $extraImage) {
    $filename = basename((string) $extraImage['image_path']);
    if ($filename !== '' && !in_array($filename, $listingImages, true)) {
        $listingImages[] = $filename;
    }
}

$reviewStatsQuery = db()->prepare(
    "SELECT COUNT(*) AS review_count, AVG(r.rating) AS average_rating
       FROM listing_reviews r
       JOIN users reviewer ON reviewer.id = r.reviewer_id
      WHERE r.listing_id = ?
        AND reviewer.is_disabled = 0
        AND (reviewer.status = 'approved' OR reviewer.role = 'admin')"
);
$reviewStatsQuery->execute([$id]);
$reviewStats = $reviewStatsQuery->fetch();
$reviewQuery = db()->prepare(
    "SELECT r.id, r.reviewer_id, r.rating, r.comment_text, r.created_at, r.updated_at,
            reviewer.full_name AS reviewer_name, reviewer.profile_image_path AS reviewer_image
       FROM listing_reviews r
       JOIN users reviewer ON reviewer.id = r.reviewer_id
      WHERE r.listing_id = ?
        AND reviewer.is_disabled = 0
        AND (reviewer.status = 'approved' OR reviewer.role = 'admin')
      ORDER BY r.updated_at DESC
      LIMIT 50"
);
$reviewQuery->execute([$id]);
$listingReviews = $reviewQuery->fetchAll();
$myReview = null;
if ((int) $item['seller_id'] !== (int) $user['id']) {
    $myReviewQuery = db()->prepare(
        'SELECT id, rating, comment_text FROM listing_reviews WHERE listing_id = ? AND reviewer_id = ?'
    );
    $myReviewQuery->execute([$id, (int) $user['id']]);
    $myReview = $myReviewQuery->fetch() ?: null;
}

$isSold = $item['status'] !== 'available';
$pageTitle = $item['title'];
$bodyPage = 'detail';
$pageCss = ['detail'];
require __DIR__ . '/includes/header.php';
?>
  <main class="detail-shell">
    <?php render_flash(); ?>
    <button class="back-btn" type="button" data-route="<?= e($backRoute) ?>" aria-label="Go back">←</button>

    <section class="listing-gallery" data-image-gallery aria-label="Listing photos">
      <?php if ($listingImages): ?>
        <div class="listing-gallery-stage">
          <?php foreach ($listingImages as $index => $image): ?>
            <button class="listing-gallery-slide" type="button" data-gallery-open<?= $index > 0 ? ' hidden' : '' ?> aria-label="Enlarge photo <?= $index + 1 ?> of <?= count($listingImages) ?>">
              <img src="uploads/listings/<?= e($image) ?>" alt="<?= e($item['title']) ?> - photo <?= $index + 1 ?> of <?= count($listingImages) ?>"<?= $index === 0 ? '' : ' loading="lazy"' ?>>
            </button>
          <?php endforeach; ?>
        </div>
        <?php if (count($listingImages) > 1): ?>
          <div class="listing-gallery-controls" role="group" aria-label="Photo navigation">
            <button type="button" data-gallery-previous aria-label="Previous photo">‹</button>
            <span data-gallery-counter aria-live="polite">1 / <?= count($listingImages) ?></span>
            <button type="button" data-gallery-next aria-label="Next photo">›</button>
          </div>
        <?php endif; ?>
        <dialog class="photo-viewer" data-gallery-viewer aria-label="Enlarged listing photo">
          <header class="photo-viewer-toolbar">
            <span data-viewer-counter aria-live="polite">1 / <?= count($listingImages) ?></span>
            <button type="button" data-gallery-close aria-label="Close photo viewer">×</button>
          </header>
          <div class="photo-viewer-stage">
            <?php if (count($listingImages) > 1): ?>
              <button type="button" class="photo-viewer-arrow" data-viewer-previous aria-label="Previous photo">‹</button>
            <?php endif; ?>
            <img data-viewer-image src="uploads/listings/<?= e($listingImages[0]) ?>" alt="<?= e($item['title']) ?> - photo 1 of <?= count($listingImages) ?>">
            <?php if (count($listingImages) > 1): ?>
              <button type="button" class="photo-viewer-arrow" data-viewer-next aria-label="Next photo">›</button>
            <?php endif; ?>
          </div>
        </dialog>
      <?php else: ?>
        <div class="listing-gallery-empty">No photo provided</div>
      <?php endif; ?>
    </section>

    <div class="status-row">
      <span class="status-pill<?= $isSold ? ' sold' : '' ?>"><?= e(ucfirst($item['status'])) ?></span>
    </div>

    <div class="meta-line"><?= e(CATEGORIES[$item['category']] ?? $item['category']) ?> · Posted <?= e(time_ago($item['created_at'])) ?></div>
    <h1><?= e($item['title']) ?></h1>
    <div class="price"><?= e(peso($item['price'])) ?></div>

<?php if (trim((string) $item['description']) !== ''): ?>
    <section class="info-box">
      <h3>About this item</h3>
      <p><?= nl2br(e($item['description'])) ?></p>
    </section>
<?php endif; ?>

    <section class="seller-row">
      <?php $sellerProfileImage = profile_image_url($item['seller_profile_image'], (int) $item['seller_id']); ?>
      <div class="seller-avatar<?= $sellerProfileImage ? ' has-image' : '' ?>">
        <?php if ($sellerProfileImage): ?><img src="<?= e($sellerProfileImage) ?>" alt="" loading="lazy"><?php else: ?><?= e(initial($item['seller_name'])) ?><?php endif; ?>
      </div>
      <div class="seller-info">
        <a class="seller-name" href="profile.php?id=<?= (int) $item['seller_id'] ?>"><?= e($item['seller_name']) ?></a>
        <div class="seller-program"><?= e($item['seller_program']) ?></div>
      </div>
      <span class="verified" title="Verified student">✓</span>
    </section>

<?php if (!$isSold): ?>
    <section class="contact-panel">
      <h3>Contact seller</h3>
      <p>Reach out directly and arrange to meet on campus.</p>
      <div class="contact-box">
        <div class="contact-icon">◌</div>
        <div class="contact-text">
          <span class="contact-label">via <?= e($item['contact_method']) ?></span>
          <span class="contact-handle"><?= e($item['contact_details']) ?></span>
        </div>
        <button type="button" class="copy-btn" data-copy="<?= e($item['contact_details']) ?>">Copy</button>
      </div>
    </section>
<?php endif; ?>

    <section class="listing-feedback" aria-labelledby="listing-feedback-title">
      <header class="listing-feedback-heading">
        <div>
          <p class="meta-line">Community feedback</p>
          <h2 id="listing-feedback-title">Listing ratings</h2>
        </div>
        <div class="listing-feedback-average">
          <strong><?= (int) $reviewStats['review_count'] ? e(number_format((float) $reviewStats['average_rating'], 1)) . ' / 5' : 'No ratings' ?></strong>
          <span><?= (int) $reviewStats['review_count'] ?> <?= (int) $reviewStats['review_count'] === 1 ? 'review' : 'reviews' ?></span>
        </div>
      </header>
      <p class="listing-feedback-note">Community feedback is not verified proof of a completed transaction. Keep comments honest and respectful.</p>

<?php if ((int) $item['seller_id'] !== (int) $user['id'] && $item['status'] !== 'removed' && (int) $item['seller_disabled'] === 0): ?>
      <form class="listing-feedback-form" method="post" action="detail.php?id=<?= (int) $id ?>">
        <?= csrf_field() ?>
        <input type="hidden" name="action" value="save_listing_review">
        <h3><?= $myReview ? 'Update your feedback' : 'Rate this listing' ?></h3>
        <fieldset class="listing-rating-fieldset">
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
        <label class="listing-comment-label" for="listing-feedback-comment">Comment <span>(optional, 600 characters max)</span></label>
        <textarea id="listing-feedback-comment" name="comment" maxlength="600" rows="3" placeholder="Share useful feedback about this listing..."><?= e((string) ($myReview['comment_text'] ?? '')) ?></textarea>
        <button class="listing-feedback-submit" type="submit"><?= $myReview ? 'Update feedback' : 'Post feedback' ?></button>
      </form>
<?php elseif ((int) $item['seller_id'] === (int) $user['id']): ?>
      <p class="listing-feedback-note">You cannot review your own listing.</p>
<?php endif; ?>

      <div class="listing-feedback-list">
<?php if (!$listingReviews): ?>
        <p class="empty-feedback">No listing feedback yet.</p>
<?php endif; ?>
<?php foreach ($listingReviews as $review): ?>
        <?php $reviewerImage = profile_image_url($review['reviewer_image'], (int) $review['reviewer_id']); ?>
        <article class="listing-feedback-card">
          <header class="listing-feedback-author">
            <a href="profile.php?id=<?= (int) $review['reviewer_id'] ?>">
              <span class="listing-reviewer-avatar<?= $reviewerImage ? ' has-image' : '' ?>">
                <?php if ($reviewerImage): ?><img src="<?= e($reviewerImage) ?>" alt=""><?php else: ?><?= e(initial($review['reviewer_name'])) ?><?php endif; ?>
              </span>
              <span><?= e($review['reviewer_name']) ?></span>
            </a>
            <time datetime="<?= e($review['updated_at']) ?>"><?= e(time_ago($review['updated_at'])) ?></time>
          </header>
          <div class="listing-feedback-stars" aria-label="<?= (int) $review['rating'] ?> out of 5 stars">
            <?= str_repeat('★', (int) $review['rating']) . str_repeat('☆', 5 - (int) $review['rating']) ?>
          </div>
          <?php if ($review['comment_text'] !== ''): ?>
            <p class="listing-feedback-comment"><?= nl2br(e($review['comment_text'])) ?></p>
          <?php endif; ?>
          <?php if ((int) $review['reviewer_id'] === (int) $user['id']): ?>
            <form class="listing-feedback-delete" method="post" action="detail.php?id=<?= (int) $id ?>">
              <?= csrf_field() ?>
              <input type="hidden" name="action" value="delete_listing_review">
              <input type="hidden" name="review_id" value="<?= (int) $review['id'] ?>">
              <button type="submit">Delete your feedback</button>
            </form>
          <?php endif; ?>
        </article>
<?php endforeach; ?>
      </div>
    </section>
  </main>
<?php require __DIR__ . '/includes/footer.php';
