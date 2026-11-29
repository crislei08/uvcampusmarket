// HTML helpers shared by the page templates (ported from includes/bootstrap.php).

export function e(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );
}

export function initial(name) {
  const trimmed = String(name ?? '').trim();
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : 'U';
}

export function peso(amount) {
  const value = Number(amount);
  const whole = value === Math.floor(value);
  return `₱${value.toLocaleString('en-PH', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function parseTimestamp(value) {
  const text = String(value ?? '').trim();
  if (!text) return 0;
  const iso = text.includes('T') ? text : `${text.replace(' ', 'T')}Z`;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function timeAgo(value) {
  const timestamp = parseTimestamp(value);
  if (!timestamp) return '';
  const diff = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));

  for (const [seconds, name] of [
    [31536000, 'year'],
    [2592000, 'month'],
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ]) {
    if (diff >= seconds) {
      const count = Math.floor(diff / seconds);
      return `${count} ${name}${count > 1 ? 's' : ''} ago`;
    }
  }
  return 'Just now';
}

export function yearOf(value) {
  const timestamp = parseTimestamp(value);
  return timestamp ? String(new Date(timestamp).getUTCFullYear()) : '';
}

export function listingImageUrl(filename) {
  const name = String(filename ?? '').split('/').pop();
  return name ? `/uploads/listings/${encodeURIComponent(name)}` : '';
}

export function photoStyle(filename) {
  const url = listingImageUrl(filename);
  return url ? ` style="background-image:url('${e(url)}')"` : '';
}

export function profileImageUrl(filename, userId) {
  if (!filename || !userId) return null;
  return `/profile/avatar/${Number(userId)}?v=${encodeURIComponent(String(filename).slice(0, 8))}`;
}

export function stars(rating) {
  const value = Math.max(0, Math.min(5, Number(rating) || 0));
  return `${'★'.repeat(value)}${'☆'.repeat(5 - value)}`;
}

export function nl2br(value) {
  return e(value).replace(/\r?\n/g, '<br>');
}

export function flashHtml(message) {
  if (!message?.message) return '';
  return `<div class="flash ${e(message.type || 'error')}" role="status">${e(message.message)}</div>`;
}

export function layout({ title, bodyPage, pageCss = [], content }) {
  const cssLinks = pageCss
    .map((name) => `  <link rel="stylesheet" href="/css/${e(name)}.css" />`)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">

<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#151515" />
  <title>${e(title)} | UV CampusMarket</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <link rel="stylesheet" href="/css/style.css" />
${cssLinks ? `${cssLinks}\n` : ''}  <link rel="stylesheet" href="/css/extra.css" />
  <script defer src="/app.js"></script>
</head>

<body data-page="${e(bodyPage)}">
${content}
</body>

</html>`;
}

export function bottomNav(active) {
  const items = [
    ['/home', '⌂', 'Browse'],
    ['/messages', '✉', 'Messages'],
    ['/my-listings', '▣', 'My Listings'],
    ['/profile', '◌', 'Profile'],
  ];

  return `    <nav class="bottom-nav" aria-label="Bottom navigation">
${items
  .map(
    ([href, icon, label]) => `      <button class="nav-item${active === href ? ' active' : ''}" type="button" data-route="${href}">
        <span class="nav-icon">${icon}</span>
        <span>${e(label)}</span>
        ${href === '/messages' ? '<span class="nav-badge" data-unread-badge hidden>0</span>' : ''}
      </button>`,
  )
  .join('\n')}
    </nav>`;
}

export function fieldError(errors, key) {
  return errors[key] ? `<div class="field-error">${e(errors[key])}</div>` : '';
}

export const CATEGORIES = { books: 'Books', electronics: 'Electronics', uniforms: 'Uniforms', food: 'Food' };
export const CONTACT_METHODS = ['Messenger', 'Phone', 'Email'];
export const MAX_LISTING_IMAGES = 5;
