import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { hashPassword } from './security.js';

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
  if (!params || params.length === 0) return client.query(sql);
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

export const DOC_META_COLUMNS = 'id, user_id, kind, title, original_name, stored_name, mime_type, size_bytes, created_at, scan_status, scanned_at, encryption_version, retention_until, deletion_requested_at, deleted_at, ai_scan';

async function applyMigrations() {
  const migrationsDir = path.join(__dirname, 'migrations');
  if (!fs.existsSync(migrationsDir)) return;
  const files = fs.readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort();
  await withTx(async () => {
    await run(`SELECT pg_advisory_xact_lock(748393)`);
    await run(`CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL)`);
    const appliedRows = await all(`SELECT version FROM schema_migrations`);
    const applied = new Set(appliedRows.map((row) => row.version));
    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      if (applied.has(version)) continue;
      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      await run(sql);
      await run(`INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)`, [version, file, new Date().toISOString()]);
    }
  });
}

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

export async function initDb() {
  await withTx(async () => {
    // Serializes schema creation when two serverless instances cold-start together.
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

    -- Admin operations: admin role, account suspension, and an immutable audit trail.
    ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
    ALTER TABLE users ADD CONSTRAINT users_role_check CHECK(role IN ('borrower','lender','admin'));
    ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS suspended_reason TEXT;

    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id SERIAL PRIMARY KEY,
      admin_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      admin_name TEXT NOT NULL DEFAULT '',
      admin_email TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      target_type TEXT NOT NULL DEFAULT '',
      target_id TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_created ON admin_audit_log(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_admin ON admin_audit_log(admin_user_id);
    `);
  });

  // Structured, versioned schema changes live in server/migrations and run once each.
  await applyMigrations();

  // Bootstrap the first operator account from deployment environment variables.
  // An existing account with the same email is never modified or promoted here.
  const seedEmail = String(process.env.ADMIN_EMAIL ?? '').trim().toLowerCase();
  const seedPassword = String(process.env.ADMIN_PASSWORD ?? '');
  if (seedEmail && seedPassword.length >= 10) {
    const existing = await one(`SELECT id, role FROM users WHERE email = ?`, [seedEmail]);
    if (!existing) {
      const seedName = String(process.env.ADMIN_NAME ?? 'Vouch Admin').trim().slice(0, 80) || 'Vouch Admin';
      await insert(
        `INSERT INTO users (email, password_hash, name, role, created_at) VALUES (?, ?, ?, 'admin', ?)`,
        [seedEmail, hashPassword(seedPassword), seedName, new Date().toISOString()]
      );
    } else if (existing.role !== 'admin') {
      console.warn('ADMIN_EMAIL matches an existing non-admin account; the admin account was not created.');
    }
  }
}
