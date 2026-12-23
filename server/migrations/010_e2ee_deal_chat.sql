-- End-to-end encryption for deal chat.
-- Each browser device keeps its private keys locally. The server stores only public keys
-- and encrypted message envelopes it cannot read.

CREATE TABLE IF NOT EXISTS user_key_devices (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  ecdh_public_jwk JSONB NOT NULL,
  ecdsa_public_jwk JSONB NOT NULL,
  fingerprint TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  UNIQUE (user_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_user_key_devices_user ON user_key_devices(user_id, revoked_at);

ALTER TABLE deal_messages ADD COLUMN IF NOT EXISTS e2ee_envelope JSONB;
ALTER TABLE deal_messages ADD COLUMN IF NOT EXISTS e2ee_version INTEGER NOT NULL DEFAULT 0;
