import { one, all, run, insert, withTx, makeRef } from '../db.js';
import { HttpError } from '../errors.js';
import { hashPassword, newToken, clientIp, normalizePhone } from '../security.js';
import { hasProductionVaultKey } from '../vault.js';
import { alertProviders, queueAlert, processOutbox, claimDedupe, appBaseUrl, fetchSentStatus } from '../alerts.js';
import { runReminders, runRetentionCleanup } from '../services/deals.js';
import { enforceRateLimit, alertUserExt } from '../services/core.js';
import { DISPUTE_STATUSES, disputePayload } from './support.js';

const nowIso = () => new Date().toISOString();
const bps = (part, whole) => (whole > 0 ? Math.round((Number(part) / Number(whole)) * 10000) : 0);
const secondsOrNull = (value) => (value === null || value === undefined ? null : Math.round(Number(value) * 10) / 10);
const hourCutoff = (hours) => new Date(Date.now() - hours * 3600000).toISOString();

export function registerAdminRoutes(app, deps) {
  const { asyncRoute, auth, requireRole, logAdminAction, cleanText, cleanEmail, cleanQuery } = deps;

  // -------------------------------------------------------------------------
  // Disputes
  // -------------------------------------------------------------------------

  app.get('/api/admin/disputes', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const q = cleanQuery(req.query.q);
    const status = DISPUTE_STATUSES.includes(String(req.query.status)) ? String(req.query.status) : '';
    const priority = ['low', 'normal', 'high', 'urgent'].includes(String(req.query.priority)) ? String(req.query.priority) : '';
    const where = [];
    const params = [];
    if (q) { where.push(`(d.ref ILIKE ? OR d.subject ILIKE ? OR u.name ILIKE ? OR u.email ILIKE ? OR COALESCE(lr.ref, '') ILIKE ?)`); params.push(...Array(5).fill(`%${q}%`)); }
    if (status) { where.push(`d.status = ?`); params.push(status); }
    if (priority) { where.push(`d.priority = ?`); params.push(priority); }
    const rows = await all(
      `SELECT d.*, u.name AS opener_name, u.email AS opener_email, u.role AS opener_role, lr.ref AS request_ref, lr.title AS request_title,
         (SELECT COUNT(*)::int FROM dispute_messages dm WHERE dm.dispute_id = d.id) AS messages_count
       FROM disputes d JOIN users u ON u.id = d.opened_by LEFT JOIN loan_requests lr ON lr.id = d.request_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY CASE d.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END, d.created_at DESC, d.id DESC LIMIT 250`,
      params
    );
    const statusRows = await all(`SELECT status, COUNT(*)::int AS count FROM disputes GROUP BY status`);
    const counts = { total: 0, open: 0, under_review: 0, awaiting_user: 0, resolved: 0, closed: 0 };
    for (const row of statusRows) { counts.total += row.count; if (row.status in counts) counts[row.status] = row.count; }
    counts.active = counts.open + counts.under_review + counts.awaiting_user;
    res.json({ disputes: rows.map((row) => ({ ...disputePayload(row), messagesCount: row.messages_count || 0 })), counts, query: { q, status, priority } });
  }));

  app.get('/api/admin/disputes/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const row = await one(
      `SELECT d.*, u.name AS opener_name, u.email AS opener_email, u.role AS opener_role, lr.ref AS request_ref, lr.title AS request_title
       FROM disputes d JOIN users u ON u.id = d.opened_by LEFT JOIN loan_requests lr ON lr.id = d.request_id WHERE d.id = ?`,
      [Number(req.params.id)]
    );
    if (!row) throw new HttpError(404, 'Dispute not found.');
    const messages = await all(`SELECT * FROM dispute_messages WHERE dispute_id = ? ORDER BY created_at ASC, id ASC`, [row.id]);
    res.json({
      dispute: disputePayload(row),
      messages: messages.map((m) => ({
        id: m.id, authorRole: m.author_role, authorName: m.author_name, body: m.body, createdAt: m.created_at,
      })),
    });
  }));

  app.patch('/api/admin/disputes/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const existing = await one(
      `SELECT d.*, u.name AS opener_name, u.email AS opener_email, u.role AS opener_role, lr.ref AS request_ref, lr.title AS request_title
       FROM disputes d JOIN users u ON u.id = d.opened_by LEFT JOIN loan_requests lr ON lr.id = d.request_id WHERE d.id = ?`,
      [id]
    );
    if (!existing) throw new HttpError(404, 'Dispute not found.');
    const body = req.body ?? {};
    const updates = [];
    const params = [];
    const changes = {};
    let nextStatus = existing.status;
    if (Object.prototype.hasOwnProperty.call(body, 'status')) {
      if (!DISPUTE_STATUSES.includes(body.status)) throw new HttpError(400, 'Choose a valid dispute status.');
      nextStatus = body.status;
      updates.push('status = ?'); params.push(nextStatus); changes.status = nextStatus;
      updates.push('resolved_at = ?'); params.push(['resolved', 'closed'].includes(nextStatus) ? nowIso() : null);
    }
    if (Object.prototype.hasOwnProperty.call(body, 'priority')) {
      if (!['low', 'normal', 'high', 'urgent'].includes(body.priority)) throw new HttpError(400, 'Choose a valid priority.');
      updates.push('priority = ?'); params.push(body.priority); changes.priority = body.priority;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'resolution')) {
      const resolution = cleanText(body.resolution, 1500, 'Resolution');
      updates.push('resolution = ?'); params.push(resolution); changes.resolution = resolution;
    }
    if (!updates.length) throw new HttpError(400, 'No changes were provided.');
    const now = nowIso();
    updates.push('updated_at = ?'); params.push(now); params.push(id);
    await run(`UPDATE disputes SET ${updates.join(', ')} WHERE id = ?`, params);
    await logAdminAction(req.user, 'dispute.updated', 'dispute', id, `Updated dispute ${existing.ref} (${nextStatus}).`, changes);
    if (changes.status || changes.resolution) {
      await alertUserExt(existing.opened_by, {
        type: 'dispute', title: `Dispute ${existing.ref} is now ${nextStatus.replace(/_/g, ' ')}`,
        body: changes.resolution || `Vouch operations updated your dispute status to ${nextStatus.replace(/_/g, ' ')}.`,
        link: `/app/support/disputes/${id}`, email: true, dedupeKey: `dispute-update:${id}:${now}`,
      }).catch(() => {});
    }
    res.json({ ok: true });
  }));

  app.post('/api/admin/disputes/:id/messages', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const dispute = await one(`SELECT * FROM disputes WHERE id = ?`, [id]);
    if (!dispute) throw new HttpError(404, 'Dispute not found.');
    const body = cleanText(req.body?.body, 2000, 'Message', { required: true });
    if (!body) throw new HttpError(400, 'Write a reply.');
    const now = nowIso();
    const messageId = await insert(
      `INSERT INTO dispute_messages (dispute_id, author_id, author_role, author_name, body, created_at) VALUES (?, ?, 'admin', ?, ?, ?)`,
      [id, req.user.id, req.user.name, body, now]
    );
    const nextStatus = ['open', 'awaiting_user'].includes(dispute.status) ? 'under_review' : dispute.status;
    await run(`UPDATE disputes SET status = ?, updated_at = ? WHERE id = ?`, [nextStatus, now, id]);
    await logAdminAction(req.user, 'dispute.replied', 'dispute', id, `Replied to dispute ${dispute.ref}.`, { status: nextStatus });
    await alertUserExt(dispute.opened_by, {
      type: 'dispute', title: `Vouch replied to dispute ${dispute.ref}`,
      body: body.slice(0, 240), link: `/app/support/disputes/${id}`, email: true, dedupeKey: `dispute-reply:${messageId}`,
    }).catch(() => {});
    res.status(201).json({ ok: true, message: { id: messageId, authorRole: 'admin', authorName: req.user.name, body, createdAt: now }, status: nextStatus });
  }));

  // -------------------------------------------------------------------------
  // Funnel analytics
  // -------------------------------------------------------------------------

  app.get('/api/admin/growth', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
    const cutoff = hourCutoff(24);
    const c = await one(
      `SELECT
        (SELECT COUNT(*)::int FROM users WHERE role = 'borrower' AND deleted_at IS NULL) AS borrowers,
        (SELECT COUNT(*)::int FROM users WHERE role = 'lender' AND deleted_at IS NULL) AS lenders,
        (SELECT COUNT(*)::int FROM institutions WHERE verified AND suspended_at IS NULL) AS verified_lenders,
        (SELECT COUNT(*)::int FROM borrower_profiles WHERE onboarded) AS onboarded,
        (SELECT COUNT(*)::int FROM loan_requests) AS published,
        (SELECT COUNT(*)::int FROM loan_requests WHERE first_look_lender_id IS NOT NULL) AS first_look,
        (SELECT COUNT(DISTINCT request_id)::int FROM offers) AS requests_with_offer,
        (SELECT COUNT(*)::int FROM loan_requests WHERE accepted_offer_id IS NOT NULL) AS accepted,
        (SELECT COUNT(*)::int FROM loan_requests WHERE closing_status = 'completed') AS closing_completed,
        (SELECT COUNT(*)::int FROM loan_requests WHERE status = 'expired') AS expired_requests,
        (SELECT COUNT(*)::int FROM offers WHERE status = 'expired') AS expired_offers,
        (SELECT COUNT(*)::int FROM offers) AS offers_total,
        (SELECT COUNT(*)::int FROM users WHERE role = 'borrower' AND deleted_at IS NULL AND email_verified_at IS NOT NULL) AS verified_borrowers,
        (SELECT COUNT(*)::int FROM borrower_profiles bp WHERE bp.onboarded AND NOT EXISTS (SELECT 1 FROM loan_requests lr WHERE lr.borrower_id = bp.user_id)) AS onboarded_without_request,
        (SELECT COUNT(*)::int FROM loan_requests lr WHERE lr.status = 'open' AND lr.published_at < ? AND NOT EXISTS (SELECT 1 FROM offers o WHERE o.request_id = lr.id)) AS open_without_offer_24h`,
      [cutoff]
    );
    const timing = await one(
      `SELECT
        (SELECT AVG(EXTRACT(EPOCH FROM (first_look_claimed_at - published_at))) FROM loan_requests WHERE first_look_claimed_at IS NOT NULL AND published_at IS NOT NULL) AS first_look_seconds,
        (SELECT AVG(EXTRACT(EPOCH FROM (first_offer_at - published_at))) FROM (
           SELECT lr.published_at, MIN(o.created_at) AS first_offer_at
           FROM loan_requests lr JOIN offers o ON o.request_id = lr.id
           WHERE lr.published_at IS NOT NULL GROUP BY lr.id, lr.published_at
         ) first_offers) AS first_offer_seconds,
        (SELECT AVG(EXTRACT(EPOCH FROM (accepted_at - published_at))) FROM loan_requests WHERE accepted_at IS NOT NULL AND published_at IS NOT NULL) AS accept_seconds`
    );
    const stepDefs = [
      ['sign_up', 'Signed up as a borrower', c.borrowers],
      ['onboarded', 'Completed the income profile', c.onboarded],
      ['published', 'Published a request', c.published],
      ['first_look', 'First look claimed by a lender', c.first_look],
      ['first_offer', 'Received a first proposal', c.requests_with_offer],
      ['accepted', 'Accepted an offer', c.accepted],
      ['closing_completed', 'Completed closing', c.closing_completed],
    ];
    const funnel = stepDefs.map((step, index) => ({
      key: step[0], label: step[1], count: Number(step[2]),
      conversionFromPreviousBps: index === 0 ? null : bps(step[2], stepDefs[index - 1][2]),
      conversionFromSignupBps: bps(step[2], c.borrowers),
    }));
    res.json({
      funnel,
      milestones: {
        borrowers: c.borrowers, onboarded: c.onboarded, published: c.published, firstLook: c.first_look,
        firstOffer: c.requests_with_offer, accepted: c.accepted, closingCompleted: c.closing_completed,
        openWithoutOffer24h: c.open_without_offer_24h, onboardedWithoutRequest: c.onboarded_without_request,
        verifiedLenders: c.verified_lenders, lenders: c.lenders, verifiedBorrowers: c.verified_borrowers,
      },
      rates: {
        onboardBps: bps(c.onboarded, c.borrowers),
        publishBps: bps(c.published, c.onboarded),
        firstLookBps: bps(c.first_look, c.published),
        firstOfferBps: bps(c.requests_with_offer, c.published),
        acceptBps: bps(c.accepted, c.requests_with_offer),
        closingBps: bps(c.closing_completed, c.accepted),
        requestExpiryBps: bps(c.expired_requests, c.published),
        offerExpiryBps: bps(c.expired_offers, c.offers_total),
        borrowerEmailVerificationBps: bps(c.verified_borrowers, c.borrowers),
        lenderVerificationBps: bps(c.verified_lenders, c.lenders),
      },
      timings: {
        firstLookSeconds: secondsOrNull(timing.first_look_seconds),
        firstOfferSeconds: secondsOrNull(timing.first_offer_seconds),
        acceptSeconds: secondsOrNull(timing.accept_seconds),
      },
      gaps: {
        openWithoutOffer24h: c.open_without_offer_24h,
        onboardedWithoutRequest: c.onboarded_without_request,
        expiredRequests: c.expired_requests,
        expiredOffers: c.expired_offers,
      },
      generatedAt: nowIso(),
    });
  }));

  // -------------------------------------------------------------------------
  // Privacy / data deletion requests
  // -------------------------------------------------------------------------

  function privacyPayload(row) {
    return {
      id: row.id, ref: row.ref, userId: row.user_id || null, contactEmail: row.contact_email,
      accountName: row.account_name || '', accountRole: row.account_role || '',
      reason: row.reason, status: row.status, notes: row.notes || '',
      processedBy: row.processed_by_name || null, processedAt: row.processed_at || null,
      createdAt: row.created_at, updatedAt: row.updated_at,
    };
  }

  app.get('/api/admin/privacy-requests', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
    const rows = await all(
      `SELECT r.*, u.name AS account_name, u.role AS account_role, a.name AS processed_by_name
       FROM data_deletion_requests r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN users a ON a.id = r.processed_by
       ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC, r.id DESC LIMIT 200`
    );
    const pending = rows.filter((row) => row.status === 'pending').length;
    res.json({ requests: rows.map(privacyPayload), pending });
  }));

  app.patch('/api/admin/privacy-requests/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const action = String(req.body?.action ?? '');
    if (!['approve', 'reject'].includes(action)) throw new HttpError(400, 'Choose approve or reject.');
    const notes = cleanText(req.body?.notes, 800, 'Notes');
    const outcome = await withTx(async () => {
      const row = await one(`SELECT * FROM data_deletion_requests WHERE id = ? FOR UPDATE`, [id]);
      if (!row) throw new HttpError(404, 'Deletion request not found.');
      if (row.status !== 'pending') throw new HttpError(409, 'This deletion request is already processed.');
      const now = nowIso();
      if (action === 'reject') {
        await run(`UPDATE data_deletion_requests SET status = 'rejected', notes = ?, processed_by = ?, processed_at = ?, updated_at = ? WHERE id = ?`, [notes, req.user.id, now, now, id]);
        return { row, status: 'rejected' };
      }
      const target = row.user_id ? await one(`SELECT id, name, email FROM users WHERE id = ?`, [row.user_id]) : null;
      if (target) {
        await run(`DELETE FROM sessions WHERE user_id = ?`, [target.id]);
        await run(`DELETE FROM auth_tokens WHERE user_id = ?`, [target.id]);
        await run(`DELETE FROM recovery_codes WHERE user_id = ?`, [target.id]);
        await run(`DELETE FROM user_totp WHERE user_id = ?`, [target.id]);
        await run(`DELETE FROM notifications WHERE user_id = ?`, [target.id]);
        await run(`DELETE FROM payout_destinations WHERE user_id = ?`, [target.id]);
        await run(`DELETE FROM document_access_tokens WHERE user_id = ?`, [target.id]);
        await run(
          `UPDATE documents SET file_data = NULL, encryption_iv = NULL, encryption_tag = NULL, deleted_at = COALESCE(deleted_at, ?), deletion_requested_at = COALESCE(deletion_requested_at, ?), scan_status = 'deleted' WHERE user_id = ?`,
          [now, now, target.id]
        );
        await run(`UPDATE closing_documents SET file_data = NULL, encryption_iv = NULL, encryption_tag = NULL WHERE uploaded_by = ?`, [target.id]);
        await run(`UPDATE institution_documents SET file_data = NULL, encryption_iv = NULL, encryption_tag = NULL, scan_status = 'deleted' WHERE uploaded_by = ?`, [target.id]);
        await run(
          `UPDATE users SET name = 'Deleted user', email = ?, phone = '', password_hash = ?, deleted_at = ?, two_factor_enabled = FALSE, email_verified_at = NULL, suspended_at = COALESCE(suspended_at, ?), suspended_reason = COALESCE(suspended_reason, 'Account deleted at user request') WHERE id = ?`,
          [`deleted-${target.id}-${newToken().slice(0, 8)}@deleted.vouch.invalid`, hashPassword(newToken()), now, now, target.id]
        );
        await run(`UPDATE borrower_profiles SET location = '', occupation = '', employer = '', monthly_income_cents = 0, monthly_debts_cents = 0 WHERE user_id = ?`, [target.id]);
        await run(`UPDATE institution_contacts SET name = 'Deleted user', email = '', phone = '', id_number = '', approved = FALSE, updated_at = ? WHERE user_id = ?`, [now, target.id]);
      }
      await run(`UPDATE data_deletion_requests SET status = 'completed', notes = ?, processed_by = ?, processed_at = ?, updated_at = ? WHERE id = ?`, [notes, req.user.id, now, now, id]);
      return { row, status: 'completed', target };
    });
    await logAdminAction(
      req.user, action === 'approve' ? 'privacy.deletion_completed' : 'privacy.deletion_rejected', 'data_deletion_request', id,
      `${action === 'approve' ? 'Completed' : 'Rejected'} data deletion request ${outcome.row.ref}.`,
      { targetUserId: outcome.row.user_id || null, contactEmail: outcome.row.contact_email, notes }
    );
    if (action === 'approve') {
      await queueAlert({
        channel: 'email', toAddress: outcome.row.contact_email,
        subject: `Data deletion request ${outcome.row.ref} is complete`,
        body: `Your Vouch data deletion request ${outcome.row.ref} is complete.\n\nAccount details, vault files, sessions, two-factor data and payout methods were removed. A minimal closing and dispute record may be kept where Zambian law requires it.\n\nContact Vouch support if you have a question.`,
        kind: 'privacy',
      }).catch(() => {});
      await processOutbox(4).catch(() => {});
    }
    res.json({ ok: true, status: outcome.status });
  }));

  // -------------------------------------------------------------------------
  // Reliability, monitoring, error tracking, backups, maintenance crons
  // -------------------------------------------------------------------------

  app.get('/api/admin/health', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
    const started = Date.now();
    await one(`SELECT 1 AS ok`);
    const latencyMs = Date.now() - started;
    const migrations = await all(`SELECT version, name, applied_at FROM schema_migrations ORDER BY version ASC`);
    const outbox = await one(
      `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending, COUNT(*) FILTER (WHERE status = 'sent')::int AS sent,
         COUNT(*) FILTER (WHERE status = 'failed')::int AS failed, COUNT(*) FILTER (WHERE status = 'skipped')::int AS skipped,
         COUNT(*) FILTER (WHERE status = 'logged')::int AS logged FROM alert_outbox`
    );
    const errors24 = await one(`SELECT COUNT(*)::int AS count FROM error_events WHERE created_at >= ?`, [hourCutoff(24)]);
    const recentErrors = await all(`SELECT id, source, level, message, path, method, created_at FROM error_events ORDER BY created_at DESC, id DESC LIMIT 15`);
    const deliveries = await all(
      `SELECT id, channel, to_address, subject, kind, status, provider, error, attempts, created_at, sent_at FROM alert_outbox ORDER BY created_at DESC, id DESC LIMIT 25`
    );
    const backups = await all(`SELECT id, kind, status, detail, created_by, created_at FROM backup_runs ORDER BY created_at DESC, id DESC LIMIT 10`);
    const disputes = await one(`SELECT COUNT(*) FILTER (WHERE status IN ('open','under_review','awaiting_user'))::int AS active, COUNT(*)::int AS total FROM disputes`);
    const deletion = await one(`SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending FROM data_deletion_requests`);
    const providers = alertProviders();
    res.json({
      ok: true, time: nowIso(), database: { ok: true, latencyMs },
      migrations, vault: { keyFromEnv: hasProductionVaultKey(), algorithm: 'AES-256-GCM' },
      alerts: { providers, outbox },
      errors: { last24h: errors24.count, recent: recentErrors },
      deliveries, backups, disputes, deletionRequests: deletion,
    });
  }));

  app.get('/api/admin/error-events', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const rows = await all(`SELECT id, source, level, message, stack, path, method, created_at FROM error_events ORDER BY created_at DESC, id DESC LIMIT ?`, [limit]);
    res.json({ events: rows.map((row) => ({ id: row.id, source: row.source, level: row.level, message: row.message, stack: row.stack, path: row.path, method: row.method, createdAt: row.created_at })) });
  }));

  app.post('/api/ops/backups', asyncRoute(async (req, res) => {
    const expected = process.env.OPS_BACKUP_TOKEN;
    if (!expected) throw new HttpError(503, 'OPS_BACKUP_TOKEN is not configured.');
    const provided = String(req.headers['x-ops-token'] || req.body?.token || '');
    if (provided !== expected) throw new HttpError(403, 'Invalid operations token.');
    const status = req.body?.status === 'failed' ? 'failed' : 'passed';
    const detail = String(req.body?.detail ?? '').slice(0, 500);
    const kind = String(req.body?.kind ?? 'backup_restore_check').slice(0, 60) || 'backup_restore_check';
    const id = await insert(`INSERT INTO backup_runs (kind, status, detail, created_by, created_at) VALUES (?, ?, ?, 'ops', ?)`, [kind, status, detail, nowIso()]);
    if (status === 'failed' && process.env.OPS_ALERT_EMAIL) {
      await queueAlert({ channel: 'email', toAddress: process.env.OPS_ALERT_EMAIL, subject: 'Vouch backup or restore check failed', body: `A backup check failed.\n\nKind: ${kind}\nDetail: ${detail || 'No detail supplied.'}\n\nReview the backup workflow and the admin Reliability page.`, kind: 'ops' });
      await processOutbox(2).catch(() => {});
    }
    res.status(201).json({ ok: true, id, status });
  }));

  app.post('/api/admin/alerts/test', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    await enforceRateLimit(req, `alert-test:${req.user.id}`, 10, 3600, 'Too many test alerts. Wait an hour and try again.');
    const channel = String(req.body?.channel || 'both');
    if (!['email', 'sms', 'both'].includes(channel)) throw new HttpError(400, 'Choose email, sms or both.');
    const admin = await one(`SELECT id, email, phone FROM users WHERE id = ?`, [req.user.id]);
    const message = cleanText(req.body?.message, 300, 'Test message')
      || `Vouch test alert: this confirms ${channel === 'sms' ? 'SMS' : channel === 'email' ? 'email' : 'email and SMS'} delivery works. Sent at ${nowIso()}.`;
    const targets = [];
    if (channel !== 'sms') targets.push({ channel: 'email', toAddress: cleanEmail(req.body?.email || admin.email), subject: 'Vouch test alert' });
    if (channel !== 'email') {
      const rawPhone = String(req.body?.phone || admin.phone || '').trim();
      if (!rawPhone) throw new HttpError(400, 'Enter a phone number in international format for the SMS test.');
      const phone = normalizePhone(rawPhone);
      if (!phone) throw new HttpError(400, 'Enter a valid phone number with country code, for example +260971234567.');
      targets.push({ channel: 'sms', toAddress: phone, subject: '' });
    }
    const ids = [];
    for (const target of targets) {
      const id = await queueAlert({
        userId: admin.id, channel: target.channel, toAddress: target.toAddress,
        subject: target.subject, body: message, kind: 'alert_test',
      });
      if (id) ids.push(id);
    }
    await processOutbox(4);
    const rows = ids.length
      ? await all(`SELECT id, channel, to_address, status, provider, provider_message_id, error, attempts, sent_at FROM alert_outbox WHERE id IN (${ids.map(() => '?').join(',')}) ORDER BY id ASC`, ids)
      : [];
    const hasSms = rows.some((row) => row.channel === 'sms' && row.provider_message_id);
    if (hasSms) await new Promise((resolve) => setTimeout(resolve, 2000));
    const results = [];
    for (const row of rows) {
      const providerStatus = row.channel === 'sms' && row.provider_message_id ? await fetchSentStatus(row.provider_message_id) : null;
      results.push({
        id: row.id, channel: row.channel, to: row.to_address, status: row.status, provider: row.provider,
        providerMessageId: row.provider_message_id, error: row.error, sentAt: row.sent_at, providerStatus,
      });
    }
    await logAdminAction(req.user, 'alerts.test_sent', 'alert_outbox', ids.join(','), `Sent a live ${channel} alert test.`, { channel, ids });
    res.json({ ok: true, results, providers: alertProviders() });
  }));

  function authorizeCron(req) {
    const secret = process.env.CRON_SECRET;
    if (secret) {
      const header = String(req.headers.authorization || '');
      const provided = header.startsWith('Bearer ') ? header.slice(7) : String(req.headers['x-cron-secret'] || '');
      if (provided !== secret) throw new HttpError(401, 'Invalid cron secret.');
      return;
    }
    if (process.env.NODE_ENV === 'production') throw new HttpError(403, 'CRON_SECRET is not configured.');
  }

  const remindersHandler = asyncRoute(async (req, res) => {
    authorizeCron(req);
    const reminders = await runReminders();
    const delivery = await processOutbox(50);
    res.json({ ok: true, reminders, delivery, time: nowIso() });
  });
  app.get('/api/cron/reminders', remindersHandler);
  app.post('/api/cron/reminders', remindersHandler);

  const retentionHandler = asyncRoute(async (req, res) => {
    authorizeCron(req);
    const retention = await runRetentionCleanup(false);
    res.json({ ok: true, retention, time: nowIso() });
  });
  app.get('/api/cron/retention', retentionHandler);
  app.post('/api/cron/retention', retentionHandler);

  app.post('/api/client-errors', asyncRoute(async (req, res) => {
    await enforceRateLimit(req, `client-errors:${clientIp(req)}`, 60, 60, 'Too many error reports. Slow down.');
    const message = cleanText(req.body?.message, 500, 'Error message', { required: true });
    const stack = cleanText(req.body?.stack, 4000, 'Stack');
    const pathValue = cleanText(req.body?.path, 300, 'Path');
    const method = cleanText(req.body?.method, 10, 'Method').toUpperCase();
    const now = nowIso();
    await insert(
      `INSERT INTO error_events (source, level, message, stack, path, method, metadata, created_at) VALUES ('client', 'error', ?, ?, ?, ?, ?::jsonb, ?)`,
      [message, stack, pathValue, method, JSON.stringify({ userAgent: String(req.headers['user-agent'] || '').slice(0, 300) }), now]
    );
    const recent = await one(`SELECT COUNT(*)::int AS count FROM error_events WHERE created_at >= ?`, [hourCutoff(1)]);
    if (recent.count >= 25 && process.env.OPS_ALERT_EMAIL) {
      const dedupe = `ops-error-alert:${now.slice(0, 13)}`;
      if (await claimDedupe(dedupe)) {
        await queueAlert({ channel: 'email', toAddress: process.env.OPS_ALERT_EMAIL, subject: 'Vouch client errors are rising', body: `Vouch recorded ${recent.count} client errors in the last hour. Latest: ${message}${pathValue ? ` (${pathValue})` : ''}.\n\nReview them in the admin console under Reliability.`, kind: 'ops' });
        await processOutbox(2).catch(() => {});
      }
    }
    res.json({ ok: true });
  }));

  app.get('/api/health/full', asyncRoute(async (_req, res) => {
    try {
      const started = Date.now();
      await one(`SELECT 1 AS ok`);
      const providers = alertProviders();
      const outbox = await one(
        `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending, COUNT(*) FILTER (WHERE status = 'failed')::int AS failed FROM alert_outbox`
      );
      const migrations = await all(`SELECT version FROM schema_migrations ORDER BY version ASC`);
      res.json({
        ok: true, service: 'vouch', database: 'postgresql', latencyMs: Date.now() - started, time: nowIso(),
        alerts: { emailConfigured: providers.email.configured, smsConfigured: providers.sms.configured, mode: providers.mode, outbox },
        vaultKeyConfigured: hasProductionVaultKey(),
        migrations: migrations.map((row) => row.version),
      });
    } catch {
      res.status(503).json({ ok: false, service: 'vouch', database: 'unavailable', time: nowIso() });
    }
  }));
}
