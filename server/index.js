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
import { hashPassword, verifyPassword, newToken, hashToken, initialsFromName, slugify } from './security.js';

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
// Default currency for all money values. Amounts are stored in minor units (100 ngwee per kwacha).
const CURRENCY = { code: 'ZMW', symbol: 'K', locale: 'en-ZM' };
const ALLOWED_MIME = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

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
  const user = await one(`SELECT id, email, name, role, institution_id, created_at FROM users WHERE id = ?`, [userId]);
  if (!user) throw new HttpError(401, 'Your session is no longer valid.');
  const result = {
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      institutionId: user.institution_id || null,
    },
  };
  if (user.role === 'borrower') {
    const profile = await one(`SELECT * FROM borrower_profiles WHERE user_id = ?`, [user.id]);
    result.profile = profilePayload(profile);
  } else {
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
  };
}

function listRequestDocs(requestId) {
  return all(
    `SELECT d.id, d.user_id, d.kind, d.title, d.original_name, d.stored_name, d.mime_type, d.size_bytes, d.created_at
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
    status: r.status,
    firstLook: await firstLookInfo(r),
    publishedAt: r.published_at,
    expiresAt: r.expires_at,
    acceptedOfferId: r.accepted_offer_id,
    acceptedAt: r.accepted_at,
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

async function startSession(res, userId) {
  const token = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000);
  await run(`INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`, [
    hashToken(token), userId, expires.toISOString(), nowIso(),
  ]);
  res.cookie('vouch_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true',
    maxAge: SESSION_DAYS * 86400000,
    path: '/',
  });
}

async function auth(req, _res, next) {
  try {
    const token = req.cookies?.vouch_session;
    if (!token) throw new HttpError(401, 'Please sign in to continue.');
    const session = await one(
      `SELECT s.expires_at, u.id, u.email, u.name, u.role, u.institution_id
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`,
      [hashToken(token)]
    );
    if (!session || new Date(session.expires_at).getTime() <= Date.now()) {
      throw new HttpError(401, 'Your session has expired. Please sign in again.');
    }
    req.user = {
      id: session.id,
      email: session.email,
      name: session.name,
      role: session.role,
      institutionId: session.institution_id,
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

app.use('/api', (req, _res, next) => {
  refreshStates().then(() => next(), next);
});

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
  const user = await one(`SELECT * FROM users WHERE email = ?`, [email]);
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new HttpError(401, 'That email and password do not match.');
  }
  await startSession(res, user.id);
  res.json(await userPayload(user.id));
}));

const ACCENTS = ['#163C2E', '#3157D5', '#FF6B45', '#7A4BD6', '#0F766E', '#B45309', '#9D174D'];

app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const name = cleanText(req.body?.name, 80, 'Name', { required: true });
  if (name.length < 2) throw new HttpError(400, 'Enter your full name.');
  const email = cleanEmail(req.body?.email);
  const password = String(req.body?.password ?? '');
  if (password.length < 8) throw new HttpError(400, 'Use at least 8 characters for your password.');
  if (password.length > 128) throw new HttpError(400, 'Your password is too long.');
  const role = req.body?.role === 'lender' ? 'lender' : 'borrower';
  if (await one(`SELECT id FROM users WHERE email = ?`, [email])) {
    throw new HttpError(409, 'An account already exists for that email. Try signing in.');
  }

  const passwordHash = hashPassword(password);
  const createdAt = nowIso();

  if (role === 'borrower') {
    const userId = await withTx(async () => {
      const id = await insert(
        `INSERT INTO users (email, password_hash, name, role, created_at) VALUES (?, ?, ?, 'borrower', ?)`,
        [email, passwordHash, name, createdAt]
      );
      await run(`INSERT INTO borrower_profiles (user_id, onboarded) VALUES (?, FALSE)`, [id]);
      return id;
    });
    await startSession(res, userId);
    return res.status(201).json(await userPayload(userId));
  }

  const institutionName = cleanText(req.body?.institutionName, 80, 'Institution name', { required: true });
  if (institutionName.length < 2) throw new HttpError(400, 'Enter your institution name.');
  const institutionType = cleanText(req.body?.institutionType, 40, 'Institution type', { required: true }) || 'Other';
  let slug = slugify(institutionName);
  if (await one(`SELECT id FROM institutions WHERE slug = ?`, [slug])) {
    slug = `${slug}-${crypto.randomBytes(2).toString('hex')}`;
  }
  const countRow = await one(`SELECT COUNT(*)::int AS count FROM institutions`);
  const accent = ACCENTS[countRow.count % ACCENTS.length];
  const created = await withTx(async () => {
    const institutionId = await insert(
      `INSERT INTO institutions (name, slug, type, tagline, about, accent, initials, verified, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, TRUE, ?)`,
      [
        institutionName, slug, institutionType,
        `${institutionType} on Vouch.`,
        `${institutionName} is a registered lender on the Vouch marketplace.`,
        accent, initialsFromName(institutionName), createdAt,
      ]
    );
    return insert(
      `INSERT INTO users (email, password_hash, name, role, institution_id, created_at) VALUES (?, ?, ?, 'lender', ?, ?)`,
      [email, passwordHash, name, institutionId, createdAt]
    );
  });
  await startSession(res, created);
  return res.status(201).json(await userPayload(created));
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
  const creditBand = cleanText(body.creditBand, 20, 'Credit band', { required: true });
  if (!CREDIT_BANDS.includes(creditBand)) throw new HttpError(400, 'Choose a valid credit band.');

  await run(
    `UPDATE borrower_profiles SET location = ?, occupation = ?, employer = ?, employment_type = ?, monthly_income_cents = ?, monthly_debts_cents = ?, credit_band = ?, onboarded = TRUE WHERE user_id = ?`,
    [location, occupation, employer, employmentType, monthlyIncomeCents, monthlyDebtsCents, creditBand, req.user.id]
  );
  res.json(await userPayload(req.user.id));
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

app.get('/api/documents', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
  const docs = await all(
    `SELECT ${DOC_META_COLUMNS} FROM documents WHERE user_id = ? ORDER BY created_at DESC, id DESC`,
    [req.user.id]
  );
  res.json({ documents: docs.map(serializeDoc) });
}));

app.post('/api/documents', auth, requireRole('borrower'), upload.single('file'), asyncRoute(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'Choose a file to upload.');
  const kind = cleanText(req.body?.kind, 30, 'Document type', { required: true });
  if (!DOC_KINDS.includes(kind)) throw new HttpError(400, 'Choose a valid document type.');
  const originalName = path.basename(String(req.file.originalname || 'document')).replace(/[\u0000-\u001f]/g, '').slice(0, 160) || 'document';
  const title = cleanText(req.body?.title, 100, 'Document title') || originalName.replace(/\.[^.]+$/, '').slice(0, 100);
  const countRow = await one(`SELECT COUNT(*)::int AS count FROM documents WHERE user_id = ?`, [req.user.id]);
  if (countRow.count >= 30) throw new HttpError(400, 'Your vault can hold up to 30 documents. Remove one to add another.');
  const createdAt = nowIso();
  const storedName = `${crypto.randomUUID()}${ALLOWED_MIME[req.file.mimetype]}`;
  const docId = await insert(
    `INSERT INTO documents (user_id, kind, title, original_name, stored_name, mime_type, size_bytes, file_data, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [req.user.id, kind, title, originalName, storedName, req.file.mimetype, req.file.size, req.file.buffer, createdAt]
  );
  const doc = await one(`SELECT ${DOC_META_COLUMNS} FROM documents WHERE id = ?`, [docId]);
  res.status(201).json({ document: serializeDoc(doc) });
}));

app.get('/api/documents/:id/file', auth, asyncRoute(async (req, res) => {
  const doc = await one(`SELECT * FROM documents WHERE id = ?`, [Number(req.params.id)]);
  if (!doc) throw new HttpError(404, 'Document not found.');

  let allowed = doc.user_id === req.user.id;
  if (!allowed && req.user.role === 'lender' && req.user.institutionId) {
    const requests = await all(
      `SELECT lr.* FROM loan_requests lr JOIN request_documents rd ON rd.request_id = lr.id WHERE rd.document_id = ?`,
      [doc.id]
    );
    for (const requestRow of requests) {
      if (await canLenderAccessDocs(requestRow, req.user.institutionId)) {
        allowed = true;
        break;
      }
    }
  }
  if (!allowed) throw new HttpError(403, 'This document is locked for your account.');
  if (!doc.file_data) throw new HttpError(404, 'The document file is missing from storage.');

  res.setHeader('Content-Type', doc.mime_type);
  res.setHeader('Content-Disposition', `inline; filename="${doc.original_name.replace(/["\\]/g, '_')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(doc.file_data);
}));

app.delete('/api/documents/:id', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
  const doc = await one(`SELECT id FROM documents WHERE id = ? AND user_id = ?`, [Number(req.params.id), req.user.id]);
  if (!doc) throw new HttpError(404, 'Document not found.');
  const attached = (await one(`SELECT COUNT(*)::int AS count FROM request_documents WHERE document_id = ?`, [doc.id])).count;
  if (attached > 0) throw new HttpError(409, 'This document is attached to a request. Keep it in your vault so the request record stays complete.');
  await run(`DELETE FROM documents WHERE id = ?`, [doc.id]);
  res.json({ ok: true });
}));

// ---------------------------------------------------------------------------
// Borrower dashboard
// ---------------------------------------------------------------------------

app.get('/api/borrower/dashboard', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
  const profileRow = await one(`SELECT * FROM borrower_profiles WHERE user_id = ?`, [req.user.id]);
  const docs = await all(
    `SELECT ${DOC_META_COLUMNS} FROM documents WHERE user_id = ? ORDER BY created_at DESC, id DESC`,
    [req.user.id]
  );
  const requests = await all(`SELECT * FROM loan_requests WHERE borrower_id = ? ORDER BY created_at DESC, id DESC`, [req.user.id]);

  const requestCards = [];
  for (const r of requests) {
    const offers = await all(`SELECT * FROM offers WHERE request_id = ? ORDER BY apr_bps ASC, id ASC`, [r.id]);
    const liveOffers = offers.filter((o) => o.status === 'active');
    const acceptedOffer = offers.find((o) => o.status === 'accepted') || null;
    const best = liveOffers[0] || null;
    const accepted = acceptedOffer ? await serializeOffer(acceptedOffer) : null;
    const bestInstitution = best ? await getInstitution(best.lender_id) : null;
    requestCards.push({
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

app.post('/api/requests', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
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

  const rawIds = req.body?.documentIds;
  if (!Array.isArray(rawIds) || rawIds.length < 1) throw new HttpError(400, 'Attach at least one document as proof.');
  if (rawIds.length > 6) throw new HttpError(400, 'Attach up to 6 documents to a request.');
  const documentIds = [...new Set(rawIds.map((id) => Number(id)))];
  if (documentIds.some((id) => !Number.isInteger(id))) throw new HttpError(400, 'One of the selected documents is not valid.');
  for (const docId of documentIds) {
    const owned = await one(`SELECT id FROM documents WHERE id = ? AND user_id = ?`, [docId, req.user.id]);
    if (!owned) throw new HttpError(400, 'One of the selected documents could not be found in your vault.');
  }
  const incomeProof = (await one(
    `SELECT COUNT(*)::int AS count FROM documents WHERE user_id = ? AND id IN (${documentIds.map(() => '?').join(',')}) AND kind IN ('payslip','contract','deal','bank_statement')`,
    [req.user.id, ...documentIds]
  )).count;
  if (!incomeProof) throw new HttpError(400, 'Attach at least one proof of income: a payslip, contract, signed deal or bank statement.');

  const now = nowIso();
  const expiresAt = new Date(Date.now() + offerWindowHours * 3600000).toISOString();
  let ref = makeRef();
  while (await one(`SELECT id FROM loan_requests WHERE ref = ?`, [ref])) ref = makeRef();

  const id = await withTx(async () => {
    const requestId = await insert(
      `INSERT INTO loan_requests (borrower_id, ref, title, purpose_category, note, amount_cents, term_months, status, published_at, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
      [req.user.id, ref, title, purposeCategory, note, amountCents, termMonths, now, expiresAt, now, now]
    );
    for (const docId of documentIds) {
      await run(`INSERT INTO request_documents (request_id, document_id) VALUES (?, ?)`, [requestId, docId]);
    }
    await addEvent(requestId, 'borrower', req.user.name, 'published', `${req.user.name} published this request to registered lenders.`, now);
    return requestId;
  });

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

app.post('/api/requests/:id/claim', auth, requireRole('lender'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  const requestId = Number(req.params.id);
  const result = await withTx(async () => {
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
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
      `UPDATE loan_requests SET first_look_lender_id = ?, first_look_claimed_at = ?, first_look_expires_at = ?, updated_at = ?
       WHERE id = ? AND status = 'open' AND first_look_lender_id IS NULL`,
      [lenderId, now, expiresAt, now, requestId]
    );
    if (!changed.rowCount) throw new HttpError(409, 'Another lender claimed the first look just before you. Refresh the deal to see the live status.');
    const inst = await getInstitution(lenderId);
    await addEvent(requestId, 'lender', inst.name, 'first_look', `${inst.name} claimed the 15-minute first look.`, now);
    await notify(reqRow.borrower_id, {
      type: 'first_look',
      title: `${inst.name} is reviewing your request`,
      body: 'They hold a 15-minute first look before bidding opens to every lender.',
      link: `/app/requests/${requestId}`,
      at: now,
    });
    const updated = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    return { firstLook: await firstLookInfo(updated, lenderId) };
  });
  res.json(result);
}));

app.post('/api/requests/:id/withdraw', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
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

app.post('/api/requests/:id/offers', auth, requireRole('lender'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  const requestId = Number(req.params.id);
  const offerId = await withTx(async () => {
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
      `INSERT INTO offers (request_id, lender_id, lender_user_id, amount_cents, rate_bps, term_months, fee_bps, monthly_payment_cents, apr_bps, total_interest_cents, total_cost_cents, note, status, valid_until, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      [o.request_id, o.lender_id, o.lender_user_id, o.amount_cents, o.rate_bps, o.term_months, o.fee_bps, o.monthly_payment_cents, o.apr_bps, o.total_interest_cents, o.total_cost_cents, o.note, o.valid_until, now, o.updated_at]
    );
    const inst = await getInstitution(lenderId);
    await addEvent(requestId, 'lender', inst.name, 'offer', `${inst.name} submitted a proposal.`, now);
    await notify(reqRow.borrower_id, {
      type: 'offer',
      title: `New proposal from ${inst.name}`,
      body: `${(values.rateBps / 100).toFixed(2)}% rate · ${formatMoney(Number(o.monthly_payment_cents))}/mo for ${values.termMonths} months.`,
      link: `/app/requests/${requestId}`,
      at: now,
    });
    return id;
  });
  const created = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
  res.status(201).json({ offer: await serializeOffer(created) });
}));

app.patch('/api/offers/:id', auth, requireRole('lender'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  const offerId = Number(req.params.id);
  await withTx(async () => {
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
    await notify(reqRow.borrower_id, {
      type: 'offer',
      title: `${inst.name} updated its proposal`,
      body: `New terms: ${(values.rateBps / 100).toFixed(2)}% rate · ${formatMoney(Number(o.monthly_payment_cents))}/mo.`,
      link: `/app/requests/${reqRow.id}`,
      at: o.updated_at,
    });
  });
  const updated = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
  res.json({ offer: await serializeOffer(updated) });
}));

function formatMoney(cents) {
  const value = Number(cents) || 0;
  return `${value < 0 ? '-' : ''}${CURRENCY.symbol}${Math.round(Math.abs(value) / 100).toLocaleString(CURRENCY.locale)}`;
}

app.post('/api/offers/:id/withdraw', auth, requireRole('lender'), asyncRoute(async (req, res) => {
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

app.post('/api/offers/:id/accept', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
  const offerId = Number(req.params.id);
  const requestId = await withTx(async () => {
    const offer = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
    if (!offer) throw new HttpError(404, 'Proposal not found.');
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [offer.request_id]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You can only accept a proposal on your own request.');
    if (reqRow.status !== 'open') throw new HttpError(409, 'This request is no longer open. No offer can be accepted.');
    if (offer.status !== 'active') throw new HttpError(409, 'That proposal is no longer live. Choose another live offer.');
    if (new Date(offer.valid_until).getTime() <= Date.now()) throw new HttpError(409, 'That proposal has expired. Ask the lender for fresh terms.');

    const now = nowIso();
    const others = await all(`SELECT * FROM offers WHERE request_id = ? AND id <> ? AND status = 'active'`, [reqRow.id, offer.id]);
    await run(`UPDATE offers SET status = 'accepted', updated_at = ? WHERE id = ?`, [now, offer.id]);
    await run(`UPDATE offers SET status = 'declined', updated_at = ? WHERE request_id = ? AND id <> ? AND status = 'active'`, [now, reqRow.id, offer.id]);
    await run(`UPDATE loan_requests SET status = 'funded', accepted_offer_id = ?, accepted_at = ?, updated_at = ? WHERE id = ?`, [offer.id, now, now, reqRow.id]);

    const winner = await getInstitution(offer.lender_id);
    await addEvent(reqRow.id, 'borrower', req.user.name, 'accepted', `${req.user.name} accepted ${winner.name}’s proposal. The request is funded.`, now);
    await notify(offer.lender_user_id, {
      type: 'won',
      title: 'You won the deal',
      body: `${reqRow.ref} was accepted at ${(offer.apr_bps / 100).toFixed(2)}% APR for ${formatMoney(offer.amount_cents)}.`,
      link: `/lender/requests/${reqRow.id}`,
      at: now,
    });
    await notify(reqRow.borrower_id, {
      type: 'accepted',
      title: 'Your loan is funded',
      body: `You accepted ${winner.name}’s proposal for ${formatMoney(offer.amount_cents)}.`,
      link: `/app/requests/${reqRow.id}`,
      at: now,
    });
    for (const other of others) {
      await notify(other.lender_user_id, {
        type: 'lost',
        title: 'Request funded with another lender',
        body: `${reqRow.ref} is now closed. The borrower accepted a different proposal.`,
        link: `/lender/requests/${reqRow.id}`,
        at: now,
      });
    }
    return reqRow.id;
  });
  res.json({ ok: true, requestId });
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

app.get('/api/lender/market', auth, requireRole('lender'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  const rows = await all(`SELECT * FROM loan_requests WHERE status = 'open' ORDER BY published_at DESC, id DESC`);
  const requests = await Promise.all(rows.map((r) => buildMarketItem(r, lenderId)));
  res.json({ requests, now: nowIso() });
}));

app.get('/api/lender/proposals', auth, requireRole('lender'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  const rows = await all(`SELECT * FROM offers WHERE lender_id = ? ORDER BY created_at DESC, id DESC`, [lenderId]);
  const items = [];
  for (const row of rows) {
    const requestRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [row.request_id]);
    items.push(await proposalRow(row, requestRow));
  }
  res.json({ proposals: items });
}));

app.get('/api/lender/dashboard', auth, requireRole('lender'), asyncRoute(async (req, res) => {
  const lenderId = requireInstitution(req);
  const institution = serializeInstitution(await getInstitution(lenderId));
  const marketRows = await all(`SELECT * FROM loan_requests WHERE status = 'open' ORDER BY published_at DESC, id DESC`);
  const market = await Promise.all(marketRows.map((r) => buildMarketItem(r, lenderId)));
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
      : 'Upload one file at a time.';
    return res.status(400).json({ error: message });
  }
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  if (err?.code === '23505') return res.status(409).json({ error: 'That record already exists. Refresh and try again.' });
  console.error(err);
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
