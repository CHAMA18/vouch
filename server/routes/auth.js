import crypto from 'node:crypto';
import { one, run, insert, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { hashToken, verifyTotp, normalizeRecoveryCode, sha256Hex, hashPassword, clientIp, newToken, slugify, initialsFromName } from '../security.js';
import { decryptText } from '../vault.js';
import { queueAndProcess, appBaseUrl } from '../alerts.js';
import { LEGAL_VERSION } from '../legal.js';
import { enforceRateLimit, consumeAuthToken, createAuthToken, logLoginEvent } from '../services/core.js';
import { applyReferral } from './features.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const GOOGLE_ACCENTS = ['#163C2E', '#3157D5', '#FF6B45', '#7A4BD6', '#0F766E', '#B45309', '#9D174D'];

function googleConfig() {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || '').trim();
  return { clientId, clientSecret, ready: Boolean(clientId && clientSecret) };
}

function googleRedirectUri() {
  return `${appBaseUrl()}/api/auth/google/callback`;
}

function authPageUrl(params) {
  return `/auth?${new URLSearchParams(params).toString()}`;
}

function googleStateKey(secret) {
  return crypto.createHash('sha256').update(`${secret}|vouch-google-oauth`).digest();
}

function signGoogleState(payload, secret) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', googleStateKey(secret)).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function readGoogleState(raw, secret) {
  const [body, signature] = String(raw || '').split('.');
  if (!body || !signature) return null;
  const expected = crypto.createHmac('sha256', googleStateKey(secret)).update(body).digest();
  const given = Buffer.from(signature, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || typeof payload !== 'object' || Number(payload.exp) < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

export function registerAuthRoutes(app, deps) {
  const { asyncRoute, auth, cleanEmail, startSession, createTwoFactorChallenge, userPayload, serializeAdmin, logAdminAction } = deps;

  app.get('/api/auth/google/start', asyncRoute(async (req, res) => {
    const cfg = googleConfig();
    const mode = req.query?.mode === 'signup' ? 'signup' : 'signin';
    const role = req.query?.role === 'lender' ? 'lender' : 'borrower';
    if (!cfg.ready) {
      return res.redirect(authPageUrl({ googleError: 'Google sign-in is not set up yet. Use your email and password for now.' }));
    }
    if (mode === 'signup' && req.query?.legal !== '1') {
      return res.redirect(authPageUrl({ googleError: 'Accept the Terms of Service and Privacy Policy to create an account.' }));
    }
    let institutionName = '';
    let institutionType = 'Other';
    if (mode === 'signup' && role === 'lender') {
      institutionName = String(req.query?.institutionName ?? '').trim().slice(0, 80);
      if (institutionName.length < 2) {
        return res.redirect(authPageUrl({ googleError: 'Enter your institution name to continue with Google.' }));
      }
      institutionType = String(req.query?.institutionType ?? '').trim().slice(0, 40) || 'Other';
    }
    const nonce = newToken();
    const state = signGoogleState({
      n: nonce, m: mode, r: role, inst: institutionName, it: institutionType, ref: String(req.query?.ref || '').trim().slice(0, 16),
      exp: Date.now() + 10 * 60000,
    }, cfg.clientSecret);
    res.cookie('vouch_google_state', state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.COOKIE_SECURE === 'true',
      maxAge: 10 * 60000,
      path: '/api/auth/google',
    });
    const url = new URL(GOOGLE_AUTH_URL);
    url.searchParams.set('client_id', cfg.clientId);
    url.searchParams.set('redirect_uri', googleRedirectUri());
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('state', state);
    url.searchParams.set('prompt', 'select_account');
    return res.redirect(url.toString());
  }));

  app.get('/api/auth/google/callback', asyncRoute(async (req, res) => {
    const fail = (message) => res.redirect(authPageUrl({ googleError: message }));
    res.clearCookie('vouch_google_state', { path: '/api/auth/google' });
    const cfg = googleConfig();
    if (!cfg.ready) return fail('Google sign-in is not set up yet. Use your email and password for now.');
    const providerError = String(req.query?.error || '');
    if (providerError) {
      return fail(providerError === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in did not finish. Try again.');
    }
    const code = String(req.query?.code || '');
    const state = String(req.query?.state || '');
    const cookieState = String(req.cookies?.vouch_google_state || '');
    if (!code || !state || !cookieState || state !== cookieState) return fail('This Google sign-in link expired. Try again.');
    const pending = readGoogleState(state, cfg.clientSecret);
    if (!pending) return fail('This Google sign-in link expired. Try again.');

    let profile;
    try {
      const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code, client_id: cfg.clientId, client_secret: cfg.clientSecret,
          redirect_uri: googleRedirectUri(), grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(10000),
      });
      if (!tokenRes.ok) return fail('Google sign-in could not be verified. Try again.');
      const tokenData = await tokenRes.json();
      const accessToken = String(tokenData?.access_token || '');
      if (!accessToken) return fail('Google sign-in could not be verified. Try again.');
      const infoRes = await fetch(GOOGLE_USERINFO_URL, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(10000),
      });
      if (!infoRes.ok) return fail('Google sign-in could not be verified. Try again.');
      const info = await infoRes.json();
      const sub = String(info?.sub || '').trim();
      if (!sub) return fail('Google did not share an account id. Try again.');
      if (info?.email_verified === false) return fail('Verify your Google email address first, then try again.');
      const email = cleanEmail(info?.email || '');
      const name = String(info?.name || '').trim().slice(0, 80) || email.split('@')[0];
      profile = { sub, email, name };
    } catch (error) {
      if (error instanceof HttpError) return fail(error.message);
      return fail('We could not reach Google. Check your connection and try again.');
    }

    const mode = pending.m === 'signup' ? 'signup' : 'signin';
    const role = pending.r === 'lender' ? 'lender' : 'borrower';
    let account = await one(`SELECT * FROM users WHERE google_id = ?`, [profile.sub]);
    if (!account) account = await one(`SELECT * FROM users WHERE email = ?`, [profile.email]);

    if (account) {
      if (account.deleted_at) return fail('This account is no longer active.');
      if (account.suspended_at) return fail('This account has been suspended. Contact Vouch support.');
      if (account.role === 'admin') return fail('Admin accounts sign in through the Vouch admin portal.');
      if (account.role === 'lender' && account.institution_id) {
        const inst = await deps.getInstitution(account.institution_id);
        if (inst?.suspended_at) return fail('Your institution is suspended. Contact Vouch support.');
      }
      await run(
        `UPDATE users SET google_id = COALESCE(google_id, ?), email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?`,
        [profile.sub, new Date().toISOString(), account.id]
      );
    } else if (mode === 'signup') {
      const createdAt = new Date().toISOString();
      const passwordHash = hashPassword(newToken());
      const consentRows = (userId) => Promise.all([
        run(`INSERT INTO user_consents (user_id, consent_type, version, context, granted_at) VALUES (?, 'terms', ?, 'google_signup', ?)`, [userId, LEGAL_VERSION, createdAt]),
        run(`INSERT INTO user_consents (user_id, consent_type, version, context, granted_at) VALUES (?, 'privacy', ?, 'google_signup', ?)`, [userId, LEGAL_VERSION, createdAt]),
      ]);
      if (role === 'borrower') {
        const userId = await withTx(async () => {
          const id = await insert(
            `INSERT INTO users (email, password_hash, name, role, google_id, email_verified_at, created_at) VALUES (?, ?, ?, 'borrower', ?, ?, ?)`,
            [profile.email, passwordHash, profile.name, profile.sub, createdAt, createdAt]
          );
          await run(`INSERT INTO borrower_profiles (user_id, onboarded) VALUES (?, FALSE)`, [id]);
          await consentRows(id);
          return id;
        });
        account = await one(`SELECT * FROM users WHERE id = ?`, [userId]);
      } else {
        const institutionName = String(pending.inst || '').trim().slice(0, 80);
        const institutionType = String(pending.it || 'Other').trim().slice(0, 40) || 'Other';
        if (institutionName.length < 2) return fail('Enter your institution name to continue with Google.');
        let slug = slugify(institutionName);
        if (await one(`SELECT id FROM institutions WHERE slug = ?`, [slug])) {
          slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
        }
        const countRow = await one(`SELECT COUNT(*)::int AS count FROM institutions`);
        const accent = GOOGLE_ACCENTS[countRow.count % GOOGLE_ACCENTS.length];
        const userId = await withTx(async () => {
          const institutionId = await insert(
            `INSERT INTO institutions (name, slug, type, tagline, about, accent, initials, verified, currency_code, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, FALSE, 'ZMW', ?)`,
            [
              institutionName, slug, institutionType,
              `${institutionType} on Vouch.`,
              `${institutionName} is awaiting verification on the Vouch marketplace.`,
              accent, initialsFromName(institutionName), createdAt,
            ]
          );
          const id = await insert(
            `INSERT INTO users (email, password_hash, name, role, institution_id, google_id, email_verified_at, created_at) VALUES (?, ?, ?, 'lender', ?, ?, ?, ?)`,
            [profile.email, passwordHash, profile.name, institutionId, profile.sub, createdAt, createdAt]
          );
          await run(
            `INSERT INTO institution_contacts (institution_id, user_id, name, role_title, email, phone, approved, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, FALSE, ?, ?)`,
            [institutionId, id, profile.name, 'Account holder', profile.email, '', createdAt, createdAt]
          );
          await consentRows(id);
          return id;
        });
        account = await one(`SELECT * FROM users WHERE id = ?`, [userId]);
      }
      if (account && pending.ref) await applyReferral(account.id, pending.ref).catch(() => {});
    } else {
      return fail('No Vouch account uses that Google email. Choose Google Sign Up to create one.');
    }

    if (!account) return fail('We could not sign you in with Google. Try again.');
    await logLoginEvent(account.id, account.email, account.role, 'google', req, 'Google sign-in');
    if (account.two_factor_enabled) {
      const challengeToken = await createTwoFactorChallenge(account.id, 'user');
      return res.redirect(authPageUrl({ google: '2fa', challenge: challengeToken }));
    }
    await startSession(res, account.id, req);
    return res.redirect(authPageUrl({ google: '1' }));
  }));

  app.post('/api/auth/login/2fa', asyncRoute(async (req, res) => {
    const challengeToken = String(req.body?.challengeToken ?? '');
    const code = String(req.body?.code ?? '').trim();
    if (!challengeToken) throw new HttpError(400, 'Sign in with your email and password first.');
    if (!code) throw new HttpError(400, 'Enter the 6-digit code or a recovery code.');
    await enforceRateLimit(req, `2fa:ip:${clientIp(req)}`, 30, 900, 'Too many code attempts. Wait a few minutes and try again.');
    const tokenRow = await one(
      `SELECT * FROM auth_tokens WHERE token_hash = ? AND purpose = '2fa_challenge' AND used_at IS NULL AND expires_at > ?`,
      [hashToken(challengeToken), new Date().toISOString()]
    );
    if (!tokenRow) throw new HttpError(401, 'That sign-in attempt expired. Enter your email and password again.');
    await enforceRateLimit(req, `2fa:challenge:${tokenRow.id}`, 5, 600, 'Too many code attempts. Wait 10 minutes and try again.');

    let metadata = {};
    try { metadata = typeof tokenRow.metadata === 'string' ? JSON.parse(tokenRow.metadata) : tokenRow.metadata || {}; } catch { metadata = {}; }
    const next = metadata.next === 'admin' ? 'admin' : 'user';
    const account = await one(`SELECT * FROM users WHERE id = ?`, [tokenRow.user_id]);
    if (!account || account.deleted_at || account.suspended_at) throw new HttpError(403, 'This account cannot sign in right now.');
    if (next === 'admin' && account.role !== 'admin') throw new HttpError(403, 'This is not an admin account.');
    if (next === 'user' && account.role === 'admin') throw new HttpError(403, 'Admin accounts sign in through the Vouch admin portal.');
    if (next === 'user' && account.role === 'lender' && account.institution_id) {
      const inst = await deps.getInstitution(account.institution_id);
      if (inst?.suspended_at) throw new HttpError(403, 'Your institution is suspended. Contact Vouch support.');
    }

    const totp = await one(`SELECT * FROM user_totp WHERE user_id = ? AND enabled = TRUE`, [account.id]);
    let valid = false;
    let method = 'totp';
    if (totp) {
      try { valid = verifyTotp(decryptText(totp.secret_encrypted), code); } catch { valid = false; }
    }
    if (!valid) {
      const normalized = normalizeRecoveryCode(code);
      if (normalized.length >= 6) {
        const recovery = await one(
          `SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL LIMIT 1`,
          [account.id, sha256Hex(normalized)]
        );
        if (recovery) {
          await run(`UPDATE recovery_codes SET used_at = ? WHERE id = ?`, [new Date().toISOString(), recovery.id]);
          valid = true;
          method = 'recovery_code';
        }
      }
    }
    if (!valid) {
      await logLoginEvent(account.id, account.email, account.role, 'failed_2fa', req, 'Invalid two-factor code');
      throw new HttpError(401, 'That code is not valid. Use the latest code from your authenticator app or a recovery code.');
    }

    await run(`UPDATE auth_tokens SET used_at = ? WHERE id = ?`, [new Date().toISOString(), tokenRow.id]);
    await startSession(res, account.id, req);
    if (next === 'admin') {
      await logAdminAction(account, 'admin.login', 'admin', account.id, `${account.name} signed in to the admin console with two-factor authentication.`, { method });
      return res.json({ admin: serializeAdmin(account) });
    }
    res.json(await userPayload(account.id));
  }));

  app.post('/api/auth/verify-email', asyncRoute(async (req, res) => {
    const raw = String(req.body?.token ?? '').trim();
    if (!raw) throw new HttpError(400, 'This verification link is missing its token.');
    const now = new Date().toISOString();
    const tokenRow = await one(
      `UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND purpose = 'email_verify' AND used_at IS NULL AND expires_at > ? RETURNING *`,
      [now, hashToken(raw), now]
    );
    if (!tokenRow) throw new HttpError(400, 'This verification link is invalid or has expired. Ask Vouch to send a new one.');
    await run(`UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?`, [now, tokenRow.user_id]);
    const user = await one(`SELECT id, name, email FROM users WHERE id = ?`, [tokenRow.user_id]);
    res.json({ ok: true, verified: true, email: user?.email || '' });
  }));

  app.post('/api/auth/resend-verification', auth, asyncRoute(async (req, res) => {
    await enforceRateLimit(req, `resend-verify:${req.user.id}`, 3, 900, 'You already asked for several links. Wait 15 minutes before asking again.');
    const user = await one(`SELECT id, name, email, email_verified_at FROM users WHERE id = ?`, [req.user.id]);
    if (!user) throw new HttpError(401, 'Your session is no longer valid.');
    if (user.email_verified_at) return res.json({ ok: true, alreadyVerified: true });
    const raw = await createAuthToken(user.id, 'email_verify', 24 * 3600000, {}, req);
    const link = `${appBaseUrl()}/verify-email?token=${raw}`;
    await queueAndProcess(user.id, {
      email: true,
      subject: 'Verify your Vouch email address',
      body: `Hi ${user.name},\n\nOpen this link within 24 hours to verify your email address:\n${link}\n\nVouch Security`,
      kind: 'security',
      dedupeKey: `verify-email:${user.id}:${Date.now()}`,
    });
    const payload = { ok: true, alreadyVerified: false };
    if (process.env.VOUCH_DEV_TOKENS === 'true') { payload.devVerificationToken = raw; payload.verificationUrl = link; }
    res.json(payload);
  }));

  app.post('/api/auth/forgot-password', asyncRoute(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    const ip = clientIp(req);
    await enforceRateLimit(req, `forgot:ip:${ip}`, 20, 900, 'Too many reset requests. Wait a few minutes and try again.');
    await enforceRateLimit(req, `forgot:${email}`, 5, 900, 'Too many reset requests for this email. Wait 15 minutes and try again.');
    const user = await one(`SELECT id, name, email FROM users WHERE email = ? AND deleted_at IS NULL AND suspended_at IS NULL`, [email]);
    let devToken = null;
    if (user) {
      devToken = await createAuthToken(user.id, 'password_reset', 30 * 60000, {}, req);
      const link = `${appBaseUrl()}/reset-password?token=${devToken}`;
      await queueAndProcess(user.id, {
        email: true,
        subject: 'Reset your Vouch password',
        body: `Hi ${user.name},\n\nUse this link within 30 minutes to choose a new password:\n${link}\n\nIf you did not ask for a reset, ignore this email. Your password has not changed.\n\nVouch Security`,
        kind: 'security',
        dedupeKey: `password-reset:${user.id}:${Date.now()}`,
      });
    }
    const payload = { ok: true, message: 'If an account exists for that email, a reset link is on its way.' };
    if (process.env.VOUCH_DEV_TOKENS === 'true' && devToken) { payload.devResetToken = devToken; payload.resetUrl = `${appBaseUrl()}/reset-password?token=${devToken}`; }
    res.json(payload);
  }));

  app.post('/api/auth/reset-password', asyncRoute(async (req, res) => {
    const raw = String(req.body?.token ?? '').trim();
    const newPassword = String(req.body?.newPassword ?? '');
    if (!raw) throw new HttpError(400, 'This reset link is missing its token.');
    if (newPassword.length < 8) throw new HttpError(400, 'Use at least 8 characters for your new password.');
    if (newPassword.length > 128) throw new HttpError(400, 'That password is too long.');
    const tokenRow = await consumeAuthToken(raw, 'password_reset');
    if (!tokenRow) throw new HttpError(400, 'This reset link is invalid or has expired. Request a new one.');
    const user = await one(`SELECT id, name, email, role FROM users WHERE id = ? AND deleted_at IS NULL`, [tokenRow.user_id]);
    if (!user) throw new HttpError(400, 'That account is no longer active.');
    await run(`UPDATE users SET password_hash = ? WHERE id = ?`, [hashPassword(newPassword), user.id]);
    await run(`DELETE FROM sessions WHERE user_id = ?`, [user.id]);
    await logLoginEvent(user.id, user.email, user.role, 'password_reset', req, 'Password reset completed');
    await queueAndProcess(user.id, {
      email: true,
      subject: 'Your Vouch password was changed',
      body: `Hi ${user.name},\n\nYour Vouch password was just reset and every existing session was signed out.\n\nIf this was not you, reset your password again at once and contact Vouch support.\n\nVouch Security`,
      kind: 'security',
      dedupeKey: `password-changed:${user.id}:${Date.now()}`,
    });
    res.json({ ok: true, message: 'Your password has been changed. Sign in with your new password.' });
  }));
}
