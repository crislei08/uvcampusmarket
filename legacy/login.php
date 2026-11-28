<?php
require __DIR__ . '/includes/bootstrap.php';

$requestedMode = $_POST['mode'] ?? $_GET['mode'] ?? 'login';
$mode = is_string($requestedMode) && in_array($requestedMode, ['login', 'forgot', 'reset'], true)
    ? $requestedMode
    : 'login';

$error = '';
$studentNo = '';
$resetTokenInput = $_POST['token'] ?? $_GET['token'] ?? '';
$resetToken = is_string($resetTokenInput) ? trim($resetTokenInput) : '';
$resetTokenValid = false;

if ($mode === 'login' && ($u = current_user())) redirect(landing_page($u));

if ($mode === 'reset') {
    header('Cache-Control: no-store');
    header('Referrer-Policy: no-referrer');

    if (preg_match('/\A[a-f0-9]{64}\z/', $resetToken) === 1) {
        $st = db()->prepare(
            'SELECT 1 FROM password_resets r
             JOIN users u ON u.id = r.user_id
             WHERE r.token_hash = ? AND r.expires_at > NOW() AND u.is_disabled = 0'
        );
        $st->execute([hash('sha256', $resetToken)]);
        $resetTokenValid = (bool) $st->fetchColumn();
    }

    if (!$resetTokenValid) {
        $error = 'This reset link is invalid or expired. Request a new link, or contact an administrator if your account is disabled.';
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_verify();
    if ($mode === 'login') {
        $studentNoInput = $_POST['studentNo'] ?? '';
        $passwordInput = $_POST['password'] ?? '';
        $studentNo = is_string($studentNoInput) ? trim($studentNoInput) : '';
        $password = is_string($passwordInput) ? $passwordInput : '';

        if (($_SESSION['locked_until'] ?? 0) > time()) {
            $error = 'Too many attempts. Please wait a minute and try again.';
        } elseif ($studentNo === '' || $password === '') {
            $error = 'Enter your student number and password.';
        } else {
            $st = db()->prepare('SELECT id, password_hash, role, status, is_disabled FROM users WHERE student_no = ?');
            $st->execute([$studentNo]);
            $found = $st->fetch();

            if ($found && password_verify($password, $found['password_hash'])) {
                if ((int) $found['is_disabled'] === 1) {
                    $error = ACCOUNT_DISABLED_MESSAGE;
                } else {
                    unset($_SESSION['fails'], $_SESSION['locked_until']);
                    login_user((int) $found['id']);
                    redirect(landing_page($found));
                }
            } else {
                $_SESSION['fails'] = ($_SESSION['fails'] ?? 0) + 1;
                if ($_SESSION['fails'] >= 5) {
                    $_SESSION['locked_until'] = time() + 60;
                    $_SESSION['fails'] = 0;
                }
                $error = 'Wrong student number or password.';
            }
        }
    } elseif ($mode === 'forgot') {
        $studentNoInput = $_POST['studentNo'] ?? '';
        $studentNo = is_string($studentNoInput) ? trim($studentNoInput) : '';

        if ($studentNo === '') {
            $error = 'Enter your student number.';
        } else {
            $st = db()->prepare('SELECT id, contact FROM users WHERE student_no = ? AND is_disabled = 0');
            $st->execute([$studentNo]);
            $user = $st->fetch();

            if ($user && filter_var($user['contact'], FILTER_VALIDATE_EMAIL)) {
                $baseUrl = rtrim(APP_URL, '/');
                $scheme = strtolower((string) parse_url($baseUrl, PHP_URL_SCHEME));
                $mailConfigured = filter_var($baseUrl, FILTER_VALIDATE_URL) !== false
                    && in_array($scheme, ['http', 'https'], true)
                    && filter_var(PASSWORD_RESET_FROM_EMAIL, FILTER_VALIDATE_EMAIL) !== false;

                if ($mailConfigured) {
                    $recent = db()->prepare(
                        'SELECT 1 FROM password_resets
                         WHERE user_id = ? AND created_at > DATE_SUB(NOW(), INTERVAL 1 MINUTE)'
                    );
                    $recent->execute([(int) $user['id']]);

                    if (!$recent->fetchColumn()) {
                        $plainToken = bin2hex(random_bytes(32));
                        $tokenHash = hash('sha256', $plainToken);
                        $save = db()->prepare(
                            'INSERT INTO password_resets (user_id, token_hash, expires_at)
                             VALUES (?, ?, DATE_ADD(NOW(), INTERVAL 30 MINUTE))
                             ON DUPLICATE KEY UPDATE
                               token_hash = VALUES(token_hash),
                               expires_at = VALUES(expires_at),
                               created_at = CURRENT_TIMESTAMP'
                        );
                        $save->execute([(int) $user['id'], $tokenHash]);

                        $resetUrl = $baseUrl . '/login.php?mode=reset&token=' . $plainToken;
                        $subject = 'UV CampusMarket password reset';
                        $body = "We received a request to reset your UV CampusMarket password.\n\n"
                            . "Use this link within 30 minutes:\n"
                            . $resetUrl
                            . "\n\nIf you did not request this, you can ignore this email.";
                        $headers = 'From: UV CampusMarket <' . PASSWORD_RESET_FROM_EMAIL . ">\r\n"
                            . "Content-Type: text/plain; charset=UTF-8\r\n";

                        if (!@mail((string) $user['contact'], $subject, $body, $headers)) {
                            error_log('Password reset email could not be handed off to PHP mail().');
                        }
                    }
                } else {
                    error_log('Password reset email not sent: configure APP_URL and PASSWORD_RESET_FROM_EMAIL.');
                }
            }

            flash(
                'If an account matches that student number, a reset link will be emailed if mail is configured. If no email arrives, contact an administrator.',
                'success'
            );
            redirect('login.php?mode=forgot');
        }
    } elseif ($mode === 'reset') {
        $newPasswordInput = $_POST['newPassword'] ?? '';
        $confirmPasswordInput = $_POST['confirmPassword'] ?? '';
        $newPassword = is_string($newPasswordInput) ? $newPasswordInput : '';
        $confirmPassword = is_string($confirmPasswordInput) ? $confirmPasswordInput : '';

        if (!$resetTokenValid) {
            $error = 'This reset link is invalid or expired. Request a new link, or contact an administrator if your account is disabled.';
        } elseif (preg_match('/\A.{8,}\z/us', $newPassword) !== 1) {
            $error = 'Choose a password with at least 8 characters.';
        } elseif (strlen($newPassword) > 72) {
            $error = 'Choose a password no longer than 72 bytes.';
        } elseif (strpos($newPassword, "\0") !== false) {
            $error = 'The password contains an unsupported character.';
        } elseif ($newPassword !== $confirmPassword) {
            $error = 'The passwords do not match.';
        } else {
            $pdo = db();
            try {
                $pdo->beginTransaction();
                $st = $pdo->prepare(
                    'SELECT u.id FROM password_resets r
                     JOIN users u ON u.id = r.user_id
                     WHERE r.token_hash = ? AND r.expires_at > NOW() AND u.is_disabled = 0
                     FOR UPDATE'
                );
                $st->execute([hash('sha256', $resetToken)]);
                $userId = $st->fetchColumn();

                if (!$userId) {
                    $pdo->rollBack();
                    $resetTokenValid = false;
                    $error = 'This reset link is invalid or expired. Request a new link, or contact an administrator if your account is disabled.';
                } else {
                    $update = $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ? AND is_disabled = 0');
                    $update->execute([password_hash($newPassword, PASSWORD_DEFAULT), (int) $userId]);

                    if ($update->rowCount() !== 1) {
                        $pdo->rollBack();
                        $resetTokenValid = false;
                        $error = 'This reset link is invalid or expired. Request a new link, or contact an administrator if your account is disabled.';
                    } else {
                        $delete = $pdo->prepare('DELETE FROM password_resets WHERE user_id = ?');
                        $delete->execute([(int) $userId]);
                        $pdo->commit();
                        flash('Your password has been updated. Sign in with your new password.', 'success');
                        redirect('login.php');
                    }
                }
            } catch (PDOException) {
                if ($pdo->inTransaction()) {
                    $pdo->rollBack();
                }
                error_log('Password reset could not be completed due to a database error.');
                $error = 'We could not reset your password. Please try again or request a new link.';
            }
        }
    }
}

$pageTitles = [
    'login' => 'Sign in',
    'forgot' => 'Password recovery',
    'reset' => 'Choose a new password',
];
$pageDescriptions = [
    'login' => 'Find your next campus essential.',
    'forgot' => 'Enter your student number and we will send a reset link if mail is configured.',
    'reset' => 'Choose a new password for your account.',
];
$pageTitle = $pageTitles[$mode];
$bodyPage = 'login';
$pageCss = ['login'];
require __DIR__ . '/includes/header.php';
?>
  <main class="login_main_container">
    <div class="login_main_logo">
      <span class="logo-mark"><img src="img/image.png" alt="logo"></span>
      <div class="login_main_logo_text">
        <p class="eyebrow">University of Visayas</p>
        <h1>UVCampusMarket</h1>
      </div>
    </div>

    <section class="login_card">
      <div class="panel-heading">
        <p class="eyebrow"><?= $mode === 'login' ? 'Welcome back' : 'Account access' ?></p>
        <h2><?= e($pageTitle) ?></h2>
        <p><?= e($pageDescriptions[$mode]) ?></p>
      </div>
      <?php render_flash(); ?>
      <?php if ($mode === 'login'): ?>
        <form id="login-form" class="form-stack" method="post" action="login.php" novalidate>
          <?= csrf_field() ?>
          <label>UV student number<input name="studentNo" autocomplete="username" placeholder="e.g. 2021-0088" value="<?= e($studentNo) ?>" required /></label>
          <div class="password-field">
            <label for="login-password">Password</label>
            <span class="password-input-wrap">
              <input id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Your password" required />
              <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="login-password" aria-pressed="false">Show</button>
            </span>
          </div>
          <p class="password-recovery"><a class="text-button" href="login.php?mode=forgot">Forgot your password?</a></p>
          <p class="form-error" role="alert"><?= e($error) ?></p>
          <button class="button button-primary" type="submit">Sign in <span aria-hidden="true">→</span></button>
        </form>
        <p class="auth-switch">
          New to CampusMarket?
          <a class="text-button" href="register.php">Create an account</a>
        </p>
      <?php elseif ($mode === 'forgot'): ?>
        <form class="form-stack" method="post" action="login.php?mode=forgot">
          <?= csrf_field() ?>
          <input type="hidden" name="mode" value="forgot" />
          <label>UV student number<input name="studentNo" autocomplete="username" placeholder="e.g. 2021-0088" required /></label>
          <p class="form-error" role="alert"><?= e($error) ?></p>
          <button class="button button-primary" type="submit">Send reset link</button>
        </form>
        <p class="auth-switch"><a class="text-button" href="login.php">Back to sign in</a></p>
      <?php else: ?>
        <?php if ($resetTokenValid): ?>
          <form class="form-stack" method="post" action="login.php?mode=reset">
            <?= csrf_field() ?>
            <input type="hidden" name="mode" value="reset" />
            <input type="hidden" name="token" value="<?= e($resetToken) ?>" />
            <div class="password-field">
              <label for="reset-new-password">New password</label>
              <span class="password-input-wrap">
                <input id="reset-new-password" name="newPassword" type="password" autocomplete="new-password" minlength="8" required />
                <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="reset-new-password" aria-pressed="false">Show</button>
              </span>
            </div>
            <div class="password-field">
              <label for="reset-confirm-password">Confirm new password</label>
              <span class="password-input-wrap">
                <input id="reset-confirm-password" name="confirmPassword" type="password" autocomplete="new-password" minlength="8" required />
                <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="reset-confirm-password" aria-pressed="false">Show</button>
              </span>
            </div>
            <p class="form-error" role="alert"><?= e($error) ?></p>
            <button class="button button-primary" type="submit">Update password</button>
          </form>
        <?php else: ?>
          <p class="form-error" role="alert"><?= e($error) ?></p>
        <?php endif; ?>
        <p class="auth-switch"><a class="text-button" href="login.php?mode=forgot">Request a new reset link</a></p>
      <?php endif; ?>
    </section>
  </main>
<?php require __DIR__ . '/includes/footer.php';
