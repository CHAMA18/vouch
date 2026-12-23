-- Borrower identity checks, chat attachments, and chat message reports.

CREATE TABLE IF NOT EXISTS borrower_identity_checks (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  legal_name TEXT NOT NULL,
  date_of_birth TEXT NOT NULL,
  id_type TEXT NOT NULL,
  id_number_enc BYTEA NOT NULL,
  id_number_iv TEXT NOT NULL,
  id_number_tag TEXT NOT NULL,
  id_number_last4 TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  review_note TEXT NOT NULL DEFAULT '',
  reviewed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS borrower_identity_checks_user_idx ON borrower_identity_checks(user_id);

ALTER TABLE deal_messages ADD COLUMN IF NOT EXISTS document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS deal_messages_document_idx ON deal_messages(document_id);

CREATE TABLE IF NOT EXISTS deal_message_reports (
  id SERIAL PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES deal_messages(id) ON DELETE CASCADE,
  request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  reporter_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reporter_role TEXT NOT NULL,
  reason TEXT NOT NULL,
  dispute_id INTEGER REFERENCES disputes(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS deal_message_reports_message_idx ON deal_message_reports(message_id);
CREATE INDEX IF NOT EXISTS deal_message_reports_request_idx ON deal_message_reports(request_id);
