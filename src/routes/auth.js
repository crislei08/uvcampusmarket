// Login, password recovery/reset, registration and logout (ported from login.php,
// register.php and logout.php).
import { Hono } from 'hono';
import {
  ACCOUNT_DISABLED_MESSAGE,
  currentUser,
  csrfField,
  destroySession,
  flash,
  hashPassword,
  landingPage,
  loginUser,
  readSession,
  takeFlash,
  verifyCsrf,
  verifyPassword,
  writeSession,
} from '../lib/session.js';
import { e, flashHtml, layout } from '../lib/html.js';
import { storeImage, isEmptyFile } from '../lib/images.js';

const auth = new Hono();

const RESET_INVALID =
  'This reset link is invalid or expired. Request a new link, or contact an administrator if your account is disabled.';

function hashToken(token) {
  // sha256 hex, matching PHP's hash('sha256', $token)
  return crypto.subtle
    .digest('SHA-256', new TextEncoder().encode(token))
    .then((buffer) =>
      Array.from(new Uint8Array(buffer))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join(''),
    );
}

function loginPage({ mode, error, studentNo, resetToken, resetTokenValid, csrf, flashMessage }) {
  const titles = {
    login: 'Sign in',
    forgot: 'Password recovery',
    reset: 'Choose a new password',
  };
  const descriptions = {
    login: 'Find your next campus essential.',
    forgot: 'Enter your student number and we will send a reset link if mail is configured.',
    reset: 'Choose a new password for your account.',
  };

  let panel = '';

  if (mode === 'login') {
    panel = `        <form id="login-form" class="form-stack" method="post" action="/login" novalidate>
          ${csrf}
          <label>UV student number<input name="studentNo" autocomplete="username" placeholder="e.g. 2021-0088" value="${e(studentNo)}" required /></label>
          <div class="password-field">
            <label for="login-password">Password</label>
            <span class="password-input-wrap">
              <input id="login-password" name="password" type="password" autocomplete="current-password" placeholder="Your password" required />
              <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="login-password" aria-pressed="false">Show</button>
            </span>
          </div>
          <p class="password-recovery"><a class="text-button" href="/login?mode=forgot">Forgot your password?</a></p>
          <p class="form-error" role="alert">${e(error)}</p>
          <button class="button button-primary" type="submit">Sign in <span aria-hidden="true">→</span></button>
        </form>
        <p class="auth-switch">
          New to CampusMarket?
          <a class="text-button" href="/register">Create an account</a>
        </p>`;
  } else if (mode === 'forgot') {
    panel = `        <form class="form-stack" method="post" action="/login?mode=forgot">
          ${csrf}
          <input type="hidden" name="mode" value="forgot" />
          <label>UV student number<input name="studentNo" autocomplete="username" placeholder="e.g. 2021-0088" required /></label>
          <p class="form-error" role="alert">${e(error)}</p>
          <button class="button button-primary" type="submit">Send reset link</button>
        </form>
        <p class="auth-switch"><a class="text-button" href="/login">Back to sign in</a></p>`;
  } else if (resetTokenValid) {
    panel = `        <form class="form-stack" method="post" action="/login?mode=reset">
            ${csrf}
            <input type="hidden" name="mode" value="reset" />
            <input type="hidden" name="token" value="${e(resetToken)}" />
            <div class="password-field">
              <label for="reset-new-password">New password</label>
              <span class="password-input-wrap">
                <input id="reset-new-password" name="newPassword" type="password" autocomplete="new-password" minlength="8" required />
                <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="reset-new-password" aria-pressed="false">Show</button>
              </span>
            </div>
            <div class="password-field">
              <label for="reset-confirm-password">Confirm new password</label>
              <span class="password-input-wrap">
                <input id="reset-confirm-password" name="confirmPassword" type="password" autocomplete="new-password" minlength="8" required />
                <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="reset-confirm-password" aria-pressed="false">Show</button>
              </span>
            </div>
            <p class="form-error" role="alert">${e(error)}</p>
            <button class="button button-primary" type="submit">Update password</button>
          </form>
        <p class="auth-switch"><a class="text-button" href="/login?mode=forgot">Request a new reset link</a></p>`;
  } else {
    panel = `        <p class="form-error" role="alert">${e(error)}</p>
        <p class="auth-switch"><a class="text-button" href="/login?mode=forgot">Request a new reset link</a></p>`;
  }

  return layout({
    title: titles[mode],
    bodyPage: 'login',
    pageCss: ['login'],
    content: `  <main class="login_main_container">
    <div class="login_main_logo">
      <span class="logo-mark"><img src="/img/image.png" alt="logo"></span>
      <div class="login_main_logo_text">
        <p class="eyebrow">University of Visayas</p>
        <h1>UVCampusMarket</h1>
      </div>
    </div>

    <section class="login_card">
      <div class="panel-heading">
        <p class="eyebrow">${mode === 'login' ? 'Welcome back' : 'Account access'}</p>
        <h2>${e(titles[mode])}</h2>
        <p>${e(descriptions[mode])}</p>
      </div>
      ${flashHtml(flashMessage)}
      ${panel}
    </section>
  </main>`,
  });
}

async function resetTokenIsValid(c, token) {
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const row = await c.env.DB.prepare(
    `SELECT 1 AS ok FROM password_resets r
       JOIN users u ON u.id = r.user_id
      WHERE r.token_hash = ? AND r.expires_at > CURRENT_TIMESTAMP AND u.is_disabled = 0`,
  )
    .bind(await hashToken(token))
    .first();
  return Boolean(row);
}

auth.get('/login', async (c) => {
  const mode = ['login', 'forgot', 'reset'].includes(c.req.query('mode')) ? c.req.query('mode') : 'login';
  const user = await currentUser(c);
  if (mode === 'login' && user) return c.redirect(landingPage(user));

  const token = (c.req.query('token') ?? '').trim();
  let resetTokenValid = false;
  let error = '';

  if (mode === 'reset') {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    resetTokenValid = await resetTokenIsValid(c, token);
    if (!resetTokenValid) error = RESET_INVALID;
  }

  return c.html(
    loginPage({
      mode,
      error,
      studentNo: '',
      resetToken: token,
      resetTokenValid,
      csrf: await csrfField(c),
      flashMessage: takeFlash(c),
    }),
  );
});

auth.post('/login', async (c) => {
  const body = await c.req.parseBody();
  const requestedMode = String(body.mode ?? c.req.query('mode') ?? 'login');
  const mode = ['login', 'forgot', 'reset'].includes(requestedMode) ? requestedMode : 'login';

  if (!(await verifyCsrf(c, body.csrf))) {
    return c.text('Your session expired. Go back, refresh the page and try again.', 419);
  }

  const studentNo = typeof body.studentNo === 'string' ? body.studentNo.trim() : '';
  let error = '';

  if (mode === 'login') {
    const password = typeof body.password === 'string' ? body.password : '';
    const session = await readSession(c);
    const lockedUntil = Number(session?.lockedUntil ?? 0);
    let fails = Number(session?.fails ?? 0);

    if (lockedUntil > Date.now()) {
      error = 'Too many attempts. Please wait a minute and try again.';
    } else if (studentNo === '' || password === '') {
      error = 'Enter your student number and password.';
    } else {
      const found = await c.env.DB.prepare(
        'SELECT id, password_hash, role, status, is_disabled FROM users WHERE student_no = ?',
      )
        .bind(studentNo)
        .first();

      if (found && (await verifyPassword(password, found.password_hash))) {
        if (Number(found.is_disabled) === 1) {
          error = ACCOUNT_DISABLED_MESSAGE;
        } else {
          await writeSession(c, { ...(session ?? {}), fails: 0, lockedUntil: 0 });
          await loginUser(c, Number(found.id));
          return c.redirect(landingPage(found));
        }
      } else {
        fails += 1;
        const updated = { ...(session ?? {}) };
        if (fails >= 5) {
          updated.lockedUntil = Date.now() + 60_000;
          updated.fails = 0;
        } else {
          updated.fails = fails;
        }
        await writeSession(c, updated);
        error = 'Wrong student number or password.';
      }
    }
  } else if (mode === 'forgot') {
    if (studentNo === '') {
      error = 'Enter your student number.';
    } else {
      const user = await c.env.DB.prepare(
        'SELECT id, contact FROM users WHERE student_no = ? AND is_disabled = 0',
      )
        .bind(studentNo)
        .first();

      if (user && user.contact) {
        const recent = await c.env.DB.prepare(
          `SELECT 1 AS ok FROM password_resets
            WHERE user_id = ? AND created_at > datetime('now', '-1 minute')`,
        )
          .bind(Number(user.id))
          .first();

        if (!recent) {
          const plainToken = Array.from(crypto.getRandomValues(new Uint8Array(32)))
            .map((byte) => byte.toString(16).padStart(2, '0'))
            .join('');

          await c.env.DB.prepare(
            `INSERT INTO password_resets (user_id, token_hash, expires_at)
             VALUES (?, ?, datetime('now', '+30 minutes'))
             ON CONFLICT (user_id) DO UPDATE SET
               token_hash = excluded.token_hash,
               expires_at = excluded.expires_at,
               created_at = CURRENT_TIMESTAMP`,
          )
            .bind(Number(user.id), await hashToken(plainToken))
            .run();

          // No outgoing mail transport is configured for this deployment, so the
          // link is written to the Worker log instead of being emailed.
          console.log(
            `Password reset link for user ${user.id}: ${new URL(c.req.url).origin}/login?mode=reset&token=${plainToken}`,
          );
        }
      }

      flash(
        c,
        'If an account matches that student number, a reset link will be emailed if mail is configured. If no email arrives, contact an administrator.',
        'success',
      );
      return c.redirect('/login?mode=forgot');
    }
  } else {
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';
    const tokenValid = await resetTokenIsValid(c, token);

    if (!tokenValid) {
      error = RESET_INVALID;
    } else if (newPassword.length < 8) {
      error = 'Choose a password with at least 8 characters.';
    } else if (new TextEncoder().encode(newPassword).length > 72) {
      error = 'Choose a password no longer than 72 bytes.';
    } else if (newPassword.includes('\0')) {
      error = 'The password contains an unsupported character.';
    } else if (newPassword !== confirmPassword) {
      error = 'The passwords do not match.';
    } else {
      const row = await c.env.DB.prepare(
        `SELECT u.id AS id FROM password_resets r
           JOIN users u ON u.id = r.user_id
          WHERE r.token_hash = ? AND r.expires_at > CURRENT_TIMESTAMP AND u.is_disabled = 0`,
      )
        .bind(await hashToken(token))
        .first();

      if (!row) {
        error = RESET_INVALID;
      } else {
        const result = await c.env.DB.prepare(
          'UPDATE users SET password_hash = ? WHERE id = ? AND is_disabled = 0',
        )
          .bind(await hashPassword(newPassword), Number(row.id))
          .run();

        if (Number(result.meta?.changes ?? 0) !== 1) {
          error = RESET_INVALID;
        } else {
          await c.env.DB.prepare('DELETE FROM password_resets WHERE user_id = ?').bind(Number(row.id)).run();
          flash(c, 'Your password has been updated. Sign in with your new password.', 'success');
          return c.redirect('/login');
        }
      }
    }

    return c.html(
      loginPage({
        mode: 'reset',
        error,
        studentNo: '',
        resetToken: token,
        resetTokenValid: await resetTokenIsValid(c, token),
        csrf: await csrfField(c),
        flashMessage: null,
      }),
    );
  }

  return c.html(
    loginPage({
      mode,
      error,
      studentNo,
      resetToken: '',
      resetTokenValid: false,
      csrf: await csrfField(c),
      flashMessage: null,
    }),
  );
});

function registerPage({ errors, old, csrf }) {
  return layout({
    title: 'Create account',
    bodyPage: 'register',
    pageCss: ['register'],
    content: `  <main class="register-shell">
    <div class="brand-row">
      <div class="logo-badge"><img src="/img/image.png" alt="UV CampusMarket logo" /></div>
      <div class="brand-copy">
        <p class="eyebrow">A campus community</p>
        <h1>Join CampusMarket</h1>
      </div>
    </div>

    <section class="register-card">
      <p class="section-tag">Student registration</p>
      <h2>Create account</h2>
      <p class="subtitle">UV students buy and sell together.</p>

      <form class="form-stack" method="post" action="/register" enctype="multipart/form-data" novalidate>
        ${csrf}
        <label>Full name
          <input type="text" name="fullName" placeholder="e.g. Kyle Mendoza" value="${e(old.fullName)}" />
          ${errors.fullName ? `<div class="field-error">${e(errors.fullName)}</div>` : ''}
        </label>
        <label>UV student number
          <input type="text" name="studentNo" placeholder="e.g. 2021-0088" value="${e(old.studentNo)}" />
          ${errors.studentNo ? `<div class="field-error">${e(errors.studentNo)}</div>` : ''}
        </label>
        <label>Program
          <input type="text" name="program" placeholder="e.g. BS Civil Engineering" value="${e(old.program)}" />
          ${errors.program ? `<div class="field-error">${e(errors.program)}</div>` : ''}
        </label>
        <label>Email or contact
          <input type="email" name="email" placeholder="you@uv.edu.ph" value="${e(old.email)}" />
          ${errors.email ? `<div class="field-error">${e(errors.email)}</div>` : ''}
        </label>
        <div class="password-field">
          <label for="register-password">Password</label>
          <span class="password-input-wrap">
            <input id="register-password" type="password" name="password" autocomplete="new-password" placeholder="At least 8 characters" />
            <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="register-password" aria-pressed="false">Show</button>
          </span>
          ${errors.password ? `<div class="field-error">${e(errors.password)}</div>` : ''}
        </div>
        <div class="password-field">
          <label for="register-confirm-password">Confirm password</label>
          <span class="password-input-wrap">
            <input id="register-confirm-password" type="password" name="confirm" autocomplete="new-password" placeholder="Repeat your password" />
            <button class="password-visibility-toggle" type="button" data-toggle-password aria-controls="register-confirm-password" aria-pressed="false">Show</button>
          </span>
          ${errors.confirm ? `<div class="field-error">${e(errors.confirm)}</div>` : ''}
        </div>
        <label>Upload your UV student ID
          <div class="upload-box" role="button" tabindex="0">
            <input type="file" name="studentId" accept="image/png,image/jpeg,image/webp" />
            <div class="upload-icon">+</div>
            <div class="upload-title">Upload your UV student ID</div>
            <div class="upload-subtitle">JPG, PNG, or WebP · max 5 MB</div>
          </div>
          ${errors.studentId ? `<div class="field-error">${e(errors.studentId)}</div>` : ''}
        </label>
        <button class="primary-btn" type="submit">Create account <span aria-hidden="true">→</span></button>
      </form>

      <p class="auth-switch">Already registered? <a href="/login">Sign in</a></p>
    </section>
  </main>`,
  });
}

auth.get('/register', async (c) => {
  const user = await currentUser(c);
  if (user) return c.redirect(landingPage(user));

  return c.html(
    registerPage({
      errors: {},
      old: { fullName: '', studentNo: '', program: '', email: '' },
      csrf: await csrfField(c),
      flashMessage: takeFlash(c),
    }),
  );
});

auth.post('/register', async (c) => {
  const form = await c.req.formData();
  if (!(await verifyCsrf(c, form.get('csrf')))) {
    return c.text('Your session expired. Go back, refresh the page and try again.', 419);
  }

  const old = {
    fullName: String(form.get('fullName') ?? '').trim(),
    studentNo: String(form.get('studentNo') ?? '').trim(),
    program: String(form.get('program') ?? '').trim(),
    email: String(form.get('email') ?? '').trim(),
  };
  const password = String(form.get('password') ?? '');
  const confirm = String(form.get('confirm') ?? '');
  const errors = {};

  if (old.fullName.length < 2 || old.fullName.length > 100) errors.fullName = 'Enter your full name.';
  if (!/^[A-Za-z0-9-]{4,20}$/.test(old.studentNo)) errors.studentNo = 'Enter a valid UV student number.';
  if (old.program.length < 2 || old.program.length > 100) errors.program = 'Enter your program.';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(old.email) || old.email.length > 150) {
    errors.email = 'Please enter a valid email address.';
  }
  if (password.length < 8) errors.password = 'Password must be at least 8 characters.';
  else if (password !== confirm) errors.confirm = 'Passwords do not match.';

  const idFile = form.get('studentId');
  if (isEmptyFile(idFile)) errors.studentId = 'Please upload your student ID.';

  let idKey = null;
  if (!errors.studentId) {
    const stored = await storeImage(c.env, idFile, 'ids');
    if (stored.error) errors.studentId = stored.error;
    else idKey = stored.key;
  }

  if (Object.keys(errors).length === 0) {
    try {
      const result = await c.env.DB.prepare(
        `INSERT INTO users (full_name, student_no, program, contact, password_hash, student_id_path)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
        .bind(old.fullName, old.studentNo, old.program, old.email, await hashPassword(password), idKey)
        .run();

      await loginUser(c, Number(result.meta.last_row_id));
      flash(c, 'Account created. An admin will review your student ID soon.', 'success');
      return c.redirect('/pending');
    } catch (error) {
      if (idKey) await c.env.FILES.delete(idKey).catch(() => {});
      const message = String(error?.message ?? '');
      errors.studentNo = message.includes('UNIQUE')
        ? 'That student number is already registered.'
        : 'Something went wrong. Please try again.';
    }
  }

  return c.html(
    registerPage({ errors, old, csrf: await csrfField(c), flashMessage: null }),
  );
});

auth.post('/logout', async (c) => {
  const body = await c.req.parseBody();
  if (!(await verifyCsrf(c, body.csrf))) {
    return c.text('Your session expired. Go back, refresh the page and try again.', 419);
  }
  await destroySession(c);
  return c.redirect('/login');
});

auth.get('/pending', async (c) => {
  const user = await currentUser(c);
  if (!user) return c.redirect('/login');
  if (user.role === 'admin' || user.status === 'approved') return c.redirect(landingPage(user));

  const rejected = user.status === 'rejected';
  const csrf = await csrfField(c);

  return c.html(
    layout({
      title: rejected ? 'Verification declined' : 'Pending review',
      bodyPage: 'pending',
      pageCss: ['login'],
      content: `  <main class="login_main_container">
    <section class="login_card status-card">
      <div class="panel-heading">
        <p class="eyebrow">Hi, ${e(user.full_name)}</p>
        <h2>${rejected ? 'Not verified' : 'Almost there'}</h2>
        <p>${
          rejected
            ? 'We could not verify your student ID. Please contact the CampusMarket admin.'
            : 'Your account is waiting for an admin to check your student ID. You can browse once you are approved.'
        }</p>
      </div>
      ${flashHtml(takeFlash(c))}
      <form method="post" action="/logout">
        ${csrf}
        <button class="button button-primary" type="submit">Sign out</button>
      </form>
      ${!rejected ? '<p class="auth-switch"><a class="text-button" href="/pending">Check status again</a></p>' : ''}
    </section>
  </main>`,
    }),
  );
});

export default auth;
