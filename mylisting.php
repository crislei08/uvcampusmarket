<?php
require __DIR__ . '/includes/bootstrap.php';
$user = require_member();

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_verify();
    $id = (int) ($_POST['id'] ?? 0);
    $actionInput = $_POST['action'] ?? '';
    $action = is_string($actionInput) ? $actionInput : '';

    if (in_array($action, ['available', 'sold'], true)) {
        $update = db()->prepare(
            "UPDATE listings SET status = ? WHERE id = ? AND seller_id = ? AND status IN ('available', 'sold')"
        );
        $update->execute([$action, $id, $user['id']]);
        if ($update->rowCount() > 0) {
            flash(
                $action === 'sold' ? 'Marked as sold.' : 'Marked as unsold and returned to the dashboard.',
                'success'
            );
        } else {
            $currentStatus = db()->prepare(
                "SELECT status FROM listings WHERE id = ? AND seller_id = ? AND status IN ('available', 'sold')"
            );
            $currentStatus->execute([$id, $user['id']]);
            if ($currentStatus->fetchColumn() === $action) {
                flash('This listing already has that status.', 'success');
            } else {
                flash('Could not update this listing status.');
            }
        }
    } elseif ($action === 'delete') {
        $st = db()->prepare('SELECT image_path FROM listings WHERE id = ? AND seller_id = ?');
        $st->execute([$id, $user['id']]);
        if ($row = $st->fetch()) {
            $extraImages = db()->prepare('SELECT image_path FROM listing_extra_images WHERE listing_id = ?');
            $extraImages->execute([$id]);
            $imagePaths = array_column($extraImages->fetchAll(), 'image_path');
            if ($row['image_path']) $imagePaths[] = $row['image_path'];

            $delete = db()->prepare('DELETE FROM listings WHERE id = ? AND seller_id = ?');
            $delete->execute([$id, $user['id']]);
            if ($delete->rowCount() > 0) {
                foreach (array_unique($imagePaths) as $imagePath) {
                    $path = LISTING_DIR . DIRECTORY_SEPARATOR . basename($imagePath);
                    if (is_file($path) && !@unlink($path)) {
                        error_log('Unable to remove a deleted listing image.');
                    }
                }
                flash('Listing deleted.', 'success');
            }
        }
    }
    redirect('mylisting.php');
}

$st = db()->prepare("SELECT id, title, price, status, image_path, created_at FROM listings WHERE seller_id = ? AND status <> 'removed' ORDER BY created_at DESC");
$st->execute([$user['id']]);
$mine = $st->fetchAll();

$pageTitle = 'My listings';
$bodyPage = 'my-listings';
$pageCss = ['mylisting'];
require __DIR__ . '/includes/header.php';
?>
  <main class="page-shell">
    <header class="page-header">
      <p class="eyebrow">Your account</p>
      <h1>My listings</h1>
      <div class="total-badge"><?= count($mine) ?> total</div>
    </header>

    <?php render_flash(); ?>

<?php if (!$mine): ?>
    <section class="empty-state">
      <div class="empty-icon"><span>▣</span></div>
      <h2>Your listings will appear here</h2>
      <p>Share something useful with another UV student.</p>
    </section>
<?php else: ?>
    <section class="my-list">
<?php foreach ($mine as $m): ?>
      <article class="my-item">
        <div class="my-thumb"<?= photo_style($m['image_path']) ?>></div>
        <div class="my-copy">
          <a href="detail.php?id=<?= (int) $m['id'] ?>"><?= e($m['title']) ?></a>
          <p><?= e(peso($m['price'])) ?> · <?= e(ucfirst($m['status'])) ?> · <?= e(time_ago($m['created_at'])) ?></p>
        </div>
        <form class="my-actions" method="post" action="mylisting.php">
          <?= csrf_field() ?>
          <input type="hidden" name="id" value="<?= (int) $m['id'] ?>">
          <a class="edit-listing" href="post.php?id=<?= (int) $m['id'] ?>">Edit</a>
<?php if ($m['status'] === 'available'): ?>
          <button type="submit" name="action" value="sold">Mark sold</button>
<?php else: ?>
          <button type="submit" name="action" value="available">Mark unsold</button>
<?php endif; ?>
          <button type="submit" name="action" value="delete" class="danger" onclick="return confirm('Delete this listing?')">Delete</button>
        </form>
      </article>
<?php endforeach; ?>
    </section>
<?php endif; ?>

<?php $active = 'mylisting.php'; require __DIR__ . '/includes/bottom_nav.php'; ?>
  </main>
<?php require __DIR__ . '/includes/footer.php';
