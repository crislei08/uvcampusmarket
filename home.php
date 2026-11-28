<?php
require __DIR__ . '/includes/bootstrap.php';
$user = require_member();

$rows = db()->query(
    "SELECT l.id, l.title, l.category, l.price, l.image_path, l.created_at
       FROM listings l JOIN users u ON u.id = l.seller_id
      WHERE l.status = 'available' AND u.status = 'approved' AND u.is_disabled = 0
      ORDER BY l.created_at DESC LIMIT 100"
)->fetchAll();

$pageTitle = 'Browse listings';
$bodyPage = 'home';
$pageCss = ['home'];
require __DIR__ . '/includes/header.php';
?>
  <main class="home-shell">
    <header class="topbar">
      <div class="brand-mini">
        <span class="mini-logo">UV</span>
        <span class="mini-title">CampusMarket</span>
      </div>
      <div class="topbar-actions">
<?php if ($user['role'] === 'admin'): ?>
        <a class="admin-return" href="admin.php?view=dashboard">Admin panel</a>
<?php endif; ?>
        <?php $profileImage = profile_image_url($user['profile_image_path'] ?? null, (int) $user['id']); ?>
        <button class="profile-badge<?= $profileImage ? ' has-image' : '' ?>" type="button" data-route="profile.php" aria-label="Profile">
          <?php if ($profileImage): ?><img src="<?= e($profileImage) ?>" alt=""><?php else: ?><?= e(initial($user['full_name'])) ?><?php endif; ?>
        </button>
      </div>
    </header>

    <?php render_flash(); ?>

    <section class="search-wrap" role="search">
      <span class="search-icon">⌕</span>
      <input type="search" placeholder="Search books, uniforms, more" aria-label="Search listings" aria-controls="listing-grid" />
      <button class="search-clear" type="button" aria-label="Clear search" hidden>×</button>
    </section>

    <nav class="category-bar" id="categories" aria-label="Categories">
      <button class="chip active" type="button" data-category="all" aria-pressed="true"><span class="chip-icon">▣</span>All</button>
      <button class="chip" type="button" data-category="books" aria-pressed="false"><span class="chip-icon">📚</span>Books</button>
      <button class="chip" type="button" data-category="electronics" aria-pressed="false"><span class="chip-icon">⚡</span>Electronics</button>
      <button class="chip" type="button" data-category="uniforms" aria-pressed="false"><span class="chip-icon">🧥</span>Uniforms</button>
      <button class="chip" type="button" data-category="food" aria-pressed="false"><span class="chip-icon">🍽</span>Food</button>
    </nav>

    <section class="listings-header">
      <h2>Recently posted</h2>
      <span class="listing-count" aria-live="polite"><?= count($rows) ?> <?= count($rows) === 1 ? 'item' : 'items' ?></span>
    </section>

    <section class="listing-grid" id="listing-grid" aria-live="polite">
<?php foreach ($rows as $row): ?>
      <a class="listing-card" href="detail.php?id=<?= (int) $row['id'] ?>" data-listing-id="<?= (int) $row['id'] ?>" data-category="<?= e($row['category']) ?>">
        <div class="card-image<?= $row['image_path'] ? '' : ' no-photo' ?>"<?= photo_style($row['image_path']) ?>></div>
        <div class="card-body">
          <div class="label"><?= e(CATEGORIES[$row['category']] ?? $row['category']) ?></div>
          <h3><?= e($row['title']) ?></h3>
          <div class="price-row">
            <span class="price"><?= e(peso($row['price'])) ?></span>
            <span class="time"><?= e(time_ago($row['created_at'])) ?></span>
          </div>
        </div>
      </a>
<?php endforeach; ?>
    </section>
    <p class="empty-state"<?= $rows ? ' hidden' : '' ?>><?= $rows ? 'No listings match your search.' : 'No listings yet. Be the first to post!' ?></p>

    <button class="fab" type="button" data-route="post.php" aria-label="Add listing">+</button>

<?php $active = 'home.php'; require __DIR__ . '/includes/bottom_nav.php'; ?>
  </main>
<?php require __DIR__ . '/includes/footer.php';
