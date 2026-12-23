-- Live chat between the borrower and each lender with a proposal on a request.
-- One thread per (request, lender). Every message records which side sent it and when each side read it.

CREATE TABLE IF NOT EXISTS deal_messages (
  id SERIAL PRIMARY KEY,
  request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  lender_id INTEGER NOT NULL REFERENCES institutions(id) ON DELETE CASCADE,
  sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  sender_role TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  read_by_borrower_at TIMESTAMPTZ,
  read_by_lender_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_deal_messages_thread ON deal_messages(request_id, lender_id, id);
CREATE INDEX IF NOT EXISTS idx_deal_messages_unread_borrower ON deal_messages(request_id, lender_id) WHERE read_by_borrower_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_deal_messages_unread_lender ON deal_messages(request_id, lender_id) WHERE read_by_lender_at IS NULL;
