<?php
require __DIR__ . '/includes/bootstrap.php';
$u = current_user();
redirect($u ? landing_page($u) : 'login.php');
