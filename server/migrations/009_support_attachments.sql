-- File attachments for support chat messages (borrower, lender and admin replies).
-- Files are encrypted at rest and only served through authenticated endpoints.

CREATE TABLE IF NOT EXISTS support_attachments (
  id SERIAL PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES support_conversations(id) ON DELETE CASCADE,
  message_id INTEGER REFERENCES support_messages(id) ON DELETE CASCADE,
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  file_data BYTEA NOT NULL,
  encryption_version INTEGER NOT NULL DEFAULT 1,
  encryption_iv TEXT NOT NULL,
  encryption_tag TEXT NOT NULL,
  scan_status TEXT NOT NULL DEFAULT 'clean',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_support_attachments_message ON support_attachments(message_id, id);
CREATE INDEX IF NOT EXISTS idx_support_attachments_conversation ON support_attachments(conversation_id, id);
