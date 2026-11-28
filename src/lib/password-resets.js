// Reset links and 6-digit codes shared by the self-service form
// (login?mode=forgot) and the admin panel's "Create reset link" action.
import { resetCodeEmail, sendMail } from './mail.js';

export const RESET_TTL_MINUTES = 30;
/** Wrong codes allowed per issued code before it stops working. */
export const MAX_RESET_ATTEMPTS = 5;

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
    `INSERT INTO password_resets (user_id, token_hash, code_hash, attempts, expires_at)
     VALUES (?, ?, ?, 0, datetime('now', '+${RESET_TTL_MINUTES} minutes'))
     ON CONFLICT (user_id) DO UPDATE SET
       token_hash = excluded.token_hash,
       code_hash = excluded.code_hash,
       attempts = 0,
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
export async function findResetUser(c, { token = '' }) {
  const query = `SELECT u.id AS user_id FROM password_resets r
                   JOIN users u ON u.id = r.user_id
                  WHERE r.%COLUMN% = ? AND r.expires_at > CURRENT_TIMESTAMP AND u.is_disabled = 0`;

  if (/^[a-f0-9]{64}$/.test(token)) {
    return c.env.DB.prepare(query.replace('%COLUMN%', 'token_hash'))
      .bind(await hashResetSecret(token))
      .first();
  }

  return null;
}

/**
 * Checks a typed code against the account's reset row and counts the miss, so a
 * 6-digit code cannot be brute-forced for the whole 30 minutes.
 * @returns {Promise<{userId?: number, error?: 'invalid'|'locked'|'missing-email'}>}
 */
export async function checkResetCode(c, { email, code }) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email ?? '')) return { error: 'missing-email' };
  if (!/^\d{6}$/.test(code ?? '')) return { error: 'invalid' };

  const account = await c.env.DB.prepare(
    'SELECT id FROM users WHERE LOWER(email) = ? AND is_disabled = 0',
  )
    .bind(email)
    .first();
  if (!account) return { error: 'invalid' };

  const row = await c.env.DB.prepare(
    `SELECT user_id, code_hash, attempts FROM password_resets
      WHERE user_id = ? AND expires_at > CURRENT_TIMESTAMP`,
  )
    .bind(Number(account.id))
    .first();
  if (!row) return { error: 'invalid' };

  if (Number(row.attempts) >= MAX_RESET_ATTEMPTS) return { error: 'locked' };
  if (row.code_hash && row.code_hash === (await hashResetSecret(code))) {
    return { userId: Number(row.user_id) };
  }

  const attempts = Number(row.attempts) + 1;
  await c.env.DB.prepare('UPDATE password_resets SET attempts = ? WHERE user_id = ?')
    .bind(attempts, Number(row.user_id))
    .run();

  return { error: attempts >= MAX_RESET_ATTEMPTS ? 'locked' : 'invalid' };
}

/** Emails the link and code. Returns {sent} so callers can tell the admin. */
export function emailReset(c, { user, code, url, minutes }) {
  return sendMail(c.env, {
    to: user.email,
    ...resetCodeEmail({ name: user.full_name, code, url, minutes }),
  });
}
