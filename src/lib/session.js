// Signed cookie sessions, CSRF tokens, flash messages and password hashing.
// Replaces PHP's session_start(), $_SESSION and password_hash()/password_verify().
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { db, row } from './supabase.js';

const SESSION_COOKIE = 'cm_session';
const FLASH_COOKIE = 'cm_flash';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;
const PASSWORD_ITERATIONS = 100_000;

const encoder = new TextEncoder();

export const ACCOUNT_DISABLED_MESSAGE =
  'Your account is disabled. Please contact an administrator to request reactivation.';

function secret(env) {
  return env.SESSION_SECRET || 'dev-only-insecure-secret';
}

export function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(value) {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function randomHex(bytes = 16) {
  return Array.from(crypto.getRandomValues(new Uint8Array(bytes)))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function randomToken(bytes = 16) {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export function timingEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function sign(env, payload) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret(env)),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return toBase64Url(new Uint8Array(signature));
}

function isSecure(c) {
  return new URL(c.req.url).protocol === 'https:';
}

/** Reads the signed session without creating one. */
export async function readSession(c) {
  if (c.get('sessionLoaded')) return c.get('sessionData') ?? null;
  c.set('sessionLoaded', true);

  const raw = getCookie(c, SESSION_COOKIE);
  let data = null;

  if (raw) {
    const split = raw.lastIndexOf('.');
    const payload = raw.slice(0, split);
    const signature = raw.slice(split + 1);

    if (payload && signature && timingEqual(signature, await sign(c.env, payload))) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(fromBase64Url(payload)));
        if (typeof parsed?.exp === 'number' && parsed.exp > Math.floor(Date.now() / 1000)) {
          data = parsed;
        }
      } catch {
        data = null;
      }
    }
  }

  c.set('sessionData', data);
  return data;
}

export async function writeSession(c, data) {
  const payload = toBase64Url(encoder.encode(JSON.stringify(data)));
  const value = `${payload}.${await sign(c.env, payload)}`;
  setCookie(c, SESSION_COOKIE, value, {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: SESSION_MAX_AGE,
    secure: isSecure(c),
  });
  c.set('sessionLoaded', true);
  c.set('sessionData', data);
  return data;
}

/** Returns the current session, creating one (for the CSRF token) when needed. */
export async function ensureSession(c) {
  const existing = await readSession(c);
  if (existing) return existing;
  return writeSession(c, {
    csrf: randomToken(16),
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE,
  });
}

export async function destroySession(c) {
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  c.set('sessionLoaded', true);
  c.set('sessionData', null);
}

export async function csrfField(c) {
  const session = await ensureSession(c);
  return `<input type="hidden" name="csrf" value="${session.csrf}">`;
}

export async function verifyCsrf(c, submitted) {
  const session = await readSession(c);
  return Boolean(session) && typeof submitted === 'string' && timingEqual(submitted, session.csrf);
}

/* ---------- Flash messages (stored in a short-lived cookie) ---------- */

export function flash(c, message, type = 'error') {
  setCookie(c, FLASH_COOKIE, JSON.stringify({ message, type }), {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: 60,
    secure: isSecure(c),
  });
}

export function takeFlash(c) {
  const raw = getCookie(c, FLASH_COOKIE);
  if (!raw) return null;
  deleteCookie(c, FLASH_COOKIE, { path: '/' });
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed?.message === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/* ---------- Password hashing (PBKDF2-SHA256, WebCrypto) ---------- */

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return new Uint8Array(bits);
}

function toBase64(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, PASSWORD_ITERATIONS);
  return `pbkdf2$${PASSWORD_ITERATIONS}$${toBase64(salt)}$${toBase64(hash)}`;
}

export async function verifyPassword(password, stored) {
  // The XAMPP app used bcrypt ($2y$...); those hashes cannot be verified in a
  // Worker, so such accounts must use the password-reset flow.
  if (typeof stored !== 'string' || !stored.startsWith('pbkdf2$')) return false;
  const [, iterations, salt, hash] = stored.split('$');
  const expected = await derive(password, fromBase64(salt), Number(iterations));
  return timingEqual(toBase64(expected), hash);
}

/* ---------- Current user ---------- */

const USER_COLUMNS =
  'id,full_name,student_no,program,contact,bio,profile_image_path,status,role,is_disabled,created_at';

export async function currentUser(c) {
  if (c.get('userLoaded')) return c.get('currentUser') ?? null;
  c.set('userLoaded', true);

  const session = await readSession(c);
  let user = null;

  if (session?.uid) {
    user = await row(
      db(c.env).from('users').select(USER_COLUMNS).eq('id', Number(session.uid)).limit(1),
      'load current user',
    );

    if (user && user.is_disabled) {
      await destroySession(c);
      flash(c, ACCOUNT_DISABLED_MESSAGE);
      user = null;
    }
  }

  c.set('currentUser', user);
  return user;
}

export async function loginUser(c, userId) {
  const session = (await readSession(c)) ?? { csrf: randomToken(16) };
  await writeSession(c, {
    ...session,
    uid: userId,
    exp: Math.floor(Date.now() / 1000) + SESSION_MAX_AGE,
  });
}

export function landingPage(user) {
  if (user.role === 'admin') return '/admin';
  return user.status === 'approved' ? '/home' : '/pending';
}

/** Approved students (and admins) only. Returns a Response to send, or null. */
export async function memberGuard(c, user) {
  if (!user) return c.redirect('/login');
  if (user.role !== 'admin' && user.status !== 'approved') return c.redirect('/pending');
  return null;
}

export async function adminGuard(c, user) {
  if (!user) return c.redirect('/login');
  if (user.role !== 'admin') return c.redirect('/home');
  return null;
}

export function newImageFilename(ext) {
  return `${randomHex(16)}.${ext}`;
}
