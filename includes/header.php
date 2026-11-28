<?php /* Expects: $pageTitle (string), $bodyPage (string), $pageCss (array of css file names) */ ?>
<!DOCTYPE html>
<html lang="en">

<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#151515" />
  <title><?= e($pageTitle) ?> | UV CampusMarket</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="css/style.css?v=<?= (int) filemtime(__DIR__ . '/../css/style.css') ?>" />
<?php foreach (($pageCss ?? []) as $css):
  $cssFile = __DIR__ . '/../css/' . $css . '.css';
?>
  <link rel="stylesheet" href="css/<?= e($css) ?>.css?v=<?= (int) filemtime($cssFile) ?>" />
<?php endforeach; ?>
  <link rel="stylesheet" href="css/extra.css?v=<?= (int) filemtime(__DIR__ . '/../css/extra.css') ?>" />
  <script defer src="app.js?v=<?= (int) filemtime(__DIR__ . '/../app.js') ?>"></script>
</head>

<body data-page="<?= e($bodyPage) ?>">
