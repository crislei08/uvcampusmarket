// Reset links and 6-digit codes shared by the self-service form
// (login?mode=forgot) and the admin panel's "Create reset link" action.
import { resetCodeEmail, sendMail } from './mail.js';
import { db, isoNow, row, rows } from './supabase.js';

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

  await rows(
    db(c.env).from('password_resets').upsert(
      {
        user_id: Number(userId),
        token_hash: await hashResetSecret(token),
        code_hash: await hashResetSecret(code),
        attempts: 0,
        expires_at: isoNow(RESET_TTL_MINUTES * 60 * 1000),
        created_at: isoNow(),
      },
      { onConflict: 'user_id' },
    ).select('user_id'),
    'issue password reset',
  );

  return {
    token,
    code,
    url: `${new URL(c.req.url).origin}/login?mode=reset&token=${token}`,
    minutes: RESET_TTL_MINUTES,
  };
}

/** Resolves a raw link token or typed 6-digit code to the account it belongs to. */
export async function findResetUser(c, { token = '' }) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;

  const reset = await row(
    db(c.env)
      .from('password_resets')
      .select('user_id,expires_at')
      .eq('token_hash', await hashResetSecret(token))
      .gt('expires_at', isoNow())
      .limit(1),
    'look up reset link',
  );
  if (!reset) return null;

  // The join's `u.is_disabled = 0` condition: a disabled account cannot reset.
  const account = await row(
    db(c.env).from('users').select('id,is_disabled').eq('id', reset.user_id).limit(1),
    'look up reset account',
  );
  if (!account || account.is_disabled) return null;

  return { user_id: reset.user_id };
}

/**
 * Checks a typed code against the account's reset row and counts the miss, so a
 * 6-digit code cannot be brute-forced for the whole 30 minutes.
 * @returns {Promise<{userId?: number, error?: 'invalid'|'locked'|'missing-email'}>}
 */
export async function checkResetCode(c, { email, code }) {
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email ?? '')) return { error: 'missing-email' };
  if (!/^\d{6}$/.test(code ?? '')) return { error: 'invalid' };

  const account = await row(
    db(c.env)
      .from('users')
      .select('id')
      .eq('email', String(email).toLowerCase())
      .eq('is_disabled', false)
      .limit(1),
    'look up reset email',
  );
  if (!account) return { error: 'invalid' };

  const record = await row(
    db(c.env)
      .from('password_resets')
      .select('user_id,code_hash,attempts')
      .eq('user_id', account.id)
      .gt('expires_at', isoNow())
      .limit(1),
    'look up reset code',
  );
  if (!record) return { error: 'invalid' };

  if (Number(record.attempts) >= MAX_RESET_ATTEMPTS) return { error: 'locked' };
  if (record.code_hash && record.code_hash === (await hashResetSecret(code))) {
    return { userId: Number(record.user_id) };
  }

  const attempts = Number(record.attempts) + 1;
  await rows(
    db(c.env).from('password_resets').update({ attempts }).eq('user_id', record.user_id).select('user_id'),
    'count a wrong reset code',
  );

  return { error: attempts >= MAX_RESET_ATTEMPTS ? 'locked' : 'invalid' };
}

/** Emails the link and code. Returns {sent} so callers can tell the admin. */
export function emailReset(c, { user, code, url, minutes }) {
  return sendMail(c.env, {
    to: user.email,
    ...resetCodeEmail({ name: user.full_name, code, url, minutes }),
  });
}
