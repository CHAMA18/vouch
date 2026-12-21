import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import PDFDocument from 'pdfkit';
import { hashPassword } from './security.js';
import { offerMath, dtiBps } from './finance.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
try {
  process.loadEnvFile?.(path.join(__dirname, '..', '.env'));
} catch {
  // .env is optional; production uses environment variables from the host.
}

const connectionString = process.env.DATABASE_URL || 'postgresql://localhost:5432/vouch';
const isLocal = /^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)/.test(connectionString);
const useSsl = process.env.PGSSL === 'true' || (!isLocal && process.env.PGSSL !== 'false');

export const pool = new pg.Pool({
  connectionString,
  ssl: useSsl ? { rejectUnauthorized: false } : false,
  max: Number(process.env.PG_POOL_MAX) || 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

const txStore = new AsyncLocalStorage();

// Query helpers accept `?` placeholders to keep call sites compact and convert them to PostgreSQL `$n` positions.
function toPg(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${++index}`);
}

async function execute(sql, params = []) {
  const client = txStore.getStore() || pool;
  return client.query(toPg(sql), params);
}

export async function one(sql, params = []) {
  const result = await execute(sql, params);
  return result.rows[0] ?? null;
}

export async function all(sql, params = []) {
  const result = await execute(sql, params);
  return result.rows;
}

export async function run(sql, params = []) {
  return execute(sql, params);
}

export async function insert(sql, params = []) {
  const result = await execute(`${sql} RETURNING id`, params);
  return result.rows[0].id;
}

// Runs a callback inside a transaction. Any helper called inside automatically uses the same client.
export async function withTx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await txStore.run(client, fn);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* connection already closed */ }
    throw error;
  } finally {
    client.release();
  }
}

export const DOC_META_COLUMNS = 'id, user_id, kind, title, original_name, stored_name, mime_type, size_bytes, created_at';

export async function addEvent(requestId, actorRole, actorName, type, text, at = new Date().toISOString()) {
  await run(
    `INSERT INTO events (request_id, actor_role, actor_name, type, text, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [requestId, actorRole, actorName, type, text, at]
  );
}

export async function notify(userId, { type = 'info', title, body = '', link = '', at = new Date().toISOString() }) {
  await run(
    `INSERT INTO notifications (user_id, type, title, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, type, title, body, link, at]
  );
}

export function makeRef() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) out += alphabet[crypto.randomInt(alphabet.length)];
  return `VCH-${out}`;
}

function iso(ms) {
  return new Date(ms).toISOString();
}

async function makePdf(title, rows, footer) {
  const doc = new PDFDocument({ size: 'A4', margins: { top: 56, bottom: 56, left: 56, right: 56 } });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const finished = new Promise((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

  doc.rect(0, 0, 595.28, 112).fill('#0F2B21');
  doc.fillColor('#C8F169').font('Helvetica-Bold').fontSize(8).text('VOUCH  /  SPECIMEN DOCUMENT', 56, 36, { characterSpacing: 1.6 });
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(25).text(title, 56, 56, { width: 483 });
  doc.fillColor('#0A1410').font('Helvetica').fontSize(11);

  let y = 150;
  for (const [label, value] of rows) {
    doc.fillColor('#6B756F').font('Helvetica-Bold').fontSize(7.5).text(String(label).toUpperCase(), 56, y, { characterSpacing: 1.1 });
    doc.fillColor('#0A1410').font('Helvetica').fontSize(12).text(String(value), 56, y + 15, { width: 483 });
    y += 52;
  }
  doc.moveTo(56, y + 4).lineTo(539, y + 4).lineWidth(0.6).strokeColor('#D8D2C4').stroke();
  doc.fillColor('#6B756F').font('Helvetica-Oblique').fontSize(9).text(footer, 56, y + 22, { width: 483 });
  doc.fillColor('#9AA39D').font('Helvetica').fontSize(8).text('This is a demonstration document generated for the Vouch product demo. It is not a real financial or legal record.', 56, 770, { width: 483 });
  doc.end();
  return finished;
}

async function seed() {
  const now = Date.now();
  const password = hashPassword('demo1234');

  const institutionRows = [
    ['Northstar Bank', 'northstar-bank', 'Bank', 'Human underwriting. Same-day decisions.', 'A full-service bank lending to prime borrowers with a focus on speed and clarity. No early repayment penalties.', '#163C2E', 'NB'],
    ['Meridian Credit Union', 'meridian-credit-union', 'Credit union', 'Lower rates, owned by members.', 'A member-owned credit union. Profits go back to members, which is why our rates tend to stay sharp.', '#3157D5', 'MC'],
    ['Aster', 'aster', 'Digital lender', 'Clear offers. Money in hours.', 'A digital-first lender built for people who value a clean process and fast funding.', '#FF6B45', 'AS'],
    ['Harborline', 'harborline', 'Specialist lender', 'Built for consolidation and big plans.', 'A specialist lender that helps borrowers simplify high-interest debt and fund larger projects.', '#7A4BD6', 'HL'],
  ];
  const inst = {};
  for (const row of institutionRows) {
    inst[row[1]] = await insert(
      `INSERT INTO institutions (name, slug, type, tagline, about, accent, initials, verified, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, TRUE, ?)`,
      [...row, iso(now - 86400000 * 90)]
    );
  }

  const addUser = async (email, name, role, institutionId = null) => insert(
    `INSERT INTO users (email, password_hash, name, role, institution_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [email, password, name, role, institutionId, iso(now - 86400000 * 30)]
  );

  const northstarUser = await addUser('northstar@vouch.demo', 'Jordan Ellis', 'lender', inst['northstar-bank']);
  const meridianUser = await addUser('meridian@vouch.demo', 'Priya Shah', 'lender', inst['meridian-credit-union']);
  const asterUser = await addUser('aster@vouch.demo', 'Theo Martins', 'lender', inst['aster']);
  await addUser('harborline@vouch.demo', 'Sam Okafor', 'lender', inst['harborline']);

  const addBorrower = async (email, name, profile) => {
    const userId = await addUser(email, name, 'borrower');
    await run(
      `INSERT INTO borrower_profiles (user_id, location, occupation, employer, employment_type, monthly_income_cents, monthly_debts_cents, credit_band, onboarded)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, TRUE)`,
      [userId, profile.location, profile.occupation, profile.employer, profile.employmentType, profile.incomeCents, profile.debtsCents, profile.creditBand]
    );
    return userId;
  };

  const maya = await addBorrower('maya@vouch.demo', 'Maya Chen', {
    location: 'Austin, TX', occupation: 'Senior Product Designer', employer: 'Lumen Studio', employmentType: 'Full-time',
    incomeCents: 845000, debtsCents: 120000, creditBand: '740–779',
  });
  const elena = await addBorrower('elena@vouch.demo', 'Elena Rossi', {
    location: 'Denver, CO', occupation: 'Marketing Director', employer: 'Northwind Co', employmentType: 'Full-time',
    incomeCents: 690000, debtsCents: 48000, creditBand: '780–850',
  });
  const liam = await addBorrower('liam@vouch.demo', 'Liam Park', {
    location: 'Seattle, WA', occupation: 'Freelance Photographer', employer: 'Independent', employmentType: 'Self-employed',
    incomeCents: 720000, debtsCents: 30000, creditBand: '700–739',
  });
  const noah = await addBorrower('noah@vouch.demo', 'Noah Williams', {
    location: 'Portland, OR', occupation: 'Operations Manager', employer: 'Fieldnote Logistics', employmentType: 'Full-time',
    incomeCents: 540000, debtsCents: 65000, creditBand: '660–699',
  });

  const insertSeedDoc = async (userId, kind, title, fileName, pdfTitle, rows, footer) => {
    const buffer = await makePdf(pdfTitle, rows, footer);
    const storedName = `${crypto.randomUUID()}.pdf`;
    return insert(
      `INSERT INTO documents (user_id, kind, title, original_name, stored_name, mime_type, size_bytes, file_data, created_at)
       VALUES (?, ?, ?, ?, ?, 'application/pdf', ?, ?, ?)`,
      [userId, kind, title, fileName, storedName, buffer.length, buffer, iso(Date.now() - 86400000 * 2)]
    );
  };

  // Maya's documents
  const mayaPayslip = await insertSeedDoc(maya, 'payslip', 'Payslip — November 2026', 'Maya_Chen_Payslip_November_2026.pdf', 'Payslip · November 2026', [
    ['Employee', 'Maya Chen'], ['Employer', 'Lumen Studio LLC'], ['Pay period', '1–30 November 2026'],
    ['Gross pay', '$11,240.00'], ['Taxes & deductions', '$2,790.00'], ['Net pay', '$8,450.00'],
  ], 'Paid by direct deposit on 30 November 2026. Year-to-date gross earnings: $123,640.00.');
  const mayaContract = await insertSeedDoc(maya, 'contract', 'Employment contract — Lumen Studio', 'Lumen_Studio_Employment_Contract.pdf', 'Employment Agreement', [
    ['Employee', 'Maya Chen'], ['Employer', 'Lumen Studio LLC'], ['Role', 'Senior Product Designer'],
    ['Start date', '14 March 2023'], ['Base salary', '$134,880 per year'], ['Status', 'Full-time, permanent'],
  ], 'Signed by both parties. Notice period: 30 days. This specimen is provided for the Vouch product demonstration.');
  const mayaDeal = await insertSeedDoc(maya, 'deal', 'Signed retainer — Helios Studio', 'Helios_Studio_Retainer_Agreement.pdf', 'Client Retainer Agreement', [
    ['Client', 'Helios Studio Inc.'], ['Contractor', 'Maya Chen Design'], ['Scope', 'Brand system and product design sprint'],
    ['Contract value', '$14,500.00'], ['Term', '8 weeks, starting 5 January 2027'], ['Payment', '50% upfront, 50% on delivery'],
  ], 'Countersigned by Helios Studio on 12 December 2026. A copy of the signed statement of work is attached.');

  const attachDocs = async (requestId, docIds) => {
    for (const docId of docIds) {
      await run(`INSERT INTO request_documents (request_id, document_id) VALUES (?, ?)`, [requestId, docId]);
    }
  };

  const insertOffer = async (requestId, lenderId, lenderUserId, amountCents, rateBps, termMonths, feeBps, note, status, validUntil, createdAt, updatedAt = createdAt) => {
    const m = offerMath(amountCents, rateBps, termMonths, feeBps);
    return insert(
      `INSERT INTO offers (request_id, lender_id, lender_user_id, amount_cents, rate_bps, term_months, fee_bps, monthly_payment_cents, apr_bps, total_interest_cents, total_cost_cents, note, status, valid_until, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [requestId, lenderId, lenderUserId, amountCents, rateBps, termMonths, feeBps, m.monthlyPaymentCents, m.aprBps, m.totalInterestCents, m.totalCostCents, note, status, iso(validUntil), iso(createdAt), iso(updatedAt)]
    );
  };

  // Maya's live, open request with three competing proposals
  const mayaPublished = now - 86400000 * 0.22;
  const mayaRequest = await insert(
    `INSERT INTO loan_requests (borrower_id, ref, title, purpose_category, note, amount_cents, term_months, status, first_look_lender_id, first_look_claimed_at, first_look_expires_at, published_at, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)`,
    [
      maya, 'VCH-8K2M4Q', 'Consolidate two credit cards', 'Debt consolidation',
      'Two cards at 22.9% and 19.4%. I want one predictable monthly payment and a clear payoff date.',
      1800000, 36, inst['meridian-credit-union'], iso(mayaPublished + 600000), iso(mayaPublished + 600000 + 900000),
      iso(mayaPublished), iso(mayaPublished + 86400000), iso(mayaPublished), iso(now),
    ]
  );
  await attachDocs(mayaRequest, [mayaPayslip, mayaContract, mayaDeal]);

  await insertOffer(mayaRequest, inst['northstar-bank'], northstarUser, 1800000, 1040, 36, 150,
    'Prime pricing with no early repayment penalty. Funds available within one business day of signing.',
    'active', now + 43200000, now - 7200000);
  await insertOffer(mayaRequest, inst['meridian-credit-union'], meridianUser, 1800000, 920, 36, 100,
    'Member pricing with a 1% origination fee. Free extra payments whenever you like, and no prepayment penalty.',
    'active', now + 79200000, now - 4200000);
  await insertOffer(mayaRequest, inst['aster'], asterUser, 1750000, 970, 36, 200,
    'We can fund $17,500 as soon as today. Flexible due date and no early repayment fee.',
    'active', now + 72000000, now - 2400000);

  await addEvent(mayaRequest, 'borrower', 'Maya Chen', 'published', 'Maya published this request to verified lenders.', iso(mayaPublished));
  await addEvent(mayaRequest, 'lender', 'Meridian Credit Union', 'first_look', 'Meridian Credit Union claimed the 15-minute first look.', iso(mayaPublished + 600000));
  await addEvent(mayaRequest, 'system', 'Vouch', 'first_look_ended', 'First-look window ended. The request opened to all verified lenders.', iso(mayaPublished + 600000 + 900000));
  await addEvent(mayaRequest, 'lender', 'Northstar Bank', 'offer', 'Northstar Bank submitted a proposal.', iso(now - 7200000));
  await addEvent(mayaRequest, 'lender', 'Meridian Credit Union', 'offer', 'Meridian Credit Union submitted a proposal.', iso(now - 4200000));
  await addEvent(mayaRequest, 'lender', 'Aster', 'offer', 'Aster submitted a proposal.', iso(now - 2400000));

  // Elena's fresh request: claimable first look
  const elenaPayslip = await insertSeedDoc(elena, 'payslip', 'Payslip — November 2026', 'Elena_Rossi_Payslip_November_2026.pdf', 'Payslip · November 2026', [
    ['Employee', 'Elena Rossi'], ['Employer', 'Northwind Co'], ['Pay period', '1–30 November 2026'],
    ['Gross pay', '$9,180.00'], ['Taxes & deductions', '$2,280.00'], ['Net pay', '$6,900.00'],
  ], 'Paid by direct deposit on 30 November 2026. Year-to-date gross earnings: $100,980.00.');
  const elenaContract = await insertSeedDoc(elena, 'contract', 'Employment contract — Northwind Co', 'Northwind_Co_Employment_Contract.pdf', 'Employment Agreement', [
    ['Employee', 'Elena Rossi'], ['Employer', 'Northwind Co'], ['Role', 'Marketing Director'],
    ['Start date', '2 September 2024'], ['Base salary', '$110,160 per year'], ['Status', 'Full-time, permanent'],
  ], 'Signed by both parties. Notice period: 45 days. This specimen is provided for the Vouch product demonstration.');
  const elenaDeal = await insertSeedDoc(elena, 'deal', 'Home renovation quote — Oak & Stone', 'Oak_Stone_Renovation_Quote.pdf', 'Signed Renovation Agreement', [
    ['Client', 'Elena Rossi'], ['Contractor', 'Oak & Stone Builders'], ['Scope', 'Kitchen and guest bathroom renovation'],
    ['Contract value', '$28,400.00'], ['Deposit paid', '$5,000.00'], ['Schedule', '6 weeks, starting 12 January 2027'],
  ], 'Signed by both parties on 9 December 2026. Fixed-price agreement with a two-week completion buffer.');

  const elenaPublished = now - 540000;
  const elenaRequest = await insert(
    `INSERT INTO loan_requests (borrower_id, ref, title, purpose_category, note, amount_cents, term_months, status, published_at, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
    [
      elena, 'VCH-3R7Y9N', 'Kitchen and bath refresh', 'Home renovation',
      'Quotes are signed and the contractor starts in January. I need the remaining balance over 36 months.',
      1250000, 36, iso(elenaPublished), iso(elenaPublished + 86400000), iso(elenaPublished), iso(elenaPublished),
    ]
  );
  await attachDocs(elenaRequest, [elenaPayslip, elenaContract, elenaDeal]);
  await addEvent(elenaRequest, 'borrower', 'Elena Rossi', 'published', 'Elena published this request to verified lenders.', iso(elenaPublished));

  // Liam's fresh request: second claimable first look
  const liamDeal = await insertSeedDoc(liam, 'deal', 'Signed studio contract — Arc Atelier', 'Arc_Atelier_Production_Contract.pdf', 'Production Services Contract', [
    ['Client', 'Arc Atelier'], ['Contractor', 'Liam Park Photography LLC'], ['Scope', 'Season campaign photography, 12 shoot days'],
    ['Contract value', '$36,000.00'], ['Term', 'January–March 2027'], ['Payment', 'Invoiced monthly, net 15'],
  ], 'Countersigned by Arc Atelier on 15 December 2026. Purchase order PO-4471 is attached to the original.');
  const liamBank = await insertSeedDoc(liam, 'bank_statement', 'Business bank statement — November 2026', 'Liam_Park_Business_Statement_Nov_2026.pdf', 'Business Bank Statement', [
    ['Account holder', 'Liam Park Photography LLC'], ['Statement period', '1–30 November 2026'], ['Opening balance', '$18,420.11'],
    ['Total deposits', '$11,860.00'], ['Total withdrawals', '$6,240.50'], ['Closing balance', '$24,039.61'],
  ], 'Business checking account ending 4471. Deposits include two client retainers and one editorial commission.');

  const liamPublished = now - 1680000;
  const liamRequest = await insert(
    `INSERT INTO loan_requests (borrower_id, ref, title, purpose_category, note, amount_cents, term_months, status, published_at, expires_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
    [
      liam, 'VCH-9T4W2D', 'Second studio and lighting kit', 'Business',
      'Two signed Q1 contracts need a second crew and a larger studio. The equipment pays for itself in eight months.',
      2200000, 48, iso(liamPublished), iso(liamPublished + 86400000), iso(liamPublished), iso(liamPublished),
    ]
  );
  await attachDocs(liamRequest, [liamDeal, liamBank]);
  await addEvent(liamRequest, 'borrower', 'Liam Park', 'published', 'Liam published this request to verified lenders.', iso(liamPublished));

  // Noah's funded request: history for the lender dashboard
  const noahPayslip = await insertSeedDoc(noah, 'payslip', 'Payslip — November 2026', 'Noah_Williams_Payslip_November_2026.pdf', 'Payslip · November 2026', [
    ['Employee', 'Noah Williams'], ['Employer', 'Fieldnote Logistics'], ['Pay period', '1–30 November 2026'],
    ['Gross pay', '$7,050.00'], ['Taxes & deductions', '$1,650.00'], ['Net pay', '$5,400.00'],
  ], 'Paid by direct deposit on 30 November 2026. Year-to-date gross earnings: $77,550.00.');
  const noahContract = await insertSeedDoc(noah, 'contract', 'Employment contract — Fieldnote Logistics', 'Fieldnote_Logistics_Employment_Contract.pdf', 'Employment Agreement', [
    ['Employee', 'Noah Williams'], ['Employer', 'Fieldnote Logistics'], ['Role', 'Operations Manager'],
    ['Start date', '18 April 2022'], ['Base salary', '$84,600 per year'], ['Status', 'Full-time, permanent'],
  ], 'Signed by both parties. Notice period: 30 days. This specimen is provided for the Vouch product demonstration.');

  const noahPublished = now - 86400000 * 6;
  const noahFunded = now - 86400000 * 5;
  const noahRequest = await insert(
    `INSERT INTO loan_requests (borrower_id, ref, title, purpose_category, note, amount_cents, term_months, status, first_look_lender_id, first_look_claimed_at, first_look_expires_at, published_at, expires_at, accepted_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'funded', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      noah, 'VCH-6P1X5B', 'Replace our family car', 'Major purchase',
      'Our second car needs replacing before the school year. I have a buyer lined up for the old one.',
      900000, 24, inst['northstar-bank'], iso(noahPublished + 240000), iso(noahPublished + 240000 + 900000),
      iso(noahPublished), iso(noahPublished + 86400000), iso(noahFunded), iso(noahPublished), iso(noahFunded),
    ]
  );
  await attachDocs(noahRequest, [noahPayslip, noahContract]);
  const winningOffer = await insertOffer(noahRequest, inst['northstar-bank'], northstarUser, 900000, 1120, 24, 150,
    'Approved at our standard prime rate. No early repayment penalty.', 'accepted', noahPublished + 86400000, noahPublished + 1500000, iso(noahFunded));
  await insertOffer(noahRequest, inst['meridian-credit-union'], meridianUser, 900000, 1080, 24, 100,
    'Member rate with a 1% origination fee.', 'declined', noahPublished + 86400000, noahPublished + 1800000, iso(noahFunded));
  await run(`UPDATE loan_requests SET accepted_offer_id = ? WHERE id = ?`, [winningOffer, noahRequest]);
  await addEvent(noahRequest, 'borrower', 'Noah Williams', 'published', 'Noah published this request to verified lenders.', iso(noahPublished));
  await addEvent(noahRequest, 'lender', 'Northstar Bank', 'first_look', 'Northstar Bank claimed the 15-minute first look.', iso(noahPublished + 240000));
  await addEvent(noahRequest, 'lender', 'Northstar Bank', 'offer', 'Northstar Bank submitted a proposal.', iso(noahPublished + 1500000));
  await addEvent(noahRequest, 'lender', 'Meridian Credit Union', 'offer', 'Meridian Credit Union submitted a proposal.', iso(noahPublished + 1800000));
  await addEvent(noahRequest, 'borrower', 'Noah Williams', 'accepted', 'Noah accepted Northstar Bank’s proposal. The request is funded.', iso(noahFunded));
  await notify(northstarUser, { type: 'won', title: 'You won a deal', body: 'Noah Williams accepted your proposal for $9,000.', link: `/lender/requests/${noahRequest}`, at: iso(noahFunded) });
  await notify(noah, { type: 'accepted', title: 'Your loan is funded', body: 'You accepted Northstar Bank’s proposal.', link: `/app/requests/${noahRequest}`, at: iso(noahFunded) });

  await notify(maya, { type: 'offer', title: 'New proposal from Meridian Credit Union', body: '9.2% APR · $18,000 over 36 months.', link: `/app/requests/${mayaRequest}`, at: iso(now - 4200000) });
  await notify(maya, { type: 'offer', title: 'New proposal from Aster', body: '$17,500 over 36 months.', link: `/app/requests/${mayaRequest}`, at: iso(now - 2400000) });

  console.log(`Seeded Vouch demo data in PostgreSQL. Maya request #${mayaRequest}, rate check DTI ${dtiBps(845000, 120000)} bps.`);
}

export async function initDb() {
  await withTx(async () => {
    // Serializes schema creation and demo seeding when two serverless instances cold-start together.
    await run(`SELECT pg_advisory_xact_lock(748392)`);
    await run(`
    CREATE TABLE IF NOT EXISTS institutions (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT UNIQUE NOT NULL,
      type TEXT NOT NULL,
      tagline TEXT NOT NULL DEFAULT '',
      about TEXT NOT NULL DEFAULT '',
      accent TEXT NOT NULL DEFAULT '#163C2E',
      initials TEXT NOT NULL DEFAULT '',
      verified BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('borrower','lender')),
      institution_id INTEGER REFERENCES institutions(id),
      created_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS borrower_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      location TEXT NOT NULL DEFAULT '',
      occupation TEXT NOT NULL DEFAULT '',
      employer TEXT NOT NULL DEFAULT '',
      employment_type TEXT NOT NULL DEFAULT 'Full-time',
      monthly_income_cents INTEGER NOT NULL DEFAULT 0,
      monthly_debts_cents INTEGER NOT NULL DEFAULT 0,
      credit_band TEXT NOT NULL DEFAULT '700–739',
      onboarded BOOLEAN NOT NULL DEFAULT FALSE
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('payslip','contract','deal','bank_statement','other')),
      title TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      file_data BYTEA NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS loan_requests (
      id SERIAL PRIMARY KEY,
      borrower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ref TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      purpose_category TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      amount_cents INTEGER NOT NULL,
      term_months INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','funded','withdrawn','expired')),
      first_look_lender_id INTEGER REFERENCES institutions(id),
      first_look_claimed_at TIMESTAMPTZ,
      first_look_expires_at TIMESTAMPTZ,
      published_at TIMESTAMPTZ NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      accepted_offer_id INTEGER,
      accepted_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS request_documents (
      request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
      document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      PRIMARY KEY (request_id, document_id)
    );

    CREATE TABLE IF NOT EXISTS offers (
      id SERIAL PRIMARY KEY,
      request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
      lender_id INTEGER NOT NULL REFERENCES institutions(id),
      lender_user_id INTEGER NOT NULL REFERENCES users(id),
      amount_cents INTEGER NOT NULL,
      rate_bps INTEGER NOT NULL,
      term_months INTEGER NOT NULL,
      fee_bps INTEGER NOT NULL DEFAULT 0,
      monthly_payment_cents INTEGER NOT NULL,
      apr_bps INTEGER NOT NULL,
      total_interest_cents INTEGER NOT NULL,
      total_cost_cents INTEGER NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','accepted','declined','withdrawn','expired')),
      valid_until TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS events (
      id SERIAL PRIMARY KEY,
      request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
      actor_role TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      type TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL DEFAULT 'info',
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      link TEXT NOT NULL DEFAULT '',
      read_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_requests_borrower ON loan_requests(borrower_id);
    CREATE INDEX IF NOT EXISTS idx_requests_status ON loan_requests(status);
    CREATE INDEX IF NOT EXISTS idx_offers_request ON offers(request_id);
    CREATE INDEX IF NOT EXISTS idx_offers_lender ON offers(lender_id);
    CREATE INDEX IF NOT EXISTS idx_events_request ON events(request_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
    `);

    const existing = await one(`SELECT COUNT(*)::int AS count FROM institutions`);
    if (!existing.count) await seed();
  });
}
