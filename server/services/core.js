import { one, insert, run, notify } from '../db.js';
import { HttpError } from '../errors.js';
import { hashToken, newToken, clientIp, userAgent } from '../security.js';
import { queueAndProcess, queueUserAlert, appBaseUrl } from '../alerts.js';
import { LEGAL_VERSION } from '../legal.js';

const nowIso = () => new Date().toISOString();

export async function enforceRateLimit(req, key, limit, windowSec, message) {
  const now = Date.now();
  const existing = await one(`SELECT * FROM rate_limits WHERE key = ?`, [String(key).slice(0, 180)]);
  if (!existing) {
    await run(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT (key) DO UPDATE SET window_start = EXCLUDED.window_start, count = 1`,
      [String(key).slice(0, 180), new Date(now).toISOString()]
    );
    return;
  }
  const started = new Date(existing.window_start).getTime();
  if (started + windowSec * 1000 <= now) {
    await run(`UPDATE rate_limits SET window_start = ?, count = 1 WHERE key = ?`, [new Date(now).toISOString(), existing.key]);
    return;
  }
  if (existing.count >= limit) throw new HttpError(429, message || 'Too many attempts. Try again later.');
  await run(`UPDATE rate_limits SET count = count + 1 WHERE key = ?`, [existing.key]);
}

export async function hasConsent(userId, consentType) {
  const row = await one(
    `SELECT id FROM user_consents WHERE user_id = ? AND consent_type = ? AND version = ? AND withdrawn_at IS NULL ORDER BY id DESC LIMIT 1`,
    [userId, consentType, LEGAL_VERSION]
  );
  return Boolean(row);
}

export async function requireConsent(userId, consentType, message) {
  if (!(await hasConsent(userId, consentType))) {
    throw new HttpError(403, message || 'Accept the current disclosures in Vouch before you continue.');
  }
}

export async function recordConsent(userId, consentType, req = null, context = '') {
  const now = nowIso();
  const id = await insert(
    `INSERT INTO user_consents (user_id, consent_type, version, context, ip, user_agent, granted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [userId, consentType, LEGAL_VERSION, String(context || '').slice(0, 200), req ? clientIp(req) : '', req ? userAgent(req) : '', now]
  );
  return { id, type: consentType, version: LEGAL_VERSION, grantedAt: now, context: context || '' };
}

export async function createAuthToken(userId, purpose, ttlMs, metadata = {}, req = null) {
  const raw = newToken();
  const now = nowIso();
  await insert(
    `INSERT INTO auth_tokens (user_id, token_hash, purpose, expires_at, metadata, created_at)
     VALUES (?, ?, ?, ?, ?::jsonb, ?)`,
    [userId, hashToken(raw), purpose, new Date(Date.now() + ttlMs).toISOString(), JSON.stringify(metadata || {}), now]
  );
  return raw;
}

export async function consumeAuthToken(raw, purpose) {
  if (!raw) return null;
  const now = nowIso();
  return one(
    `UPDATE auth_tokens SET used_at = ? WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? RETURNING *`,
    [now, hashToken(raw), purpose, now]
  );
}

export function formatMoneyExt(cents, currencyCode = 'ZMW') {
  const value = Number(cents) || 0;
  const symbols = { ZMW: ['K', 'en-ZM'], USD: ['$', 'en-US'], ZAR: ['R', 'en-ZA'], KES: ['KSh', 'en-KE'], NGN: ['₦', 'en-NG'] };
  const [symbol, locale] = symbols[String(currencyCode || 'ZMW').toUpperCase()] || symbols.ZMW;
  return `${value < 0 ? '-' : ''}${symbol}${Math.round(Math.abs(value) / 100).toLocaleString(locale)}`;
}

export async function logLoginEvent(userId, email, role, status, req, reason = '') {
  try {
    await insert(
      `INSERT INTO login_events (user_id, email, role, status, ip, user_agent, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [userId || null, email || '', role || '', status, req ? clientIp(req) : '', req ? userAgent(req) : '', String(reason || '').slice(0, 200), nowIso()]
    );
  } catch { /* login history must not block sign-in */ }
}

export async function alertUserExt(userId, { type = 'alert', title, body, link = '', email = true, sms = false, dedupeKey = null, emailBody = '' }) {
  if (!userId) return;
  const at = nowIso();
  await notify(userId, { type, title, body, link, at });
  if (email || sms) {
    await queueAndProcess(userId, {
      email,
      sms,
      subject: title,
      body: emailBody || `${body}\n\nOpen Vouch: ${appBaseUrl()}${link || ''}`,
      smsBody: `Vouch: ${title}. ${body}`,
      kind: type,
      dedupeKey,
    });
  }
}

export async function queueEmailExt(userId, toAddress, { subject, body, kind = 'alert', dedupeKey = null, fromUserId = null } = {}) {
  const { queueAlert, processOutbox } = await import('../alerts.js');
  const id = await queueAlert({ userId: fromUserId, channel: 'email', toAddress, subject, body, kind, dedupeKey });
  if (id) await processOutbox(4).catch(() => {});
  return id;
}

export async function queueUserAlertExt(userId, payload) {
  return queueUserAlert(userId, payload);
}

export function describeDevice(ua) {
  const text = String(ua || '');
  const browser = /Edg\//.test(text) ? 'Edge' : /Chrome\//.test(text) ? 'Chrome' : /Safari\//.test(text) && !/Chrome/.test(text) ? 'Safari' : /Firefox\//.test(text) ? 'Firefox' : 'Browser';
  const os = /iPhone|iPad/.test(text) ? 'iOS' : /Android/.test(text) ? 'Android' : /Mac OS X|Macintosh/.test(text) ? 'macOS' : /Windows/.test(text) ? 'Windows' : /Linux/.test(text) ? 'Linux' : 'Device';
  return `${browser} on ${os}`;
}
