-- Borrower profile edits need admin approval before they change the lender snapshot.

CREATE TABLE IF NOT EXISTS profile_change_requests (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
  current_snapshot JSONB NOT NULL,
  requested_changes JSONB NOT NULL,
  user_note TEXT NOT NULL DEFAULT '',
  admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  admin_name TEXT NOT NULL DEFAULT '',
  review_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS profile_change_requests_one_pending
  ON profile_change_requests (user_id) WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS profile_change_requests_status_idx
  ON profile_change_requests (status, created_at DESC);

CREATE INDEX IF NOT EXISTS profile_change_requests_user_idx
  ON profile_change_requests (user_id, created_at DESC);
