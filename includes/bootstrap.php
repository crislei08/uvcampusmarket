<?php
declare(strict_types=1);

require __DIR__ . '/../config.php';

date_default_timezone_set('Asia/Manila');
ini_set('display_errors', APP_DEBUG ? '1' : '0');
session_set_cookie_params(['path' => '/', 'httponly' => true, 'samesite' => 'Lax']);
session_start();

const CATEGORIES = ['books' => 'Books', 'electronics' => 'Electronics', 'uniforms' => 'Uniforms', 'food' => 'Food'];
const CONTACT_METHODS = ['Messenger', 'Phone', 'Email'];
const IMAGE_TYPES = ['image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp'];
const MAX_IMAGE_UPLOAD_BYTES = 5 * 1048576;
const MAX_LISTING_IMAGES = 5;
const ACCOUNT_DISABLED_MESSAGE = 'Your account is disabled. Please contact an administrator to request reactivation.';
define('LISTING_DIR', dirname(__DIR__) . '/uploads/listings');
define('ID_DIR', dirname(__DIR__) . '/storage/ids');
define('PROFILE_DIR', dirname(__DIR__) . '/storage/profile_photos');

function db(): PDO
{
    static $pdo = null;
    if ($pdo === null) {
        try {
            $pdo = new PDO(
                sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', DB_HOST, DB_NAME),
                DB_USER,
                DB_PASS,
                [
                    PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
                    PDO::ATTR_EMULATE_PREPARES => false,
                ]
            );
            $pdo->exec("SET time_zone = '+08:00'");
        } catch (PDOException $ex) {
            http_response_code(500);
            exit(APP_DEBUG ? 'Database connection failed: ' . e($ex->getMessage()) : 'Service unavailable.');
        }
    }
    return $pdo;
}

function e(mixed $v): string
{
    return htmlspecialchars((string) $v, ENT_QUOTES, 'UTF-8');
}

function redirect(string $to): void
{
    header('Location: ' . $to);
    exit;
}

/* ---------- CSRF + flash messages ---------- */
function csrf_token(): string
{
    return $_SESSION['csrf'] ??= bin2hex(random_bytes(32));
}

function csrf_field(): string
{
    return '<input type="hidden" name="csrf" value="' . e(csrf_token()) . '">';
}

function csrf_verify(): void
{
    if (!hash_equals($_SESSION['csrf'] ?? '', (string) ($_POST['csrf'] ?? ''))) {
        http_response_code(419);
        exit('Your session expired. Go back, refresh the page and try again.');
    }
}

function flash(string $message, string $type = 'error'): void
{
    $_SESSION['flash'] = ['message' => $message, 'type' => $type];
}

function render_flash(): void
{
    $f = $_SESSION['flash'] ?? null;
    unset($_SESSION['flash']);
    if ($f) {
        echo '<div class="flash ' . e($f['type']) . '" role="status">' . e($f['message']) . '</div>';
    }
}

function field_error(array $errors, string $key): string
{
    return isset($errors[$key]) ? '<div class="field-error">' . e($errors[$key]) . '</div>' : '';
}

/* ---------- Auth ---------- */
function current_user(): ?array
{
    static $user = false;
    if ($user === false) {
        $user = null;
        if (!empty($_SESSION['uid'])) {
            $st = db()->prepare('SELECT id, full_name, student_no, program, contact, bio, profile_image_path, status, role, is_disabled, created_at FROM users WHERE id = ?');
            $st->execute([$_SESSION['uid']]);
            $user = $st->fetch() ?: null;
            if ($user && (int) $user['is_disabled'] === 1) {
                unset($_SESSION['uid']);
                flash(ACCOUNT_DISABLED_MESSAGE);
                $user = null;
            }
        }
    }
    return $user;
}

function login_user(int $id): void
{
    session_regenerate_id(true);
    $_SESSION['uid'] = $id;
}

function landing_page(array $u): string
{
    if ($u['role'] === 'admin') return 'admin.php';
    return $u['status'] === 'approved' ? 'home.php' : 'pending.php';
}

/** Approved students (and admins) only. */
function require_member(): array
{
    $u = current_user();
    if (!$u) redirect('login.php');
    if ($u['role'] !== 'admin' && $u['status'] !== 'approved') redirect('pending.php');
    return $u;
}

function require_admin(): array
{
    $u = current_user();
    if (!$u) redirect('login.php');
    if ($u['role'] !== 'admin') redirect('home.php');
    return $u;
}

function initial(string $name): string
{
    return mb_strtoupper(mb_substr(trim($name), 0, 1)) ?: 'U';
}

function profile_image_filename(?string $filename): ?string
{
    return $filename !== null && preg_match('/\A[a-f0-9]{32}\.(?:jpg|png|webp)\z/', $filename) === 1
        ? $filename
        : null;
}

function profile_image_url(?string $filename, int $userId): ?string
{
    if (profile_image_filename($filename) === null || $userId < 1) return null;
    return 'profile.php?avatar=' . $userId . '&v=' . substr(hash('sha256', $filename), 0, 16);
}

function review_rating(mixed $value): ?int
{
    if (!is_string($value) && !is_int($value)) return null;
    $rating = filter_var($value, FILTER_VALIDATE_INT);
    return $rating !== false && $rating >= 1 && $rating <= 5 ? (int) $rating : null;
}

function review_comment(mixed $value): ?string
{
    if (!is_string($value)) return null;
    $comment = trim($value);
    return mb_strlen($comment) <= 600 ? $comment : null;
}

/* ---------- Formatting ---------- */
function time_ago(string $ts): string
{
    $diff = max(0, time() - strtotime($ts));
    foreach ([31536000 => 'year', 2592000 => 'month', 86400 => 'day', 3600 => 'hour', 60 => 'minute'] as $secs => $name) {
        if ($diff >= $secs) {
            $n = intdiv($diff, $secs);
            return $n . ' ' . $name . ($n > 1 ? 's' : '') . ' ago';
        }
    }
    return 'Just now';
}

function peso(string|float $amount): string
{
    $n = (float) $amount;
    return '₱' . number_format($n, $n == floor($n) ? 0 : 2);
}

function photo_style(?string $file): string
{
    return $file ? " style=\"background-image:url('uploads/listings/" . e($file) . "')\"" : '';
}

/* ---------- Uploads ---------- */
/** @return array{0:?string,1:?string} [saved filename, error message] */
function save_image(array $file, string $dir, int $maxBytes): array
{
    if (($file['error'] ?? UPLOAD_ERR_NO_FILE) === UPLOAD_ERR_NO_FILE) return [null, null];
    if ($file['error'] !== UPLOAD_ERR_OK) return [null, 'Upload failed. Please try again.'];
    if ($file['size'] > $maxBytes) return [null, 'Image must be ' . round($maxBytes / 1048576, 1) . ' MB or smaller.'];

    $mime = (new finfo(FILEINFO_MIME_TYPE))->file($file['tmp_name']);
    if (!isset(IMAGE_TYPES[$mime]) || !@getimagesize($file['tmp_name'])) {
        return [null, 'Only JPG, PNG, or WebP images are allowed.'];
    }
    if (!is_dir($dir) && !mkdir($dir, 0755, true)) return [null, 'Could not save the image.'];

    $name = bin2hex(random_bytes(16)) . '.' . IMAGE_TYPES[$mime];
    if (!move_uploaded_file($file['tmp_name'], $dir . '/' . $name)) return [null, 'Could not save the image.'];
    return [$name, null];
}

function remove_stored_images(array $filenames, string $dir, string $failureMessage): void
{
    foreach ($filenames as $filename) {
        if (!is_string($filename) || $filename === '') continue;
        $path = $dir . DIRECTORY_SEPARATOR . basename($filename);
        if (is_file($path) && !@unlink($path)) {
            error_log($failureMessage);
        }
    }
}

/** @return array{0:list<string>,1:?string} [saved filenames, error message] */
function save_image_uploads(mixed $files, string $dir, int $maxBytes, int $maxFiles): array
{
    if ($files === null) return [[], null];
    if (!is_array($files)) return [[], 'The selected images are invalid.'];

    foreach (['name', 'tmp_name', 'error', 'size'] as $field) {
        if (!isset($files[$field]) || !is_array($files[$field])) {
            return [[], 'The selected images are invalid.'];
        }
    }

    $selectedIndexes = [];
    foreach ($files['error'] as $index => $error) {
        if (
            !array_key_exists($index, $files['name'])
            || !array_key_exists($index, $files['tmp_name'])
            || !array_key_exists($index, $files['size'])
            || !is_string($files['name'][$index])
            || !is_string($files['tmp_name'][$index])
            || !is_int($error)
            || !is_int($files['size'][$index])
        ) {
            return [[], 'The selected images are invalid.'];
        }
        if ($error !== UPLOAD_ERR_NO_FILE) $selectedIndexes[] = $index;
    }

    if (count($selectedIndexes) > $maxFiles) {
        return [[], 'Choose no more than ' . $maxFiles . ' photos.'];
    }

    $savedFiles = [];
    foreach ($selectedIndexes as $index) {
        [$filename, $error] = save_image(
            [
                'name' => $files['name'][$index],
                'tmp_name' => $files['tmp_name'][$index],
                'error' => $files['error'][$index],
                'size' => $files['size'][$index],
            ],
            $dir,
            $maxBytes
        );
        if ($error || !$filename) {
            remove_stored_images($savedFiles, $dir, 'Unable to remove a partially saved listing image.');
            return [[], $error ?? 'Could not save the selected images.'];
        }
        $savedFiles[] = $filename;
    }

    return [$savedFiles, null];
}

function log_action(int $adminId, string $action, ?int $userId = null, ?int $listingId = null): void
{
    db()->prepare('INSERT INTO admin_actions (admin_id, action, target_user_id, target_listing_id) VALUES (?, ?, ?, ?)')
        ->execute([$adminId, $action, $userId, $listingId]);
}
