<?php
require __DIR__ . '/includes/bootstrap.php';
$user = current_user();
if (!$user) redirect('login.php');
if ($user['role'] === 'admin' || $user['status'] === 'approved') redirect(landing_page($user));

$rejected = $user['status'] === 'rejected';
$pageTitle = $rejected ? 'Verification declined' : 'Pending review';
$bodyPage = 'pending';
$pageCss = ['login'];
require __DIR__ . '/includes/header.php';
?>
  <main class="login_main_container">
    <section class="login_card status-card">
      <div class="panel-heading">
        <p class="eyebrow">Hi, <?= e($user['full_name']) ?></p>
        <h2><?= $rejected ? 'Not verified' : 'Almost there' ?></h2>
        <p><?= $rejected
            ? 'We could not verify your student ID. Please contact the CampusMarket admin.'
            : 'Your account is waiting for an admin to check your student ID. You can browse once you are approved.' ?></p>
      </div>
      <?php render_flash(); ?>
      <form method="post" action="logout.php">
        <?= csrf_field() ?>
        <button class="button button-primary" type="submit">Sign out</button>
      </form>
      <?php if (!$rejected): ?><p class="auth-switch"><a class="text-button" href="pending.php">Check status again</a></p><?php endif; ?>
    </section>
  </main>
<?php require __DIR__ . '/includes/footer.php';
