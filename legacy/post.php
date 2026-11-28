<?php
require __DIR__ . '/includes/bootstrap.php';
$user = require_member();

$errors = [];
$old = ['title' => '', 'category' => '', 'price' => '', 'description' => '', 'contact_method' => '', 'contact_details' => ''];
$editIdInput = $_GET['id'] ?? null;
$editListingId = $editIdInput === null
    ? null
    : (is_string($editIdInput)
        ? filter_var($editIdInput, FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]])
        : false);
if ($editListingId === false) {
    http_response_code(404);
    exit('Listing not found.');
}

$listing = null;
$existingImages = [];
if ($editListingId !== null) {
    $st = db()->prepare(
        "SELECT id, title, category, price, description, contact_method, contact_details, image_path, status
           FROM listings
          WHERE id = ? AND seller_id = ? AND status IN ('available', 'sold')"
    );
    $st->execute([$editListingId, $user['id']]);
    $listing = $st->fetch();
    if (!$listing) {
        http_response_code(404);
        exit('Listing not found.');
    }

    foreach (['title', 'category', 'price', 'description', 'contact_method', 'contact_details'] as $field) {
        $old[$field] = (string) ($listing[$field] ?? '');
    }
    if (is_string($listing['image_path']) && $listing['image_path'] !== '') {
        $existingImages[] = basename($listing['image_path']);
    }
    $extraImages = db()->prepare(
        'SELECT image_path FROM listing_extra_images WHERE listing_id = ? ORDER BY sort_order ASC, id ASC'
    );
    $extraImages->execute([$editListingId]);
    foreach ($extraImages->fetchAll() as $extraImage) {
        $filename = basename((string) $extraImage['image_path']);
        if ($filename !== '' && !in_array($filename, $existingImages, true)) {
            $existingImages[] = $filename;
        }
    }
}
$imageSlotsRemaining = max(0, MAX_LISTING_IMAGES - count($existingImages));

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_verify();
    foreach ($old as $k => $_) $old[$k] = trim((string) ($_POST[$k] ?? ''));

    if (mb_strlen($old['title']) < 3 || mb_strlen($old['title']) > 100) $errors['title'] = 'Title must be 3–100 characters.';
    if (!isset(CATEGORIES[$old['category']])) $errors['category'] = 'Choose a category.';
    if (!is_numeric($old['price']) || (float) $old['price'] < 0 || (float) $old['price'] > 9999999) $errors['price'] = 'Enter a valid price.';
    if (mb_strlen($old['description']) > 1000) $errors['description'] = 'Description is too long (max 1000 characters).';
    if (!in_array($old['contact_method'], CONTACT_METHODS, true)) $errors['contact_method'] = 'Choose a contact method.';
    if ($old['contact_details'] === '' || mb_strlen($old['contact_details']) > 150) $errors['contact_details'] = 'Enter your contact details.';

    if ($editListingId === null) {
        $active = db()->prepare("SELECT COUNT(*) FROM listings WHERE seller_id = ? AND status = 'available'");
        $active->execute([$user['id']]);
        if ((int) $active->fetchColumn() >= 20) $errors['title'] = 'You have reached the limit of 20 active listings.';
    }

    $imageFiles = [];
    if (!$errors) {
        [$imageFiles, $uploadError] = save_image_uploads(
            $_FILES['images'] ?? null,
            LISTING_DIR,
            MAX_IMAGE_UPLOAD_BYTES,
            $editListingId === null ? MAX_LISTING_IMAGES : $imageSlotsRemaining
        );
        if ($uploadError) $errors['image'] = $uploadError;
    }

    if (!$errors) {
        $pdo = db();
        try {
            $pdo->beginTransaction();
            if ($editListingId !== null) {
                $lock = $pdo->prepare(
                    "SELECT id FROM listings
                      WHERE id = ? AND seller_id = ? AND status IN ('available', 'sold')
                      FOR UPDATE"
                );
                $lock->execute([$editListingId, $user['id']]);
                if (!$lock->fetchColumn()) {
                    $pdo->rollBack();
                    remove_stored_images($imageFiles, LISTING_DIR, 'Unable to remove listing images after an edit authorization change.');
                    flash('This listing is no longer available to edit.');
                    redirect('mylisting.php');
                }

                $pdo->prepare(
                    "UPDATE listings
                        SET title = ?, category = ?, price = ?, description = ?, contact_method = ?, contact_details = ?
                      WHERE id = ? AND seller_id = ? AND status IN ('available', 'sold')"
                )->execute([
                    $old['title'],
                    $old['category'],
                    $old['price'],
                    $old['description'] ?: null,
                    $old['contact_method'],
                    $old['contact_details'],
                    $editListingId,
                    $user['id'],
                ]);

                $additionalImages = $imageFiles;
                if (!$existingImages && $additionalImages) {
                    $pdo->prepare('UPDATE listings SET image_path = ? WHERE id = ? AND seller_id = ?')
                        ->execute([array_shift($additionalImages), $editListingId, $user['id']]);
                    $nextSortOrder = 2;
                } else {
                    $nextSortOrder = count($existingImages) + 1;
                }
                $listingId = (int) $editListingId;
            } else {
                $pdo->prepare('INSERT INTO listings (seller_id, title, category, price, description, contact_method, contact_details, image_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
                    ->execute([$user['id'], $old['title'], $old['category'], $old['price'], $old['description'] ?: null, $old['contact_method'], $old['contact_details'], $imageFiles[0] ?? null]);
                $listingId = (int) $pdo->lastInsertId();
                $additionalImages = array_slice($imageFiles, 1);
                $nextSortOrder = 2;
            }

            if ($additionalImages) {
                $saveExtra = $pdo->prepare(
                    'INSERT INTO listing_extra_images (listing_id, image_path, sort_order) VALUES (?, ?, ?)'
                );
                foreach ($additionalImages as $imageFile) {
                    $saveExtra->execute([$listingId, $imageFile, $nextSortOrder++]);
                }
            }

            $pdo->commit();
        } catch (PDOException) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            remove_stored_images($imageFiles, LISTING_DIR, 'Unable to remove a listing image after a database save failure.');
            error_log('Listing save failed due to a database error.');
            $errors['form'] = 'Could not save your listing. Please try again.';
        }

        if (!$errors) {
            flash($editListingId === null ? 'Your listing is live.' : 'Your listing has been updated.', 'success');
            redirect('mylisting.php');
        }
    }
}

$editMode = $editListingId !== null;
$photoPrompt = $editMode
    ? ($imageSlotsRemaining > 0 ? 'Add up to ' . $imageSlotsRemaining . ' more photos' : 'All listing photo slots are in use')
    : 'Add up to ' . MAX_LISTING_IMAGES . ' product photos';
$formAction = $editMode ? 'post.php?id=' . (int) $editListingId : 'post.php';
$pageTitle = $editMode ? 'Edit listing' : 'Post a listing';
$bodyPage = 'post';
$pageCss = ['post'];
require __DIR__ . '/includes/header.php';
?>
  <main class="post-shell">
    <button class="back-btn" type="button" data-route="<?= $editMode ? 'mylisting.php' : 'home.php' ?>" aria-label="Go back">←</button>

    <header class="page-header">
      <p class="eyebrow"><?= $editMode ? 'Manage your item' : 'Sell to your campus' ?></p>
      <h1><?= $editMode ? 'Edit listing' : 'Post a listing' ?></h1>
    </header>

    <form class="post-form" method="post" action="<?= e($formAction) ?>" enctype="multipart/form-data" novalidate>
      <?= csrf_field() ?>
      <?= field_error($errors, 'form') ?>
      <div>
        <label class="upload-box">
          <input type="file" name="images[]" accept="image/png,image/jpeg,image/webp" multiple data-max-files="<?= $editMode ? $imageSlotsRemaining : MAX_LISTING_IMAGES ?>"<?= $editMode && $imageSlotsRemaining === 0 ? ' disabled' : '' ?> />
          <span class="upload-icon">+</span>
          <span class="upload-text" data-default-text="<?= e($photoPrompt) ?>" aria-live="polite"><?= e($photoPrompt) ?></span>
          <span class="upload-sub">JPG, PNG or WebP · up to 5 MB each</span>
        </label>
        <?= field_error($errors, 'image') ?>
        <?php if ($editMode && $existingImages): ?>
          <div class="current-listing-photos">
            <p>Current photos (<?= count($existingImages) ?>)</p>
            <div class="current-listing-photo-grid">
              <?php foreach ($existingImages as $index => $image): ?>
                <img src="uploads/listings/<?= e($image) ?>" alt="Current listing photo <?= $index + 1 ?>" loading="lazy">
              <?php endforeach; ?>
            </div>
            <span>Current photos stay on the listing when you save.</span>
          </div>
        <?php endif; ?>
      </div>

      <label><span>Listing title</span>
        <input type="text" name="title" maxlength="100" placeholder="What are you selling?" value="<?= e($old['title']) ?>" />
        <?= field_error($errors, 'title') ?>
      </label>

      <label><span>Category</span>
        <select name="category">
          <option value="">Choose a category</option>
<?php foreach (CATEGORIES as $key => $label): ?>
          <option value="<?= e($key) ?>"<?= $old['category'] === $key ? ' selected' : '' ?>><?= e($label) ?></option>
<?php endforeach; ?>
        </select>
        <?= field_error($errors, 'category') ?>
      </label>

      <label><span>Price</span>
        <div class="price-wrap">
          <span class="currency">₱</span>
          <input type="number" name="price" min="0" step="0.01" placeholder="0" value="<?= e($old['price']) ?>" />
        </div>
        <?= field_error($errors, 'price') ?>
      </label>

      <label><span>Description</span>
        <textarea name="description" rows="4" maxlength="1000" placeholder="Condition, what’s included, and where to meet"><?= e($old['description']) ?></textarea>
        <?= field_error($errors, 'description') ?>
      </label>

      <label><span>Contact method</span>
        <select name="contact_method">
          <option value="">Choose a contact method</option>
<?php foreach (CONTACT_METHODS as $m): ?>
          <option value="<?= e($m) ?>"<?= $old['contact_method'] === $m ? ' selected' : '' ?>><?= e($m) ?></option>
<?php endforeach; ?>
        </select>
        <?= field_error($errors, 'contact_method') ?>
      </label>

      <label><span>Contact details</span>
        <input type="text" name="contact_details" maxlength="150" placeholder="your contact info" value="<?= e($old['contact_details']) ?>" />
        <?= field_error($errors, 'contact_details') ?>
      </label>

      <button class="submit-btn" type="submit"><?= $editMode ? 'Save changes' : 'Post listing' ?></button>
    </form>
  </main>
<?php require __DIR__ . '/includes/footer.php';
