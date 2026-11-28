<?php
// Streams a student's ID photo to admins only (files live outside public access in /storage/ids).
require __DIR__ . '/includes/bootstrap.php';
require_admin();

$st = db()->prepare('SELECT student_id_path FROM users WHERE id = ?');
$st->execute([(int) ($_GET['id'] ?? 0)]);
$file = $st->fetchColumn();
$path = $file ? ID_DIR . '/' . basename($file) : null;

if (!$path || !is_file($path)) {
    http_response_code(404);
    exit('No image.');
}
header('Content-Type: ' . (new finfo(FILEINFO_MIME_TYPE))->file($path));
header('Content-Length: ' . filesize($path));
header('X-Content-Type-Options: nosniff');
header('Cache-Control: private, max-age=300');
readfile($path);
