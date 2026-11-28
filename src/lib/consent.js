// First-visit notice about privacy, terms and cookies.
//
// The notice is a blocking overlay on every HTML page until the visitor presses
// "I understand", which stores a one-year cookie. It is skipped on the two
// legal pages themselves, so the links inside the notice can be read before
// accepting.
import { getCookie, setCookie } from 'hono/cookie';
import { e } from './html.js';

export const CONSENT_COOKIE = 'cm_consent';
const CONSENT_MAX_AGE = 60 * 60 * 24 * 365;

/** Pages that stay readable before the visitor accepts the notice. */
export const LEGAL_PATHS = ['/terms', '/privacy'];

export function hasConsent(c) {
  return getCookie(c, CONSENT_COOKIE) === '1';
}

export function acceptConsent(c) {
  setCookie(c, CONSENT_COOKIE, '1', {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: CONSENT_MAX_AGE,
    secure: new URL(c.req.url).protocol === 'https:',
  });
}

/** Only same-site paths are accepted as a post-accept destination. */
export function safeNext(value) {
  const next = typeof value === 'string' ? value.trim() : '';
  return next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

export function consentMarkup(path) {
  return `<link rel="stylesheet" href="/css/consent.css" />
<div class="consent-overlay" role="dialog" aria-modal="true" aria-labelledby="consent-title">
  <section class="consent-card">
    <p class="eyebrow">Before you continue</p>
    <h2 id="consent-title">Privacy, terms and cookies</h2>
    <p>CampusMarket is a student marketplace for the University of Visayas. Before you use it, please read how we handle your information.</p>
    <ul>
      <li>Your full name, UV student number, program, listings and reviews are visible to signed-in members.</li>
      <li>Your student ID photo and password-recovery email are visible only to you and the campus admins.</li>
      <li>We use two cookies: a signed session cookie that keeps you signed in, and this consent cookie, which remembers your choice for a year. We do not use advertising or analytics trackers.</li>
    </ul>
    <p>Read the <a href="/terms">Terms of use</a> and the <a href="/privacy">Privacy policy</a>.</p>
    <form method="post" action="/consent">
      <input type="hidden" name="next" value="${e(path)}" />
      <button type="submit">I understand</button>
    </form>
  </section>
</div>`;
}
