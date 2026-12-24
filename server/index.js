import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  initDb, pool, one, all, run, insert, withTx, DOC_META_COLUMNS,
  addEvent, notify, makeRef,
} from './db.js';
import { offerMath, dtiBps, monthlyHeadroomCents } from './finance.js';
import {
  hashPassword, verifyPassword, newToken, hashToken, initialsFromName, slugify,
  generateTotpSecret, verifyTotp, otpauthUrl, generateRecoveryCodes, normalizeRecoveryCode,
  clientIp, userAgent, normalizePhone, sha256Hex,
} from './security.js';
import {
  ALLOWED_MIME, encryptBuffer, decryptBuffer, encryptText, decryptText, scanBuffer,
  validateMagic, previewHtml,
} from './vault.js';
import { enabledCurrencies, getCurrency, isCurrencyEnabled, activeMarkets } from './currency.js';
import { LEGAL_VERSION, legalMeta, getLegalDoc } from './legal.js';
import { alertProviders, queueUserAlert, queueAndProcess, queueAlert, processOutbox, loginAlertText, appBaseUrl } from './alerts.js';
import { registerExtensionRoutes, maybeRunMaintenance, performAcceptance, enforceRateLimit } from './extensions.js';
import { annotateMarketWithRules, isLenderViewer, applyReferral } from './routes/features.js';
import { HttpError } from './errors.js';
import { roleForArea, can } from './rbac.js';
import { snapshotFromProfile, diffSnapshots, changePayload } from './profileChanges.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.join(__dirname, '..', 'dist');
const rawPort = Number(process.env.PORT);
const PORT = rawPort > 0 ? rawPort : Number(process.env.VOUCH_PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const SESSION_DAYS = 30;
const FIRST_LOOK_MS = 15 * 60 * 1000;
const PURPOSE_LIMIT = 40;
const CREDIT_BANDS = ['780–850', '740–779', '700–739', '660–699', '600–659', 'Below 600'];
const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Self-employed', 'Contract', 'Retired', 'Other'];
const DOC_KINDS = ['payslip', 'contract', 'deal', 'bank_statement', 'other'];
// Money is stored in minor units. The default currency and enabled markets live in server/currency.js.

const nowIso = () => new Date().toISOString();

// Express 4 does not forward rejected promises to the error middleware on its own.
function asyncRoute(handler) {
  return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function intInRange(value, min, max, label) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `${label} is not valid.`);
  }
  return n;
}

function cleanText(value, max, label, { required = false } = {}) {
  const text = String(value ?? '').trim();
  if (required && !text) throw new HttpError(400, `${label} is required.`);
  if (text.length > max) throw new HttpError(400, `${label} must be ${max} characters or fewer.`);
  return text;
}

function cleanEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
    throw new HttpError(400, 'Enter a valid email address.');
  }
  return email;
}

// ---------------------------------------------------------------------------
// Serialization
// ---------------------------------------------------------------------------

async function getInstitution(id) {
  if (!id) return null;
  return one(`SELECT * FROM institutions WHERE id = ?`, [id]);
}

function serializeInstitution(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    type: row.type,
    tagline: row.tagline,
    about: row.about,
    accent: row.accent,
    initials: row.initials,
    verified: Boolean(row.verified),
    suspended: Boolean(row.suspended_at),
    currencyCode: row.currency_code || 'ZMW',
  };
}

function profilePayload(row) {
  if (!row) return null;
  return {
    location: row.location,
    occupation: row.occupation,
    employer: row.employer,
    employmentType: row.employment_type,
    monthlyIncomeCents: row.monthly_income_cents,
    monthlyDebtsCents: row.monthly_debts_cents,
    creditBand: row.credit_band,
    onboarded: Boolean(row.onboarded),
    dtiBps: dtiBps(row.monthly_income_cents, row.monthly_debts_cents),
    monthlyHeadroomCents: monthlyHeadroomCents(row.monthly_income_cents, row.monthly_debts_cents),
  };
}

async function userPayload(userId) {
  const user = await one(
    `SELECT id, email, name, role, institution_id, created_at, phone, email_verified_at, two_factor_enabled, deleted_at FROM users WHERE id = ?`,
    [userId]
  );
  if (!user || user.deleted_at) throw new HttpError(401, 'Your session is no longer valid.');
  const result = {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      institutionId: user.institution_id || null,
      phone: user.phone || '',
      emailVerified: Boolean(user.email_verified_at),
      twoFactorEnabled: Boolean(user.two_factor_enabled),
    },
  };
  if (user.role === 'borrower') {
    const profile = await one(`SELECT * FROM borrower_profiles WHERE user_id = ?`, [user.id]);
    result.profile = profilePayload(profile);
  } else if (user.role === 'lender') {
    result.institution = serializeInstitution(await getInstitution(user.institution_id));
  }
  return result;
}

function serializeDoc(doc) {
  return {
    id: doc.id,
    kind: doc.kind,
    title: doc.title,
    originalName: doc.original_name,
    mimeType: doc.mime_type,
    sizeBytes: doc.size_bytes,
    createdAt: doc.created_at,
    scanStatus: doc.scan_status || 'clean',
    scannedAt: doc.scanned_at || doc.created_at || null,
    retentionUntil: doc.retention_until || null,
    deletionRequestedAt: doc.deletion_requested_at || null,
    deletedAt: doc.deleted_at || null,
    aiScan: doc.ai_scan || null,
  };
}

function listRequestDocs(requestId) {
  return all(
    `SELECT d.id, d.user_id, d.kind, d.title, d.original_name, d.stored_name, d.mime_type, d.size_bytes, d.created_at,
       d.scan_status, d.encryption_version, d.retention_until, d.deletion_requested_at, d.deleted_at, d.ai_scan
     FROM documents d
     JOIN request_documents rd ON rd.document_id = d.id
     WHERE rd.request_id = ?
     ORDER BY d.created_at ASC, d.id ASC`,
    [requestId]
  );
}

async function serializeOffer(row) {
  const institution = serializeInstitution(await getInstitution(row.lender_id));
  return {
    id: row.id,
    requestId: row.request_id,
    lender: institution,
    amountCents: row.amount_cents,
    rateBps: row.rate_bps,
    termMonths: row.term_months,
    feeBps: row.fee_bps,
    monthlyPaymentCents: row.monthly_payment_cents,
    aprBps: row.apr_bps,
    totalInterestCents: row.total_interest_cents,
    totalCostCents: row.total_cost_cents,
    note: row.note,
    status: row.status,
    currencyCode: row.currency_code || 'ZMW',
    validUntil: row.valid_until,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Time-based state + access rules
// ---------------------------------------------------------------------------

async function refreshStates() {
  const now = nowIso();
  const expired = await all(`SELECT * FROM loan_requests WHERE status = 'open' AND expires_at <= ?`, [now]);
  for (const req of expired) {
    await run(`UPDATE loan_requests SET status = 'expired', updated_at = ? WHERE id = ?`, [now, req.id]);
    await run(`UPDATE offers SET status = 'expired', updated_at = ? WHERE request_id = ? AND status = 'active'`, [now, req.id]);
    await addEvent(req.id, 'system', 'Vouch', 'expired', 'The request expired before an offer was accepted.', now);
    await notify(req.borrower_id, {
      type: 'expired',
      title: 'Your request expired',
      body: `Request ${req.ref} is no longer visible to lenders. You can publish a fresh request any time.`,
      link: `/app/requests/${req.id}`,
      at: now,
    });
  }
  await run(`UPDATE offers SET status = 'expired', updated_at = ? WHERE status = 'active' AND valid_until <= ?`, [now, now]);
}

async function firstLookInfo(reqRow, lenderId = null) {
  if (!reqRow.first_look_lender_id) {
    return {
      state: 'unclaimed',
      active: false,
      claimedByYou: false,
      claimedByName: null,
      lenderId: null,
      claimedAt: null,
      expiresAt: null,
    };
  }
  const lender = await getInstitution(reqRow.first_look_lender_id);
  const active = reqRow.status === 'open' && Boolean(reqRow.first_look_expires_at) && new Date(reqRow.first_look_expires_at).getTime() > Date.now();
  return {
    state: active ? 'active' : 'expired',
    active,
    claimedByYou: lenderId !== null && reqRow.first_look_lender_id === lenderId,
    claimedByName: lender?.name || 'A lender',
    lenderId: reqRow.first_look_lender_id,
    claimedAt: reqRow.first_look_claimed_at,
    expiresAt: reqRow.first_look_expires_at,
  };
}

async function canLenderAccessDocs(reqRow, lenderId) {
  if (reqRow.status === 'open') {
    const fl = await firstLookInfo(reqRow, lenderId);
    if (fl.state === 'unclaimed') return false;
    if (fl.state === 'active') return fl.claimedByYou;
    return true;
  }
  if (reqRow.status === 'funded') {
    const accepted = reqRow.accepted_offer_id
      ? await one(`SELECT lender_id FROM offers WHERE id = ?`, [reqRow.accepted_offer_id])
      : null;
    return Boolean(accepted && accepted.lender_id === lenderId);
  }
  return false;
}

async function docsReason(reqRow, lenderId) {
  if (reqRow.status === 'funded') {
    return (await canLenderAccessDocs(reqRow, lenderId))
      ? 'You won this deal. These documents stay available for closing.'
      : 'This request has been funded by another lender. Documents are now private.';
  }
  if (reqRow.status !== 'open') return 'This request is closed. Documents are no longer available.';
  const fl = await firstLookInfo(reqRow, lenderId);
  if (fl.state === 'unclaimed') return 'Claim the 15-minute first look to open every document.';
  if (fl.state === 'active' && !fl.claimedByYou) return `${fl.claimedByName} holds the first look. Documents open for everyone when the window ends.`;
  if (fl.state === 'active' && fl.claimedByYou) return 'Your private first-look window is active. These documents are open for your team only.';
  return 'Bidding is open. Every attached document is open to registered lenders.';
}

async function bidEligibility(reqRow, lenderId) {
  if (reqRow.status !== 'open') return { canBid: false, reason: 'This request is no longer open for proposals.' };
  const lenderInstitution = await getInstitution(lenderId);
  if (!lenderInstitution?.verified) return { canBid: false, reason: 'Your institution is awaiting verification by Vouch. You can bid once approved.' };
  const fl = await firstLookInfo(reqRow, lenderId);
  if (fl.state === 'unclaimed') return { canBid: false, reason: 'Claim the 15-minute first look to submit the first proposal.' };
  if (fl.state === 'active' && !fl.claimedByYou) {
    return { canBid: false, reason: `${fl.claimedByName} holds the first look. Bidding opens to every lender when the window ends.` };
  }
  return { canBid: true, reason: null };
}

async function claimEligibility(reqRow) {
  if (reqRow.status !== 'open') return { canClaim: false, reason: 'This request is no longer open.' };
  const fl = await firstLookInfo(reqRow);
  if (fl.state === 'unclaimed') return { canClaim: true, reason: null };
  if (fl.state === 'active') return { canClaim: false, reason: `${fl.claimedByName} is in the first-look window right now.` };
  return { canClaim: false, reason: 'The first-look window has ended. Bidding is open to every registered lender.' };
}

async function publicRequestPayload(reqRow) {
  const r = { ...reqRow };
  return {
    id: r.id,
    ref: r.ref,
    title: r.title,
    purposeCategory: r.purpose_category,
    note: r.note,
    amountCents: r.amount_cents,
    termMonths: r.term_months,
    currencyCode: r.currency_code || 'ZMW',
    status: r.status,
    firstLook: await firstLookInfo(r),
    publishedAt: r.published_at,
    expiresAt: r.expires_at,
    acceptedOfferId: r.accepted_offer_id,
    acceptedAt: r.accepted_at,
    closingStatus: r.closing_status || 'not_started',
    closingCompletedAt: r.closing_completed_at || null,
    createdAt: r.created_at,
  };
}

function applicantRow(borrowerId) {
  return one(
    `SELECT u.name, u.email, p.* FROM users u JOIN borrower_profiles p ON p.user_id = u.id WHERE u.id = ?`,
    [borrowerId]
  );
}

async function anonymizedApplicant(reqRow) {
  const b = await applicantRow(reqRow.borrower_id);
  return {
    alias: `Applicant #${reqRow.ref.slice(-4)}`,
    location: b.location,
    occupation: b.occupation,
    employer: b.employer,
    employmentType: b.employment_type,
    monthlyIncomeCents: b.monthly_income_cents,
    monthlyDebtsCents: b.monthly_debts_cents,
    dtiBps: dtiBps(b.monthly_income_cents, b.monthly_debts_cents),
    headroomCents: monthlyHeadroomCents(b.monthly_income_cents, b.monthly_debts_cents),
    creditBand: b.credit_band,
  };
}

function activeOfferForLender(requestId, lenderId) {
  return one(
    `SELECT * FROM offers WHERE request_id = ? AND lender_id = ? AND status = 'active' ORDER BY id DESC LIMIT 1`,
    [requestId, lenderId]
  );
}

async function buildMarketItem(reqRow, lenderId) {
  const docs = await listRequestDocs(reqRow.id);
  const claim = await claimEligibility(reqRow);
  const lenderInstitution = await getInstitution(lenderId);
  if (!lenderInstitution?.verified && claim.canClaim) {
    claim.canClaim = false;
    claim.reason = 'Your institution is awaiting verification by Vouch. You can claim requests once approved.';
  }
  const bid = await bidEligibility(reqRow, lenderId);
  const ownOffer = await activeOfferForLender(reqRow.id, lenderId);
  const payload = await publicRequestPayload(reqRow);
  return {
    ...payload,
    applicant: await anonymizedApplicant(reqRow),
    docsCount: docs.length,
    docsKinds: docs.map((d) => d.kind),
    docsUnlocked: await canLenderAccessDocs(reqRow, lenderId),
    canClaim: claim.canClaim,
    claimBlockReason: claim.reason,
    canBid: bid.canBid,
    bidBlockReason: bid.reason,
    hasActiveOffer: Boolean(ownOffer),
    ownOfferId: ownOffer?.id || null,
  };
}

// ---------------------------------------------------------------------------
// Auth helpers and middleware
// ---------------------------------------------------------------------------

async function startSession(res, userId, req = null, { alert = true } = {}) {
  const token = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  const ip = req ? clientIp(req) : '';
  const ua = req ? userAgent(req) : '';
  const now = nowIso();
  await run(
    `INSERT INTO sessions (token_hash, user_id, expires_at, created_at, user_agent, ip, last_seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [hashToken(token), userId, expires.toISOString(), now, ua, ip, now]
  );
  await run(`UPDATE users SET last_login_at = ? WHERE id = ?`, [now, userId]);
  await insert(
    `INSERT INTO login_events (user_id, email, role, ip, user_agent, status, created_at) VALUES (?, ?, ?, ?, ?, 'success', ?)`,
    [userId, (await one(`SELECT email FROM users WHERE id = ?`, [userId]))?.email || '', '', ip, ua, now]
  ).catch(() => {});
  res.cookie('vouch_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: SESSION_DAYS * 86400000,
    path: '/',
  });
  if (alert) {
    try {
      const account = await one(`SELECT id, name, email, role FROM users WHERE id = ?`, [userId]);
      if (account) {
        await queueAndProcess(account.id, {
          email: true,
          sms: false,
          subject: 'New sign-in to your Vouch account',
          body: loginAlertText({ name: account.name, ip, userAgent: ua, at: now }),
          kind: 'security',
          dedupeKey: `login-alert:${account.id}:${now}:${ip}`,
        });
      }
    } catch (error) {
      console.error('Login alert could not be queued:', error?.message || error);
    }
  }
}

async function createTwoFactorChallenge(userId, next) {
  const raw = newToken();
  const expires = new Date(Date.now() + 5 * 60000).toISOString();
  await insert(
    `INSERT INTO auth_tokens (user_id, token_hash, purpose, expires_at, metadata, created_at) VALUES (?, ?, '2fa_challenge', ?, ?::jsonb, ?)`,
    [userId, hashToken(raw), expires, JSON.stringify({ next }), nowIso()]
  );
  return raw;
}

async function alertUser(userId, { type = 'alert', title, body, link = '', email = true, sms = false, dedupeKey = null, emailBody = '' }) {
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

async function hasConsent(userId, consentType) {
  const row = await one(
    `SELECT id FROM user_consents WHERE user_id = ? AND consent_type = ? AND version = ? AND withdrawn_at IS NULL ORDER BY id DESC LIMIT 1`,
    [userId, consentType, LEGAL_VERSION]
  );
  return Boolean(row);
}

async function requireConsent(userId, consentType, message) {
  if (!(await hasConsent(userId, consentType))) {
    throw new HttpError(403, message || 'Accept the current disclosures in Vouch before you continue.');
  }
}

async function auth(req, _res, next) {
  try {
    const token = req.cookies?.vouch_session;
    if (!token) throw new HttpError(401, 'Please sign in to continue.');
    const session = await one(
      `SELECT s.id AS session_id, s.expires_at, s.revoked_at, u.id, u.email, u.name, u.role, u.institution_id, u.suspended_at,
         u.deleted_at, u.phone, u.email_verified_at, u.two_factor_enabled, i.suspended_at AS institution_suspended_at
       FROM sessions s JOIN users u ON u.id = s.user_id LEFT JOIN institutions i ON i.id = u.institution_id
       WHERE s.token_hash = ?`,
      [hashToken(token)]
    );
    if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) {
      throw new HttpError(401, 'Your session has expired. Please sign in again.');
    }
    if (session.deleted_at) throw new HttpError(401, 'This account has been closed.');
    if (session.suspended_at) throw new HttpError(401, 'This account has been suspended. Contact Vouch support.');
    if (session.role === 'lender' && session.institution_suspended_at) {
      throw new HttpError(401, 'Your institution is suspended. Contact Vouch support.');
    }
    await run(`UPDATE sessions SET last_seen_at = ? WHERE id = ?`, [nowIso(), session.session_id]).catch(() => {});
    req.user = {
      id: session.id,
      email: session.email,
      name: session.name,
      role: session.role,
      institutionId: session.institution_id,
      sessionId: session.session_id,
    };
    next();
  } catch (error) {
    next(error);
  }
}

function requireRole(role) {
  return (req, _res, next) => {
    if (req.user?.role !== role) throw new HttpError(403, 'You do not have access to this area.');
    next();
  };
}

// Fine-grained RBAC: the role must hold this permission on top of its area.
function requirePermission(permission) {
  return (req, _res, next) => {
    if (!can(req.user?.role, permission)) throw new HttpError(403, 'Your role does not include this permission.');
    next();
  };
}

function requireInstitution(req) {
  if (!req.user?.institutionId) throw new HttpError(403, 'Your account is not linked to a lending institution.');
  return req.user.institutionId;
}

// ---------------------------------------------------------------------------
// App setup
// ---------------------------------------------------------------------------

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));
app.use(cookieParser());

// Role areas: /api/admin for admins, /api/lender for lenders and /api/borrower
// for borrowers. This is a safety net in front of each route's own role guard.
app.use('/api', (req, res, next) => {
  const apiPath = String(req.originalUrl || req.url || '').split('?')[0];
  const requiredRole = roleForArea(apiPath);
  if (!requiredRole) return next();
  return auth(req, res, (error) => {
    if (error) return next(error);
    if (req.user?.role !== requiredRole) return next(new HttpError(403, 'You do not have access to this area.'));
    return next();
  });
});

app.use('/api', (req, _res, next) => {
  refreshStates().then(() => {
    maybeRunMaintenance();
    next();
  }, next);
});

// Numeric route parameters must be positive whole numbers. Invalid values such
// as /api/requests/undefined return 404 instead of reaching PostgreSQL as NaN.
for (const paramName of ['id', 'negotiationId', 'contactId']) {
  app.param(paramName, (_req, _res, next, value) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1) return next(new HttpError(404, 'Not found.'));
    return next();
  });
}

// ---------------------------------------------------------------------------
// Auth routes
// ---------------------------------------------------------------------------

app.get('/api/health', asyncRoute(async (_req, res) => {
  await one('SELECT 1 AS ok');
  res.json({ ok: true, service: 'vouch', database: 'postgresql', time: nowIso() });
}));

app.get('/api/auth/me', auth, asyncRoute(async (req, res) => {
  res.json(await userPayload(req.user.id));
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = cleanEmail(req.body?.email);
  const password = String(req.body?.password ?? '');
  if (!password) throw new HttpError(400, 'Enter your password.');
  const ip = clientIp(req);
  const ua = userAgent(req);
  await enforceRateLimit(req, `login:ip:${ip}`, 60, 900, 'Too many sign-in attempts. Wait a few minutes and try again.');
  await enforceRateLimit(req, `login:${email}`, 10, 900, 'Too many sign-in attempts for this email. Wait 15 minutes and try again.');
  const user = await one(`SELECT * FROM users WHERE email = ?`, [email]);
  if (!user || user.deleted_at || !verifyPassword(password, user.password_hash)) {
    await insert(`INSERT INTO login_events (user_id, email, role, ip, user_agent, status, created_at) VALUES (?, ?, ?, ?, ?, 'failed', ?)`, [user?.id || null, email, user?.role || '', ip, ua, nowIso()]).catch(() => {});
    throw new HttpError(401, 'That email and password do not match.');
  }
  if (user.suspended_at) throw new HttpError(403, 'This account has been suspended. Contact Vouch support.');
  if (user.role === 'admin') throw new HttpError(403, 'Admin accounts sign in through the Vouch admin portal.');
  if (user.role === 'lender' && user.institution_id) {
    const inst = await getInstitution(user.institution_id);
    if (inst?.suspended_at) throw new HttpError(403, 'Your institution is suspended. Contact Vouch support.');
  }
  if (user.two_factor_enabled) {
    const challengeToken = await createTwoFactorChallenge(user.id, 'user');
    return res.json({ twoFactorRequired: true, challengeToken });
  }
  await startSession(res, user.id, req);
  res.json(await userPayload(user.id));
}));

const ACCENTS = ['#163C2E', '#3157D5', '#FF6B45', '#7A4BD6', '#0F766E', '#B45309', '#9D174D'];

app.post('/api/auth/register', asyncRoute(async (req, res) => {
  await enforceRateLimit(req, `register:ip:${clientIp(req)}`, 20, 3600, 'Too many sign-up attempts. Wait an hour and try again.');
  const name = cleanText(req.body?.name, 80, 'Name', { required: true });
  if (name.length < 2) throw new HttpError(400, 'Enter your full name.');
  const email = cleanEmail(req.body?.email);
  const password = String(req.body?.password ?? '');
  if (password.length < 8) throw new HttpError(400, 'Use at least 8 characters for your password.');
  if (password.length > 128) throw new HttpError(400, 'Your password is too long.');
  if (req.body?.acceptLegal !== true) throw new HttpError(400, 'Accept the Terms of Service and Privacy Policy to create an account.');
  let phone = '';
  if (req.body?.phone) {
    phone = normalizePhone(req.body.phone);
    if (phone === null) throw new HttpError(400, 'Enter a valid phone number with country code, for example +260971234567.');
  }
  const role = req.body?.role === 'lender' ? 'lender' : 'borrower';
  if (await one(`SELECT id FROM users WHERE email = ?`, [email])) {
    throw new HttpError(409, 'An account already exists for that email. Try signing in.');
  }

  const passwordHash = hashPassword(password);
  const createdAt = nowIso();
  const consentRows = (userId) => Promise.all([
    run(`INSERT INTO user_consents (user_id, consent_type, version, context, granted_at) VALUES (?, 'terms', ?, ?, ?)`, [userId, LEGAL_VERSION, 'signup', createdAt]),
    run(`INSERT INTO user_consents (user_id, consent_type, version, context, granted_at) VALUES (?, 'privacy', ?, ?, ?)`, [userId, LEGAL_VERSION, 'signup', createdAt]),
  ]);

  let userId;
  if (role === 'borrower') {
    userId = await withTx(async () => {
      const id = await insert(
        `INSERT INTO users (email, password_hash, name, role, phone, created_at) VALUES (?, ?, ?, 'borrower', ?, ?)`,
        [email, passwordHash, name, phone, createdAt]
      );
      await run(`INSERT INTO borrower_profiles (user_id, onboarded) VALUES (?, FALSE)`, [id]);
      await consentRows(id);
      return id;
    });
  } else {
    const institutionName = cleanText(req.body?.institutionName, 80, 'Institution name', { required: true });
    if (institutionName.length < 2) throw new HttpError(400, 'Enter your institution name.');
    const institutionType = cleanText(req.body?.institutionType, 40, 'Institution type', { required: true }) || 'Other';
    let slug = slugify(institutionName);
    if (await one(`SELECT id FROM institutions WHERE slug = ?`, [slug])) {
      slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
    }
    const countRow = await one(`SELECT COUNT(*)::int AS count FROM institutions`);
    const accent = ACCENTS[countRow.count % ACCENTS.length];
    userId = await withTx(async () => {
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
        `INSERT INTO users (email, password_hash, name, role, institution_id, phone, created_at) VALUES (?, ?, ?, 'lender', ?, ?, ?)`,
        [email, passwordHash, name, institutionId, phone, createdAt]
      );
      await run(
        `INSERT INTO institution_contacts (institution_id, user_id, name, role_title, email, phone, approved, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, FALSE, ?, ?)`,
        [institutionId, id, name, 'Account holder', email, phone, createdAt, createdAt]
      );
      await consentRows(id);
      return id;
    });
  }

  // Referral tracking: link a new account to the member who shared the link.
  if (req.body?.ref || req.body?.referralCode) {
    await applyReferral(userId, req.body?.ref || req.body?.referralCode).catch(() => {});
  }

  const verifyToken = newToken();
  const verifyExpires = new Date(Date.now() + 24 * 3600000).toISOString();
  await insert(
    `INSERT INTO auth_tokens (user_id, token_hash, purpose, expires_at, created_at) VALUES (?, ?, 'email_verify', ?, ?)`,
    [userId, hashToken(verifyToken), verifyExpires, nowIso()]
  );
  const verifyUrl = `${appBaseUrl()}/verify-email?token=${verifyToken}`;
  await queueAndProcess(userId, {
    email: true,
    subject: 'Verify your Vouch email address',
    body: `Hi ${name},\n\nVerify your email address to secure your Vouch account and receive deal alerts.\n\nOpen this link within 24 hours:\n${verifyUrl}\n\nIf you did not create a Vouch account, ignore this email.\n\nVouch Security`,
    kind: 'security',
    dedupeKey: `verify-email:${userId}:${verifyExpires}`,
  }).catch(() => {});

  await startSession(res, userId, req, { alert: false });
  const payload = await userPayload(userId);
  payload.emailVerificationRequired = true;
  if (process.env.VOUCH_DEV_TOKENS === 'true') {
    payload.devVerificationToken = verifyToken;
    payload.verificationUrl = verifyUrl;
  }
  return res.status(201).json(payload);
}));

app.post('/api/auth/logout', asyncRoute(async (req, res) => {
  const token = req.cookies?.vouch_session;
  if (token) await run(`DELETE FROM sessions WHERE token_hash = ?`, [hashToken(token)]);
  res.clearCookie('vouch_session', { path: '/' });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Public stats
// ---------------------------------------------------------------------------

app.get('/api/public/stats', asyncRoute(async (_req, res) => {
  const activeRequests = (await one(`SELECT COUNT(*)::int AS count FROM loan_requests WHERE status = 'open'`)).count;
  const institutions = (await one(`SELECT COUNT(*)::int AS count FROM institutions`)).count;
  const offersSubmitted = (await one(`SELECT COUNT(*)::int AS count FROM offers`)).count;
  const fundedVolumeCents = Number((await one(`SELECT COALESCE(SUM(amount_cents), 0)::bigint AS total FROM offers WHERE status = 'accepted'`)).total);
  res.json({ activeRequests, institutions, offersSubmitted, fundedVolumeCents });
}));

// ---------------------------------------------------------------------------
// Borrower profile
// ---------------------------------------------------------------------------

app.patch('/api/profile', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
  const body = req.body ?? {};
  const location = cleanText(body.location, 80, 'Location', { required: true });
  const occupation = cleanText(body.occupation, 80, 'Occupation', { required: true });
  const employer = cleanText(body.employer, 80, 'Employer', { required: true });
  const employmentType = cleanText(body.employmentType, 40, 'Employment type', { required: true });
  if (!EMPLOYMENT_TYPES.includes(employmentType)) throw new HttpError(400, 'Choose a valid employment type.');
  const monthlyIncomeCents = intInRange(body.monthlyIncomeCents, 50000, 100000000, 'Monthly income');
  const monthlyDebtsCents = intInRange(body.monthlyDebtsCents, 0, 50000000, 'Monthly debt payments');
  let creditBand = null;
  if (body.creditBand !== undefined && body.creditBand !== null && body.creditBand !== '') {
    creditBand = cleanText(body.creditBand, 20, 'Credit band', { required: true });
    if (!CREDIT_BANDS.includes(creditBand)) throw new HttpError(400, 'Choose a valid credit band.');
  }

  const existing = await one(`SELECT * FROM borrower_profiles WHERE user_id = ?`, [req.user.id]);
  const requestedSnapshot = { location, occupation, employer, employmentType, monthlyIncomeCents, monthlyDebtsCents };

  // The first save sets the onboarding snapshot. Every later edit needs admin approval.
  if (!existing?.onboarded) {
    await run(
      `UPDATE borrower_profiles SET location = ?, occupation = ?, employer = ?, employment_type = ?, monthly_income_cents = ?, monthly_debts_cents = ?, credit_band = COALESCE(?, credit_band), onboarded = TRUE, onboarded_at = COALESCE(onboarded_at, ?) WHERE user_id = ?`,
      [location, occupation, employer, employmentType, monthlyIncomeCents, monthlyDebtsCents, creditBand, new Date().toISOString(), req.user.id]
    );
    res.json(await userPayload(req.user.id));
    return;
  }

  const currentSnapshot = snapshotFromProfile(existing);
  const diff = diffSnapshots(currentSnapshot, requestedSnapshot);
  if (!diff.length) {
    res.json({ ...(await userPayload(req.user.id)), pending: false, unchanged: true });
    return;
  }

  const userNote = cleanText(body.note, 500, 'Note for reviewer');
  let created;
  try {
    created = await withTx(async () => {
      const pendingRow = await one(
        `SELECT id FROM profile_change_requests WHERE user_id = ? AND status = 'pending' LIMIT 1`,
        [req.user.id]
      );
      if (pendingRow) throw new HttpError(409, 'You already have a profile change waiting for approval. Withdraw it before sending a new one.');
      const id = await insert(
        `INSERT INTO profile_change_requests (user_id, status, current_snapshot, requested_changes, user_note, created_at) VALUES (?, 'pending', ?::jsonb, ?::jsonb, ?, ?)`,
        [req.user.id, JSON.stringify(currentSnapshot), JSON.stringify(requestedSnapshot), userNote, new Date().toISOString()]
      );
      return one(`SELECT * FROM profile_change_requests WHERE id = ?`, [id]);
    });
  } catch (error) {
    if (error?.code === '23505') throw new HttpError(409, 'You already have a profile change waiting for approval. Withdraw it before sending a new one.');
    throw error;
  }

  res.status(202).json({ ...(await userPayload(req.user.id)), pending: true, change: changePayload(created) });
}));

// ---------------------------------------------------------------------------
// Documents (stored in PostgreSQL so they survive restarts on ephemeral hosts)
// ---------------------------------------------------------------------------

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME[file.mimetype]) {
      return cb(new HttpError(400, 'Upload a PDF, PNG, JPG or WebP file.'));
    }
    cb(null, true);
  },
});

// Document vault routes are registered in server/extensions.js with malware scanning,
// encryption, short-lived links, watermarked previews, access logs and retention rules.

// ---------------------------------------------------------------------------
// Borrower dashboard
// ---------------------------------------------------------------------------

async function borrowerRequestCards(borrowerId) {
  const requests = await all(`SELECT * FROM loan_requests WHERE borrower_id = ? ORDER BY created_at DESC, id DESC`, [borrowerId]);
  const cards = [];
  for (const r of requests) {
    const offers = await all(`SELECT * FROM offers WHERE request_id = ? ORDER BY apr_bps ASC, id ASC`, [r.id]);
    const liveOffers = offers.filter((o) => o.status === 'active');
    const acceptedOffer = offers.find((o) => o.status === 'accepted') || null;
    const best = liveOffers[0] || null;
    const accepted = acceptedOffer ? await serializeOffer(acceptedOffer) : null;
    const bestInstitution = best ? await getInstitution(best.lender_id) : null;
    cards.push({
      ...(await publicRequestPayload(r)),
      offersCount: liveOffers.length,
      totalOffers: offers.length,
      bestOffer: best ? {
        id: best.id,
        aprBps: best.apr_bps,
        rateBps: best.rate_bps,
        monthlyPaymentCents: best.monthly_payment_cents,
        amountCents: best.amount_cents,
        termMonths: best.term_months,
        lenderName: bestInstitution?.name || 'Lender',
      } : null,
      acceptedOffer: accepted ? {
        id: accepted.id,
        lender: accepted.lender,
        amountCents: accepted.amountCents,
        aprBps: accepted.aprBps,
        monthlyPaymentCents: accepted.monthlyPaymentCents,
        termMonths: accepted.termMonths,
      } : null,
    });
  }
  return cards;
}

// Every request this borrower has ever published, with live and accepted offer facts.
app.get('/api/borrower/requests', auth, requireRole('borrower'), requirePermission('request.manage'), asyncRoute(async (req, res) => {
  res.json({ requests: await borrowerRequestCards(req.user.id), now: nowIso() });
}));

app.get('/api/borrower/dashboard', auth, requireRole('borrower'), requirePermission('workspace.view'), asyncRoute(async (req, res) => {
  const profileRow = await one(`SELECT * FROM borrower_profiles WHERE user_id = ?`, [req.user.id]);
  const docs = await all(
    `SELECT ${DOC_META_COLUMNS} FROM documents WHERE user_id = ? ORDER BY created_at DESC, id DESC`,
    [req.user.id]
  );
  const requestCards = await borrowerRequestCards(req.user.id);

  const recentOfferRows = await all(
    `SELECT o.*, lr.ref AS req_ref, lr.title AS req_title, lr.status AS req_status
     FROM offers o JOIN loan_requests lr ON lr.id = o.request_id
     WHERE lr.borrower_id = ? AND o.status = 'active' AND lr.status = 'open'
     ORDER BY o.created_at DESC LIMIT 4`,
    [req.user.id]
  );

  const recentOffers = [];
  for (const row of recentOfferRows) {
    recentOffers.push({
      ...(await serializeOffer(row)),
      request: { id: row.request_id, ref: row.req_ref, title: row.req_title },
    });
  }

  const totalOffers = (await one(
    `SELECT COUNT(*)::int AS count FROM offers o JOIN loan_requests lr ON lr.id = o.request_id WHERE lr.borrower_id = ?`,
    [req.user.id]
  )).count;

  res.json({
    profile: profilePayload(profileRow),
    documents: docs.map(serializeDoc),
    documentsCount: docs.length,
    requests: requestCards,
    recentOffers,
    totalOffers,
  });
}));

// ---------------------------------------------------------------------------
// Loan requests
// ---------------------------------------------------------------------------

app.post('/api/requests', auth, requireRole('borrower'), requirePermission('request.create'), asyncRoute(async (req, res) => {
  const profile = await one(`SELECT * FROM borrower_profiles WHERE user_id = ?`, [req.user.id]);
  if (!profile?.onboarded || !profile.monthly_income_cents) {
    throw new HttpError(400, 'Complete your income profile before publishing a request.');
  }
  const openCount = (await one(`SELECT COUNT(*)::int AS count FROM loan_requests WHERE borrower_id = ? AND status = 'open'`, [req.user.id])).count;
  if (openCount >= 3) throw new HttpError(400, 'You can have up to 3 open requests at a time.');

  const title = cleanText(req.body?.title, 80, 'Request title', { required: true });
  const purposeCategory = cleanText(req.body?.purposeCategory, PURPOSE_LIMIT, 'Purpose', { required: true });
  const note = cleanText(req.body?.note, 600, 'Note');
  const amountCents = intInRange(req.body?.amountCents, 100000, 10000000, 'Loan amount');
  const termMonths = intInRange(req.body?.termMonths, 6, 84, 'Term');
  const offerWindowHours = intInRange(req.body?.offerWindowHours, 12, 72, 'Offer window');
  if (![12, 24, 48, 72].includes(offerWindowHours)) throw new HttpError(400, 'Choose an offer window of 12, 24, 48 or 72 hours.');
  const currencyCode = String(req.body?.currencyCode || 'ZMW').toUpperCase();
  if (!isCurrencyEnabled(currencyCode)) throw new HttpError(400, `New requests in ${currencyCode} are not enabled yet. Choose ${enabledCurrencies().join(', ')}.`);
  if (req.body?.shareConsent !== true) throw new HttpError(400, 'Confirm the document-sharing consent before publishing.');
  await enforceRateLimit(req, `publish:${req.user.id}`, 20, 3600, 'You have published many requests. Wait an hour before publishing another.');

  const rawIds = req.body?.documentIds;
  if (!Array.isArray(rawIds) || rawIds.length < 1) throw new HttpError(400, 'Attach at least one document as proof.');
  if (rawIds.length > 6) throw new HttpError(400, 'Attach up to 6 documents to a request.');
  const documentIds = [...new Set(rawIds.map((id) => Number(id)))];
  if (documentIds.some((id) => !Number.isInteger(id))) throw new HttpError(400, 'One of the selected documents is not valid.');
  for (const docId of documentIds) {
    const owned = await one(`SELECT id FROM documents WHERE id = ? AND user_id = ? AND deleted_at IS NULL`, [docId, req.user.id]);
    if (!owned) throw new HttpError(400, 'One of the selected documents could not be found in your vault.');
  }
  const incomeProof = (await one(
    `SELECT COUNT(*)::int AS count FROM documents WHERE user_id = ? AND deleted_at IS NULL AND id IN (${documentIds.map(() => '?').join(',')}) AND kind IN ('payslip','contract','deal','bank_statement')`,
    [req.user.id, ...documentIds]
  )).count;
  if (!incomeProof) throw new HttpError(400, 'Attach at least one proof of income: a payslip, contract, signed deal or bank statement.');

  const now = nowIso();
  const expiresAt = new Date(Date.now() + offerWindowHours * 3600000).toISOString();
  let ref = makeRef();
  while (await one(`SELECT id FROM loan_requests WHERE ref = ?`, [ref])) ref = makeRef();

  const id = await withTx(async () => {
    const requestId = await insert(
      `INSERT INTO loan_requests (borrower_id, ref, title, purpose_category, note, amount_cents, term_months, currency_code, status, published_at, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
      [req.user.id, ref, title, purposeCategory, note, amountCents, termMonths, currencyCode, now, expiresAt, now, now]
    );
    for (const docId of documentIds) {
      await run(`INSERT INTO request_documents (request_id, document_id) VALUES (?, ?)`, [requestId, docId]);
    }
    await run(
      `INSERT INTO user_consents (user_id, consent_type, version, context, granted_at) VALUES (?, 'document_sharing', ?, ?, ?)`,
      [req.user.id, LEGAL_VERSION, `publish request ${ref} (id ${requestId})`, now]
    );
    await addEvent(requestId, 'borrower', req.user.name, 'published', `${req.user.name} published this request to registered lenders.`, now);
    return requestId;
  });

  // Tell every verified lender that a new request is open for proposals.
  try {
    const lenders = await all(
      `SELECT u.id FROM users u JOIN institutions i ON i.id = u.institution_id
       WHERE u.role = 'lender' AND u.suspended_at IS NULL AND u.institution_id IS NOT NULL
         AND i.verified = TRUE AND i.suspended_at IS NULL`
    );
    const amountText = formatMoney(amountCents, currencyCode);
    for (const lender of lenders) {
      await notify(lender.id, {
        type: 'new_request',
        title: `New request: ${title}`,
        body: `${ref}: ${amountText} over ${termMonths} months. Claim the 15-minute first look or bid when the window opens.`,
        link: `/lender/requests/${id}`, at: now,
      }).catch(() => {});
      await queueUserAlert(lender.id, {
        email: true, sms: true,
        subject: `New request on Vouch: ${title}`,
        body: `A new request is open for proposals.\n\nRequest: ${ref}\nTitle: ${title}\nAmount: ${amountText}\nTerm: ${termMonths} months\n\nOpen the deal room: ${appBaseUrl()}/lender/requests/${id}\n\nClaim the 15-minute first look or bid when the window opens.`,
        smsBody: `Vouch: New request ${ref} for ${amountText}, ${termMonths} months. Open: ${appBaseUrl()}/lender/requests/${id}`,
        kind: 'new_request', dedupeKey: `new-request:${id}:${lender.id}`,
      }).catch(() => {});
    }
    if (lenders.length) await processOutbox(Math.min(60, lenders.length * 2));
  } catch (error) {
    console.error('New request lender alerts failed:', error?.message || error);
  }

  res.status(201).json({ id, ref });
}));

app.get('/api/requests/:id', auth, asyncRoute(async (req, res) => {
  const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [Number(req.params.id)]);
  if (!reqRow) throw new HttpError(404, 'Request not found.');
  const docs = await listRequestDocs(reqRow.id);

  if (req.user.role === 'borrower' && reqRow.borrower_id === req.user.id) {
    const offerRows = await all(`SELECT * FROM offers WHERE request_id = ? ORDER BY created_at DESC, id DESC`, [reqRow.id]);
    const offers = [];
    for (const row of offerRows) offers.push(await serializeOffer(row));
    const events = (await all(`SELECT * FROM events WHERE request_id = ? ORDER BY created_at ASC, id ASC`, [reqRow.id])).map((e) => ({
      id: e.id, actorRole: e.actor_role, actorName: e.actor_name, type: e.type, text: e.text, createdAt: e.created_at,
    }));
    return res.json({
      role: 'borrower',
      request: await publicRequestPayload(reqRow),
      offers,
      acceptedOfferId: reqRow.accepted_offer_id,
      documents: docs.map(serializeDoc),
      events,
    });
  }

  if (req.user.role === 'lender' && req.user.institutionId) {
    if (!can(req.user.role, 'market.view')) throw new HttpError(403, 'Your role does not include access to the deal market.');
    const lenderId = req.user.institutionId;
    const access = await canLenderAccessDocs(reqRow, lenderId);
    const bid = await bidEligibility(reqRow, lenderId);
    const claim = await claimEligibility(reqRow);
    const fl = await firstLookInfo(reqRow, lenderId);
    const applicant = await anonymizedApplicant(reqRow);
    const winner = reqRow.status === 'funded' && access;
    if (winner) {
      const b = await applicantRow(reqRow.borrower_id);
      applicant.name = b.name;
      applicant.email = b.email;
    }
    const ownOfferRow = await one(
      `SELECT * FROM offers WHERE request_id = ? AND lender_id = ? ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'accepted' THEN 1 ELSE 2 END, id DESC LIMIT 1`,
      [reqRow.id, lenderId]
    );
    const acceptedOfferRow = reqRow.accepted_offer_id
      ? await one(`SELECT * FROM offers WHERE id = ?`, [reqRow.accepted_offer_id])
      : null;
    const acceptedLender = acceptedOfferRow ? await getInstitution(acceptedOfferRow.lender_id) : null;

    return res.json({
      role: 'lender',
      request: {
        ...(await publicRequestPayload(reqRow)),
        firstLook: fl,
        applicant,
        docsCount: docs.length,
        acceptedLenderName: reqRow.status === 'funded' ? acceptedLender?.name : null,
      },
      documents: {
        access,
        reason: await docsReason(reqRow, lenderId),
        count: docs.length,
        kinds: docs.map((d) => d.kind),
        items: access ? docs.map(serializeDoc) : [],
      },
      canClaim: claim.canClaim,
      claimBlockReason: claim.reason,
      canBid: bid.canBid,
      bidBlockReason: bid.reason,
      ownOffer: ownOfferRow ? await serializeOffer(ownOfferRow) : null,
    });
  }

  throw new HttpError(403, 'You do not have access to this request.');
}));

app.post('/api/requests/:id/claim', auth, requireRole('lender'), requirePermission('market.claim'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  await requireConsent(req.user.id, 'lender_disclosures', 'Accept the current Lender Disclosures before claiming a request.');
  const requestId = Number(req.params.id);
  const lenderInstitution = await getInstitution(lenderId);
  if (!lenderInstitution?.verified) {
    throw new HttpError(403, 'Your institution is awaiting verification by Vouch. You can claim requests once approved.');
  }
  const result = await withTx(async () => {
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ? FOR UPDATE`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (reqRow.status !== 'open') throw new HttpError(409, 'This request is no longer open.');
    const fl = await firstLookInfo(reqRow, lenderId);
    if (fl.state === 'active') {
      throw new HttpError(409, fl.claimedByYou
        ? 'You already hold the first look on this request.'
        : `${fl.claimedByName} claimed the first look first. You can bid as soon as their 15-minute window ends.`);
    }
    if (fl.state === 'expired') throw new HttpError(409, 'The first-look window has ended. This request is open to every registered lender.');
    const now = nowIso();
    const expiresAt = new Date(Date.now() + FIRST_LOOK_MS).toISOString();
    const changed = await run(
      `UPDATE loan_requests SET first_look_lender_id = ?, first_look_claimed_by_user_id = ?, first_look_claimed_at = ?, first_look_expires_at = ?, updated_at = ?
       WHERE id = ? AND status = 'open' AND first_look_lender_id IS NULL`,
      [lenderId, req.user.id, now, expiresAt, now, requestId]
    );
    if (!changed.rowCount) throw new HttpError(409, 'Another lender claimed the first look just before you. Refresh the deal to see the live status.');
    const inst = await getInstitution(lenderId);
    await addEvent(requestId, 'lender', inst.name, 'first_look', `${inst.name} claimed the 15-minute first look.`, now);
    const updated = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    return { firstLook: await firstLookInfo(updated, lenderId), borrowerId: reqRow.borrower_id, instName: inst.name, ref: reqRow.ref };
  });
  await alertUser(result.borrowerId, {
    type: 'first_look',
    title: `${result.instName} is reviewing your request`,
    body: 'They hold a 15-minute first look before bidding opens to every lender.',
    link: `/app/requests/${requestId}`,
    email: true,
    sms: true,
    dedupeKey: `first-look:${requestId}`,
  });
  res.json({ firstLook: result.firstLook });
}));

app.post('/api/requests/:id/withdraw', auth, requireRole('borrower'), requirePermission('request.manage'), asyncRoute(async (req, res) => {
  const requestId = Number(req.params.id);
  await withTx(async () => {
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You can only withdraw your own request.');
    if (reqRow.status !== 'open') throw new HttpError(409, 'Only an open request can be withdrawn.');
    const now = nowIso();
    await run(`UPDATE loan_requests SET status = 'withdrawn', updated_at = ? WHERE id = ?`, [now, requestId]);
    const activeOffers = await all(`SELECT * FROM offers WHERE request_id = ? AND status = 'active'`, [requestId]);
    await run(`UPDATE offers SET status = 'withdrawn', updated_at = ? WHERE request_id = ? AND status = 'active'`, [now, requestId]);
    await addEvent(requestId, 'borrower', req.user.name, 'withdrawn', `${req.user.name} withdrew this request.`, now);
    for (const offer of activeOffers) {
      await notify(offer.lender_user_id, {
        type: 'withdrawn',
        title: 'A request was withdrawn',
        body: `${reqRow.ref} was withdrawn by the borrower. Your proposal is no longer active.`,
        link: `/lender/requests/${requestId}`,
        at: now,
      });
    }
  });
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Offers
// ---------------------------------------------------------------------------

function validateOfferBody(body, reqAmountCents) {
  const amountCents = intInRange(body?.amountCents, Math.max(1, Math.ceil(reqAmountCents * 0.5)), reqAmountCents, 'Loan amount');
  const rateBps = intInRange(body?.rateBps, 300, 3500, 'Interest rate');
  const termMonths = intInRange(body?.termMonths, 6, 84, 'Term');
  const feeBps = intInRange(body?.feeBps ?? 0, 0, 600, 'Origination fee');
  const validHours = intInRange(body?.validHours ?? 24, 6, 168, 'Offer validity');
  const note = cleanText(body?.note, 500, 'Note');
  return { amountCents, rateBps, termMonths, feeBps, validHours, note };
}

function offerBase(reqRow, lenderId, userId, values) {
  const m = offerMath(values.amountCents, values.rateBps, values.termMonths, values.feeBps);
  const now = nowIso();
  return {
    request_id: reqRow.id,
    lender_id: lenderId,
    lender_user_id: userId,
    currency_code: reqRow.currency_code || 'ZMW',
    amount_cents: values.amountCents,
    rate_bps: values.rateBps,
    term_months: values.termMonths,
    fee_bps: values.feeBps,
    monthly_payment_cents: m.monthlyPaymentCents,
    apr_bps: m.aprBps,
    total_interest_cents: m.totalInterestCents,
    total_cost_cents: m.totalCostCents,
    note: values.note,
    valid_until: new Date(Date.now() + values.validHours * 3600000).toISOString(),
    updated_at: now,
  };
}

app.post('/api/requests/:id/offers', auth, requireRole('lender'), requirePermission('offer.submit'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  if (await isLenderViewer(req.user.id, lenderId)) throw new HttpError(403, 'Your team role is read-only. Ask an owner or manager to change it.');
  await requireConsent(req.user.id, 'lender_disclosures', 'Accept the current Lender Disclosures before submitting a proposal.');
  const requestId = Number(req.params.id);
  const info = await withTx(async () => {
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (reqRow.status !== 'open') throw new HttpError(409, 'This request is no longer open for proposals.');
    const bid = await bidEligibility(reqRow, lenderId);
    if (!bid.canBid) throw new HttpError(409, bid.reason);
    if (await activeOfferForLender(requestId, lenderId)) throw new HttpError(409, 'You already have a live proposal here. Update it instead of submitting a second one.');
    const values = validateOfferBody(req.body, reqRow.amount_cents);
    const now = nowIso();
    const o = offerBase(reqRow, lenderId, req.user.id, values);
    const id = await insert(
      `INSERT INTO offers (request_id, lender_id, lender_user_id, currency_code, amount_cents, rate_bps, term_months, fee_bps, monthly_payment_cents, apr_bps, total_interest_cents, total_cost_cents, note, status, valid_until, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      [o.request_id, o.lender_id, o.lender_user_id, o.currency_code, o.amount_cents, o.rate_bps, o.term_months, o.fee_bps, o.monthly_payment_cents, o.apr_bps, o.total_interest_cents, o.total_cost_cents, o.note, o.valid_until, now, o.updated_at]
    );
    const inst = await getInstitution(lenderId);
    await addEvent(requestId, 'lender', inst.name, 'offer', `${inst.name} submitted a proposal.`, now);
    return { id, reqRow, inst, values, o };
  });
  const cur = info.o.currency_code;
  await alertUser(info.reqRow.borrower_id, {
    type: 'offer',
    title: `New proposal from ${info.inst.name}`,
    body: `${(info.o.rate_bps / 100).toFixed(2)}% rate, ${formatMoney(Number(info.o.monthly_payment_cents), cur)}/mo for ${info.o.term_months} months.`,
    link: `/app/requests/${requestId}`,
    email: true,
    sms: true,
    dedupeKey: `offer-created:${info.id}`,
  });
  const created = await one(`SELECT * FROM offers WHERE id = ?`, [info.id]);
  res.status(201).json({ offer: await serializeOffer(created) });
}));

app.patch('/api/offers/:id', auth, requireRole('lender'), requirePermission('offer.submit'), asyncRoute(async (req, res) => {
  if (await isLenderViewer(req.user.id, req.user.institutionId)) throw new HttpError(403, 'Your team role is read-only. Ask an owner or manager to change it.');
  const lenderId = requireInstitution(req);
  await requireConsent(req.user.id, 'lender_disclosures', 'Accept the current Lender Disclosures before updating a proposal.');
  const offerId = Number(req.params.id);
  const info = await withTx(async () => {
    const offer = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
    if (!offer) throw new HttpError(404, 'Proposal not found.');
    if (offer.lender_id !== lenderId) throw new HttpError(403, 'You can only change your own institution’s proposal.');
    if (offer.status !== 'active') throw new HttpError(409, 'Only a live proposal can be updated.');
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [offer.request_id]);
    if (!reqRow || reqRow.status !== 'open') throw new HttpError(409, 'This request is no longer open.');
    const bid = await bidEligibility(reqRow, lenderId);
    if (!bid.canBid) throw new HttpError(409, bid.reason);
    const values = validateOfferBody(req.body, reqRow.amount_cents);
    const o = offerBase(reqRow, lenderId, req.user.id, values);
    await run(
      `UPDATE offers SET amount_cents = ?, rate_bps = ?, term_months = ?, fee_bps = ?, monthly_payment_cents = ?, apr_bps = ?, total_interest_cents = ?, total_cost_cents = ?, note = ?, valid_until = ?, updated_at = ? WHERE id = ?`,
      [o.amount_cents, o.rate_bps, o.term_months, o.fee_bps, o.monthly_payment_cents, o.apr_bps, o.total_interest_cents, o.total_cost_cents, o.note, o.valid_until, o.updated_at, offerId]
    );
    const inst = await getInstitution(lenderId);
    await addEvent(reqRow.id, 'lender', inst.name, 'offer_updated', `${inst.name} updated its proposal.`, o.updated_at);
    return { reqRow, inst, values, o, id: offerId };
  });
  await alertUser(info.reqRow.borrower_id, {
    type: 'offer',
    title: `${info.inst.name} updated its proposal`,
    body: `New terms: ${(info.o.rate_bps / 100).toFixed(2)}% rate, ${formatMoney(Number(info.o.monthly_payment_cents), info.o.currency_code)}/mo.`,
    link: `/app/requests/${info.reqRow.id}`,
    email: true,
    sms: true,
    dedupeKey: `offer-updated:${info.id}:${info.o.updated_at}`,
  });
  const updated = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
  res.json({ offer: await serializeOffer(updated) });
}));

function formatMoney(cents, currencyCode = 'ZMW') {
  const value = Number(cents) || 0;
  const currency = getCurrency(currencyCode);
  return `${value < 0 ? '-' : ''}${currency.symbol}${Math.round(Math.abs(value) / 100).toLocaleString(currency.locale)}`;
}

app.post('/api/offers/:id/withdraw', auth, requireRole('lender'), requirePermission('offer.withdraw'), asyncRoute(async (req, res) => {
  if (await isLenderViewer(req.user.id, req.user.institutionId)) throw new HttpError(403, 'Your team role is read-only. Ask an owner or manager to change it.');
  const lenderId = requireInstitution(req);
  const offerId = Number(req.params.id);
  await withTx(async () => {
    const offer = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
    if (!offer) throw new HttpError(404, 'Proposal not found.');
    if (offer.lender_id !== lenderId) throw new HttpError(403, 'You can only withdraw your own institution’s proposal.');
    if (offer.status !== 'active') throw new HttpError(409, 'Only a live proposal can be withdrawn.');
    const now = nowIso();
    await run(`UPDATE offers SET status = 'withdrawn', updated_at = ? WHERE id = ?`, [now, offerId]);
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [offer.request_id]);
    const inst = await getInstitution(lenderId);
    if (reqRow) await addEvent(reqRow.id, 'lender', inst.name, 'offer_withdrawn', `${inst.name} withdrew its proposal.`, now);
  });
  res.json({ ok: true });
}));

app.post('/api/offers/:id/accept', auth, requireRole('borrower'), requirePermission('offer.accept'), asyncRoute(async (req, res) => {
  const offerId = Number(req.params.id);
  const idempotencyKey = String(req.headers['idempotency-key'] || req.body?.idempotencyKey || '').trim().slice(0, 120);
  const result = await performAcceptance(req.user, offerId, idempotencyKey);
  res.json(result);
}));

// ---------------------------------------------------------------------------
// Lender routes
// ---------------------------------------------------------------------------

async function proposalRow(row, reqRow) {
  return {
    ...(await serializeOffer(row)),
    request: reqRow ? {
      id: reqRow.id,
      ref: reqRow.ref,
      title: reqRow.title,
      purposeCategory: reqRow.purpose_category,
      amountCents: reqRow.amount_cents,
      termMonths: reqRow.term_months,
      status: reqRow.status,
      expiresAt: reqRow.expires_at,
      applicantAlias: `Applicant #${reqRow.ref.slice(-4)}`,
    } : null,
  };
}

app.get('/api/lender/market', auth, requireRole('lender'), requirePermission('market.view'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  const rows = await all(`SELECT * FROM loan_requests WHERE status = 'open' ORDER BY published_at DESC, id DESC`);
  const annotated = await annotateMarketWithRules(await Promise.all(rows.map((r) => buildMarketItem(r, lenderId))), lenderId);
  const requests = String(req.query?.fits || '') === '1' ? annotated.filter((item) => item.fitsRules) : annotated;
  res.json({ requests, now: nowIso() });
}));

app.get('/api/lender/proposals', auth, requireRole('lender'), requirePermission('proposal.view'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  const rows = await all(`SELECT * FROM offers WHERE lender_id = ? ORDER BY created_at DESC, id DESC`, [lenderId]);
  const items = [];
  for (const row of rows) {
    const requestRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [row.request_id]);
    items.push(await proposalRow(row, requestRow));
  }
  res.json({ proposals: items });
}));

app.get('/api/lender/dashboard', auth, requireRole('lender'), requirePermission('workspace.view'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  const institution = serializeInstitution(await getInstitution(lenderId));
  const marketRows = await all(`SELECT * FROM loan_requests WHERE status = 'open' ORDER BY published_at DESC, id DESC`);
  const market = await annotateMarketWithRules(await Promise.all(marketRows.map((r) => buildMarketItem(r, lenderId))), lenderId);
  const offerRows = await all(`SELECT * FROM offers WHERE lender_id = ? ORDER BY created_at DESC, id DESC`, [lenderId]);
  const liveProposals = offerRows.filter((o) => o.status === 'active');
  const acceptedProposals = offerRows.filter((o) => o.status === 'accepted');
  const totalProposals = offerRows.length;
  const fundedVolumeCents = acceptedProposals.reduce((sum, o) => sum + o.amount_cents, 0);
  const winRateBps = totalProposals ? Math.round((acceptedProposals.length / totalProposals) * 10000) : 0;
  const proposalItems = [];
  for (const row of liveProposals.slice(0, 4)) {
    const requestRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [row.request_id]);
    proposalItems.push(await proposalRow(row, requestRow));
  }
  const firstLookHeld = market.filter((m) => m.firstLook.active && m.firstLook.claimedByYou);

  res.json({
    institution,
    stats: {
      liveRequests: market.length,
      unclaimedFirstLooks: market.filter((m) => m.firstLook.state === 'unclaimed').length,
      claimable: market.filter((m) => m.canClaim).length,
      liveProposals: liveProposals.length,
      acceptedProposals: acceptedProposals.length,
      totalProposals,
      fundedVolumeCents,
      winRateBps,
    },
    firstLookHeld,
    freshRequests: market.slice(0, 4),
    proposals: proposalItems.slice(0, 4),
  });
}));

// ---------------------------------------------------------------------------
// Admin operations console
// ---------------------------------------------------------------------------

const ADMIN_ROLES = ['borrower', 'lender', 'admin'];
const REQUEST_STATUSES = ['open', 'funded', 'withdrawn', 'expired'];
const OFFER_STATUSES = ['active', 'accepted', 'declined', 'withdrawn', 'expired'];
const ADMIN_REQUEST_SELECT = `
  SELECT lr.*, u.name AS borrower_name, u.email AS borrower_email,
    (SELECT COUNT(*)::int FROM offers o WHERE o.request_id = lr.id) AS offers_count,
    (SELECT COUNT(*)::int FROM offers o WHERE o.request_id = lr.id AND o.status = 'active') AS live_offers_count,
    (SELECT COUNT(*)::int FROM request_documents rd WHERE rd.request_id = lr.id) AS docs_count,
    fl.name AS first_look_name, acc_l.name AS accepted_lender_name,
    acc_o.amount_cents AS accepted_amount_cents, acc_o.apr_bps AS accepted_apr_bps,
    bp.monthly_income_cents AS borrower_monthly_income_cents, bp.monthly_debts_cents AS borrower_monthly_debts_cents
  FROM loan_requests lr
  JOIN users u ON u.id = lr.borrower_id
  LEFT JOIN borrower_profiles bp ON bp.user_id = lr.borrower_id
  LEFT JOIN institutions fl ON fl.id = lr.first_look_lender_id
  LEFT JOIN offers acc_o ON acc_o.id = lr.accepted_offer_id
  LEFT JOIN institutions acc_l ON acc_l.id = acc_o.lender_id`;

const ADMIN_USER_SELECT = `
  SELECT u.id, u.name, u.email, u.role, u.institution_id, u.created_at, u.suspended_at, u.suspended_reason,
    u.phone, u.email_verified_at, u.two_factor_enabled, u.deleted_at, u.last_login_at,
    i.name AS institution_name, i.verified AS institution_verified, i.accent AS institution_accent, i.initials AS institution_initials,
    bp.onboarded, bp.monthly_income_cents,
    (SELECT COUNT(*)::int FROM loan_requests lr WHERE lr.borrower_id = u.id) AS requests_count,
    (SELECT COUNT(*)::int FROM documents d WHERE d.user_id = u.id) AS documents_count,
    (SELECT COUNT(*)::int FROM offers o WHERE o.lender_user_id = u.id) AS offers_count
  FROM users u
  LEFT JOIN institutions i ON i.id = u.institution_id
  LEFT JOIN borrower_profiles bp ON bp.user_id = u.id`;

function serializeAdmin(admin) {
  return {
    id: admin.id,
    name: admin.name,
    email: admin.email,
    role: 'admin',
    createdAt: admin.created_at,
  };
}

async function logAdminAction(actor, action, targetType, targetId, summary, metadata = {}) {
  await run(
    `INSERT INTO admin_audit_log (admin_user_id, admin_name, admin_email, action, target_type, target_id, summary, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)`,
    [
      actor?.id ?? null,
      actor?.name ?? 'Vouch',
      actor?.email ?? '',
      action,
      targetType,
      String(targetId ?? ''),
      summary,
      JSON.stringify(metadata ?? {}),
      nowIso(),
    ]
  );
}

function cleanQuery(value) {
  return String(value ?? '').trim().slice(0, 80);
}

function serializeAdminUserRow(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    institutionId: row.institution_id || null,
    institution: row.institution_id ? {
      id: row.institution_id,
      name: row.institution_name || 'Institution',
      verified: Boolean(row.institution_verified),
      accent: row.institution_accent || '#163C2E',
      initials: row.institution_initials || '',
    } : null,
    createdAt: row.created_at,
    suspendedAt: row.suspended_at || null,
    suspendedReason: row.suspended_reason || '',
    phone: row.phone || '',
    emailVerified: Boolean(row.email_verified_at),
    twoFactorEnabled: Boolean(row.two_factor_enabled),
    deletedAt: row.deleted_at || null,
    lastLoginAt: row.last_login_at || null,
    onboarded: row.onboarded === null || row.onboarded === undefined ? null : Boolean(row.onboarded),
    monthlyIncomeCents: row.monthly_income_cents ?? null,
    requestsCount: row.requests_count ?? 0,
    documentsCount: row.documents_count ?? 0,
    offersCount: row.offers_count ?? 0,
  };
}

function serializeAdminRequestRow(row) {
  return {
    id: row.id,
    ref: row.ref,
    title: row.title,
    purposeCategory: row.purpose_category,
    note: row.note,
    amountCents: row.amount_cents,
    termMonths: row.term_months,
    currencyCode: row.currency_code || 'ZMW',
    status: row.status,
    closingStatus: row.closing_status || 'not_started',
    closingCompletedAt: row.closing_completed_at || null,
    borrowerId: row.borrower_id,
    borrowerName: row.borrower_name,
    borrowerEmail: row.borrower_email,
    borrowerDtiBps: row.borrower_monthly_income_cents > 0 ? dtiBps(row.borrower_monthly_income_cents, row.borrower_monthly_debts_cents || 0) : null,
    offersCount: row.offers_count ?? 0,
    liveOffersCount: row.live_offers_count ?? 0,
    docsCount: row.docs_count ?? 0,
    firstLookLenderId: row.first_look_lender_id || null,
    firstLookLenderName: row.first_look_name || null,
    firstLookClaimedAt: row.first_look_claimed_at || null,
    firstLookExpiresAt: row.first_look_expires_at || null,
    acceptedOfferId: row.accepted_offer_id || null,
    acceptedLenderName: row.accepted_lender_name || null,
    acceptedAmountCents: row.accepted_amount_cents ?? null,
    acceptedAprBps: row.accepted_apr_bps ?? null,
    publishedAt: row.published_at,
    expiresAt: row.expires_at,
    acceptedAt: row.accepted_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function adminInstitutionSummary(row) {
  const users = await all(
    `SELECT id, name, email, role, created_at, suspended_at, email_verified_at, two_factor_enabled FROM users WHERE institution_id = ? ORDER BY created_at ASC, id ASC`,
    [row.id]
  );
  const offers = await all(`SELECT status, amount_cents, created_at FROM offers WHERE lender_id = ?`, [row.id]);
  const contacts = await all(`SELECT * FROM institution_contacts WHERE institution_id = ? ORDER BY approved ASC, created_at ASC, id ASC`, [row.id]);
  const documents = await all(
    `SELECT id, institution_id, uploaded_by, kind, title, original_name, mime_type, size_bytes, scan_status, scan_engine, created_at
     FROM institution_documents WHERE institution_id = ? ORDER BY created_at DESC, id DESC`,
    [row.id]
  );
  const accepted = offers.filter((offer) => offer.status === 'accepted');
  const active = offers.filter((offer) => offer.status === 'active');
  const requirements = [
    { key: 'businessName', label: 'Registered business name', met: Boolean(row.name && row.name.length >= 2) },
    { key: 'registrationNo', label: 'Business registration number', met: Boolean(row.registration_no) },
    { key: 'licenseNo', label: 'Lending licence or exemption reference', met: Boolean(row.license_no) },
    { key: 'taxId', label: 'Tax identification number', met: Boolean(row.tax_id) },
    { key: 'contact', label: 'Approved contact person', met: contacts.some((contact) => contact.approved) },
    { key: 'documents', label: 'At least one verification document', met: documents.length > 0 },
  ];
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    type: row.type,
    tagline: row.tagline,
    about: row.about,
    accent: row.accent,
    initials: row.initials,
    verified: Boolean(row.verified),
    legalName: row.legal_name || '',
    registrationNo: row.registration_no || '',
    taxId: row.tax_id || '',
    licenseNo: row.license_no || '',
    website: row.website || '',
    country: row.country || 'Zambia',
    city: row.city || '',
    address: row.address || '',
    contactEmail: row.contact_email || '',
    contactPhone: row.contact_phone || '',
    currencyCode: row.currency_code || 'ZMW',
    suspendedAt: row.suspended_at || null,
    suspendedReason: row.suspended_reason || '',
    reviewedAt: row.reviewed_at || null,
    reviewedBy: row.reviewed_by || null,
    verificationNotes: row.verification_notes || '',
    submittedAt: row.submitted_at || null,
    approvalStatus: row.suspended_at ? 'suspended' : row.verified ? 'approved' : 'pending',
    requirements,
    contacts: contacts.map((contact) => ({
      id: contact.id, userId: contact.user_id || null, name: contact.name, roleTitle: contact.role_title || '',
      email: contact.email || '', phone: contact.phone || '', idNumber: contact.id_number || '',
      approved: Boolean(contact.approved), approvedAt: contact.approved_at || null, approvedBy: contact.approved_by || null,
      createdAt: contact.created_at,
    })),
    documents: documents.map((doc) => ({
      id: doc.id, kind: doc.kind, title: doc.title, originalName: doc.original_name, mimeType: doc.mime_type,
      sizeBytes: doc.size_bytes, scanStatus: doc.scan_status || 'clean', uploadedBy: doc.uploaded_by || null, createdAt: doc.created_at,
    })),
    createdAt: row.created_at,
    usersCount: users.length,
    activeUsersCount: users.filter((user) => !user.suspended_at).length,
    contact: users[0] ? { id: users[0].id, name: users[0].name, email: users[0].email, suspendedAt: users[0].suspended_at } : null,
    users: users.map((user) => ({
      id: user.id, name: user.name, email: user.email, role: user.role, createdAt: user.created_at,
      suspendedAt: user.suspended_at, emailVerified: Boolean(user.email_verified_at), twoFactorEnabled: Boolean(user.two_factor_enabled),
    })),
    offersTotal: offers.length,
    offersActive: active.length,
    offersAccepted: accepted.length,
    fundedVolumeCents: accepted.reduce((sum, offer) => sum + offer.amount_cents, 0),
    winRateBps: offers.length ? Math.round((accepted.length / offers.length) * 10000) : 0,
    lastOfferAt: offers.reduce((latest, offer) => (!latest || new Date(offer.created_at) > new Date(latest) ? offer.created_at : latest), null),
  };
}

function serializeAdminOfferRow(row) {
  return {
    id: row.id,
    requestId: row.request_id,
    request: {
      id: row.request_id,
      ref: row.req_ref,
      title: row.req_title,
      status: row.req_status,
      amountCents: row.req_amount_cents,
    },
    lender: {
      id: row.lender_id,
      name: row.lender_name,
      type: row.lender_type,
      accent: row.lender_accent,
      initials: row.lender_initials,
      verified: Boolean(row.lender_verified),
    },
    amountCents: row.amount_cents,
    rateBps: row.rate_bps,
    termMonths: row.term_months,
    feeBps: row.fee_bps,
    monthlyPaymentCents: row.monthly_payment_cents,
    aprBps: row.apr_bps,
    totalInterestCents: row.total_interest_cents,
    totalCostCents: row.total_cost_cents,
    note: row.note,
    status: row.status,
    validUntil: row.valid_until,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

app.post('/api/admin/auth/login', asyncRoute(async (req, res) => {
  const email = cleanEmail(req.body?.email);
  const password = String(req.body?.password ?? '');
  if (!password) throw new HttpError(400, 'Enter your password.');
  const ip = clientIp(req);
  await enforceRateLimit(req, `admin-login:ip:${ip}`, 30, 900, 'Too many admin sign-in attempts. Wait a few minutes and try again.');
  await enforceRateLimit(req, `admin-login:${email}`, 10, 900, 'Too many admin sign-in attempts for this email. Wait 15 minutes and try again.');
  const admin = await one(`SELECT * FROM users WHERE email = ? AND role = 'admin'`, [email]);
  if (!admin || admin.deleted_at || !verifyPassword(password, admin.password_hash)) {
    throw new HttpError(401, 'That email and password do not match an admin account.');
  }
  if (admin.suspended_at) throw new HttpError(403, 'This account is suspended. Contact Vouch support.');
  if (admin.two_factor_enabled) {
    const challengeToken = await createTwoFactorChallenge(admin.id, 'admin');
    return res.json({ twoFactorRequired: true, challengeToken });
  }
  await startSession(res, admin.id, req);
  await logAdminAction(admin, 'admin.login', 'admin', admin.id, `${admin.name} signed in to the admin console.`);
  res.json({ admin: serializeAdmin(admin) });
}));

app.get('/api/admin/me', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const admin = await one(`SELECT id, name, email, role, created_at, two_factor_enabled FROM users WHERE id = ?`, [req.user.id]);
  if (!admin) throw new HttpError(401, 'Your session is no longer valid.');
  res.json({ admin: { ...serializeAdmin(admin), twoFactorEnabled: Boolean(admin.two_factor_enabled) } });
}));

app.get('/api/admin/overview', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
  const roleRows = await all(`SELECT role, COUNT(*)::int AS count, COUNT(*) FILTER (WHERE suspended_at IS NOT NULL)::int AS suspended FROM users GROUP BY role`);
  const roleCounts = { borrower: 0, lender: 0, admin: 0 };
  let suspendedUsers = 0;
  for (const row of roleRows) {
    if (row.role in roleCounts) roleCounts[row.role] = row.count;
    suspendedUsers += row.suspended;
  }
  const instStats = await one(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE verified)::int AS verified, COUNT(*) FILTER (WHERE NOT verified)::int AS unverified FROM institutions`);
  const reqStats = await one(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'open')::int AS open, COUNT(*) FILTER (WHERE status = 'funded')::int AS funded, COUNT(*) FILTER (WHERE status = 'withdrawn')::int AS withdrawn, COUNT(*) FILTER (WHERE status = 'expired')::int AS expired, COUNT(*) FILTER (WHERE first_look_lender_id IS NOT NULL)::int AS first_look_claimed FROM loan_requests`);
  const offerStats = await one(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status = 'active')::int AS active, COUNT(*) FILTER (WHERE status = 'accepted')::int AS accepted, COALESCE(SUM(amount_cents) FILTER (WHERE status = 'accepted'), 0)::bigint AS funded_volume FROM offers`);
  const docStats = await one(`SELECT COUNT(*)::int AS total, COALESCE(SUM(size_bytes), 0)::bigint AS bytes FROM documents`);
  const since7 = new Date(Date.now() - 7 * 86400000).toISOString();
  const week = await one(
    `SELECT
       (SELECT COUNT(*)::int FROM loan_requests WHERE created_at >= ?) AS requests,
       (SELECT COUNT(*)::int FROM offers WHERE created_at >= ?) AS offers,
       (SELECT COUNT(*)::int FROM users WHERE created_at >= ? AND role <> 'admin') AS users`,
    [since7, since7, since7]
  );

  const trendDays = [];
  for (let i = 13; i >= 0; i -= 1) {
    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    day.setUTCDate(day.getUTCDate() - i);
    trendDays.push(day.toISOString().slice(0, 10));
  }
  const trendStart = `${trendDays[0]}T00:00:00.000Z`;
  const [requestByDay, offerByDay, userByDay] = await Promise.all([
    all(`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*)::int AS count FROM loan_requests WHERE created_at >= ? GROUP BY 1`, [trendStart]),
    all(`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*)::int AS count FROM offers WHERE created_at >= ? GROUP BY 1`, [trendStart]),
    all(`SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day, COUNT(*)::int AS count FROM users WHERE created_at >= ? AND role <> 'admin' GROUP BY 1`, [trendStart]),
  ]);
  const trendMap = new Map(trendDays.map((date) => [date, { date, requests: 0, offers: 0, users: 0 }]));
  for (const row of requestByDay) { const item = trendMap.get(row.day); if (item) item.requests = row.count; }
  for (const row of offerByDay) { const item = trendMap.get(row.day); if (item) item.offers = row.count; }
  for (const row of userByDay) { const item = trendMap.get(row.day); if (item) item.users = row.count; }

  const recentRequests = await all(`${ADMIN_REQUEST_SELECT} ORDER BY lr.created_at DESC, lr.id DESC LIMIT 6`);
  const recentEvents = await all(
    `SELECT e.*, lr.ref AS request_ref, lr.title AS request_title
     FROM events e JOIN loan_requests lr ON lr.id = e.request_id
     ORDER BY e.created_at DESC, e.id DESC LIMIT 10`
  );
  const topLenders = await all(
    `SELECT i.id, i.name, i.accent, i.initials, i.type, i.verified,
       COUNT(o.id)::int AS offers_count,
       COUNT(o.id) FILTER (WHERE o.status = 'accepted')::int AS accepted_count,
       COALESCE(SUM(o.amount_cents) FILTER (WHERE o.status = 'accepted'), 0)::bigint AS funded_volume_cents
     FROM institutions i LEFT JOIN offers o ON o.lender_id = i.id
     GROUP BY i.id
     ORDER BY funded_volume_cents DESC, accepted_count DESC, i.name ASC
     LIMIT 5`
  );

  res.json({
    stats: {
      borrowers: roleCounts.borrower,
      lenders: roleCounts.lender,
      admins: roleCounts.admin,
      suspendedUsers,
      institutions: instStats.total,
      verifiedInstitutions: instStats.verified,
      unverifiedInstitutions: instStats.unverified,
      totalRequests: reqStats.total,
      openRequests: reqStats.open,
      fundedRequests: reqStats.funded,
      withdrawnRequests: reqStats.withdrawn,
      expiredRequests: reqStats.expired,
      firstLookClaimed: reqStats.first_look_claimed,
      totalOffers: offerStats.total,
      activeOffers: offerStats.active,
      acceptedOffers: offerStats.accepted,
      fundedVolumeCents: Number(offerStats.funded_volume),
      documents: docStats.total,
      documentBytes: Number(docStats.bytes),
      requestsLast7d: week.requests,
      offersLast7d: week.offers,
      usersLast7d: week.users,
    },
    trends: trendDays.map((date) => trendMap.get(date)),
    recentRequests: recentRequests.map(serializeAdminRequestRow),
    recentEvents: recentEvents.map((event) => ({
      id: event.id,
      requestId: event.request_id,
      requestRef: event.request_ref,
      requestTitle: event.request_title,
      actorRole: event.actor_role,
      actorName: event.actor_name,
      type: event.type,
      text: event.text,
      createdAt: event.created_at,
    })),
    topLenders: topLenders.map((lender) => ({
      id: lender.id,
      name: lender.name,
      accent: lender.accent,
      initials: lender.initials,
      type: lender.type,
      verified: Boolean(lender.verified),
      offersCount: lender.offers_count,
      acceptedCount: lender.accepted_count,
      fundedVolumeCents: Number(lender.funded_volume_cents),
    })),
  });
}));

app.get('/api/admin/users', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const q = cleanQuery(req.query.q);
  const role = ADMIN_ROLES.includes(String(req.query.role)) ? String(req.query.role) : '';
  const status = ['active', 'suspended'].includes(String(req.query.status)) ? String(req.query.status) : '';
  const where = [];
  const params = [];
  if (q) {
    where.push(`(u.name ILIKE ? OR u.email ILIKE ? OR COALESCE(i.name, '') ILIKE ?)`);
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (role) { where.push(`u.role = ?`); params.push(role); }
  if (status === 'active') where.push(`u.suspended_at IS NULL`);
  if (status === 'suspended') where.push(`u.suspended_at IS NOT NULL`);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await all(`${ADMIN_USER_SELECT} ${whereSql} ORDER BY u.created_at DESC, u.id DESC LIMIT 250`, params);
  const roleRows = await all(`SELECT role, COUNT(*)::int AS count, COUNT(*) FILTER (WHERE suspended_at IS NOT NULL)::int AS suspended FROM users GROUP BY role`);
  const counts = { total: 0, borrowers: 0, lenders: 0, admins: 0, suspended: 0 };
  for (const row of roleRows) {
    counts.total += row.count;
    counts.suspended += row.suspended;
    if (row.role === 'borrower') counts.borrowers = row.count;
    if (row.role === 'lender') counts.lenders = row.count;
    if (row.role === 'admin') counts.admins = row.count;
  }
  res.json({ users: rows.map(serializeAdminUserRow), counts, query: { q, role, status } });
}));

app.get('/api/admin/users/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const row = await one(`${ADMIN_USER_SELECT} WHERE u.id = ?`, [id]);
  if (!row) throw new HttpError(404, 'User not found.');
  const profileRow = row.role === 'borrower' ? await one(`SELECT * FROM borrower_profiles WHERE user_id = ?`, [id]) : null;
  const documents = row.role === 'borrower'
    ? await all(`SELECT ${DOC_META_COLUMNS} FROM documents WHERE user_id = ? ORDER BY created_at DESC, id DESC`, [id])
    : [];
  let requests = [];
  if (row.role === 'borrower') {
    const requestRows = await all(
      `${ADMIN_REQUEST_SELECT} WHERE lr.borrower_id = ? ORDER BY lr.created_at DESC, lr.id DESC LIMIT 8`,
      [id]
    );
    requests = requestRows.map(serializeAdminRequestRow);
  }
  let offers = [];
  if (row.role === 'lender' && row.institution_id) {
    const offerRows = await all(
      `SELECT o.*, lr.ref AS req_ref, lr.title AS req_title, i.name AS lender_name, i.type AS lender_type,
         i.accent AS lender_accent, i.initials AS lender_initials, i.verified AS lender_verified, lr.status AS req_status
       FROM offers o JOIN loan_requests lr ON lr.id = o.request_id JOIN institutions i ON i.id = o.lender_id
       WHERE o.lender_id = ? ORDER BY o.created_at DESC, o.id DESC LIMIT 8`,
      [row.institution_id]
    );
    offers = offerRows.map((offer) => ({
      ...serializeAdminOfferRow({ ...offer, request_id: offer.request_id, req_ref: offer.req_ref, req_title: offer.req_title, req_status: offer.req_status, req_amount_cents: 0 }),
    }));
  }
    const sessions = await one(`SELECT COUNT(*)::int AS active_sessions, MAX(created_at) AS last_session_at FROM sessions WHERE user_id = ? AND expires_at > ?`, [id, nowIso()]);
  const institutionRow = row.institution_id ? await getInstitution(row.institution_id) : null;
  let institution = null;
  if (institutionRow) {
    const summary = await adminInstitutionSummary(institutionRow);
    institution = {
      id: summary.id, name: summary.name, type: summary.type, verified: summary.verified, accent: summary.accent,
      initials: summary.initials, usersCount: summary.usersCount, offersTotal: summary.offersTotal,
      offersAccepted: summary.offersAccepted, fundedVolumeCents: summary.fundedVolumeCents,
    };
  }
  res.json({
    user: serializeAdminUserRow(row),
    profile: profileRow ? profilePayload(profileRow) : null,
    institution,
    requests,
    offers,
    documents: documents.map(serializeDoc),
    activeSessions: sessions.active_sessions,
    lastSessionAt: sessions.last_session_at,
  });
}));

app.post('/api/admin/users/:id/suspend', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const reason = cleanText(req.body?.reason, 200, 'Reason', { required: true });
  if (reason.length < 3) throw new HttpError(400, 'Give a short reason for the suspension.');
  const target = await one(`SELECT * FROM users WHERE id = ?`, [id]);
  if (!target) throw new HttpError(404, 'User not found.');
  if (target.role === 'admin') throw new HttpError(400, 'Admin accounts cannot be suspended from the console.');
  await run(`UPDATE users SET suspended_at = ?, suspended_reason = ? WHERE id = ?`, [nowIso(), reason, id]);
  await run(`DELETE FROM sessions WHERE user_id = ?`, [id]);
  await logAdminAction(req.user, 'user.suspended', 'user', id, `Suspended ${target.name} (${target.email}).`, { reason, role: target.role });
  res.json({ ok: true });
}));

app.post('/api/admin/users/:id/reactivate', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const target = await one(`SELECT * FROM users WHERE id = ?`, [id]);
  if (!target) throw new HttpError(404, 'User not found.');
  await run(`UPDATE users SET suspended_at = NULL, suspended_reason = NULL WHERE id = ?`, [id]);
  await logAdminAction(req.user, 'user.reactivated', 'user', id, `Reactivated ${target.name} (${target.email}).`, { role: target.role });
  res.json({ ok: true });
}));

app.post('/api/admin/users/:id/signout', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const target = await one(`SELECT * FROM users WHERE id = ?`, [id]);
  if (!target) throw new HttpError(404, 'User not found.');
  if (target.role === 'admin') throw new HttpError(400, 'Use your own password settings to end admin sessions.');
  const removed = await run(`DELETE FROM sessions WHERE user_id = ?`, [id]);
  await logAdminAction(req.user, 'user.signed_out', 'user', id, `Signed out all sessions for ${target.name} (${target.email}).`, { sessions: removed.rowCount });
  res.json({ ok: true, sessions: removed.rowCount });
}));

app.get('/api/admin/institutions', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const q = cleanQuery(req.query.q);
  const status = ['verified', 'unverified', 'pending', 'suspended'].includes(String(req.query.status)) ? String(req.query.status) : '';
  const where = [];
  const params = [];
  if (q) {
    where.push(`(name ILIKE ? OR type ILIKE ? OR slug ILIKE ? OR COALESCE(registration_no, '') ILIKE ?)`);
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status === 'verified') where.push(`verified = TRUE AND suspended_at IS NULL`);
  if (status === 'unverified') where.push(`verified = FALSE AND suspended_at IS NULL`);
  if (status === 'pending') where.push(`verified = FALSE AND suspended_at IS NULL`);
  if (status === 'suspended') where.push(`suspended_at IS NOT NULL`);
  const rows = await all(`SELECT * FROM institutions ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY verified ASC, created_at DESC, id DESC LIMIT 200`, params);
  const institutions = [];
  for (const row of rows) institutions.push(await adminInstitutionSummary(row));
  res.json({ institutions, query: { q, status } });
}));

app.get('/api/admin/institutions/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const row = await getInstitution(Number(req.params.id));
  if (!row) throw new HttpError(404, 'Institution not found.');
  const institution = await adminInstitutionSummary(row);
  const recentOffers = await all(
    `SELECT o.*, lr.ref AS req_ref, lr.title AS req_title, lr.status AS req_status, lr.amount_cents AS req_amount_cents,
       i.name AS lender_name, i.type AS lender_type, i.accent AS lender_accent, i.initials AS lender_initials, i.verified AS lender_verified
     FROM offers o JOIN loan_requests lr ON lr.id = o.request_id JOIN institutions i ON i.id = o.lender_id
     WHERE o.lender_id = ? ORDER BY o.created_at DESC, o.id DESC LIMIT 10`,
    [row.id]
  );
  res.json({ institution, recentOffers: recentOffers.map(serializeAdminOfferRow) });
}));

app.patch('/api/admin/institutions/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const existing = await getInstitution(id);
  if (!existing) throw new HttpError(404, 'Institution not found.');
  const body = req.body ?? {};
  const updates = [];
  const params = [];
  const changes = {};
  if (Object.prototype.hasOwnProperty.call(body, 'verified')) {
    if (typeof body.verified !== 'boolean') throw new HttpError(400, 'Verification status must be true or false.');
    if (Boolean(existing.verified) !== body.verified) {
      updates.push(`verified = ?`);
      params.push(body.verified);
      changes.verified = body.verified;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'name')) {
    const name = cleanText(body.name, 80, 'Institution name', { required: true });
    if (name.length < 2) throw new HttpError(400, 'Enter the institution name.');
    if (name !== existing.name) {
      updates.push(`name = ?`, `initials = ?`);
      params.push(name, initialsFromName(name));
      changes.name = name;
    }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'type')) {
    const type = cleanText(body.type, 40, 'Institution type', { required: true });
    if (type.length < 2) throw new HttpError(400, 'Enter the institution type.');
    if (type !== existing.type) { updates.push(`type = ?`); params.push(type); changes.type = type; }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'tagline')) {
    const tagline = cleanText(body.tagline, 120, 'Tagline');
    if (tagline !== existing.tagline) { updates.push(`tagline = ?`); params.push(tagline); changes.tagline = tagline; }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'about')) {
    const about = cleanText(body.about, 500, 'About');
    if (about !== existing.about) { updates.push(`about = ?`); params.push(about); changes.about = about; }
  }
  if (Object.prototype.hasOwnProperty.call(body, 'accent')) {
    const accent = String(body.accent ?? '').trim();
    if (!/^#[0-9A-Fa-f]{6}$/.test(accent)) throw new HttpError(400, 'Choose a valid accent colour.');
    if (accent.toLowerCase() !== String(existing.accent).toLowerCase()) { updates.push(`accent = ?`); params.push(accent); changes.accent = accent; }
  }
  if (!updates.length) throw new HttpError(400, 'No changes were provided.');
  params.push(id);
  await run(`UPDATE institutions SET ${updates.join(', ')} WHERE id = ?`, params);
  const nextName = changes.name || existing.name;
  const changedKeys = Object.keys(changes);
  if (Object.prototype.hasOwnProperty.call(changes, 'verified')) {
    const instUsers = await all(`SELECT id FROM users WHERE institution_id = ? AND suspended_at IS NULL`, [id]);
    const now = nowIso();
    for (const user of instUsers) {
      await notify(user.id, {
        type: 'info',
        title: changes.verified ? 'Your institution is verified' : 'Institution verification paused',
        body: changes.verified
          ? `${nextName} can now claim first looks and submit proposals on Vouch.`
          : `Vouch has paused verification for ${nextName}. Contact support for details.`,
        link: '/lender',
        at: now,
      });
    }
  }
  let summary;
  if (changedKeys.length === 1 && changedKeys[0] === 'verified') {
    summary = `${changes.verified ? 'Verified' : 'Unverified'} ${nextName}.`;
  } else {
    summary = `Updated institution ${nextName}.`;
  }
  await logAdminAction(req.user, changedKeys.length === 1 && changedKeys[0] === 'verified' ? (changes.verified ? 'institution.verified' : 'institution.unverified') : 'institution.updated', 'institution', id, summary, changes);
  res.json({ institution: await adminInstitutionSummary(await getInstitution(id)) });
}));

app.get('/api/admin/requests', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const q = cleanQuery(req.query.q);
  const status = REQUEST_STATUSES.includes(String(req.query.status)) ? String(req.query.status) : '';
  const where = [];
  const params = [];
  if (q) {
    where.push(`(lr.ref ILIKE ? OR lr.title ILIKE ? OR u.name ILIKE ? OR u.email ILIKE ?)`);
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) { where.push(`lr.status = ?`); params.push(status); }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const rows = await all(`${ADMIN_REQUEST_SELECT} ${whereSql} ORDER BY lr.created_at DESC, lr.id DESC LIMIT 250`, params);
  res.json({ requests: rows.map(serializeAdminRequestRow), query: { q, status } });
}));

app.get('/api/admin/requests/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const row = await one(`${ADMIN_REQUEST_SELECT} WHERE lr.id = ?`, [id]);
  if (!row) throw new HttpError(404, 'Request not found.');
  const profileRow = await one(`SELECT * FROM borrower_profiles WHERE user_id = ?`, [row.borrower_id]);
  const docs = await listRequestDocs(row.id);
  const offerRows = await all(
    `SELECT * FROM offers WHERE request_id = ? ORDER BY CASE status WHEN 'accepted' THEN 0 ELSE 1 END, created_at DESC, id DESC`,
    [row.id]
  );
  const offers = [];
  for (const offer of offerRows) offers.push(await serializeOffer(offer));
  const events = (await all(`SELECT * FROM events WHERE request_id = ? ORDER BY created_at ASC, id ASC`, [row.id])).map((event) => ({
    id: event.id, actorRole: event.actor_role, actorName: event.actor_name, type: event.type, text: event.text, createdAt: event.created_at,
  }));
  const firstLookLender = row.first_look_lender_id ? await getInstitution(row.first_look_lender_id) : null;
  res.json({
    request: serializeAdminRequestRow(row),
    borrower: {
      id: row.borrower_id,
      name: row.borrower_name,
      email: row.borrower_email,
      profile: profileRow ? profilePayload(profileRow) : null,
    },
    firstLookLender: serializeInstitution(firstLookLender),
    documents: docs.map(serializeDoc),
    offers,
    events,
    acceptedOfferId: row.accepted_offer_id || null,
  });
}));

app.post('/api/admin/requests/:id/withdraw', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const reason = cleanText(req.body?.reason, 240, 'Reason', { required: true });
  if (reason.length < 3) throw new HttpError(400, 'Give a short reason for taking down the request.');
  await withTx(async () => {
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ? FOR UPDATE`, [id]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (reqRow.status !== 'open') throw new HttpError(409, 'Only an open request can be taken down.');
    const now = nowIso();
    await run(`UPDATE loan_requests SET status = 'withdrawn', updated_at = ? WHERE id = ?`, [now, id]);
    const activeOffers = await all(`SELECT * FROM offers WHERE request_id = ? AND status = 'active'`, [id]);
    await run(`UPDATE offers SET status = 'withdrawn', updated_at = ? WHERE request_id = ? AND status = 'active'`, [now, id]);
    await addEvent(id, 'admin', req.user.name, 'admin_withdrawn', `Vouch operations removed this request. Reason: ${reason}`, now);
    await notify(reqRow.borrower_id, {
      type: 'withdrawn',
      title: 'Your request was removed by Vouch',
      body: `${reqRow.ref} was taken down by the Vouch team. Reason: ${reason}`,
      link: `/app/requests/${id}`,
      at: now,
    });
    for (const offer of activeOffers) {
      await notify(offer.lender_user_id, {
        type: 'withdrawn',
        title: 'A request was taken down',
        body: `${reqRow.ref} was removed by Vouch operations. Your proposal is no longer active.`,
        link: `/lender/requests/${id}`,
        at: now,
      });
    }
    await logAdminAction(req.user, 'request.withdrawn', 'request', id, `Took down request ${reqRow.ref} (${reqRow.title}).`, { reason, activeOffers: activeOffers.length });
  });
  res.json({ ok: true });
}));

app.get('/api/admin/offers', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const q = cleanQuery(req.query.q);
  const status = OFFER_STATUSES.includes(String(req.query.status)) ? String(req.query.status) : '';
  const where = [];
  const params = [];
  if (q) {
    where.push(`(lr.ref ILIKE ? OR lr.title ILIKE ? OR i.name ILIKE ?)`);
    params.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (status) { where.push(`o.status = ?`); params.push(status); }
  const rows = await all(
    `SELECT o.*, lr.ref AS req_ref, lr.title AS req_title, lr.status AS req_status, lr.amount_cents AS req_amount_cents,
       i.name AS lender_name, i.type AS lender_type, i.accent AS lender_accent, i.initials AS lender_initials, i.verified AS lender_verified
     FROM offers o JOIN loan_requests lr ON lr.id = o.request_id JOIN institutions i ON i.id = o.lender_id
     ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY o.created_at DESC, o.id DESC LIMIT 250`,
    params
  );
  res.json({ offers: rows.map(serializeAdminOfferRow), query: { q, status } });
}));

app.get('/api/admin/audit', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const q = cleanQuery(req.query.q);
  const action = cleanQuery(req.query.action);
  const from = cleanQuery(req.query.from);
  const to = cleanQuery(req.query.to);
  const clauses = [];
  const params = [];
  if (q) {
    clauses.push(`(summary ILIKE ? OR action ILIKE ? OR admin_name ILIKE ? OR admin_email ILIKE ? OR target_type ILIKE ? OR target_id ILIKE ?)`);
    params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  if (action) { clauses.push(`action ILIKE ?`); params.push(`%${action}%`); }
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) { clauses.push(`created_at >= ?`); params.push(`${from}T00:00:00.000Z`); }
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { clauses.push(`created_at < ?`); params.push(new Date(new Date(`${to}T00:00:00.000Z`).getTime() + 86400000).toISOString()); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await all(`SELECT * FROM admin_audit_log ${where} ORDER BY created_at DESC, id DESC LIMIT 200`, params);
  const total = (await one(`SELECT COUNT(*)::int AS count FROM admin_audit_log`)).count;
  res.json({
    entries: rows.map((entry) => ({
      id: entry.id,
      adminUserId: entry.admin_user_id,
      adminName: entry.admin_name,
      adminEmail: entry.admin_email,
      action: entry.action,
      targetType: entry.target_type,
      targetId: entry.target_id,
      summary: entry.summary,
      metadata: entry.metadata,
      createdAt: entry.created_at,
    })),
    total,
  });
}));

app.get('/api/admin/documents/:id/file', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const doc = await one(`SELECT * FROM documents WHERE id = ?`, [Number(req.params.id)]);
  if (!doc || doc.deleted_at) throw new HttpError(404, 'Document not found.');
  if (!doc.file_data) throw new HttpError(404, 'The document file is missing from storage.');
  const owner = await one(`SELECT id, name, email FROM users WHERE id = ?`, [doc.user_id]);
  const plain = decryptBuffer(doc.file_data, doc.encryption_iv, doc.encryption_tag, doc.encryption_version || 0);
  await logAdminAction(
    req.user,
    'document.viewed',
    'document',
    doc.id,
    `Viewed document "${doc.title}" from ${owner?.name || 'unknown'} (${owner?.email || 'unknown'}).`,
    { ownerId: doc.user_id, ownerEmail: owner?.email || '', kind: doc.kind }
  );
  await run(
    `INSERT INTO document_access_log (document_id, user_id, actor_role, actor_name, actor_email, action, ip, user_agent, metadata, created_at) VALUES (?, ?, 'admin', ?, ?, 'view', ?, ?, ?::jsonb, ?)`,
    [doc.id, req.user.id, req.user.name, req.user.email, clientIp(req), userAgent(req), JSON.stringify({ via: 'admin_legacy_file' }), nowIso()]
  ).catch(() => {});
  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${doc.original_name.replace(/["\\]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(plain);
}));

app.get('/api/admin/admins', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
  const rows = await all(`SELECT id, name, email, created_at, suspended_at FROM users WHERE role = 'admin' ORDER BY created_at ASC, id ASC`);
  res.json({ admins: rows.map((admin) => ({ ...serializeAdmin(admin), suspendedAt: admin.suspended_at || null })) });
}));

app.post('/api/admin/admins', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const name = cleanText(req.body?.name, 80, 'Name', { required: true });
  if (name.length < 2) throw new HttpError(400, 'Enter the full name.');
  const email = cleanEmail(req.body?.email);
  const password = String(req.body?.password ?? '');
  if (password.length < 10) throw new HttpError(400, 'Use at least 10 characters for the admin password.');
  if (password.length > 128) throw new HttpError(400, 'That password is too long.');
  if (await one(`SELECT id FROM users WHERE email = ?`, [email])) {
    throw new HttpError(409, 'An account already exists for that email.');
  }
  const id = await insert(
    `INSERT INTO users (email, password_hash, name, role, created_at) VALUES (?, ?, ?, 'admin', ?)`,
    [email, hashPassword(password), name, nowIso()]
  );
  await logAdminAction(req.user, 'admin.created', 'admin', id, `Added ${name} (${email}) as an admin operator.`, { email });
  const created = await one(`SELECT id, name, email, created_at FROM users WHERE id = ?`, [id]);
  res.status(201).json({ admin: serializeAdmin(created) });
}));

app.post('/api/admin/account/password', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const currentPassword = String(req.body?.currentPassword ?? '');
  const newPassword = String(req.body?.newPassword ?? '');
  const account = await one(`SELECT * FROM users WHERE id = ?`, [req.user.id]);
  if (!account || !verifyPassword(currentPassword, account.password_hash)) {
    throw new HttpError(400, 'Your current password is not correct.');
  }
  if (newPassword.length < 10) throw new HttpError(400, 'Use at least 10 characters for the new password.');
  if (newPassword.length > 128) throw new HttpError(400, 'That password is too long.');
  const token = req.cookies?.vouch_session;
  await run(`UPDATE users SET password_hash = ? WHERE id = ?`, [hashPassword(newPassword), req.user.id]);
  if (token) await run(`DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?`, [req.user.id, hashToken(token)]);
  await logAdminAction(req.user, 'admin.password_changed', 'admin', req.user.id, `${req.user.name} changed their admin password.`);
  res.json({ ok: true });
}));

app.post('/api/admin/announcements', auth, requireRole('admin'), asyncRoute(async (req, res) => {
  const audience = String(req.body?.audience ?? 'all');
  if (!['all', 'borrowers', 'lenders'].includes(audience)) throw new HttpError(400, 'Choose a valid audience.');
  const title = cleanText(req.body?.title, 90, 'Title', { required: true });
  const body = cleanText(req.body?.body, 500, 'Message', { required: true });
  let sql = `SELECT id FROM users WHERE suspended_at IS NULL AND role <> 'admin'`;
  const params = [];
  if (audience === 'borrowers') { sql += ` AND role = 'borrower'`; }
  if (audience === 'lenders') { sql += ` AND role = 'lender'`; }
  const recipients = await all(sql, params);
  const at = nowIso();
  for (const recipient of recipients) {
    await notify(recipient.id, { type: 'info', title, body, link: '', at });
  }
  await logAdminAction(
    req.user,
    'announcement.sent',
    'announcement',
    0,
    `Sent announcement "${title}" to ${recipients.length} ${audience === 'all' ? 'users' : audience}.`,
    { audience, recipients: recipients.length }
  );
  res.json({ ok: true, recipients: recipients.length });
}));

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

function serializeNotification(n) {
  return {
    id: n.id, type: n.type, title: n.title, body: n.body, link: n.link,
    readAt: n.read_at, createdAt: n.created_at,
  };
}

app.get('/api/notifications', auth, asyncRoute(async (req, res) => {
  const rows = await all(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 30`, [req.user.id]);
  const unreadCount = (await one(`SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = ? AND read_at IS NULL`, [req.user.id])).count;
  res.json({ notifications: rows.map(serializeNotification), unreadCount });
}));

app.post('/api/notifications/:id/read', auth, asyncRoute(async (req, res) => {
  const n = await one(`SELECT * FROM notifications WHERE id = ? AND user_id = ?`, [Number(req.params.id), req.user.id]);
  if (!n) throw new HttpError(404, 'Notification not found.');
  await run(`UPDATE notifications SET read_at = COALESCE(read_at, ?) WHERE id = ?`, [nowIso(), n.id]);
  res.json({ ok: true });
}));

app.post('/api/notifications/read-all', auth, asyncRoute(async (req, res) => {
  await run(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL`, [nowIso(), req.user.id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Extension routes: security, legal, vault, closing, negotiations, disputes, admin tools
// ---------------------------------------------------------------------------

registerExtensionRoutes(app, {
  asyncRoute, HttpError, nowIso, cleanText, cleanEmail, cleanQuery, intInRange, auth, requireRole, requirePermission, requireInstitution,
  getInstitution, serializeInstitution, serializeOffer, serializeDoc, serializeAdmin, serializeAdminUserRow,
  serializeAdminRequestRow, serializeAdminOfferRow, adminInstitutionSummary, userPayload, logAdminAction, formatMoney,
  validateOfferBody, offerBase, canLenderAccessDocs, firstLookInfo, upload, startSession, createTwoFactorChallenge, requireConsent,
});

// ---------------------------------------------------------------------------
// Static app + errors
// ---------------------------------------------------------------------------

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR, { index: false }));
  app.get('*', (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
}

app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'That file is larger than 4 MB. Choose a smaller file.'
      : err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE'
        ? 'You can attach up to 3 files to one message.'
        : 'Check the files and try the upload again.';
    return res.status(400).json({ error: message });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.type === 'entity.parse.failed' || err?.status === 400 || err?.statusCode === 400 || /^Invalid JSON$/i.test(String(err?.message || ''))) {
    return res.status(400).json({ error: 'Send a valid JSON body.' });
  }
  if (err?.type === 'entity.too.large' || err?.status === 413 || err?.statusCode === 413) {
    return res.status(413).json({ error: 'The request body is too large.' });
  }
  if (err?.type === 'charset.unsupported' || err?.type === 'encoding.unsupported') return res.status(415).json({ error: 'Send the request body as UTF-8 JSON.' });
  if (err?.code === '23505') return res.status(409).json({ error: 'That record already exists. Refresh and try again.' });
  console.error(err);
  void insert(
    `INSERT INTO error_events (source, level, message, stack, path, method, metadata, created_at) VALUES ('server', 'error', ?, ?, ?, ?, ?::jsonb, ?)`,
    [String(err?.message || 'Unknown error').slice(0, 500), String(err?.stack || '').slice(0, 4000), String(_req?.originalUrl || '').slice(0, 300), String(_req?.method || ''), JSON.stringify({ code: err?.code || '' }), nowIso()]
  ).catch(() => {});
  return res.status(500).json({ error: 'Something went wrong on our side. Please try again.' });
});

let dbReady = null;

export function ensureDb() {
  if (!dbReady) {
    dbReady = initDb().catch((error) => {
      dbReady = null;
      throw error;
    });
  }
  return dbReady;
}

export { app };
export default app;

async function start() {
  await ensureDb();
  const server = app.listen(PORT, HOST, () => {
    console.log(`Vouch API running on port ${PORT} (PostgreSQL)`);
  });
  const shutdown = () => {
    server.close(() => {
      pool.end().finally(() => process.exit(0));
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  start().catch((error) => {
    console.error('Vouch failed to start:', error);
    process.exit(1);
  });
}
