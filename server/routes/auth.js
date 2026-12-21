import { one, run } from '../db.js';
import { HttpError } from '../errors.js';
import { hashToken, verifyTotp, normalizeRecoveryCode, sha256Hex, hashPassword, clientIp } from '../security.js';
import { decryptText } from '../vault.js';
import { queueAndProcess, appBaseUrl } from '../alerts.js';
import { enforceRateLimit, consumeAuthToken, createAuthToken, logLoginEvent } from '../services/core.js';

export function registerAuthRoutes(app, deps) {
  const { asyncRoute, auth, cleanEmail, startSession, userPayload, serializeAdmin, logAdminAction } = deps;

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
