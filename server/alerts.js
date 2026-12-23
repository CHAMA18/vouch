import { one, all, run, insert } from './db.js';

const nowIso = () => new Date().toISOString();

export function appBaseUrl() {
  return String(process.env.APP_BASE_URL || process.env.PUBLIC_APP_URL || 'https://vouch-seven-phi.vercel.app').replace(/\/$/, '');
}

export function alertProviders() {
  const email = Boolean(process.env.RESEND_API_KEY);
  const sms = Boolean(process.env.SENT_API_KEY);
  return {
    email: { configured: email, provider: email ? 'resend' : 'none', from: process.env.EMAIL_FROM || 'Vouch <alerts@vouch.zm>' },
    sms: {
      configured: sms,
      provider: sms ? 'sent' : 'none',
      transport: sms ? 'sent-v3' : 'none',
      templateConfigured: Boolean(process.env.SENT_TEMPLATE_ID),
      senderConfigured: Boolean(process.env.SENT_PROFILE_ID || process.env.SENT_FROM),
    },
    mode: process.env.VOUCH_ALERTS_MODE || (process.env.NODE_ENV === 'production' ? 'live' : 'dev'),
  };
}

export async function claimDedupe(key) {
  if (!key) return true;
  const row = await one(
    `INSERT INTO alert_dedupe (key, created_at) VALUES (?, ?) ON CONFLICT (key) DO NOTHING RETURNING key`,
    [String(key).slice(0, 180), nowIso()]
  );
  return Boolean(row);
}

export async function queueAlert({ userId = null, channel, toAddress, subject = '', body, kind = 'alert', dedupeKey = null }) {
  if (!toAddress || !String(toAddress).trim()) return null;
  let id = null;
  if (dedupeKey) {
    const row = await one(
      `INSERT INTO alert_outbox (user_id, channel, to_address, subject, body, kind, dedupe_key, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?) ON CONFLICT (dedupe_key) DO NOTHING RETURNING id`,
      [userId, channel, String(toAddress).trim(), subject, body, kind, String(dedupeKey).slice(0, 180), nowIso()]
    );
    id = row?.id ?? null;
  } else {
    id = await insert(
      `INSERT INTO alert_outbox (user_id, channel, to_address, subject, body, kind, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [userId, channel, String(toAddress).trim(), subject, body, kind, nowIso()]
    );
  }
  return id;
}

export async function queueUserAlert(userId, { email = false, sms = false, subject = '', body = '', smsBody = '', kind = 'alert', dedupeKey = null } = {}) {
  const user = await one(`SELECT id, name, email, phone, role FROM users WHERE id = ?`, [userId]);
  if (!user) return { email: null, sms: null };
  const base = dedupeKey ? String(dedupeKey).slice(0, 150) : null;
  const emailId = email
    ? await queueAlert({
        userId: user.id, channel: 'email', toAddress: user.email, subject: subject || 'Vouch update',
        body, kind, dedupeKey: base ? `email:${base}` : null,
      })
    : null;
  const smsId = sms && user.phone
    ? await queueAlert({
        userId: user.id, channel: 'sms', toAddress: user.phone, subject: '',
        body: (smsBody || body).slice(0, 320), kind, dedupeKey: base ? `sms:${base}` : null,
      })
    : null;
  return { email: emailId, sms: smsId };
}

async function deliverEmail(row) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { status: 'unconfigured', provider: 'none', error: 'Email provider is not configured.' };
  const from = process.env.EMAIL_FROM || 'Vouch <alerts@vouch.zm>';
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from, to: [row.to_address], subject: row.subject || 'Vouch update',
      text: row.body,
      html: `<div style="font-family:Arial,sans-serif;line-height:1.6;color:#08120e"><p style="font-weight:800;font-size:18px;margin:0 0 12px">Vouch</p><p style="white-space:pre-line;margin:0 0 16px">${String(row.body).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</p><p style="font-size:12px;color:#6b7280">This alert was sent because of activity on your Vouch account. Sign in to review it. Do not reply to this email with documents or passwords.</p></div>`,
    }),
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) return { status: 'error', provider: 'resend', error: data?.message || `Email provider returned ${response.status}.` };
  return { status: 'sent', provider: 'resend', providerMessageId: data?.id || '' };
}

function sentHeaders(apiKey) {
  const headers = { 'x-api-key': apiKey, 'Content-Type': 'application/json' };
  if (process.env.SENT_PROFILE_ID) headers['x-profile-id'] = process.env.SENT_PROFILE_ID;
  return headers;
}

async function deliverSms(row) {
  const apiKey = process.env.SENT_API_KEY;
  if (!apiKey) return { status: 'unconfigured', provider: 'none', error: 'SMS provider is not configured.' };
  const endpoint = process.env.SENT_API_URL || 'https://api.sent.dm/v3/messages';
  const payload = { to: [String(row.to_address)], channel: ['sms'] };
  if (process.env.SENT_TEMPLATE_ID) {
    const parameter = process.env.SENT_TEMPLATE_PARAM || 'message';
    payload.template = { id: process.env.SENT_TEMPLATE_ID, parameters: { [parameter]: String(row.body) } };
  } else {
    payload.text = String(row.body);
  }
  if (process.env.SENT_FROM) payload.channels = { sms: [{ from: [process.env.SENT_FROM] }] };
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: sentHeaders(apiKey),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.success === false) {
      return { status: 'error', provider: 'sent', error: data?.error?.message || data?.message || data?.error || `SMS provider returned ${response.status}.` };
    }
    const recipient = data?.data?.recipients?.[0] || {};
    return { status: 'sent', provider: 'sent', providerMessageId: String(recipient.message_id || data?.data?.id || data?.id || '') };
  } catch (error) {
    return { status: 'error', provider: 'sent', error: error?.message || 'SMS provider request failed.' };
  }
}

// Sent accepts an SMS first and reports delivery later. This reads the provider
// status for a live test so a blocked free-form message is visible right away.
export async function fetchSentStatus(messageId) {
  const apiKey = process.env.SENT_API_KEY;
  if (!apiKey || !messageId) return null;
  const endpoint = String(process.env.SENT_API_URL || 'https://api.sent.dm/v3/messages').replace(/\/$/, '');
  try {
    const response = await fetch(`${endpoint}/${encodeURIComponent(messageId)}`, {
      headers: sentHeaders(apiKey),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const data = await response.json().catch(() => null);
    const detail = data?.data || {};
    if (!detail.status) return null;
    return { status: detail.status, reasonCode: detail.reason_code || '', reason: detail.reason || '' };
  } catch {
    return null;
  }
}

export async function processOutbox(limit = 20) {
  const providers = alertProviders();
  // Retry rows that were skipped before a provider was configured, so turning on
  // email or SMS keys in production delivers the alerts already waiting in the outbox.
  const rows = await all(
    `SELECT * FROM alert_outbox WHERE status IN ('pending', 'skipped') AND attempts < 3
     ORDER BY (status <> 'pending') ASC, created_at ASC, id ASC LIMIT ?`,
    [limit]
  );
  const result = { processed: 0, sent: 0, logged: 0, skipped: 0, failed: 0 };
  for (const row of rows) {
    result.processed += 1;
    const attempts = row.attempts + 1;
    let outcome;
    try {
      outcome = row.channel === 'email' ? await deliverEmail(row) : await deliverSms(row);
    } catch (error) {
      outcome = { status: 'error', provider: row.channel === 'email' ? 'resend' : 'sent', error: error?.message || 'Delivery failed.' };
    }
    if (outcome.status === 'unconfigured') {
      const status = providers.mode === 'dev' || process.env.NODE_ENV !== 'production' ? 'logged' : 'skipped';
      await run(
        `UPDATE alert_outbox SET status = ?, provider = 'none', error = ?, attempts = ?, sent_at = ? WHERE id = ?`,
        [status, outcome.error, attempts, status === 'logged' ? nowIso() : null, row.id]
      );
      if (status === 'logged') result.logged += 1; else result.skipped += 1;
    } else if (outcome.status === 'sent') {
      await run(
        `UPDATE alert_outbox SET status = 'sent', provider = ?, provider_message_id = ?, error = '', attempts = ?, sent_at = ? WHERE id = ?`,
        [outcome.provider || '', outcome.providerMessageId || '', attempts, nowIso(), row.id]
      );
      result.sent += 1;
    } else {
      const finalStatus = attempts >= 3 ? 'failed' : 'pending';
      await run(
        `UPDATE alert_outbox SET status = ?, provider = ?, error = ?, attempts = ? WHERE id = ?`,
        [finalStatus, outcome.provider || '', String(outcome.error || 'Delivery failed.').slice(0, 500), attempts, row.id]
      );
      if (finalStatus === 'failed') result.failed += 1;
    }
  }
  return result;
}

export async function queueAndProcess(userId, payload) {
  const queued = await queueUserAlert(userId, payload);
  if (queued.email || queued.sms) {
    try { await processOutbox(4); } catch (error) { console.error('Alert delivery failed:', error?.message || error); }
  }
  return queued;
}

export function loginAlertText({ name, ip, userAgent: ua, at }) {
  return `Hi ${name || 'there'},\n\nA new sign-in to your Vouch account was recorded.\n\nTime: ${at}\nIP address: ${ip || 'unknown'}\nDevice: ${ua || 'unknown'}\n\nIf this was you, no action is needed. If not, change your password and sign out all sessions in Security settings at once.\n\nVouch Security`;
}
