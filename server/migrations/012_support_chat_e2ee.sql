-- End-to-end encryption for support chat.
-- Support agents keep their own key devices in user_key_devices (role = 'admin').
-- A support message envelope is wrapped for the user's active devices and every active admin device.

ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS e2ee_envelope JSONB;
ALTER TABLE support_messages ADD COLUMN IF NOT EXISTS e2ee_version INTEGER NOT NULL DEFAULT 0;
