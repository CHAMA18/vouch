import { one, all, run, insert } from '../db.js';
import { HttpError } from '../errors.js';
import {
  encryptText, decryptText, maskSecret,
} from '../vault.js';
import {
  generateTotpSecret, otpauthUrl, verifyTotp, generateRecoveryCodes, normalizeRecoveryCode,
  sha256Hex, verifyPassword, newToken, normalizePhone, maskAccountNumber, clientIp,
} from '../security.js';
import { enabledCurrencies, getCurrency, activeMarkets, payoutOptionsFor, isValidPayout, isCurrencyEnabled } from '../currency.js';
import { LEGAL_VERSION, LEGAL_DOCUMENTS, legalMeta, getLegalDoc } from '../legal.js';
import { queueAlert, queueAndProcess } from '../alerts.js';
import { makeRef } from '../db.js';
import {
  enforceRateLimit, recordConsent, describeDevice, alertUserExt, queueEmailExt,
} from '../services/core.js';

export function registerAccountRoutes(app, deps) {
  const { asyncRoute, auth, cleanText, cleanEmail, getInstitution, logAdminAction, upload } = deps;

  // -------------------------------------------------------------------------
  // Account security, sessions, two-factor sign-in
  // -------------------------------------------------------------------------

  async function consentsFor(userId) {
    const rows = await all(`SELECT * FROM user_consents WHERE user_id = ? ORDER BY id DESC`, [userId]);
    const map = {};
    for (const row of rows) {
      if (map[row.consent_type]) continue;
      map[row.consent_type] = {
        type: row.consent_type, version: row.version, context: row.context,
        grantedAt: row.granted_at, withdrawnAt: row.withdrawn_at || null,
        current: row.version === LEGAL_VERSION && !row.withdrawn_at,
      };
    }
    return Object.values(map);
  }

  app.get('/api/account/security', auth, asyncRoute(async (req, res) => {
    const user = await one(
      `SELECT id, name, email, role, phone, email_verified_at, two_factor_enabled, created_at, last_login_at FROM users WHERE id = ?`,
      [req.user.id]
    );
    if (!user) throw new HttpError(401, 'Your session is no longer valid.');
    const now = new Date().toISOString();
    const sessionRows = await all(
      `SELECT id, created_at, last_seen_at, expires_at, ip, user_agent FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY COALESCE(last_seen_at, created_at) DESC, id DESC`,
      [req.user.id, now]
    );
    const events = await all(
      `SELECT id, user_id, email, role, status, ip, user_agent, reason, created_at FROM login_events
       WHERE user_id = ? OR email = ? ORDER BY created_at DESC, id DESC LIMIT 20`,
      [req.user.id, user.email]
    );
    const recovery = await one(`SELECT COUNT(*)::int AS remaining FROM recovery_codes WHERE user_id = ? AND used_at IS NULL`, [req.user.id]);
    res.json({
      user: {
        id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone || '',
        emailVerified: Boolean(user.email_verified_at), twoFactorEnabled: Boolean(user.two_factor_enabled),
        createdAt: user.created_at, lastLoginAt: user.last_login_at || null,
      },
      sessions: sessionRows.map((row) => ({
        id: row.id, createdAt: row.created_at, lastSeenAt: row.last_seen_at || row.created_at,
        expiresAt: row.expires_at, ip: row.ip || '', device: describeDevice(row.user_agent),
        userAgent: row.user_agent || '', current: row.id === req.user.sessionId,
      })),
      loginEvents: events.map((row) => ({
        id: row.id, status: row.status, ip: row.ip || '', device: describeDevice(row.user_agent),
        reason: row.reason || '', createdAt: row.created_at, mine: row.user_id === req.user.id,
      })),
      consents: await consentsFor(req.user.id),
      twoFactor: { enabled: Boolean(user.two_factor_enabled), recoveryCodesRemaining: recovery?.remaining || 0 },
    });
  }));

  app.patch('/api/account/contact', auth, asyncRoute(async (req, res) => {
    const body = req.body ?? {};
    const updates = [];
    const params = [];
    const changes = {};
    if (Object.prototype.hasOwnProperty.call(body, 'name')) {
      const name = cleanText(body.name, 80, 'Name', { required: true });
      if (name.length < 2) throw new HttpError(400, 'Enter your full name.');
      updates.push('name = ?'); params.push(name); changes.name = name;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'phone')) {
      const raw = String(body.phone ?? '').trim();
      const phone = raw ? normalizePhone(raw) : '';
      if (phone === null) throw new HttpError(400, 'Enter a valid phone number with country code, for example +260971234567.');
      updates.push('phone = ?'); params.push(phone); changes.phone = phone;
    }
    if (!updates.length) throw new HttpError(400, 'No changes were provided.');
    params.push(req.user.id);
    await run(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, params);
    res.json({ ok: true, ...changes });
  }));

  app.post('/api/account/sessions/:id/revoke', auth, asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const removed = await run(`DELETE FROM sessions WHERE id = ? AND user_id = ?`, [id, req.user.id]);
    if (!removed.rowCount) throw new HttpError(404, 'That session was not found.');
    if (id === req.user.sessionId) res.clearCookie('vouch_session', { path: '/' });
    res.json({ ok: true, current: id === req.user.sessionId });
  }));

  app.post('/api/account/sessions/revoke-others', auth, asyncRoute(async (req, res) => {
    const removed = await run(`DELETE FROM sessions WHERE user_id = ? AND id <> ?`, [req.user.id, req.user.sessionId || 0]);
    res.json({ ok: true, revoked: removed.rowCount });
  }));

  app.post('/api/account/2fa/setup', auth, asyncRoute(async (req, res) => {
    await enforceRateLimit(req, `2fa-setup:${req.user.id}`, 10, 3600, 'Too many two-factor setup attempts. Wait an hour and try again.');
    const user = await one(`SELECT id, email, two_factor_enabled FROM users WHERE id = ?`, [req.user.id]);
    if (user?.two_factor_enabled) throw new HttpError(409, 'Two-factor sign-in is already on. Turn it off before setting up a new device.');
    const secret = generateTotpSecret();
    const now = new Date().toISOString();
    await run(
      `INSERT INTO user_totp (user_id, secret_encrypted, enabled, created_at, enabled_at) VALUES (?, ?, FALSE, ?, NULL)
       ON CONFLICT (user_id) DO UPDATE SET secret_encrypted = EXCLUDED.secret_encrypted, enabled = FALSE, created_at = EXCLUDED.created_at, enabled_at = NULL`,
      [req.user.id, encryptText(secret), now]
    );
    res.json({ secret, otpauthUrl: otpauthUrl({ secret, email: user.email }) });
  }));

  app.post('/api/account/2fa/enable', auth, asyncRoute(async (req, res) => {
    const code = String(req.body?.code ?? '').trim();
    if (!/^\d{6}$/.test(code)) throw new HttpError(400, 'Enter the 6-digit code from your authenticator app.');
    const totp = await one(`SELECT * FROM user_totp WHERE user_id = ?`, [req.user.id]);
    if (!totp) throw new HttpError(400, 'Start two-factor setup first.');
    let valid = false;
    try { valid = verifyTotp(decryptText(totp.secret_encrypted), code); } catch { valid = false; }
    if (!valid) throw new HttpError(400, 'That code did not match. Check your device clock and try the newest code.');
    const now = new Date().toISOString();
    const codes = generateRecoveryCodes(10);
    await run(`UPDATE user_totp SET enabled = TRUE, enabled_at = COALESCE(enabled_at, ?) WHERE user_id = ?`, [now, req.user.id]);
    await run(`DELETE FROM recovery_codes WHERE user_id = ?`, [req.user.id]);
    for (const item of codes) {
      await insert(`INSERT INTO recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)`, [req.user.id, sha256Hex(normalizeRecoveryCode(item)), now]);
    }
    await run(`UPDATE users SET two_factor_enabled = TRUE WHERE id = ?`, [req.user.id]);
    await queueAndProcess(req.user.id, {
      email: true, subject: 'Two-factor sign-in is on for Vouch',
      body: 'Two-factor sign-in is now on for your Vouch account. Keep your recovery codes somewhere safe. If you did not do this, contact Vouch support at once.',
      kind: 'security', dedupeKey: `2fa-enabled:${req.user.id}:${now}`,
    }).catch(() => {});
    res.json({ ok: true, recoveryCodes: codes });
  }));

  app.post('/api/account/2fa/disable', auth, asyncRoute(async (req, res) => {
    const password = String(req.body?.password ?? '');
    const code = String(req.body?.code ?? '').trim();
    await enforceRateLimit(req, `2fa-disable:${req.user.id}`, 10, 900, 'Too many attempts. Wait 15 minutes and try again.');
    const user = await one(`SELECT id, password_hash FROM users WHERE id = ?`, [req.user.id]);
    if (!user || !verifyPassword(password, user.password_hash)) throw new HttpError(400, 'Your password is not correct.');
    const totp = await one(`SELECT * FROM user_totp WHERE user_id = ? AND enabled = TRUE`, [req.user.id]);
    if (!totp) throw new HttpError(409, 'Two-factor sign-in is already off.');
    let valid = false;
    try { valid = verifyTotp(decryptText(totp.secret_encrypted), code); } catch { valid = false; }
    if (!valid) {
      const normalized = normalizeRecoveryCode(code);
      const recovery = normalized ? await one(`SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL LIMIT 1`, [req.user.id, sha256Hex(normalized)]) : null;
      if (recovery) { await run(`UPDATE recovery_codes SET used_at = ? WHERE id = ?`, [new Date().toISOString(), recovery.id]); valid = true; }
    }
    if (!valid) throw new HttpError(400, 'That code is not valid.');
    const now = new Date().toISOString();
    await run(`DELETE FROM user_totp WHERE user_id = ?`, [req.user.id]);
    await run(`DELETE FROM recovery_codes WHERE user_id = ?`, [req.user.id]);
    await run(`UPDATE users SET two_factor_enabled = FALSE WHERE id = ?`, [req.user.id]);
    await queueAndProcess(req.user.id, {
      email: true, subject: 'Two-factor sign-in was turned off',
      body: 'Two-factor sign-in was turned off for your Vouch account. If you did not do this, reset your password and contact support at once.',
      kind: 'security', dedupeKey: `2fa-disabled:${req.user.id}:${now}`,
    }).catch(() => {});
    res.json({ ok: true });
  }));

  // -------------------------------------------------------------------------
  // Legal, consent, markets, privacy requests, payout methods
  // -------------------------------------------------------------------------

  app.get('/api/legal', asyncRoute(async (_req, res) => {
    res.json({ version: LEGAL_VERSION, documents: legalMeta() });
  }));

  app.get('/api/legal/consents', auth, asyncRoute(async (req, res) => {
    res.json({ version: LEGAL_VERSION, consents: await consentsFor(req.user.id) });
  }));

  app.post('/api/legal/consents', auth, asyncRoute(async (req, res) => {
    const type = String(req.body?.type ?? '').trim();
    if (!LEGAL_DOCUMENTS[type]) throw new HttpError(400, 'Choose a valid consent or policy document.');
    if (type === 'terms' || type === 'privacy' || type === 'lender_disclosures' || type === 'document_sharing' || type === 'complaints') {
      const consent = await recordConsent(req.user.id, type, req, 'settings');
      return res.json({ ok: true, consent });
    }
    throw new HttpError(400, 'That document is for reading only. Use the consent types shown on the page.');
  }));

  app.get('/api/legal/:slug', asyncRoute(async (req, res) => {
    const doc = getLegalDoc(req.params.slug);
    if (!doc) throw new HttpError(404, 'Legal document not found.');
    res.json({ document: doc, version: LEGAL_VERSION });
  }));

  app.get('/api/markets', asyncRoute(async (_req, res) => {
    const currencies = enabledCurrencies().map((code) => {
      const item = getCurrency(code);
      return { code: item.code, symbol: item.symbol, name: item.name, country: item.country, minorUnits: item.minorUnits };
    });
    res.json({ currencies, markets: activeMarkets(), payoutOptions: currencies.map((item) => ({ currencyCode: item.code, options: payoutOptionsFor(item.code) })) });
  }));

  app.post('/api/privacy/deletion-request', auth, asyncRoute(async (req, res) => {
    const reason = cleanText(req.body?.reason, 500, 'Reason');
    const existing = await one(`SELECT id FROM data_deletion_requests WHERE user_id = ? AND status = 'pending'`, [req.user.id]);
    if (existing) throw new HttpError(409, 'You already have a pending data deletion request. Vouch operations will review it.');
    const now = new Date().toISOString();
    let ref = `DEL-${makeRef().slice(4)}`;
    while (await one(`SELECT id FROM data_deletion_requests WHERE ref = ?`, [ref])) ref = `DEL-${makeRef().slice(4)}`;
    const id = await insert(
      `INSERT INTO data_deletion_requests (ref, user_id, contact_email, reason, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
      [ref, req.user.id, req.user.email, reason, now, now]
    );
    const opsEmail = process.env.OPS_ALERT_EMAIL;
    if (opsEmail) {
      await queueAlert({ channel: 'email', toAddress: opsEmail, subject: `Data deletion request ${ref}`, body: `A Vouch user requested data deletion.\n\nReference: ${ref}\nAccount email: ${req.user.email}\nReason: ${reason || 'not given'}\n\nReview it in the admin console under Privacy.`, kind: 'ops' });
    }
    await alertUserExt(req.user.id, { type: 'privacy', title: 'Data deletion request received', body: `Reference ${ref}. Vouch operations aims to complete verified requests within 30 days.`, link: '/app/security', email: true, dedupeKey: `deletion-received:${ref}` }).catch(() => {});
    res.status(201).json({ request: { id, ref, status: 'pending', contactEmail: req.user.email, reason, createdAt: now } });
  }));

  app.get('/api/privacy/deletion-request', auth, asyncRoute(async (req, res) => {
    const rows = await all(`SELECT * FROM data_deletion_requests WHERE user_id = ? ORDER BY created_at DESC, id DESC`, [req.user.id]);
    res.json({ requests: rows.map((row) => ({ id: row.id, ref: row.ref, status: row.status, reason: row.reason, notes: row.notes, createdAt: row.created_at, processedAt: row.processed_at || null })) });
  }));

  function payoutPayload(row) {
    return {
      id: row.id, type: row.type, provider: row.provider, accountName: row.account_name,
      accountNumberMask: row.account_number_mask, accountNumberLast4: row.account_number_last4,
      currencyCode: row.currency_code, isDefault: Boolean(row.is_default), createdAt: row.created_at,
    };
  }

  app.get('/api/payout-methods', auth, asyncRoute(async (req, res) => {
    const rows = await all(`SELECT * FROM payout_destinations WHERE user_id = ? AND deleted_at IS NULL ORDER BY is_default DESC, created_at DESC, id DESC`, [req.user.id]);
    const requestedCurrency = req.query.currency ? String(req.query.currency).toUpperCase() : 'ZMW';
    const currency = isCurrencyEnabled(requestedCurrency) ? requestedCurrency : 'ZMW';
    res.json({ methods: rows.map(payoutPayload), currencyCode: currency, options: payoutOptionsFor(currency) });
  }));

  app.post('/api/payout-methods', auth, asyncRoute(async (req, res) => {
    const type = String(req.body?.type ?? '').trim();
    const provider = String(req.body?.provider ?? '').trim();
    const currencyCode = String(req.body?.currencyCode || 'ZMW').toUpperCase();
    if (!isCurrencyEnabled(currencyCode)) throw new HttpError(400, 'That currency is not enabled yet. Choose ZMW.');
    if (!isValidPayout(currencyCode, type, provider)) throw new HttpError(400, 'Choose a payout type and provider that are available for this currency.');
    const accountName = cleanText(req.body?.accountName, 80, 'Account name', { required: true });
    if (accountName.length < 2) throw new HttpError(400, 'Enter the account holder name.');
    const accountNumber = String(req.body?.accountNumber ?? '').replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+*-]{5,34}$/.test(accountNumber)) throw new HttpError(400, 'Enter a valid mobile money number or bank account number.');
    const existing = await all(`SELECT * FROM payout_destinations WHERE user_id = ? AND deleted_at IS NULL`, [req.user.id]);
    if (existing.length >= 8) throw new HttpError(400, 'You can save up to 8 payout methods. Remove one to add another.');
    const isDefault = existing.length === 0 || req.body?.isDefault === true;
    if (isDefault) await run(`UPDATE payout_destinations SET is_default = FALSE WHERE user_id = ? AND deleted_at IS NULL`, [req.user.id]);
    const now = new Date().toISOString();
    const id = await insert(
      `INSERT INTO payout_destinations (user_id, type, provider, account_name, account_number_encrypted, account_number_last4, account_number_mask, currency_code, is_default, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, type, provider, accountName, encryptText(accountNumber), accountNumber.slice(-4), maskAccountNumber(accountNumber), currencyCode, isDefault, now]
    );
    const row = await one(`SELECT * FROM payout_destinations WHERE id = ?`, [id]);
    res.status(201).json({ method: payoutPayload(row) });
  }));

  app.post('/api/payout-methods/:id/default', auth, asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const row = await one(`SELECT id FROM payout_destinations WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [id, req.user.id]);
    if (!row) throw new HttpError(404, 'Payout method not found.');
    await run(`UPDATE payout_destinations SET is_default = FALSE WHERE user_id = ? AND deleted_at IS NULL`, [req.user.id]);
    await run(`UPDATE payout_destinations SET is_default = TRUE WHERE id = ?`, [id]);
    res.json({ ok: true });
  }));

  app.delete('/api/payout-methods/:id', auth, asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const row = await one(`SELECT * FROM payout_destinations WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [id, req.user.id]);
    if (!row) throw new HttpError(404, 'Payout method not found.');
    await run(`UPDATE payout_destinations SET deleted_at = ?, is_default = FALSE WHERE id = ?`, [new Date().toISOString(), id]);
    if (row.is_default) {
      const next = await one(`SELECT id FROM payout_destinations WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`, [req.user.id]);
      if (next) await run(`UPDATE payout_destinations SET is_default = TRUE WHERE id = ?`, [next.id]);
    }
    res.json({ ok: true });
  }));
}
