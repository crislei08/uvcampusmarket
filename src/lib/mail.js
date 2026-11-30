// Outgoing mail for password recovery. Brevo's transactional HTTP API is called
// straight from the Worker, so no SMTP connection or background job is involved.
//
// Two secrets enable it (Sites -> Secrets):
//   BREVO_API_KEY  API key from https://app.brevo.com/settings/keys/api
//   MAIL_FROM      verified sender, e.g. "CampusMarket <no-reply@yourdomain>"
//
// Without them the app keeps working: the reset link is logged to the Worker
// output and the admin can still copy it by hand.

const DEFAULT_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

export function isMailConfigured(env) {
  return Boolean(env.BREVO_API_KEY && env.MAIL_FROM);
}

/** Splits "Name <address>" (or a bare address) into Brevo's sender fields. */
function parseSender(value) {
  const text = String(value ?? '').trim();
  const match = text.match(/^(.*?)\s*<\s*([^<>\s]+)\s*>$/);
  if (!match) return { email: text };
  const name = match[1].replace(/^"|"$/g, '').trim();
  return name ? { name, email: match[2] } : { email: match[2] };
}

/**
 * Sends one HTML + plain-text message.
 * @returns {Promise<{sent: boolean, reason?: string}>} never throws
 */
export async function sendMail(env, { to, subject, text, html }) {
  if (!isMailConfigured(env)) return { sent: false, reason: 'not-configured' };
  if (!to) return { sent: false, reason: 'no-recipient' };

  try {
    const response = await fetch(env.MAIL_API_BASE || DEFAULT_ENDPOINT, {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: parseSender(env.MAIL_FROM),
        to: [{ email: to }],
        subject,
        htmlContent: html,
        textContent: text,
      }),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      console.error('Mail provider rejected a message.', response.status, detail.slice(0, 400));
      return { sent: false, reason: `provider-${response.status}` };
    }

    return { sent: true };
  } catch (error) {
    console.error('Mail request failed.', error);
    return { sent: false, reason: 'network' };
  }
}

export function resetCodeEmail({ name, code, url, minutes }) {
  const firstName = String(name ?? '').trim().split(/\s+/)[0] || 'there';
  const subject = `${code} is your CampusMarket reset code`;

  const text = [
    `Hi ${firstName},`,
    '',
    `Use this code to reset your UV CampusMarket password: ${code}`,
    `Or open this link: ${url}`,
    '',
    `The code and link expire in ${minutes} minutes and work once.`,
    "If you did not ask for this, you can ignore this email - your password stays the same.",
    '',
    'UV CampusMarket',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:24px;background:#f3f1ec;font-family:Helvetica,Arial,sans-serif;color:#151515;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;padding:28px;">
    <tr><td>
      <p style="margin:0 0 4px;font-size:12px;letter-spacing:.12em;text-transform:uppercase;color:#7a7368;">University of Visayas</p>
      <h1 style="margin:0 0 16px;font-size:22px;">Reset your CampusMarket password</h1>
      <p style="margin:0 0 16px;font-size:15px;line-height:1.6;">Hi ${escapeHtml(firstName)}, use this code to choose a new password:</p>
      <p style="margin:0 0 20px;font-size:34px;font-weight:700;letter-spacing:.32em;color:#134e3a;">${code}</p>
      <p style="margin:0 0 20px;font-size:15px;line-height:1.6;">Or open your reset page:</p>
      <p style="margin:0 0 24px;">
        <a href="${escapeHtml(url)}" style="display:inline-block;background:#151515;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-size:15px;">Choose a new password</a>
      </p>
      <p style="margin:0 0 12px;font-size:13px;line-height:1.6;color:#5a554d;">The code and link expire in ${minutes} minutes and can be used once.</p>
      <p style="margin:0;font-size:13px;line-height:1.6;color:#5a554d;">If you did not ask for this, ignore this email - your password stays the same.</p>
    </td></tr>
  </table>
</body>
</html>`;

  return { subject, text, html };
}

function escapeHtml(value) {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char],
  );
}
