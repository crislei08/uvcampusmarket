// Reset links and 6-digit codes shared by the self-service form
// (login?mode=forgot) and the admin panel's "Create reset link" action.
import { resetCodeEmail, sendMail } from './mail.js';

export const RESET_TTL_MINUTES = 30;

export async function hashResetSecret(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function randomToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

function randomCode() {
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');
}

/**
 * Creates (or replaces) the single reset for a user.
 * @returns {Promise<{token: string, code: string, url: string, minutes: number}>}
 */
export async function issueReset(c, userId) {
  const token = randomToken();
  const code = randomCode();

  await c.env.DB.prepare(
    `INSERT INTO password_resets (user_id, token_hash, code_hash, expires_at)
     VALUES (?, ?, ?, datetime('now', '+${RESET_TTL_MINUTES} minutes'))
     ON CONFLICT (user_id) DO UPDATE SET
       token_hash = excluded.token_hash,
       code_hash = excluded.code_hash,
       expires_at = excluded.expires_at,
       created_at = CURRENT_TIMESTAMP`,
  )
    .bind(userId, await hashResetSecret(token), await hashResetSecret(code))
    .run();

  return {
    token,
    code,
    url: `${new URL(c.req.url).origin}/login?mode=reset&token=${token}`,
    minutes: RESET_TTL_MINUTES,
  };
}

/** Resolves a raw link token or typed 6-digit code to the account it belongs to. */
export async function findResetUser(c, { token = '', code = '' }) {
  const query = `SELECT u.id AS user_id FROM password_resets r
                   JOIN users u ON u.id = r.user_id
                  WHERE r.%COLUMN% = ? AND r.expires_at > CURRENT_TIMESTAMP AND u.is_disabled = 0`;

  if (/^[a-f0-9]{64}$/.test(token)) {
    return c.env.DB.prepare(query.replace('%COLUMN%', 'token_hash'))
      .bind(await hashResetSecret(token))
      .first();
  }

  if (/^\d{6}$/.test(code)) {
    return c.env.DB.prepare(query.replace('%COLUMN%', 'code_hash'))
      .bind(await hashResetSecret(code))
      .first();
  }

  return null;
}

/** Emails the link and code. Returns {sent} so callers can tell the admin. */
export function emailReset(c, { user, code, url, minutes }) {
  return sendMail(c.env, {
    to: user.email,
    ...resetCodeEmail({ name: user.full_name, code, url, minutes }),
  });
}
