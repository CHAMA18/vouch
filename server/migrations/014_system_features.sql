-- Whole-system features: referrals, templates, lender workspace tools, closing extras,
-- chat pins and typing, feature flags, announcement banners, and encrypted key backups.

-- Referrals
ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code) WHERE referral_code IS NOT NULL;

-- Borrower request templates
CREATE TABLE IF NOT EXISTS request_templates (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  purpose_category TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL DEFAULT 0,
  term_months INTEGER NOT NULL DEFAULT 12,
  currency_code TEXT NOT NULL DEFAULT 'ZMW',
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_request_templates_user ON request_templates(user_id, created_at DESC);

-- Lender saved offer templates
CREATE TABLE IF NOT EXISTS lender_offer_templates (
  id SERIAL PRIMARY KEY,
  institution_id INTEGER NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  amount_cents INTEGER,
  rate_bps INTEGER NOT NULL,
  term_months INTEGER NOT NULL,
  fee_bps INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  valid_hours INTEGER NOT NULL DEFAULT 24,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lender_offer_templates_inst ON lender_offer_templates(institution_id, created_at DESC);

-- Private notes per deal for a lender institution
CREATE TABLE IF NOT EXISTS lender_deal_notes (
  id SERIAL PRIMARY KEY,
  institution_id INTEGER NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  author_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  author_name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lender_deal_notes_thread ON lender_deal_notes(institution_id, request_id, created_at DESC);

-- Auto-decline rules (market filters) per lender institution
CREATE TABLE IF NOT EXISTS lender_rules (
  institution_id INTEGER PRIMARY KEY REFERENCES institutions(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  min_amount_cents BIGINT,
  max_amount_cents BIGINT,
  max_term_months INTEGER,
  min_term_months INTEGER,
  excluded_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

-- Lender team members and their roles
CREATE TABLE IF NOT EXISTS institution_members (
  id SERIAL PRIMARY KEY,
  institution_id INTEGER NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  member_role TEXT NOT NULL DEFAULT 'analyst' CHECK (member_role IN ('owner', 'manager', 'analyst', 'viewer')),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_institution_members_inst ON institution_members(institution_id);
INSERT INTO institution_members (institution_id, user_id, member_role, created_at, updated_at)
SELECT institution_id, id, 'owner', NOW(), NOW() FROM users WHERE role = 'lender' AND institution_id IS NOT NULL
ON CONFLICT (user_id) DO NOTHING;

-- Closing extras: borrower confirms funds arrived (optional, does not block completion)
ALTER TABLE deal_closings ADD COLUMN IF NOT EXISTS funds_received_confirmed_at TIMESTAMPTZ;
ALTER TABLE deal_closings ADD COLUMN IF NOT EXISTS funds_received_note TEXT NOT NULL DEFAULT '';

-- Chat pinned messages and short-lived typing presence
CREATE TABLE IF NOT EXISTS deal_message_pins (
  id SERIAL PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  lender_id INTEGER NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  message_id INTEGER UNIQUE NOT NULL REFERENCES deal_messages(id) ON DELETE CASCADE,
  pinned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  pinned_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_deal_message_pins_thread ON deal_message_pins(request_id, lender_id, created_at DESC);

CREATE TABLE IF NOT EXISTS deal_typing (
  request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  lender_id INTEGER NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_role TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (request_id, lender_id, user_id)
);

-- Feature flags
CREATE TABLE IF NOT EXISTS feature_flags (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  audience TEXT NOT NULL DEFAULT 'all',
  updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

-- Announcement banners
CREATE TABLE IF NOT EXISTS announcements (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'all',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  deactivated_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_announcements_active ON announcements(active, created_at DESC);

-- Encrypted recovery backups for end-to-end encryption keys
CREATE TABLE IF NOT EXISTS e2ee_key_backups (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  kdf TEXT NOT NULL DEFAULT 'PBKDF2-SHA256',
  iterations INTEGER NOT NULL DEFAULT 250000,
  salt TEXT NOT NULL,
  iv TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

-- Default feature flags (all new features start on)
INSERT INTO feature_flags (key, name, description, enabled, audience, updated_at) VALUES
  ('offer_comparison', 'Offer comparison', 'Side-by-side offer comparison and total cost calculator for borrowers.', TRUE, 'all', NOW()),
  ('voice_notes', 'Voice notes', 'Record and send encrypted voice notes in deal chat.', TRUE, 'all', NOW()),
  ('message_search', 'Message search', 'Search the messages loaded in this browser.', TRUE, 'all', NOW()),
  ('message_translation', 'Message translation', 'Translate a message with the configured translation service.', TRUE, 'all', NOW()),
  ('referrals', 'Referral programme', 'Share a referral link and track invited accounts.', TRUE, 'all', NOW()),
  ('closing_documents', 'Closing documents', 'Upload extra closing files and confirm funds received.', TRUE, 'all', NOW())
ON CONFLICT (key) DO NOTHING;
