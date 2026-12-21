-- Trust first: account security, institution verification data, and the accepted-to-funded closing record.

ALTER TABLE users ADD COLUMN IF NOT EXISTS phone TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE borrower_profiles ADD COLUMN IF NOT EXISTS onboarded_at TIMESTAMPTZ;

ALTER TABLE institutions ADD COLUMN IF NOT EXISTS legal_name TEXT NOT NULL DEFAULT '';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS registration_no TEXT NOT NULL DEFAULT '';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS tax_id TEXT NOT NULL DEFAULT '';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS license_no TEXT NOT NULL DEFAULT '';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS website TEXT NOT NULL DEFAULT '';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS country TEXT NOT NULL DEFAULT 'Zambia';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT '';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS contact_email TEXT NOT NULL DEFAULT '';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS contact_phone TEXT NOT NULL DEFAULT '';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS currency_code TEXT NOT NULL DEFAULT 'ZMW';
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ;
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS suspension_reason TEXT;
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE institutions ADD COLUMN IF NOT EXISTS verification_notes TEXT NOT NULL DEFAULT '';

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS id BIGSERIAL;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS user_agent TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS ip TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_id ON sessions(id);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

ALTER TABLE loan_requests ADD COLUMN IF NOT EXISTS currency_code TEXT NOT NULL DEFAULT 'ZMW';
ALTER TABLE loan_requests ADD COLUMN IF NOT EXISTS first_look_claimed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE loan_requests ADD COLUMN IF NOT EXISTS accept_idempotency_key TEXT;
ALTER TABLE loan_requests ADD COLUMN IF NOT EXISTS closing_status TEXT NOT NULL DEFAULT 'not_started';
ALTER TABLE loan_requests ADD COLUMN IF NOT EXISTS closing_completed_at TIMESTAMPTZ;

ALTER TABLE offers ADD COLUMN IF NOT EXISTS currency_code TEXT NOT NULL DEFAULT 'ZMW';

CREATE TABLE IF NOT EXISTS auth_tokens (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id, purpose);

CREATE TABLE IF NOT EXISTS user_totp (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  secret_encrypted TEXT NOT NULL,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL,
  enabled_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS recovery_codes (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_recovery_codes_user ON recovery_codes(user_id);

CREATE TABLE IF NOT EXISTS login_events (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_events_user ON login_events(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start TIMESTAMPTZ NOT NULL,
  count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_consents (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  consent_type TEXT NOT NULL,
  version TEXT NOT NULL,
  context TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  granted_at TIMESTAMPTZ NOT NULL,
  withdrawn_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_user_consents_user ON user_consents(user_id, consent_type);

CREATE TABLE IF NOT EXISTS deal_closings (
  id SERIAL PRIMARY KEY,
  request_id INTEGER UNIQUE NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  offer_id INTEGER UNIQUE NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  borrower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lender_id INTEGER NOT NULL REFERENCES institutions(id),
  lender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'in_progress',
  borrower_signed_at TIMESTAMPTZ,
  lender_signed_at TIMESTAMPTZ,
  funding_proof_document_id INTEGER,
  funding_confirmed_at TIMESTAMPTZ,
  schedule_acknowledged_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS closing_signatures (
  id SERIAL PRIMARY KEY,
  closing_id INTEGER NOT NULL REFERENCES deal_closings(id) ON DELETE CASCADE,
  signer_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  signer_role TEXT NOT NULL,
  signer_name TEXT NOT NULL,
  signer_email TEXT NOT NULL DEFAULT '',
  signature_text TEXT NOT NULL,
  signature_hash TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  document_version TEXT NOT NULL DEFAULT 'v1',
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (closing_id, signer_role)
);

CREATE TABLE IF NOT EXISTS closing_documents (
  id SERIAL PRIMARY KEY,
  closing_id INTEGER NOT NULL REFERENCES deal_closings(id) ON DELETE CASCADE,
  uploaded_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'funding_proof',
  title TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  file_data BYTEA,
  encryption_version INTEGER NOT NULL DEFAULT 1,
  encryption_iv TEXT,
  encryption_tag TEXT,
  scan_status TEXT NOT NULL DEFAULT 'clean',
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS repayment_schedules (
  id SERIAL PRIMARY KEY,
  closing_id INTEGER UNIQUE NOT NULL REFERENCES deal_closings(id) ON DELETE CASCADE,
  request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  currency_code TEXT NOT NULL DEFAULT 'ZMW',
  principal_cents INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL DEFAULT 0,
  total_interest_cents INTEGER NOT NULL,
  monthly_payment_cents INTEGER NOT NULL,
  term_months INTEGER NOT NULL,
  first_due_date TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS repayment_installments (
  id SERIAL PRIMARY KEY,
  schedule_id INTEGER NOT NULL REFERENCES repayment_schedules(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  due_date TEXT NOT NULL,
  payment_cents INTEGER NOT NULL,
  principal_cents INTEGER NOT NULL,
  interest_cents INTEGER NOT NULL,
  balance_cents INTEGER NOT NULL,
  UNIQUE (schedule_id, number)
);

CREATE TABLE IF NOT EXISTS closing_audit_log (
  id SERIAL PRIMARY KEY,
  closing_id INTEGER NOT NULL REFERENCES deal_closings(id) ON DELETE CASCADE,
  request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL DEFAULT '',
  actor_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_closing_audit_closing ON closing_audit_log(closing_id, created_at ASC);
