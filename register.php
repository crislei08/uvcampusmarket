<?php
require __DIR__ . '/includes/bootstrap.php';

if ($u = current_user()) redirect(landing_page($u));

$errors = [];
$old = ['fullName' => '', 'studentNo' => '', 'program' => '', 'email' => ''];

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    csrf_verify();
    foreach ($old as $k => $_) $old[$k] = trim((string) ($_POST[$k] ?? ''));
    $password = (string) ($_POST['password'] ?? '');
    $confirm = (string) ($_POST['confirm'] ?? '');

    if (mb_strlen($old['fullName']) < 2 || mb_strlen($old['fullName']) > 100) $errors['fullName'] = 'Enter your full name.';
    if (!preg_match('/^[A-Za-z0-9-]{4,20}$/', $old['studentNo'])) $errors['studentNo'] = 'Enter a valid UV student number.';
    if (mb_strlen($old['program']) < 2 || mb_strlen($old['program']) > 100) $errors['program'] = 'Enter your program.';
    if (!filter_var($old['email'], FILTER_VALIDATE_EMAIL) || mb_strlen($old['email']) > 150) $errors['email'] = 'Please enter a valid email address.';
    if (strlen($password) < 8) $errors['password'] = 'Password must be at least 8 characters.';
    elseif ($password !== $confirm) $errors['confirm'] = 'Passwords do not match.';

    $file = $_FILES['studentId'] ?? ['error' => UPLOAD_ERR_NO_FILE];
    if (($file['error'] ?? 0) === UPLOAD_ERR_NO_FILE) $errors['studentId'] = 'Please upload your student ID.';

    if (!$errors) {
        [$idFile, $uploadError] = save_image($file, ID_DIR, MAX_IMAGE_UPLOAD_BYTES);
        if ($uploadError) $errors['studentId'] = $uploadError;
    }

    if (!$errors) {
        try {
            db()->prepare('INSERT INTO users (full_name, student_no, program, contact, password_hash, student_id_path) VALUES (?, ?, ?, ?, ?, ?)')
                ->execute([$old['fullName'], $old['studentNo'], $old['program'], $old['email'], password_hash($password, PASSWORD_DEFAULT), $idFile]);
            login_user((int) db()->lastInsertId());
            flash('Account created. An admin will review your student ID soon.', 'success');
            redirect('pending.php');
        } catch (PDOException $ex) {
            @unlink(ID_DIR . '/' . $idFile);
            $errors['studentNo'] = $ex->getCode() === '23000' ? 'That student number is already registered.' : 'Something went wrong. Please try again.';
        }
    }
}

$pageTitle = 'Create account';
$bodyPage = 'register';
$pageCss = ['register'];
require __DIR__ . '/includes/header.php';
?>
  <main class="register-shell">
    <div class="brand-row">
      <div class="logo-badge"><img src="img/image.png" alt="UV CampusMarket logo" /></div>
      <div class="brand-copy">
        <p class="eyebrow">A campus community</p>
        <h1>Join CampusMarket</h1>
      </div>
    </div>

    <section class="register-card">
      <p class="section-tag">Student registration</p>
      <h2>Create account</h2>
      <p class="subtitle">UV students buy and sell together.</p>

      <form class="form-stack" method="post" action="register.php" enctype="multipart/form-data" novalidate>
        <?= csrf_field() ?>
        <label>Full name
          <input type="text" name="fullName" placeholder="e.g. Kyle Mendoza" value="<?= e($old['fullName']) ?>" />
          <?= field_error($errors, 'fullName') ?>
        </label>
        <label>UV student number
          <input type="text" name="studentNo" placeholder="e.g. 2021-0088" value="<?= e($old['studentNo']) ?>" />
          <?= field_error($errors, 'studentNo') ?>
        </label>
        <label>Program
          <input type="text" name="program" placeholder="e.g. BS Civil Engineering" value="<?= e($old['program']) ?>" />
          <?= field_error($errors, 'program') ?>
        </label>
        <label>Email or contact
          <input type="email" name="email" placeholder="you@uv.edu.ph" value="<?= e($old['email']) ?>" />
          <?= field_error($errors, 'email') ?>
        </label>
        <div class="password-field">
          <label for="register-password">Password</label>
          <span class="password-input-wrap">
            <input id="register-password" type="password" name="password" autocomplete="new-password" placeholder="At least 8 characters" />
            <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="register-password" aria-pressed="false">Show</button>
          </span>
          <?= field_error($errors, 'password') ?>
        </div>
        <div class="password-field">
          <label for="register-confirm-password">Confirm password</label>
          <span class="password-input-wrap">
            <input id="register-confirm-password" type="password" name="confirm" autocomplete="new-password" placeholder="Repeat your password" />
            <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="register-confirm-password" aria-pressed="false">Show</button>
          </span>
          <?= field_error($errors, 'confirm') ?>
        </div>
        <label>Upload your UV student ID
          <div class="upload-box" role="button" tabindex="0">
            <input type="file" name="studentId" accept="image/png,image/jpeg,image/webp" />
            <div class="upload-icon">+</div>
            <div class="upload-title">Upload your UV student ID</div>
            <div class="upload-subtitle">JPG, PNG, or WebP · max 5 MB</div>
          </div>
          <?= field_error($errors, 'studentId') ?>
        </label>
        <button class="primary-btn" type="submit">Create account <span aria-hidden="true">→</span></button>
      </form>

      <p class="auth-switch">Already registered? <a href="login.php">Sign in</a></p>
    </section>
  </main>
<?php require __DIR__ . '/includes/footer.php';
