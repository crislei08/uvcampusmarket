<?php
require __DIR__ . '/includes/bootstrap.php';
$admin = require_admin();
header('Cache-Control: no-store');
header('Referrer-Policy: no-referrer');

$requestedView = $_GET['view'] ?? $_POST['view'] ?? 'queue';
$view = in_array($requestedView, ['dashboard', 'students'], true) ? $requestedView : 'queue';
$requestedStudentStatus = $_GET['status'] ?? $_POST['status'] ?? 'all';
$studentStatusFilter = in_array($requestedStudentStatus, ['all', 'approved', 'pending', 'rejected', 'disabled'], true)
    ? $requestedStudentStatus
    : 'all';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_verify();
    $idInput = $_POST['id'] ?? '';
    $id = is_string($idInput) ? (int) $idInput : 0;
    $actionInput = $_POST['action'] ?? '';
    $action = is_string($actionInput) ? $actionInput : '';
    $pdo = db();
    unset($_SESSION['admin_password_reset_notice']);

    switch ($action) {
        case 'approve':
        case 'reject':
            $status = $action === 'approve' ? 'approved' : 'rejected';
            $st = $pdo->prepare("UPDATE users SET status = ? WHERE id = ? AND role = 'student' AND status = 'pending'");
            $st->execute([$status, $id]);
            if ($st->rowCount()) log_action((int) $admin['id'], $action . '_user', $id);
            break;
        case 'disable':
            $st = $pdo->prepare("UPDATE users SET is_disabled = 1 WHERE id = ? AND role = 'student' AND is_disabled = 0");
            $st->execute([$id]);
            if ($st->rowCount()) log_action((int) $admin['id'], 'disable_user', $id);
            break;
        case 'enable':
            $st = $pdo->prepare("UPDATE users SET is_disabled = 0 WHERE id = ? AND role = 'student' AND is_disabled = 1");
            $st->execute([$id]);
            if ($st->rowCount()) log_action((int) $admin['id'], 'enable_user', $id);
            break;
        case 'issue_password_reset':
            $baseUrl = rtrim(APP_URL, '/');
            $scheme = strtolower((string) parse_url($baseUrl, PHP_URL_SCHEME));
            if (
                filter_var($baseUrl, FILTER_VALIDATE_URL) === false
                || !in_array($scheme, ['http', 'https'], true)
            ) {
                flash('The site URL is not configured correctly. Ask the site administrator to update APP_URL.');
                break;
            }

            try {
                $pdo->beginTransaction();
                $studentQuery = $pdo->prepare(
                    "SELECT id, full_name, student_no FROM users
                      WHERE id = ? AND role = 'student' AND is_disabled = 0
                      FOR UPDATE"
                );
                $studentQuery->execute([$id]);
                $student = $studentQuery->fetch();
                if (!$student) {
                    $pdo->rollBack();
                    flash('This student account cannot receive a reset link. Check that it is enabled.');
                    break;
                }

                $plainToken = bin2hex(random_bytes(32));
                $saveReset = $pdo->prepare(
                    'INSERT INTO password_resets (user_id, token_hash, expires_at)
                     VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 30 MINUTE))
                     ON DUPLICATE KEY UPDATE
                       token_hash = VALUES(token_hash),
                       expires_at = VALUES(expires_at),
                       created_at = CURRENT_TIMESTAMP'
                );
                $saveReset->execute([(int) $student['id'], hash('sha256', $plainToken)]);
                log_action((int) $admin['id'], 'reset_password', (int) $student['id']);
                $pdo->commit();

                $_SESSION['admin_password_reset_notice'] = [
                    'name' => $student['full_name'],
                    'student_no' => $student['student_no'],
                    'url' => $baseUrl . '/login.php?mode=reset&token=' . $plainToken,
                ];
                flash('A single-use reset link has been created. Copy it and send it directly to the student.', 'success');
            } catch (PDOException) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                error_log('Admin password reset link generation failed.');
                flash('Could not create the reset link. Check the database migration and try again.');
            }
            break;
        case 'flag':
        case 'unflag':
            $st = $pdo->prepare("UPDATE listings SET is_flagged = ? WHERE id = ? AND status <> 'removed'");
            $st->execute([$action === 'flag' ? 1 : 0, $id]);
            if ($st->rowCount()) log_action((int) $admin['id'], $action . '_listing', null, $id);
            break;
        case 'remove':
            $st = $pdo->prepare("UPDATE listings SET status = 'removed', is_flagged = 0 WHERE id = ? AND is_flagged = 1");
            $st->execute([$id]);
            if ($st->rowCount()) log_action((int) $admin['id'], 'remove_listing', null, $id);
            break;
    }
    redirect('admin.php?view=' . $view . ($view === 'students' ? '&status=' . rawurlencode($studentStatusFilter) : ''));
}

$pdo = db();
$pending = $pdo->query("SELECT id, full_name, student_no, program, student_id_path, created_at FROM users WHERE status = 'pending' AND role = 'student' ORDER BY created_at ASC")->fetchAll();
$pendingCount = count($pending);
$students = [];
$resetLinkNotice = $_SESSION['admin_password_reset_notice'] ?? null;
unset($_SESSION['admin_password_reset_notice']);

if ($view === 'dashboard') {
    $activeListings = (int) $pdo->query(
        "SELECT COUNT(*) FROM listings l JOIN users u ON u.id = l.seller_id
          WHERE l.status = 'available' AND u.is_disabled = 0"
    )->fetchColumn();
    $verified = (int) $pdo->query("SELECT COUNT(*) FROM users WHERE status = 'approved' AND role = 'student'")->fetchColumn();
    $recent = $pdo->query(
        "SELECT l.id, l.title, l.price, l.status, l.is_flagged, l.image_path, u.full_name
           FROM listings l JOIN users u ON u.id = l.seller_id
          WHERE l.status <> 'removed' ORDER BY l.created_at DESC LIMIT 20"
    )->fetchAll();
} elseif ($view === 'students') {
    $studentQuery = "SELECT id, full_name, student_no, program, status, is_disabled, created_at
                       FROM users WHERE role = 'student'";
    if ($studentStatusFilter === 'disabled') {
        $st = $pdo->query($studentQuery . ' AND is_disabled = 1 ORDER BY created_at DESC');
    } elseif ($studentStatusFilter === 'all') {
        $st = $pdo->query($studentQuery . ' ORDER BY created_at DESC');
    } else {
        $st = $pdo->prepare($studentQuery . ' AND status = ? ORDER BY created_at DESC');
        $st->execute([$studentStatusFilter]);
    }
    $students = $st->fetchAll();
}

$viewTitles = ['queue' => 'Verification queue', 'dashboard' => 'Dashboard', 'students' => 'Student accounts'];
$studentFilters = ['all' => 'All', 'approved' => 'Approved', 'pending' => 'Pending', 'rejected' => 'Rejected', 'disabled' => 'Disabled'];
$pageTitle = 'Admin panel';
$bodyPage = 'admin';
$pageCss = ['admin'];
require __DIR__ . '/includes/header.php';
?>
  <main class="admin-shell">
    <header class="admin-header">
      <div>
        <p class="admin-eyebrow">Admin panel</p>
        <h1><?= e($viewTitles[$view]) ?></h1>
      </div>
      <button class="header-action" type="button" data-route="<?= $view === 'queue' ? 'admin.php?view=dashboard' : 'admin.php?view=queue' ?>">
        <?= $view === 'queue' ? $pendingCount . ' pending' : 'Review queue · ' . $pendingCount ?>
      </button>
    </header>

<?php if ($view === 'queue'): ?>
    <section class="admin-panel" aria-label="Verification queue">
<?php if (!$pending): ?>
      <p class="queue-empty">All caught up. No pending verifications.</p>
<?php endif; ?>
<?php foreach ($pending as $p): ?>
      <article class="queue-card">
        <header class="queue-person">
          <div class="person-avatar"><?= e(initial($p['full_name'])) ?></div>
          <div class="person-copy">
            <h2><?= e($p['full_name']) ?></h2>
            <p><?= e($p['program']) ?></p>
            <small>ID <?= e($p['student_no']) ?> · <?= e(time_ago($p['created_at'])) ?></small>
          </div>
          <span class="pending-label">Pending</span>
        </header>
        <div class="id-preview">
<?php if ($p['student_id_path']): ?>
          <img src="id_image.php?id=<?= (int) $p['id'] ?>" alt="Student ID of <?= e($p['full_name']) ?>" loading="lazy" />
<?php else: ?>
          No ID photo
<?php endif; ?>
        </div>
        <form class="review-actions" method="post" action="admin.php">
          <?= csrf_field() ?>
          <input type="hidden" name="id" value="<?= (int) $p['id'] ?>">
          <input type="hidden" name="view" value="queue">
          <button class="reject-button" type="submit" name="action" value="reject">Reject</button>
          <button class="approve-button" type="submit" name="action" value="approve">Approve</button>
        </form>
      </article>
<?php endforeach; ?>
    </section>
<?php elseif ($view === 'dashboard'): ?>
    <section class="admin-panel dashboard-panel" aria-label="Admin dashboard">
      <div class="stats-grid">
        <a class="stat-card" href="admin.php?view=dashboard#recent-listings">
          <strong><?= $activeListings ?></strong><span>Active listings</span>
        </a>
        <a class="stat-card" href="admin.php?view=students&amp;status=approved">
          <strong><?= $verified ?></strong><span>Approved students</span>
        </a>
        <a class="stat-card" href="admin.php?view=queue">
          <strong><?= $pendingCount ?></strong><span>Pending reviews</span>
        </a>
        <a class="stat-card" href="home.php#categories">
          <strong><?= count(CATEGORIES) ?></strong><span>Categories</span>
        </a>
      </div>

      <h2 class="recent-heading" id="recent-listings" tabindex="-1">Recent listings</h2>
      <div class="admin-listings">
<?php if (!$recent): ?>
        <p class="queue-empty">No listings yet.</p>
<?php endif; ?>
<?php foreach ($recent as $r): ?>
        <article class="admin-listing<?= $r['is_flagged'] ? ' is-flagged' : '' ?>">
          <div class="admin-thumb"<?= photo_style($r['image_path']) ?> aria-hidden="true"></div>
          <div class="admin-listing-copy">
            <h3><a class="plain-link" href="detail.php?id=<?= (int) $r['id'] ?>"><?= e($r['title']) ?></a></h3>
            <p><?= e($r['full_name']) ?> · <?= e(peso($r['price'])) ?></p>
            <span class="listing-status"><?= e(ucfirst($r['status'])) ?></span>
          </div>
          <form class="listing-actions" method="post" action="admin.php">
            <?= csrf_field() ?>
            <input type="hidden" name="id" value="<?= (int) $r['id'] ?>">
            <input type="hidden" name="view" value="dashboard">
            <button type="submit" class="flag-button" name="action" value="<?= $r['is_flagged'] ? 'unflag' : 'flag' ?>"><?= $r['is_flagged'] ? 'Flagged' : 'Flag' ?></button>
<?php if ($r['is_flagged']): ?>
            <button type="submit" class="remove-button" name="action" value="remove" onclick="return confirm('Remove this post?')">Remove post</button>
<?php endif; ?>
          </form>
        </article>
<?php endforeach; ?>
      </div>
    </section>
<?php else: ?>
    <section class="admin-panel" aria-label="Student accounts">
      <nav class="student-filters" aria-label="Filter student accounts">
<?php foreach ($studentFilters as $filter => $label): ?>
        <a class="student-filter<?= $studentStatusFilter === $filter ? ' active' : '' ?>" href="admin.php?view=students&amp;status=<?= e($filter) ?>" aria-current="<?= $studentStatusFilter === $filter ? 'page' : 'false' ?>"><?= e($label) ?></a>
<?php endforeach; ?>
      </nav>
<?php if (is_array($resetLinkNotice) && is_string($resetLinkNotice['url'] ?? null)): ?>
      <section class="reset-link-notice" aria-labelledby="reset-link-title">
        <h2 id="reset-link-title">Password reset link ready</h2>
        <p>For <?= e($resetLinkNotice['name'] ?? 'the student') ?> (ID <?= e($resetLinkNotice['student_no'] ?? '') ?>). Share this link privately. It expires in 30 minutes and works once.</p>
        <div class="reset-link-copy-row">
          <input type="text" value="<?= e($resetLinkNotice['url']) ?>" readonly aria-label="Single-use password reset link" autocomplete="off" spellcheck="false">
          <button type="button" class="copy-reset-link" data-copy="<?= e($resetLinkNotice['url']) ?>" aria-live="polite">Copy link</button>
        </div>
        <p class="reset-link-help">If automatic copying does not work, select the link above and copy it manually.</p>
      </section>
<?php endif; ?>
<?php if (!$students): ?>
      <p class="queue-empty">No student accounts yet.</p>
<?php endif; ?>
<?php foreach ($students as $student): ?>
      <article class="student-account-card">
        <header class="queue-person">
          <a class="student-profile-link" href="profile.php?id=<?= (int) $student['id'] ?>" aria-label="View profile for <?= e($student['full_name']) ?>">
            <div class="person-avatar" aria-hidden="true"><?= e(initial($student['full_name'])) ?></div>
            <div class="person-copy">
              <h2><?= e($student['full_name']) ?></h2>
              <p><?= e($student['program']) ?></p>
              <small>ID <?= e($student['student_no']) ?> · <?= e(time_ago($student['created_at'])) ?></small>
            </div>
          </a>
          <div class="account-labels">
            <span class="account-status status-<?= e($student['status']) ?>"><?= e(ucfirst($student['status'])) ?></span>
<?php if ((int) $student['is_disabled'] === 1): ?>
            <span class="disabled-label">Disabled</span>
<?php endif; ?>
          </div>
        </header>
        <form class="account-actions" method="post" action="admin.php">
          <?= csrf_field() ?>
          <input type="hidden" name="id" value="<?= (int) $student['id'] ?>">
          <input type="hidden" name="view" value="students">
          <input type="hidden" name="status" value="<?= e($studentStatusFilter) ?>">
<?php if ((int) $student['is_disabled'] === 0): ?>
          <button type="submit" class="reset-password-button" name="action" value="issue_password_reset" onclick="return confirm('Verify this student identity before creating a reset link. Any previous reset link will stop working.')">Create reset link</button>
<?php else: ?>
          <p class="reset-disabled-note">Enable the account before creating a reset link.</p>
<?php endif; ?>
<?php if ((int) $student['is_disabled'] === 1): ?>
          <button type="submit" class="enable-button" name="action" value="enable">Enable account</button>
<?php else: ?>
          <button type="submit" class="disable-button" name="action" value="disable" onclick="return confirm('Disable this student account?')">Disable account</button>
<?php endif; ?>
        </form>
      </article>
<?php endforeach; ?>
    </section>
<?php endif; ?>

    <nav class="admin-nav" aria-label="Admin navigation">
      <button class="admin-tab<?= $view === 'queue' ? ' active' : '' ?>" type="button" data-route="admin.php?view=queue" aria-current="<?= $view === 'queue' ? 'page' : 'false' ?>">
        <span class="tab-icon" aria-hidden="true">◷</span><span>Queue</span>
      </button>
      <button class="admin-tab<?= $view === 'dashboard' ? ' active' : '' ?>" type="button" data-route="admin.php?view=dashboard" aria-current="<?= $view === 'dashboard' ? 'page' : 'false' ?>">
        <span class="tab-icon" aria-hidden="true">▥</span><span>Dashboard</span>
      </button>
      <button class="admin-tab<?= $view === 'students' ? ' active' : '' ?>" type="button" data-route="admin.php?view=students" aria-current="<?= $view === 'students' ? 'page' : 'false' ?>">
        <span class="tab-icon" aria-hidden="true">♙</span><span>Students</span>
      </button>
      <button class="admin-tab student-view-tab" type="button" data-route="home.php" aria-label="Open student dashboard">
        <span class="tab-icon" aria-hidden="true">⌂</span><span>Student view</span>
      </button>
      <form method="post" action="logout.php" class="contents-form">
        <?= csrf_field() ?>
        <button class="admin-tab" type="submit"><span class="tab-icon" aria-hidden="true">↪</span><span>Sign out</span></button>
      </form>
    </nav>
  </main>
<?php require __DIR__ . '/includes/footer.php';
