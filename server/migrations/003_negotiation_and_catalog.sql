-- Structured negotiation keeps every lender on the same rules and same audit trail.

CREATE TABLE IF NOT EXISTS offer_negotiations (
  id SERIAL PRIMARY KEY,
  offer_id INTEGER NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  request_id INTEGER NOT NULL REFERENCES loan_requests(id) ON DELETE CASCADE,
  borrower_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lender_id INTEGER NOT NULL REFERENCES institutions(id),
  proposed_amount_cents INTEGER NOT NULL,
  proposed_rate_bps INTEGER NOT NULL,
  proposed_term_months INTEGER NOT NULL,
  proposed_fee_bps INTEGER NOT NULL DEFAULT 0,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  response_message TEXT NOT NULL DEFAULT '',
  responded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  responded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_negotiations_offer ON offer_negotiations(offer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_negotiations_request ON offer_negotiations(request_id);
