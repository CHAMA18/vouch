import crypto from 'node:crypto';
import { one, all, run, insert, withTx, notify, addEvent } from '../db.js';
import { HttpError } from '../errors.js';
import { ALLOWED_MIME, encryptBuffer, decryptBuffer, scanBuffer } from '../vault.js';
import { appBaseUrl } from '../alerts.js';
import { alertUserExt, enforceRateLimit } from '../services/core.js';
import { logClosingAudit } from '../services/deals.js';
import { isCurrencyEnabled, enabledCurrencies, activeMarkets } from '../currency.js';
import path from 'node:path';

const nowIso = () => new Date().toISOString();
const MEMBER_ROLES = ['owner', 'manager', 'analyst', 'viewer'];
const ROLE_AUDIENCE = { borrower: 'borrowers', lender: 'lenders', admin: 'admins' };

// ---------------------------------------------------------------------------
// Shared helpers (also imported by index.js middleware / market handlers)
// ---------------------------------------------------------------------------

export async function getLenderMemberRole(userId, institutionId) {
  if (!userId || !institutionId) return 'owner';
  const row = await one(`SELECT member_role FROM institution_members WHERE user_id = ? AND institution_id = ?`, [userId, institutionId]);
  return row?.member_role || 'owner';
}

export async function isLenderViewer(userId, institutionId) {
  return (await getLenderMemberRole(userId, institutionId)) === 'viewer';
}

export function memberCanWrite(role) {
  return role !== 'viewer';
}

export function memberCanManage(role) {
  return role === 'owner' || role === 'manager';
}

async function loadLenderRules(institutionId) {
  const row = await one(`SELECT * FROM lender_rules WHERE institution_id = ?`, [institutionId]);
  if (!row || !row.enabled) return null;
  const excluded = Array.isArray(row.excluded_categories) ? row.excluded_categories : [];
  return {
    minAmountCents: row.min_amount_cents !== null ? Number(row.min_amount_cents) : null,
    maxAmountCents: row.max_amount_cents !== null ? Number(row.max_amount_cents) : null,
    minTermMonths: row.min_term_months !== null ? Number(row.min_term_months) : null,
    maxTermMonths: row.max_term_months !== null ? Number(row.max_term_months) : null,
    excludedCategories: excluded.map(String),
  };
}

// Marks market items with fitsRules / ruleReason for one lender according to its saved rules.
export async function annotateMarketWithRules(items, institutionId) {
  const rules = await loadLenderRules(institutionId);
  if (!rules) return items.map((item) => ({ ...item, fitsRules: true, ruleReason: '' }));
  return items.map((item) => {
    const reasons = [];
    if (rules.minAmountCents !== null && item.amountCents < rules.minAmountCents) reasons.push('below your minimum amount');
    if (rules.maxAmountCents !== null && item.amountCents > rules.maxAmountCents) reasons.push('above your maximum amount');
    if (rules.minTermMonths !== null && item.termMonths < rules.minTermMonths) reasons.push('shorter than your minimum term');
    if (rules.maxTermMonths !== null && item.termMonths > rules.maxTermMonths) reasons.push('longer than your maximum term');
    if (rules.excludedCategories.includes(item.purposeCategory)) reasons.push('in an excluded category');
    return { ...item, fitsRules: reasons.length === 0, ruleReason: reasons.length ? `Outside your lending rules: ${reasons.join(', ')}.` : '' };
  });
}

// Closing reminders: nudge the party whose step is pending when a closing has been idle for a day.
export async function runClosingReminders() {
  const now = Date.now();
  const cutoff = new Date(now - 24 * 3600000).toISOString();
  const closings = await all(
    `SELECT dc.*, lr.ref AS req_ref, lr.borrower_id AS borrower_id, o.term_months, o.amount_cents
     FROM deal_closings dc JOIN loan_requests lr ON lr.id = dc.request_id JOIN offers o ON o.id = dc.offer_id
     WHERE dc.completed_at IS NULL AND dc.updated_at < ?`,
    [cutoff]
  ).catch(() => []);
  let sent = 0;
  for (const c of closings) {
    const step = !c.borrower_signed_at ? 'borrower_signature'
      : !c.lender_signed_at ? 'lender_signature'
        : !c.funding_proof_document_id ? 'funding_proof'
          : !c.schedule_acknowledged_at ? 'schedule_acknowledgement' : null;
    if (!step) continue;
    const day = new Date().toISOString().slice(0, 10);
    const key = `closing-reminder:${step}:${c.id}:${day}`;
    const exists = await one(`SELECT key FROM alert_dedupe WHERE key = ?`, [key]);
    if (exists) continue;
    await run(`INSERT INTO alert_dedupe (key, created_at) VALUES (?, ?) ON CONFLICT (key) DO NOTHING`, [key, nowIso()]);
    const toBorrower = step === 'borrower_signature' || step === 'schedule_acknowledgement';
    const title = 'A closing step is still waiting';
    const body = step === 'borrower_signature'
      ? `Request ${c.req_ref}: sign the closing record to move the deal forward.`
      : step === 'lender_signature'
        ? `Request ${c.req_ref}: sign the closing record so the borrower can finish closing.`
        : step === 'funding_proof'
          ? `Request ${c.req_ref}: upload proof of funding to complete your closing steps.`
          : `Request ${c.req_ref}: acknowledge the repayment schedule to complete closing.`;
    try {
      if (toBorrower) {
        await alertUserExt(c.borrower_id, {
          type: 'closing', title, body, link: `/app/requests/${c.request_id}`,
          email: true, sms: false, dedupeKey: key, emailBody: `${body}\n\nOpen Vouch: ${appBaseUrl()}/app/requests/${c.request_id}`,
        });
      } else if (c.lender_user_id) {
        await alertUserExt(c.lender_user_id, {
          type: 'closing', title, body, link: `/lender/requests/${c.request_id}`,
          email: true, sms: false, dedupeKey: key, emailBody: `${body}\n\nOpen Vouch: ${appBaseUrl()}/lender/requests/${c.request_id}`,
        });
      }
      sent += 1;
    } catch { /* reminders must not block the scheduler */ }
  }
  return sent;
}

export async function ensureReferralCode(userId) {
  const user = await one(`SELECT id, referral_code FROM users WHERE id = ?`, [userId]);
  if (!user) return null;
  if (user.referral_code) return user.referral_code;
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 6; attempt += 1) {
    let code = '';
    for (let i = 0; i < 7; i += 1) code += alphabet[crypto.randomInt(alphabet.length)];
    const taken = await one(`SELECT id FROM users WHERE referral_code = ?`, [code]);
    if (taken) continue;
    const updated = await run(`UPDATE users SET referral_code = ? WHERE id = ? AND referral_code IS NULL`, [code, userId]);
    if (updated.rowCount) return code;
    const again = await one(`SELECT referral_code FROM users WHERE id = ?`, [userId]);
    if (again?.referral_code) return again.referral_code;
  }
  return null;
}

export async function applyReferral(userId, rawCode) {
  const code = String(rawCode || '').trim().toUpperCase().slice(0, 16);
  if (!code) return false;
  const referrer = await one(`SELECT id FROM users WHERE referral_code = ? AND deleted_at IS NULL`, [code]);
  if (!referrer || Number(referrer.id) === Number(userId)) return false;
  await run(`UPDATE users SET referred_by = ?, referred_at = ? WHERE id = ? AND referred_by IS NULL`, [referrer.id, nowIso(), userId]);
  return true;
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function safeFilename(name) {
  return path.basename(String(name || 'closing-document')).replace(/[\u0000-\u001f]/g, '').replace(/["\\]/g, '_').slice(0, 160) || 'closing-document';
}

export function registerFeaturesRoutes(app, deps) {
  const { asyncRoute, auth, requireRole, requirePermission, requireInstitution, getInstitution, cleanText, upload } = deps;

  async function lenderCtx(req, { manage = false } = {}) {
    const institutionId = requireInstitution(req);
    const role = await getLenderMemberRole(req.user.id, institutionId);
    if (manage && !memberCanManage(role)) throw new HttpError(403, 'Only the institution owner or a manager can do this.');
    if (!manage && !memberCanWrite(role)) throw new HttpError(403, 'Your team role is read-only. Ask an owner or manager to change it.');
    return { institutionId, role };
  }

  // -------------------------------------------------------------------------
  // Borrower request templates
  // -------------------------------------------------------------------------

  function templatePayload(row) {
    return {
      id: row.id, name: row.name, title: row.title, purposeCategory: row.purpose_category, note: row.note,
      amountCents: row.amount_cents, termMonths: row.term_months, currencyCode: row.currency_code, createdAt: row.created_at,
    };
  }

  app.get('/api/borrower/request-templates', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    const rows = await all(`SELECT * FROM request_templates WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 30`, [req.user.id]);
    res.json({ templates: rows.map(templatePayload) });
  }));

  app.post('/api/borrower/request-templates', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    const name = cleanText(req.body?.name, 60, 'Template name', { required: true });
    const title = cleanText(req.body?.title, 100, 'Request title');
    const purposeCategory = cleanText(req.body?.purposeCategory, 60, 'Purpose');
    const note = cleanText(req.body?.note, 500, 'Note');
    const amountCents = Number(req.body?.amountCents ?? 0);
    const termMonths = Number(req.body?.termMonths ?? 12);
    if (!Number.isInteger(amountCents) || amountCents < 0 || amountCents > 1e12) throw new HttpError(400, 'Enter a valid amount.');
    if (!Number.isInteger(termMonths) || termMonths < 1 || termMonths > 120) throw new HttpError(400, 'Enter a valid term.');
    const currencyCode = String(req.body?.currencyCode || 'ZMW').toUpperCase();
    if (!isCurrencyEnabled(currencyCode)) throw new HttpError(400, 'That currency is not enabled.');
    const existing = await one(`SELECT COUNT(*)::int AS count FROM request_templates WHERE user_id = ?`, [req.user.id]);
    if (existing.count >= 20) throw new HttpError(400, 'You can keep up to 20 request templates. Delete one first.');
    const id = await insert(
      `INSERT INTO request_templates (user_id, name, title, purpose_category, note, amount_cents, term_months, currency_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, name, title, purposeCategory, note, amountCents, termMonths, currencyCode, nowIso()]
    );
    res.status(201).json({ template: templatePayload(await one(`SELECT * FROM request_templates WHERE id = ?`, [id])) });
  }));

  app.delete('/api/borrower/request-templates/:id', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    const removed = await run(`DELETE FROM request_templates WHERE id = ? AND user_id = ?`, [Number(req.params.id), req.user.id]);
    if (!removed.rowCount) throw new HttpError(404, 'Template not found.');
    res.json({ ok: true });
  }));

  // -------------------------------------------------------------------------
  // Lender saved offer templates
  // -------------------------------------------------------------------------

  function offerTemplatePayload(row) {
    return {
      id: row.id, name: row.name, amountCents: row.amount_cents, rateBps: row.rate_bps, termMonths: row.term_months,
      feeBps: row.fee_bps, note: row.note, validHours: row.valid_hours, createdAt: row.created_at,
    };
  }

  app.get('/api/lender/offer-templates', auth, requireRole('lender'), asyncRoute(async (req, res) => {
    const institutionId = requireInstitution(req);
    const rows = await all(`SELECT * FROM lender_offer_templates WHERE institution_id = ? ORDER BY created_at DESC, id DESC LIMIT 40`, [institutionId]);
    res.json({ templates: rows.map(offerTemplatePayload) });
  }));

  app.post('/api/lender/offer-templates', auth, requireRole('lender'), requirePermission('offer.submit'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req);
    const name = cleanText(req.body?.name, 60, 'Template name', { required: true });
    const rateBps = Number(req.body?.rateBps);
    const termMonths = Number(req.body?.termMonths);
    const feeBps = Number(req.body?.feeBps ?? 0);
    const validHours = Number(req.body?.validHours ?? 24);
    let amountCents = null;
    if (req.body?.amountCents !== undefined && req.body?.amountCents !== null && req.body?.amountCents !== '') {
      amountCents = Number(req.body.amountCents);
      if (!Number.isInteger(amountCents) || amountCents < 1) throw new HttpError(400, 'Enter a valid default amount, or leave it blank.');
    }
    if (!Number.isInteger(rateBps) || rateBps < 300 || rateBps > 3500) throw new HttpError(400, 'Interest rate must be between 3% and 35%.');
    if (!Number.isInteger(termMonths) || termMonths < 6 || termMonths > 84) throw new HttpError(400, 'Term must be between 6 and 84 months.');
    if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 600) throw new HttpError(400, 'Origination fee must be between 0% and 6%.');
    if (!Number.isInteger(validHours) || validHours < 6 || validHours > 168) throw new HttpError(400, 'Offer validity must be between 6 and 168 hours.');
    const note = cleanText(req.body?.note, 500, 'Note');
    const count = await one(`SELECT COUNT(*)::int AS count FROM lender_offer_templates WHERE institution_id = ?`, [institutionId]);
    if (count.count >= 30) throw new HttpError(400, 'You can keep up to 30 offer templates. Delete one first.');
    const id = await insert(
      `INSERT INTO lender_offer_templates (institution_id, created_by, name, amount_cents, rate_bps, term_months, fee_bps, note, valid_hours, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [institutionId, req.user.id, name, amountCents, rateBps, termMonths, feeBps, note, validHours, nowIso()]
    );
    res.status(201).json({ template: offerTemplatePayload(await one(`SELECT * FROM lender_offer_templates WHERE id = ?`, [id])) });
  }));

  app.delete('/api/lender/offer-templates/:id', auth, requireRole('lender'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req);
    const removed = await run(`DELETE FROM lender_offer_templates WHERE id = ? AND institution_id = ?`, [Number(req.params.id), institutionId]);
    if (!removed.rowCount) throw new HttpError(404, 'Template not found.');
    res.json({ ok: true });
  }));

  // -------------------------------------------------------------------------
  // Lender private deal notes
  // -------------------------------------------------------------------------

  function notePayload(row) {
    return { id: row.id, requestId: row.request_id, authorName: row.author_name, body: row.body, createdAt: row.created_at, updatedAt: row.updated_at };
  }

  app.get('/api/lender/requests/:id/notes', auth, requireRole('lender'), requirePermission('market.view'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req);
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT id FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    const rows = await all(`SELECT * FROM lender_deal_notes WHERE institution_id = ? AND request_id = ? ORDER BY created_at DESC, id DESC`, [institutionId, requestId]);
    res.json({ notes: rows.map(notePayload) });
  }));

  app.post('/api/lender/requests/:id/notes', auth, requireRole('lender'), requirePermission('market.view'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req);
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT id FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    const body = cleanText(req.body?.body, 2000, 'Note', { required: true });
    if (body.length < 2) throw new HttpError(400, 'Write a longer note.');
    const count = await one(`SELECT COUNT(*)::int AS count FROM lender_deal_notes WHERE institution_id = ? AND request_id = ?`, [institutionId, requestId]);
    if (count.count >= 100) throw new HttpError(400, 'This deal has reached the limit of 100 notes.');
    const now = nowIso();
    const id = await insert(
      `INSERT INTO lender_deal_notes (institution_id, request_id, author_user_id, author_name, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [institutionId, requestId, req.user.id, req.user.name, body, now, now]
    );
    res.status(201).json({ note: notePayload(await one(`SELECT * FROM lender_deal_notes WHERE id = ?`, [id])) });
  }));

  app.patch('/api/lender/requests/:id/notes/:noteId', auth, requireRole('lender'), requirePermission('market.view'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req);
    const body = cleanText(req.body?.body, 2000, 'Note', { required: true });
    if (body.length < 2) throw new HttpError(400, 'Write a longer note.');
    const updated = await run(
      `UPDATE lender_deal_notes SET body = ?, updated_at = ? WHERE id = ? AND request_id = ? AND institution_id = ?`,
      [body, nowIso(), Number(req.params.noteId), Number(req.params.id), institutionId]
    );
    if (!updated.rowCount) throw new HttpError(404, 'Note not found.');
    res.json({ note: notePayload(await one(`SELECT * FROM lender_deal_notes WHERE id = ?`, [Number(req.params.noteId)])) });
  }));

  app.delete('/api/lender/requests/:id/notes/:noteId', auth, requireRole('lender'), requirePermission('market.view'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req);
    const removed = await run(`DELETE FROM lender_deal_notes WHERE id = ? AND request_id = ? AND institution_id = ?`, [Number(req.params.noteId), Number(req.params.id), institutionId]);
    if (!removed.rowCount) throw new HttpError(404, 'Note not found.');
    res.json({ ok: true });
  }));

  // -------------------------------------------------------------------------
  // Lender auto-decline rules (market filters)
  // -------------------------------------------------------------------------

  app.get('/api/lender/rules', auth, requireRole('lender'), asyncRoute(async (req, res) => {
    const institutionId = requireInstitution(req);
    const row = await one(`SELECT * FROM lender_rules WHERE institution_id = ?`, [institutionId]);
    res.json({
      rules: {
        enabled: row ? Boolean(row.enabled) : false,
        minAmountCents: row?.min_amount_cents !== null && row?.min_amount_cents !== undefined ? Number(row.min_amount_cents) : null,
        maxAmountCents: row?.max_amount_cents !== null && row?.max_amount_cents !== undefined ? Number(row.max_amount_cents) : null,
        minTermMonths: row?.min_term_months ?? null,
        maxTermMonths: row?.max_term_months ?? null,
        excludedCategories: Array.isArray(row?.excluded_categories) ? row.excluded_categories : [],
        updatedAt: row?.updated_at || null,
      },
    });
  }));

  app.put('/api/lender/rules', auth, requireRole('lender'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req, { manage: true });
    const toOptionalInt = (value, label, min, max) => {
      if (value === undefined || value === null || value === '') return null;
      const n = Number(value);
      if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${label} is not valid.`);
      return n;
    };
    const minAmountCents = toOptionalInt(req.body?.minAmountCents, 'Minimum amount', 1, 1e12);
    const maxAmountCents = toOptionalInt(req.body?.maxAmountCents, 'Maximum amount', 1, 1e12);
    const minTermMonths = toOptionalInt(req.body?.minTermMonths, 'Minimum term', 1, 120);
    const maxTermMonths = toOptionalInt(req.body?.maxTermMonths, 'Maximum term', 1, 120);
    if (minAmountCents !== null && maxAmountCents !== null && minAmountCents > maxAmountCents) throw new HttpError(400, 'Minimum amount cannot be higher than maximum amount.');
    if (minTermMonths !== null && maxTermMonths !== null && minTermMonths > maxTermMonths) throw new HttpError(400, 'Minimum term cannot be longer than maximum term.');
    const categories = Array.isArray(req.body?.excludedCategories) ? req.body.excludedCategories : [];
    const excludedCategories = [...new Set(categories.map((c) => cleanText(c, 60, 'Category')).filter(Boolean))].slice(0, 30);
    const enabled = req.body?.enabled !== false;
    const now = nowIso();
    await run(
      `INSERT INTO lender_rules (institution_id, enabled, min_amount_cents, max_amount_cents, min_term_months, max_term_months, excluded_categories, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?)
       ON CONFLICT (institution_id) DO UPDATE SET enabled = EXCLUDED.enabled, min_amount_cents = EXCLUDED.min_amount_cents,
         max_amount_cents = EXCLUDED.max_amount_cents, min_term_months = EXCLUDED.min_term_months, max_term_months = EXCLUDED.max_term_months,
         excluded_categories = EXCLUDED.excluded_categories, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
      [institutionId, enabled, minAmountCents, maxAmountCents, minTermMonths, maxTermMonths, JSON.stringify(excludedCategories), req.user.id, now]
    );
    res.json({ ok: true, rules: { enabled, minAmountCents, maxAmountCents, minTermMonths, maxTermMonths, excludedCategories, updatedAt: now } });
  }));

  // -------------------------------------------------------------------------
  // Lender team members and roles
  // -------------------------------------------------------------------------

  app.get('/api/lender/team', auth, requireRole('lender'), asyncRoute(async (req, res) => {
    const institutionId = requireInstitution(req);
    await run(
      `INSERT INTO institution_members (institution_id, user_id, member_role, created_at, updated_at)
       SELECT institution_id, id, 'owner', ?, ? FROM users WHERE role = 'lender' AND institution_id = ?
       ON CONFLICT (user_id) DO NOTHING`,
      [nowIso(), nowIso(), institutionId]
    );
    const rows = await all(
      `SELECT m.*, u.name, u.email, u.created_at AS user_created_at FROM institution_members m JOIN users u ON u.id = m.user_id
       WHERE m.institution_id = ? ORDER BY CASE m.member_role WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'analyst' THEN 2 ELSE 3 END, m.created_at ASC`,
      [institutionId]
    );
    const myRole = rows.find((row) => Number(row.user_id) === Number(req.user.id))?.member_role || 'owner';
    res.json({
      members: rows.map((row) => ({
        userId: row.user_id, name: row.name, email: row.email, role: row.member_role,
        isYou: Number(row.user_id) === Number(req.user.id), joinedAt: row.created_at,
      })),
      myRole,
      canManage: memberCanManage(myRole),
    });
  }));

  app.post('/api/lender/team', auth, requireRole('lender'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req, { manage: true });
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = String(req.body?.role || 'analyst');
    if (!MEMBER_ROLES.includes(role) || role === 'owner') throw new HttpError(400, 'Choose manager, analyst, or viewer.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
    const target = await one(`SELECT id, name, email, role, institution_id FROM users WHERE email = ? AND deleted_at IS NULL`, [email]);
    if (!target || target.role !== 'lender') throw new HttpError(404, 'No Vouch lender account uses that email. Ask your colleague to register a lender account first, then add them here.');
    if (target.institution_id && Number(target.institution_id) !== Number(institutionId)) throw new HttpError(409, 'That account already belongs to another institution.');
    const now = nowIso();
    await withTx(async () => {
      if (!target.institution_id) await run(`UPDATE users SET institution_id = ? WHERE id = ?`, [institutionId, target.id]);
      const existing = await one(`SELECT id FROM institution_members WHERE user_id = ?`, [target.id]);
      if (existing) {
        await run(`UPDATE institution_members SET institution_id = ?, member_role = ?, updated_at = ? WHERE user_id = ?`, [institutionId, role, now, target.id]);
      } else {
        await run(`INSERT INTO institution_members (institution_id, user_id, member_role, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`, [institutionId, target.id, role, now, now]);
      }
    });
    await notify(target.id, {
      type: 'team', title: 'You were added to a lender team',
      body: `${req.user.name} added you to their institution team as ${role}.`, link: '/lender', at: now,
    }).catch(() => {});
    res.status(201).json({ member: { userId: target.id, name: target.name, email: target.email, role }, myRole: (await getLenderMemberRole(req.user.id, institutionId)) });
  }));

  app.patch('/api/lender/team/:userId', auth, requireRole('lender'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req, { manage: true });
    const targetId = Number(req.params.userId);
    const role = String(req.body?.role || '');
    if (!MEMBER_ROLES.includes(role)) throw new HttpError(400, 'Choose a valid team role.');
    const target = await one(`SELECT * FROM institution_members WHERE user_id = ? AND institution_id = ?`, [targetId, institutionId]);
    if (!target) throw new HttpError(404, 'Team member not found.');
    if (target.member_role === 'owner' && role !== 'owner') {
      const owners = await one(`SELECT COUNT(*)::int AS count FROM institution_members WHERE institution_id = ? AND member_role = 'owner'`, [institutionId]);
      if (owners.count <= 1) throw new HttpError(409, 'Keep at least one owner for this institution.');
    }
    await run(`UPDATE institution_members SET member_role = ?, updated_at = ? WHERE user_id = ? AND institution_id = ?`, [role, nowIso(), targetId, institutionId]);
    res.json({ ok: true });
  }));

  app.delete('/api/lender/team/:userId', auth, requireRole('lender'), asyncRoute(async (req, res) => {
    const { institutionId } = await lenderCtx(req, { manage: true });
    const targetId = Number(req.params.userId);
    if (targetId === req.user.id) throw new HttpError(400, 'You cannot remove yourself from the team.');
    const target = await one(`SELECT * FROM institution_members WHERE user_id = ? AND institution_id = ?`, [targetId, institutionId]);
    if (!target) throw new HttpError(404, 'Team member not found.');
    if (target.member_role === 'owner') {
      const owners = await one(`SELECT COUNT(*)::int AS count FROM institution_members WHERE institution_id = ? AND member_role = 'owner'`, [institutionId]);
      if (owners.count <= 1) throw new HttpError(409, 'Keep at least one owner for this institution.');
    }
    await withTx(async () => {
      await run(`DELETE FROM institution_members WHERE user_id = ? AND institution_id = ?`, [targetId, institutionId]);
      await run(`UPDATE users SET institution_id = NULL WHERE id = ? AND institution_id = ?`, [targetId, institutionId]);
    });
    res.json({ ok: true });
  }));

  // -------------------------------------------------------------------------
  // Lender portfolio and proposal export
  // -------------------------------------------------------------------------

  app.get('/api/lender/portfolio', auth, requireRole('lender'), requirePermission('workspace.view'), asyncRoute(async (req, res) => {
    const institutionId = requireInstitution(req);
    const rows = await all(
      `SELECT dc.*, lr.ref AS req_ref, lr.title AS req_title, lr.currency_code AS req_currency,
         o.amount_cents, o.rate_bps, o.term_months, o.fee_bps, o.apr_bps, o.monthly_payment_cents, o.total_interest_cents,
         rs.first_due_date, rs.term_months AS schedule_term, bu.name AS borrower_name
       FROM deal_closings dc
       JOIN loan_requests lr ON lr.id = dc.request_id
       JOIN offers o ON o.id = dc.offer_id
       JOIN users bu ON bu.id = dc.borrower_id
       LEFT JOIN repayment_schedules rs ON rs.closing_id = dc.id
       WHERE dc.lender_id = ?
       ORDER BY dc.created_at DESC, dc.id DESC`,
      [institutionId]
    );
    const today = new Date().toISOString().slice(0, 10);
    const deals = [];
    for (const row of rows) {
      const next = await one(
        `SELECT i.number, i.due_date, i.payment_cents FROM repayment_installments i JOIN repayment_schedules s ON s.id = i.schedule_id
         WHERE s.closing_id = ? AND i.due_date >= ? ORDER BY i.number ASC LIMIT 1`,
        [row.id, today]
      );
      const installments = await one(`SELECT COUNT(*)::int AS count FROM repayment_installments i JOIN repayment_schedules s ON s.id = i.schedule_id WHERE s.closing_id = ?`, [row.id]);
      deals.push({
        id: row.id, requestId: row.request_id, requestRef: row.req_ref, requestTitle: row.req_title,
        borrowerName: row.borrower_name || 'Borrower',
        amountCents: row.amount_cents, rateBps: row.rate_bps, aprBps: row.apr_bps, termMonths: row.term_months,
        feeBps: row.fee_bps, monthlyPaymentCents: row.monthly_payment_cents, totalInterestCents: row.total_interest_cents,
        currencyCode: row.req_currency || 'ZMW', status: row.completed_at ? 'completed' : 'in_progress',
        acceptedAt: row.created_at, completedAt: row.completed_at || null, firstDueDate: row.first_due_date || null,
        installments: installments.count,
        nextDue: next ? { number: next.number, dueDate: next.due_date, paymentCents: next.payment_cents } : null,
      });
    }
    const active = deals.filter((d) => d.status === 'in_progress');
    const completed = deals.filter((d) => d.status === 'completed');
    const sum = (list, key) => list.reduce((total, item) => total + Number(item[key] || 0), 0);
    res.json({
      summary: {
        deals: deals.length,
        activeDeals: active.length,
        completedDeals: completed.length,
        fundedVolumeCents: sum(deals, 'amountCents'),
        expectedMonthlyCents: sum([...active, ...completed], 'monthlyPaymentCents'),
        expectedInterestCents: sum(deals, 'totalInterestCents'),
      },
      deals,
      note: 'Vouch does not move money. Repayment figures come from the agreed schedule and are for tracking only.',
    });
  }));

  app.get('/api/lender/proposals/export', auth, requireRole('lender'), requirePermission('proposal.view'), asyncRoute(async (req, res) => {
    const institutionId = requireInstitution(req);
    const rows = await all(
      `SELECT o.*, lr.ref AS req_ref, lr.title AS req_title, lr.status AS req_status
       FROM offers o JOIN loan_requests lr ON lr.id = o.request_id WHERE o.lender_id = ?
       ORDER BY o.created_at DESC, o.id DESC`,
      [institutionId]
    );
    const header = ['Proposal ID', 'Request Ref', 'Request Title', 'Request Status', 'Amount (minor units)', 'Currency', 'Rate %', 'APR %', 'Term (months)', 'Fee %', 'Monthly Payment (minor units)', 'Total Interest (minor units)', 'Total Cost (minor units)', 'Status', 'Valid Until', 'Created At'];
    const lines = [header.map(csvCell).join(',')];
    for (const row of rows) {
      lines.push([
        row.id, row.req_ref, row.req_title, row.req_status, row.amount_cents, row.currency_code || 'ZMW',
        (row.rate_bps / 100).toFixed(2), (row.apr_bps / 100).toFixed(2), row.term_months, (row.fee_bps / 100).toFixed(2),
        row.monthly_payment_cents, row.total_interest_cents, row.total_cost_cents, row.status, row.valid_until, row.created_at,
      ].map(csvCell).join(','));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="vouch-proposals.csv"');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(lines.join('\r\n'));
  }));

  // -------------------------------------------------------------------------
  // Closing extras: extra documents and borrower funds-received confirmation
  // -------------------------------------------------------------------------

  async function closingAccess(requestId, user) {
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    const closing = await one(`SELECT * FROM deal_closings WHERE request_id = ?`, [requestId]);
    if (!closing) throw new HttpError(404, 'Closing record not found.');
    const isBorrower = user.role === 'borrower' && reqRow.borrower_id === user.id;
    const isLenderWinner = user.role === 'lender' && Boolean(user.institutionId) && user.institutionId === closing.lender_id;
    const isAdmin = user.role === 'admin';
    if (!isBorrower && !isLenderWinner && !isAdmin) throw new HttpError(403, 'You do not have access to this closing record.');
    return { reqRow, closing, isBorrower, isLenderWinner, isAdmin };
  }

  app.post('/api/requests/:id/closing/documents', auth, upload.single('file'), asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const ctx = await closingAccess(requestId, req.user);
    if (ctx.isAdmin) throw new HttpError(403, 'Only the borrower and winning lender can add closing documents.');
    if (ctx.closing.completed_at) throw new HttpError(409, 'This closing is already complete.');
    if (!req.file) throw new HttpError(400, 'Choose a file to upload.');
    if (!ALLOWED_MIME[req.file.mimetype]) throw new HttpError(400, 'Upload a PDF, PNG, JPG, or WebP file.');
    const scan = await scanBuffer(req.file.buffer, req.file.mimetype);
    if (!scan.clean) throw new HttpError(422, `This file was blocked by the malware scan: ${scan.details?.reason || 'malicious content was found'}.`);
    const encrypted = encryptBuffer(req.file.buffer);
    const originalName = safeFilename(req.file.originalname);
    const title = cleanText(req.body?.title, 100, 'Document title') || originalName;
    const kind = ['closing_document', 'signed_agreement', 'receipt', 'other'].includes(String(req.body?.kind)) ? String(req.body.kind) : 'closing_document';
    const count = await one(`SELECT COUNT(*)::int AS count FROM closing_documents WHERE closing_id = ?`, [ctx.closing.id]);
    if (count.count >= 20) throw new HttpError(400, 'This closing has reached the limit of 20 documents.');
    const now = nowIso();
    const id = await insert(
      `INSERT INTO closing_documents (closing_id, uploaded_by, kind, title, original_name, mime_type, size_bytes, file_data, encryption_version, encryption_iv, encryption_tag, scan_status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'clean', ?)`,
      [ctx.closing.id, req.user.id, kind, title, originalName, req.file.mimetype, req.file.size, encrypted.ciphertext, encrypted.iv, encrypted.tag, now]
    );
    const roleLabel = ctx.isBorrower ? 'borrower' : 'lender';
    await logClosingAudit(ctx.closing.id, requestId, { id: req.user.id, role: roleLabel, name: req.user.name }, 'closing_document_uploaded', `${req.user.name} added a closing document: ${title}.`, { documentId: id, kind });
    await addEvent(requestId, ctx.isBorrower ? 'borrower' : 'lender', req.user.name, 'closing_document', `The ${roleLabel} added a closing document: ${title}.`, now);
    const otherId = ctx.isBorrower ? ctx.closing.lender_user_id : ctx.closing.borrower_id;
    if (otherId) {
      await notify(otherId, {
        type: 'closing', title: 'New closing document added',
        body: `${ctx.reqRow.ref}: ${req.user.name} added "${title}" to the closing file.`,
        link: ctx.isBorrower ? `/lender/requests/${requestId}` : `/app/requests/${requestId}`, at: now,
      }).catch(() => {});
    }
    res.status(201).json({ ok: true, document: { id, title, originalName, mimeType: req.file.mimetype, sizeBytes: req.file.size, kind, createdAt: now } });
  }));

  app.get('/api/requests/:id/closing/documents/:docId/file', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const ctx = await closingAccess(requestId, req.user);
    const doc = await one(`SELECT * FROM closing_documents WHERE id = ? AND closing_id = ?`, [Number(req.params.docId), ctx.closing.id]);
    if (!doc || !doc.file_data) throw new HttpError(404, 'Closing document not found.');
    const plain = decryptBuffer(doc.file_data, doc.encryption_iv, doc.encryption_tag, doc.encryption_version || 0);
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename(doc.original_name)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(plain);
  }));

  app.delete('/api/requests/:id/closing/documents/:docId', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const ctx = await closingAccess(requestId, req.user);
    if (ctx.isAdmin) throw new HttpError(403, 'Only the borrower and winning lender can remove closing documents.');
    const doc = await one(`SELECT * FROM closing_documents WHERE id = ? AND closing_id = ? AND uploaded_by = ?`, [Number(req.params.docId), ctx.closing.id, req.user.id]);
    if (!doc) throw new HttpError(404, 'Closing document not found.');
    if (ctx.closing.funding_proof_document_id === doc.id) throw new HttpError(400, 'Proof of funding cannot be removed here.');
    await run(`DELETE FROM closing_documents WHERE id = ?`, [doc.id]);
    res.json({ ok: true });
  }));

  app.post('/api/requests/:id/closing/funds-received', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const ctx = await closingAccess(requestId, req.user);
    if (!ctx.isBorrower) throw new HttpError(403, 'Only the borrower can confirm that funds arrived.');
    if (ctx.closing.funds_received_confirmed_at) return res.json({ ok: true, alreadyConfirmed: true });
    const note = cleanText(req.body?.note, 500, 'Note');
    const now = nowIso();
    await run(`UPDATE deal_closings SET funds_received_confirmed_at = ?, funds_received_note = ?, updated_at = ? WHERE id = ?`, [now, note, now, ctx.closing.id]);
    await logClosingAudit(ctx.closing.id, requestId, { id: req.user.id, role: 'borrower', name: req.user.name }, 'funds_received', `${req.user.name} confirmed the loan funds arrived.`, { note });
    await addEvent(requestId, 'borrower', req.user.name, 'funds_received', 'The borrower confirmed that the funds arrived.', now);
    if (ctx.closing.lender_user_id) {
      await notify(ctx.closing.lender_user_id, {
        type: 'closing', title: 'Borrower confirmed funds arrived',
        body: `${ctx.reqRow.ref}: the borrower confirmed that the funds arrived.${note ? ` Note: ${note}` : ''}`,
        link: `/lender/requests/${requestId}`, at: now,
      }).catch(() => {});
      await alertUserExt(ctx.closing.lender_user_id, {
        type: 'closing', title: 'Borrower confirmed funds arrived', body: `${ctx.reqRow.ref}: the borrower confirmed that the funds arrived.`,
        link: `/lender/requests/${requestId}`, email: true, dedupeKey: `funds-received:${ctx.closing.id}`,
      }).catch(() => {});
    }
    res.json({ ok: true, confirmedAt: now });
  }));

  // -------------------------------------------------------------------------
  // Account data export and referrals
  // -------------------------------------------------------------------------

  app.get('/api/account/export', auth, asyncRoute(async (req, res) => {
    if (!['borrower', 'lender'].includes(req.user.role)) throw new HttpError(403, 'Data export is available for borrower and lender accounts.');
    const user = await one(`SELECT id, name, email, role, phone, created_at, email_verified_at, two_factor_enabled, last_login_at FROM users WHERE id = ?`, [req.user.id]);
    const profile = await one(`SELECT location, occupation, employer, employment_type, monthly_income_cents, monthly_debts_cents, credit_band, onboarded FROM borrower_profiles WHERE user_id = ?`, [req.user.id]);
    const consents = await all(`SELECT consent_type, version, context, granted_at, withdrawn_at FROM user_consents WHERE user_id = ? ORDER BY id DESC`, [req.user.id]);
    const requests = req.user.role === 'borrower'
      ? await all(
        `SELECT lr.id, lr.ref, lr.title, lr.purpose_category, lr.note, lr.amount_cents, lr.term_months, lr.currency_code, lr.status, lr.published_at, lr.accepted_at, lr.closing_status, lr.closing_completed_at,
           (SELECT COUNT(*)::int FROM offers o WHERE o.request_id = lr.id) AS offers_count,
           (SELECT COUNT(*)::int FROM request_documents rd WHERE rd.request_id = lr.id) AS documents_count
         FROM loan_requests lr WHERE lr.borrower_id = ? ORDER BY lr.created_at DESC`, [req.user.id])
      : await all(
        `SELECT o.id, o.request_id, lr.ref AS request_ref, o.amount_cents, o.rate_bps, o.apr_bps, o.term_months, o.fee_bps, o.status, o.created_at, o.updated_at
         FROM offers o JOIN loan_requests lr ON lr.id = o.request_id WHERE o.lender_user_id = ? ORDER BY o.created_at DESC`, [req.user.id]);
    const documents = req.user.role === 'borrower'
      ? await all(`SELECT id, kind, title, original_name, mime_type, size_bytes, scan_status, created_at, deleted_at FROM documents WHERE user_id = ? ORDER BY created_at DESC`, [req.user.id])
      : await all(`SELECT id, kind, title, original_name, mime_type, size_bytes, scan_status, created_at FROM institution_documents WHERE uploaded_by = ? ORDER BY created_at DESC`, [req.user.id]);
    const payouts = await all(`SELECT type, provider, account_name, account_number_last4, account_number_mask, currency_code, is_default, created_at FROM payout_destinations WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC`, [req.user.id]);
    const disputes = await all(`SELECT ref, category, subject, status, created_at, resolved_at FROM disputes WHERE opened_by = ? ORDER BY created_at DESC`, [req.user.id]);
    const notifications = await all(`SELECT type, title, body, created_at, read_at FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`, [req.user.id]);
    const closings = req.user.role === 'borrower'
      ? await all(`SELECT dc.request_id, lr.ref AS request_ref, dc.status, dc.borrower_signed_at, dc.lender_signed_at, dc.funding_confirmed_at, dc.schedule_acknowledged_at, dc.completed_at FROM deal_closings dc JOIN loan_requests lr ON lr.id = dc.request_id WHERE dc.borrower_id = ? ORDER BY dc.created_at DESC`, [req.user.id])
      : [];
    const payload = {
      exportedAt: nowIso(),
      notice: 'This export contains your Vouch account data. Chat messages and chat attachments are end-to-end encrypted and only exist on your devices.',
      account: {
        id: user.id, name: user.name, email: user.email, role: user.role, phone: user.phone || '',
        createdAt: user.created_at, emailVerified: Boolean(user.email_verified_at), twoFactorEnabled: Boolean(user.two_factor_enabled),
        lastLoginAt: user.last_login_at || null,
      },
      profile: profile ? {
        location: profile.location, occupation: profile.occupation, employer: profile.employer, employmentType: profile.employment_type,
        monthlyIncomeCents: profile.monthly_income_cents, monthlyDebtsCents: profile.monthly_debts_cents, creditBand: profile.credit_band, onboarded: Boolean(profile.onboarded),
      } : null,
      consents, requests, documents, payoutMethods: payouts, disputes, notifications, closings,
    };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="vouch-data-export-${req.user.id}.json"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(JSON.stringify(payload, null, 2));
  }));

  app.get('/api/account/referrals', auth, asyncRoute(async (req, res) => {
    if (!['borrower', 'lender'].includes(req.user.role)) throw new HttpError(403, 'Referrals are available for borrower and lender accounts.');
    const code = await ensureReferralCode(req.user.id);
    const invited = await all(
      `SELECT id, name, role, created_at FROM users WHERE referred_by = ? AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 20`,
      [req.user.id]
    );
    const counts = await one(`SELECT COUNT(*)::int AS total FROM users WHERE referred_by = ? AND deleted_at IS NULL`, [req.user.id]);
    res.json({
      code: code || '',
      link: code ? `${appBaseUrl()}/auth?mode=signup&ref=${code}` : '',
      invitedCount: counts.total,
      invited: invited.map((row) => ({ name: row.name.split(/\s+/)[0] || 'Vouch user', role: row.role, joinedAt: row.created_at })),
      badge: counts.total > 0 ? 'Connector' : (counts.total >= 5 ? 'Top Connector' : ''),
    });
  }));

  // -------------------------------------------------------------------------
  // Feature flags and announcement banners
  // -------------------------------------------------------------------------

  app.get('/api/flags', auth, asyncRoute(async (req, res) => {
    const rows = await all(`SELECT * FROM feature_flags ORDER BY key ASC`);
    const audience = ROLE_AUDIENCE[req.user.role] || 'all';
    const flags = {};
    for (const row of rows) {
      if (!row.enabled) continue;
      if (row.audience !== 'all' && row.audience !== audience) continue;
      flags[row.key] = true;
    }
    res.json({ flags });
  }));

  app.get('/api/announcements/active', auth, asyncRoute(async (req, res) => {
    const audience = ROLE_AUDIENCE[req.user.role] || 'all';
    const now = nowIso();
    const rows = await all(
      `SELECT * FROM announcements WHERE active = TRUE AND deactivated_at IS NULL AND (audience = 'all' OR audience = ?)
         AND (expires_at IS NULL OR expires_at > ?) ORDER BY created_at DESC, id DESC LIMIT 3`,
      [audience, now]
    );
    res.json({ announcements: rows.map((row) => ({ id: row.id, title: row.title, body: row.body, createdAt: row.created_at, expiresAt: row.expires_at || null })) });
  }));

  app.get('/api/admin/announcements', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
    const rows = await all(`SELECT * FROM announcements ORDER BY created_at DESC, id DESC LIMIT 50`);
    res.json({ announcements: rows.map((row) => ({ id: row.id, title: row.title, body: row.body, audience: row.audience, active: Boolean(row.active) && !row.deactivated_at && (!row.expires_at || new Date(row.expires_at).getTime() > Date.now()), createdBy: row.created_by_name, createdAt: row.created_at, expiresAt: row.expires_at || null })) });
  }));

  app.post('/api/admin/announcements/banner', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const audience = String(req.body?.audience ?? 'all');
    if (!['all', 'borrowers', 'lenders'].includes(audience)) throw new HttpError(400, 'Choose a valid audience.');
    const title = cleanText(req.body?.title, 90, 'Title', { required: true });
    const body = cleanText(req.body?.body, 500, 'Message', { required: true });
    const hours = Number(req.body?.expiresInHours ?? 24);
    if (!Number.isFinite(hours) || hours < 1 || hours > 24 * 60) throw new HttpError(400, 'Expiry must be between 1 hour and 60 days.');
    const now = nowIso();
    const expiresAt = new Date(Date.now() + hours * 3600000).toISOString();
    const id = await insert(
      `INSERT INTO announcements (title, body, audience, active, created_by, created_by_name, created_at, expires_at) VALUES (?, ?, ?, TRUE, ?, ?, ?, ?)`,
      [title, body, audience, req.user.id, req.user.name, now, expiresAt]
    );
    await deps.logAdminAction(req.user, 'announcement.banner_published', 'announcement', id, `Published banner "${title}" for ${audience}.`, { audience, expiresAt });
    res.status(201).json({ ok: true, id });
  }));

  app.delete('/api/admin/announcements/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const updated = await run(`UPDATE announcements SET active = FALSE, deactivated_at = ? WHERE id = ? AND deactivated_at IS NULL`, [nowIso(), id]);
    if (!updated.rowCount) throw new HttpError(404, 'Announcement not found or already off.');
    await deps.logAdminAction(req.user, 'announcement.banner_removed', 'announcement', id, 'Removed an announcement banner.');
    res.json({ ok: true });
  }));

  app.get('/api/admin/feature-flags', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
    const rows = await all(`SELECT * FROM feature_flags ORDER BY key ASC`);
    res.json({
      flags: rows.map((row) => ({ key: row.key, name: row.name, description: row.description, enabled: Boolean(row.enabled), audience: row.audience, updatedAt: row.updated_at })),
    });
  }));

  app.put('/api/admin/feature-flags/:key', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const key = String(req.params.key || '').trim().toLowerCase().slice(0, 60);
    const flag = await one(`SELECT * FROM feature_flags WHERE key = ?`, [key]);
    if (!flag) throw new HttpError(404, 'Feature flag not found.');
    const enabled = req.body?.enabled === undefined ? Boolean(flag.enabled) : req.body.enabled === true;
    const audience = req.body?.audience === undefined ? flag.audience : String(req.body.audience);
    if (!['all', 'borrowers', 'lenders', 'admins'].includes(audience)) throw new HttpError(400, 'Choose a valid audience.');
    await run(`UPDATE feature_flags SET enabled = ?, audience = ?, updated_by = ?, updated_at = ? WHERE key = ?`, [enabled, audience, req.user.id, nowIso(), key]);
    await deps.logAdminAction(req.user, 'feature_flag.updated', 'feature_flag', key, `Feature flag ${key} set to ${enabled ? 'on' : 'off'} for ${audience}.`, { enabled, audience });
    res.json({ ok: true, flag: { key, name: flag.name, description: flag.description, enabled, audience } });
  }));

  // -------------------------------------------------------------------------
  // Admin operations: alerts retry, lender health, audit filters live in index.js
  // -------------------------------------------------------------------------

  app.get('/api/admin/ops', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
    const dbStart = Date.now();
    await one('SELECT 1 AS ok');
    const latencyMs = Date.now() - dbStart;
    const alertCounts = await one(
      `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending, COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
         COUNT(*) FILTER (WHERE status = 'sent')::int AS sent, COUNT(*) FILTER (WHERE status = 'skipped')::int AS skipped,
         COUNT(*) FILTER (WHERE status = 'logged')::int AS logged FROM alert_outbox`
    );
    const failedAlerts = await all(`SELECT * FROM alert_outbox WHERE status = 'failed' ORDER BY created_at DESC, id DESC LIMIT 10`);
    const disputes = await one(`SELECT COUNT(*) FILTER (WHERE status NOT IN ('resolved','closed'))::int AS open, COUNT(*) FILTER (WHERE status NOT IN ('resolved','closed') AND priority = 'high')::int AS high FROM disputes`);
    const privacy = await one(`SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending FROM data_deletion_requests`);
    const identity = await one(`SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending FROM borrower_identity_checks`);
    const errors = await one(`SELECT COUNT(*)::int AS count FROM error_events WHERE created_at > ?`, [new Date(Date.now() - 24 * 3600000).toISOString()]);
    const backup = await one(`SELECT * FROM backup_runs ORDER BY created_at DESC, id DESC LIMIT 1`);
    const migrations = await one(`SELECT COUNT(*)::int AS count, MAX(applied_at) AS latest FROM schema_migrations`);
    res.json({
      generatedAt: nowIso(),
      health: { ok: true, databaseLatencyMs: latencyMs, migrationsApplied: migrations?.count || 0, latestMigrationAt: migrations?.latest || null },
      alerts: {
        outbox: alertCounts || { pending: 0, failed: 0, sent: 0, skipped: 0, logged: 0 },
        failed: failedAlerts.map((row) => ({
          id: row.id, channel: row.channel, toAddress: row.to_address, subject: row.subject, kind: row.kind,
          error: row.error, attempts: row.attempts, createdAt: row.created_at,
        })),
      },
      disputes: disputes || { open: 0, high: 0 },
      pendingPrivacy: privacy?.pending || 0,
      pendingIdentity: identity?.pending || 0,
      clientErrors24h: errors?.count || 0,
      backup: backup ? { id: backup.id, status: backup.status, detail: backup.detail, createdAt: backup.created_at } : null,
    });
  }));

  app.get('/api/admin/alerts', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const status = String(req.query.status || '').trim();
    const allowed = ['pending', 'failed', 'sent', 'skipped', 'logged'];
    const params = [];
    let where = '';
    if (allowed.includes(status)) { where = 'WHERE status = ?'; params.push(status); }
    const rows = await all(`SELECT id, channel, to_address, subject, body, kind, status, error, attempts, created_at, sent_at FROM alert_outbox ${where} ORDER BY created_at DESC, id DESC LIMIT 50`, params);
    res.json({
      alerts: rows.map((row) => ({
        id: row.id, channel: row.channel, toAddress: row.to_address, subject: row.subject, body: row.body, kind: row.kind,
        status: row.status, error: row.error, attempts: row.attempts, createdAt: row.created_at, sentAt: row.sent_at || null,
      })),
    });
  }));

  app.post('/api/admin/alerts/:id/retry', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const alert = await one(`SELECT * FROM alert_outbox WHERE id = ?`, [id]);
    if (!alert) throw new HttpError(404, 'Alert not found.');
    if (alert.status === 'sent') throw new HttpError(409, 'This alert was already delivered.');
    await run(`UPDATE alert_outbox SET status = 'pending', error = '', provider = '', provider_message_id = '', sent_at = NULL WHERE id = ?`, [id]);
    const { processOutbox } = await import('../alerts.js');
    const processed = await processOutbox(5).catch(() => null);
    const updated = await one(`SELECT id, status, error, attempts, sent_at FROM alert_outbox WHERE id = ?`, [id]);
    await deps.logAdminAction(req.user, 'alert.retried', 'alert', id, `Retried ${alert.channel} alert ${id} (${alert.kind}).`, { previousStatus: alert.status, status: updated?.status || 'pending', processed });
    res.json({ ok: true, alert: updated ? { id: updated.id, status: updated.status, error: updated.error, attempts: updated.attempts, sentAt: updated.sent_at || null } : null });
  }));

  app.get('/api/admin/lenders/health', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
    const institutions = await all(`SELECT id, name, verified, suspended_at, created_at FROM institutions ORDER BY name ASC`);
    const offers = await all(`SELECT lender_id, status, created_at, updated_at, request_id FROM offers`);
    const requests = await all(`SELECT id, published_at, first_look_lender_id, first_look_claimed_at, accepted_offer_id, closing_completed_at FROM loan_requests`);
    const closings = await all(`SELECT lender_id, created_at, completed_at FROM deal_closings`);
    const requestMap = new Map(requests.map((r) => [r.id, r]));
    const health = institutions.map((inst) => {
      const own = offers.filter((o) => Number(o.lender_id) === Number(inst.id));
      const won = own.filter((o) => o.status === 'accepted');
      const declined = own.filter((o) => o.status === 'declined' || o.status === 'withdrawn');
      const lost = own.filter((o) => o.status === 'declined').length;
      const responseHours = [];
      for (const o of own) {
        const request = requestMap.get(o.request_id);
        const start = request?.first_look_lender_id === inst.id && request?.first_look_claimed_at
          ? new Date(request.first_look_claimed_at).getTime()
          : new Date(request?.published_at || o.created_at).getTime();
        const delta = (new Date(o.created_at).getTime() - start) / 3600000;
        if (Number.isFinite(delta) && delta >= 0 && delta < 24 * 60) responseHours.push(delta);
      }
      const avgResponseHours = responseHours.length ? responseHours.reduce((a, b) => a + b, 0) / responseHours.length : null;
      const instClosings = closings.filter((c) => Number(c.lender_id) === Number(inst.id));
      const completed = instClosings.filter((c) => c.completed_at);
      const closeDays = completed.map((c) => (new Date(c.completed_at).getTime() - new Date(c.created_at).getTime()) / 86400000).filter((n) => Number.isFinite(n) && n >= 0);
      const avgCloseDays = closeDays.length ? closeDays.reduce((a, b) => a + b, 0) / closeDays.length : null;
      const winRateBps = own.length ? Math.round((won.length / own.length) * 10000) : 0;
      const declineRateBps = own.length ? Math.round((declined.length / own.length) * 10000) : 0;
      let score = 70;
      if (own.length) {
        score += Math.round((winRateBps / 10000) * 20);
        if (avgResponseHours !== null) score += avgResponseHours <= 2 ? 10 : avgResponseHours <= 12 ? 5 : 0;
        if (avgCloseDays !== null) score += avgCloseDays <= 3 ? 10 : avgCloseDays <= 7 ? 5 : 0;
        score -= Math.round((declineRateBps / 10000) * 10);
      }
      return {
        institutionId: inst.id, name: inst.name, verified: Boolean(inst.verified), suspended: Boolean(inst.suspended_at),
        proposals: own.length, won: won.length, lost, winRateBps, declineRateBps,
        avgResponseHours: avgResponseHours === null ? null : Math.round(avgResponseHours * 10) / 10,
        avgCloseDays: avgCloseDays === null ? null : Math.round(avgCloseDays * 10) / 10,
        closings: instClosings.length, completedClosings: completed.length,
        score: Math.max(0, Math.min(100, score)),
      };
    });
    res.json({ lenders: health });
  }));

  // -------------------------------------------------------------------------
  // Translation proxy (no storage). Requires TRANSLATE_URL (LibreTranslate-compatible).
  // -------------------------------------------------------------------------

  app.post('/api/translate', auth, asyncRoute(async (req, res) => {
    const url = String(process.env.TRANSLATE_URL || '').trim();
    if (!url) throw new HttpError(503, 'Translation is not set up on this server yet. Ask the Vouch operator to set TRANSLATE_URL.');
    await enforceRateLimit(req, `translate:${req.user.id}`, 40, 600, 'You are translating many messages. Wait a few minutes and try again.');
    const text = String(req.body?.text ?? '').trim();
    const target = String(req.body?.target ?? '').trim().toLowerCase();
    if (!text) throw new HttpError(400, 'There is no text to translate.');
    if (text.length > 4000) throw new HttpError(400, 'This message is too long to translate.');
    if (!/^[a-z]{2,3}(-[a-z]{2,4})?$/.test(target)) throw new HttpError(400, 'Choose a valid language.');
    const endpoint = /\/translate\/?$/.test(url) ? url : `${url.replace(/\/+$/, '')}/translate`;
    const payload = { q: text, source: 'auto', target, format: 'text' };
    if (process.env.TRANSLATE_API_KEY) payload.api_key = process.env.TRANSLATE_API_KEY;
    if (process.env.TRANSLATE_EMAIL) payload.email = process.env.TRANSLATE_EMAIL;
    let body;
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error(`Translation service returned ${response.status}.`);
      body = await response.json();
    } catch {
      throw new HttpError(502, 'The translation service could not be reached. Try again later.');
    }
    const translatedText = typeof body?.translatedText === 'string' ? body.translatedText : '';
    if (!translatedText) throw new HttpError(502, 'The translation service did not return a translation.');
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ translatedText: translatedText.slice(0, 6000), target });
  }));
}
