// Privacy policy, terms of use and the cookie-consent acknowledgement.
// These pages are readable before sign-in and before accepting the notice.
import { Hono } from 'hono';
import { layout } from '../lib/html.js';
import { acceptConsent, safeNext } from '../lib/consent.js';

const legal = new Hono();

// No CSRF token here on purpose: the form only stores the "looked at the
// notice" cookie, so a forged request cannot change or expose anything.
legal.post('/consent', async (c) => {
  const body = await c.req.parseBody();
  acceptConsent(c);
  return c.redirect(safeNext(body.next));
});

function legalPage({ title, eyebrow, heading, intro, sections }) {
  return layout({
    title,
    bodyPage: 'legal',
    pageCss: ['legal'],
    content: `  <main class="legal-shell">
    <header class="legal-header">
      <p class="eyebrow">${eyebrow}</p>
      <h1>${heading}</h1>
      <p class="legal-updated">Last updated 28 November 2026</p>
    </header>

    <p class="legal-intro">${intro}</p>

${sections
  .map(
    (section) => `    <section class="legal-section">
      <h2>${section.heading}</h2>
${section.body}
    </section>`,
  )
  .join('\n\n')}

    <p class="legal-back"><a href="/">Back to CampusMarket</a></p>
  </main>`,
  });
}

legal.get('/privacy', (c) =>
  c.html(
    legalPage({
      title: 'Privacy policy',
      eyebrow: 'Your information',
      heading: 'Privacy policy',
      intro:
        'UV CampusMarket is a marketplace for verified University of Visayas students. This page explains what we store, who can see it, and the cookies we use.',
      sections: [
        {
          heading: 'What we collect',
          body: `      <ul>
        <li><strong>Account details:</strong> your full name, UV student number, program, password (stored only as a password hash), and the email address you add for password recovery.</li>
        <li><strong>Verification:</strong> the photo of your UV student ID you upload when you register.</li>
        <li><strong>Profile:</strong> your profile photo, bio, and any contact details you choose to publish under “Where to reach me”.</li>
        <li><strong>Activity:</strong> the listings you post, the photos attached to them, and the ratings and comments you leave for other members.</li>
      </ul>`,
        },
        {
          heading: 'Who can see it',
          body: `      <ul>
        <li>Signed-in, approved members can see your name, program, profile photo, bio, contact details, listings and the feedback written about you.</li>
        <li>Your student ID photo and your password-recovery email are visible only to you and to campus admins, who use them to verify accounts and help with password problems.</li>
        <li>Your password is never visible to anyone. The app stores a PBKDF2 hash of it and cannot recover the original password.</li>
      </ul>`,
        },
        {
          heading: 'Cookies we use',
          body: `      <ul>
        <li><strong>Session cookie</strong> – signed and HttpOnly, keeps you signed in while your session is valid.</li>
        <li><strong>Consent cookie</strong> – remembers that you read this notice, for one year.</li>
        <li><strong>Flash cookie</strong> – short-lived, shows a “saved” message once after a form is submitted.</li>
      </ul>
      <p>There are no advertising, analytics or social-media trackers, and no third-party cookies.</p>`,
        },
        {
          heading: 'Where your data is stored',
          body: `      <p>Account, listing and review records are stored in a Supabase (PostgreSQL) database. Uploaded images are stored in Cloudflare R2 object storage. The site itself runs on Cloudflare Workers. Access to the database is limited to the application’s server key, which never reaches a browser.</p>`,
        },
        {
          heading: 'Keeping or removing your data',
          body: `      <p>Your records stay while your account exists. If you want your account or a listing removed, ask a campus admin; deleting a listing also deletes its uploaded photos. Accounts that break the terms can be disabled or removed by an admin.</p>`,
        },
        {
          heading: 'Questions',
          body: `      <p>Ask the campus administrator through the CampusMarket admin account if anything here is unclear, or if you want a copy of the details stored about you.</p>`,
        },
      ],
    }),
  ),
);

legal.get('/terms', (c) =>
  c.html(
    legalPage({
      title: 'Terms of use',
      eyebrow: 'Using the marketplace',
      heading: 'Terms of use',
      intro:
        'By creating an account or browsing UV CampusMarket you agree to these rules. They exist so students can trade safely inside the university community.',
      sections: [
        {
          heading: 'Who may use CampusMarket',
          body: `      <p>Accounts are for University of Visayas students. Registration requires a UV student number and a photo of your student ID, which an admin checks. Do not create an account for someone else or share your password.</p>`,
        },
        {
          heading: 'What you may list',
          body: `      <ul>
        <li>List items honestly, with a real photo, accurate condition and a fair price.</li>
        <li>Only sell things you own and are allowed to sell on campus.</li>
        <li>Do not list stolen goods, prohibited items, academic dishonesty services, or anything illegal.</li>
        <li>Each member may keep up to 20 active listings.</li>
      </ul>`,
        },
        {
          heading: 'Meeting and paying',
          body: `      <p>CampusMarket only introduces buyers and sellers. Payments, meet-ups and delivery happen directly between students, at your own risk; the app does not hold money or guarantee a transaction. Meet in public campus places and inspect items before paying.</p>`,
        },
        {
          heading: 'Feedback and behaviour',
          body: `      <p>Ratings and comments must be honest and respectful. Harassment, spam, impersonation and fake reviews are not allowed, and admins may remove them.</p>`,
        },
        {
          heading: 'Moderation',
          body: `      <p>Admins may reject or remove a listing, decline a student ID, or disable an account that breaks these terms. You can appeal by contacting the campus administrator.</p>`,
        },
        {
          heading: 'Your content',
          body: `      <p>You keep ownership of the photos and text you post, and you allow CampusMarket to show them to signed-in members inside the app. Only upload images you have the right to use.</p>`,
        },
        {
          heading: 'Changes',
          body: `      <p>These terms may be updated as the app changes. The date at the top of this page shows the current version, and continuing to use CampusMarket means you accept it.</p>`,
        },
      ],
    }),
  ),
);

export default legal;
