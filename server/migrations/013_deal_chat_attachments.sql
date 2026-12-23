-- End-to-end encrypted attachments for deal chat messages.
-- The browser encrypts each file before upload. The server stores only ciphertext.

CREATE TABLE IF NOT EXISTS deal_message_attachments (
  id SERIAL PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES deal_messages(id) ON DELETE CASCADE,
  request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  lender_id INTEGER NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  ciphertext BYTEA NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS deal_message_attachments_message_idx ON deal_message_attachments(message_id);
CREATE INDEX IF NOT EXISTS deal_message_attachments_request_idx ON deal_message_attachments(request_id, lender_id);
