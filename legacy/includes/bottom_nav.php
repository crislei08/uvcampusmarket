<?php /* Expects: $active (e.g. 'home.php') */
$navItems = ['home.php' => ['⌂', 'Browse'], 'mylisting.php' => ['▣', 'My Listings'], 'profile.php' => ['◌', 'Profile']];
?>
    <nav class="bottom-nav" aria-label="Bottom navigation">
<?php foreach ($navItems as $href => [$icon, $label]): ?>
      <button class="nav-item<?= $active === $href ? ' active' : '' ?>" type="button" data-route="<?= e($href) ?>">
        <span class="nav-icon"><?= $icon ?></span>
        <span><?= e($label) ?></span>
      </button>
<?php endforeach; ?>
    </nav>
