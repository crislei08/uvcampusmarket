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
import { isMailConfigured } from '../lib/mail.js';
import { isAutoApproveOn } from '../lib/settings.js';
import { UNIVERSITY_EMAIL_HINT, isUniversityEmail } from '../lib/university-email.js';
import {
  RESET_TTL_MINUTES,
  checkResetCode,
  emailReset,
  findResetUser,
  issueReset,
} from '../lib/password-resets.js';
import { db, isoNow, row, rows, uniqueViolation } from '../lib/supabase.js';

const auth = new Hono();

const RESET_INVALID =
  'This reset link is invalid or expired. Request a new link, or contact an administrator if your account is disabled.';
const RESET_LOCKED =
  'Too many incorrect codes for this account, so this code no longer works. Request a new code to continue.';
const RESET_NEEDS_EMAIL =
  'Enter the email address on your account together with the code from your email.';
const RESET_CODE_WRONG =
  'That code is not correct. Check the 6 digits in your email, or request a new code.';

function loginPage({
  mode,
  error,
  studentNo,
  email,
  resetToken,
  resetTokenValid,
  resetCode,
  resetEmail,
  csrf,
  flashMessage,
}) {
  const titles = {
    login: 'Sign in',
    forgot: 'Password recovery',
    reset: 'Choose a new password',
  };
  const descriptions = {
    login: 'Find your next campus essential.',
    forgot: 'Enter the email on your account and we will send you a reset code.',
    reset: 'Choose a new password for your account.',
  };

  let panel = '';

  const passwordFields = `<div class="password-field">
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
            </div>`;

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
          <p class="password-recovery"><a class="text-button" href="/login?mode=forgot">Forgot your password?</a> <span aria-hidden="true">·</span> <a class="text-button" href="/login?mode=reset">Have a reset code?</a></p>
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
          <label>UV email address<input name="email" type="email" autocomplete="email" placeholder="you@uv.edu.ph" value="${e(email)}" required /></label>
          <p class="form-hint">We will mail a 6-digit code and a reset link to this address.</p>
          <p class="form-error" role="alert">${e(error)}</p>
          <button class="button button-primary" type="submit">Email me a reset code</button>
        </form>
        <p class="auth-switch"><a class="text-button" href="/login">Back to sign in</a> <span aria-hidden="true">·</span> <a class="text-button" href="/login?mode=reset">I already have a reset code</a></p>`;
  } else if (mode === 'reset') {
    panel = resetTokenValid
      ? `        <form class="form-stack" method="post" action="/login?mode=reset">
            ${csrf}
            <input type="hidden" name="mode" value="reset" />
            <input type="hidden" name="token" value="${e(resetToken)}" />
            ${passwordFields}
            <p class="form-error" role="alert">${e(error)}</p>
            <button class="button button-primary" type="submit">Update password</button>
          </form>
        <p class="auth-switch"><a class="text-button" href="/login?mode=forgot">Request a new code</a> <span aria-hidden="true">·</span> <a class="text-button" href="/login">Back to sign in</a></p>`
      : `        <form class="form-stack" method="post" action="/login?mode=reset">
            ${csrf}
            <input type="hidden" name="mode" value="reset" />
            <label>UV email address<input name="email" type="email" autocomplete="email" placeholder="you@uv.edu.ph" value="${e(resetEmail)}" required /></label>
            <label>Reset code from your email<input name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" placeholder="123456" value="${e(resetCode)}" required /></label>
            <p class="form-hint">Five wrong codes disable this code - request a new one if that happens.</p>
            ${passwordFields}
            <p class="form-error" role="alert">${e(error)}</p>
            <button class="button button-primary" type="submit">Update password</button>
          </form>
        <p class="auth-switch"><a class="text-button" href="/login?mode=forgot">Request a new code</a> <span aria-hidden="true">·</span> <a class="text-button" href="/login">Back to sign in</a></p>`;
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
      <p class="login-legal">By continuing you agree to our <a href="/terms">Terms of use</a> and <a href="/privacy">Privacy policy</a>.</p>
    </section>
  </main>`,
  });
}

async function resetTokenIsValid(c, token) {
  return Boolean(await findResetUser(c, { token }));
}

auth.get('/login', async (c) => {
  const mode = ['login', 'forgot', 'reset'].includes(c.req.query('mode')) ? c.req.query('mode') : 'login';
  const user = await currentUser(c);
  if (mode === 'login' && user) return c.redirect(landingPage(user));

  const token = (c.req.query('token') ?? '').trim();
  const code = (c.req.query('code') ?? '').replace(/\D/g, '').slice(0, 6);
  let resetTokenValid = false;
  let error = '';

  if (mode === 'reset') {
    c.header('Cache-Control', 'no-store');
    c.header('Referrer-Policy', 'no-referrer');
    resetTokenValid = await resetTokenIsValid(c, token);
    if (token && !resetTokenValid) error = RESET_INVALID;
  }

  return c.html(
    loginPage({
      mode,
      error,
      studentNo: '',
      email: '',
      resetToken: token,
      resetTokenValid,
      resetCode: code,
      resetEmail: '',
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
  let emailInput = '';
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
      const found = await row(
        db(c.env)
          .from('users')
          .select('id,password_hash,role,status,is_disabled')
          .eq('student_no', studentNo)
          .limit(1),
        'sign in',
      );

      if (found && (await verifyPassword(password, found.password_hash))) {
        if (found.is_disabled) {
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
    emailInput = String(body.email ?? '').trim().toLowerCase();

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailInput) || emailInput.length > 150) {
      error = 'Enter the email address on your account.';
    } else {
      const mailReady = isMailConfigured(c.env);
      let deliveryFailed = false;

      const user = await row(
        db(c.env)
          .from('users')
          .select('id,full_name,email')
          .eq('email', emailInput)
          .eq('is_disabled', false)
          .limit(1),
        'look up recovery email',
      );

      if (user) {
        const recent = await row(
          db(c.env)
            .from('password_resets')
            .select('user_id')
            .eq('user_id', user.id)
            .gt('created_at', isoNow(-60_000))
            .limit(1),
          'check recent reset',
        );

        if (!recent) {
          const reset = await issueReset(c, Number(user.id));
          if (mailReady) {
            const mailed = await emailReset(c, { user, ...reset });
            if (!mailed.sent) {
              deliveryFailed = true;
              console.log(`Password reset for ${emailInput}: ${reset.url} (code ${reset.code})`);
            }
          } else {
            console.log(`Password reset for ${emailInput}: ${reset.url} (code ${reset.code})`);
          }
        }
      }

      if (deliveryFailed) {
        flash(
          c,
          'We could not email your reset code, so nothing was sent. Please ask a CampusMarket administrator for a reset link.',
          'error',
        );
      } else if (mailReady) {
        flash(
          c,
          `If that email belongs to a CampusMarket account, a reset code is on its way. It expires in ${RESET_TTL_MINUTES} minutes.`,
          'success',
        );
      } else {
        flash(
          c,
          'Email delivery is not set up on this site yet. Ask an administrator for a reset link.',
        );
      }
      return c.redirect('/login?mode=forgot');
    }
  } else {
    const token = typeof body.token === 'string' ? body.token.trim() : '';
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const resetEmail = String(body.email ?? '').trim().toLowerCase();
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : '';

    // The link token is 64 hex characters and needs no attempt counter; a typed
    // 6-digit code is checked per account and disabled after five misses.
    let resetRow = token ? await findResetUser(c, { token }) : null;
    let codeProblem = '';

    if (!resetRow && token === '') {
      const checked = await checkResetCode(c, { email: resetEmail, code });
      if (checked.userId) resetRow = { user_id: checked.userId };
      else codeProblem = checked.error ?? 'invalid';
    }

    if (!resetRow) {
      error =
        codeProblem === 'locked'
          ? RESET_LOCKED
          : codeProblem === 'missing-email'
            ? RESET_NEEDS_EMAIL
            : codeProblem === 'invalid' && token === ''
              ? RESET_CODE_WRONG
              : RESET_INVALID;
    } else if (newPassword.length < 8) {
      error = 'Choose a password with at least 8 characters.';
    } else if (new TextEncoder().encode(newPassword).length > 72) {
      error = 'Choose a password no longer than 72 bytes.';
    } else if (newPassword.includes('\0')) {
      error = 'The password contains an unsupported character.';
    } else if (newPassword !== confirmPassword) {
      error = 'The passwords do not match.';
    } else {
      const row = resetRow;

      if (!row) {
        error = RESET_INVALID;
      } else {
        const result = await rows(
          db(c.env)
            .from('users')
            .update({ password_hash: await hashPassword(newPassword) })
            .eq('id', Number(row.user_id))
            .eq('is_disabled', false)
            .select('id'),
          'reset password',
        );

        if (result.length !== 1) {
          error = RESET_INVALID;
        } else {
          await rows(
            db(c.env).from('password_resets').delete().eq('user_id', Number(row.user_id)).select('user_id'),
            'clear reset codes',
          );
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
        email: '',
        resetToken: token,
        resetTokenValid: Boolean(token) && (await resetTokenIsValid(c, token)),
        resetCode: code,
        resetEmail,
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
      email: emailInput,
      resetToken: '',
      resetTokenValid: false,
      resetCode: '',
      resetEmail: '',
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
  } else if (!isUniversityEmail(old.email)) {
    errors.email = UNIVERSITY_EMAIL_HINT;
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
      // The admin dashboard can approve new students without a manual review.
      const autoApprove = await isAutoApproveOn(c.env);
      const created = await row(
        db(c.env).from('users').insert({
          full_name: old.fullName,
          student_no: old.studentNo,
          program: old.program,
          contact: old.email,
          email: old.email.toLowerCase(),
          password_hash: await hashPassword(password),
          student_id_path: idKey,
          status: autoApprove ? 'approved' : 'pending',
        }).select('id'),
        'create account',
      );

      await loginUser(c, Number(created.id));
      flash(
        c,
        autoApprove
          ? 'Account created. You can start buying and selling right away.'
          : 'Account created. An admin will review your student ID soon.',
        'success',
      );
      return c.redirect(autoApprove ? '/home' : '/pending');
    } catch (error) {
      if (idKey) await c.env.FILES.delete(idKey).catch(() => {});
      if (uniqueViolation(error, 'uq_users_email')) {
        errors.email = 'That email address is already used by another account.';
      } else {
        errors.studentNo = uniqueViolation(error, 'uq_users_student_no')
          ? 'That student number is already registered.'
          : 'Something went wrong. Please try again.';
      }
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
