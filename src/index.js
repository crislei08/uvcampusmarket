// UV CampusMarket on Cloudflare Workers.
// PHP pages are mapped to clean routes:
//   index.php -> /            home.php -> /home        detail.php -> /listing/:id
//   post.php  -> /post        mylisting.php -> /my-listings
//   profile.php -> /profile   admin.php -> /admin      pending.php -> /pending
import { Hono } from 'hono';
import { currentUser, landingPage } from './lib/session.js';
import { serveImage } from './lib/images.js';
import { e, layout } from './lib/html.js';
import { LEGAL_PATHS, consentMarkup, hasConsent } from './lib/consent.js';
import auth from './routes/auth.js';
import legal from './routes/legal.js';
import browse from './routes/browse.js';
import seller from './routes/seller.js';
import profile from './routes/profile.js';
import admin from './routes/admin.js';
import messages from './routes/messages.js';

const app = new Hono();

app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Every HTML page carries the first-visit privacy/terms/cookie notice until
  // the visitor presses "I understand". The legal pages are served without it,
  // so the links inside the notice are readable before accepting.
  const response = c.res;
  const contentType = response.headers.get('content-type') ?? '';
  const { pathname, search } = new URL(c.req.url);
  const needsNotice =
    c.req.method === 'GET' &&
    contentType.includes('text/html') &&
    !hasConsent(c) &&
    !LEGAL_PATHS.includes(pathname);

  if (needsNotice) {
    const html = await response.text();
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    c.res = new Response(
      html.replace('</body>', `${consentMarkup(pathname + search)}</body>`),
      { status: response.status, headers },
    );
  }
});

app.get('/', async (c) => {
  const user = await currentUser(c);
  return c.redirect(user ? landingPage(user) : '/login');
});

app.get('/uploads/listings/:file', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.text('No image.', 404);

  const filename = c.req.param('file');
  if (!/^[a-f0-9]{32}\.(?:jpg|png|webp)$/.test(filename)) return c.text('No image.', 404);

  return serveImage(c, `listings/${filename}`, {
    cacheControl: 'private, max-age=3600',
    seedBase: '/seed/listings',
  });
});

app.route('/', legal);
app.route('/', auth);
app.route('/', browse);
app.route('/', seller);
app.route('/', profile);
app.route('/', admin);
app.route('/', messages);

app.notFound(async (c) => {
  // The hosted runtime sends every request to the Worker, so static files from
  // public/ are served here (CSS, app.js, logo, seeded sample photos).
  if ((c.req.method === 'GET' || c.req.method === 'HEAD') && c.env.ASSETS) {
    const asset = await c.env.ASSETS.fetch(c.req.raw);
    if (asset.status !== 404) return asset;
  }

  return c.html(
    layout({
      title: 'Page not found',
      bodyPage: 'not-found',
      pageCss: ['login'],
      content: `  <main class="login_main_container">
    <section class="login_card status-card">
      <div class="panel-heading">
        <p class="eyebrow">404</p>
        <h2>Page not found</h2>
        <p>The page you are looking for does not exist.</p>
      </div>
      <p class="auth-switch"><a class="text-button" href="/home">Back to CampusMarket</a></p>
    </section>
  </main>`,
    }),
    404,
  );
});

app.onError((error, c) => {
  console.error('Unhandled error:', error);
  return c.html(
    layout({
      title: 'Something went wrong',
      bodyPage: 'error',
      pageCss: ['login'],
      content: `  <main class="login_main_container">
    <section class="login_card status-card">
      <div class="panel-heading">
        <p class="eyebrow">Error</p>
        <h2>Service unavailable</h2>
        <p>${e(error?.message ?? 'Something went wrong. Please try again.')}</p>
      </div>
      <p class="auth-switch"><a class="text-button" href="/home">Try again</a></p>
    </section>
  </main>`,
    }),
    500,
  );
});

export default app;
