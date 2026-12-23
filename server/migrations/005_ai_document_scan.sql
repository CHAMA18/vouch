-- AI document scanner: store the detected proof type, month and key facts for each vault document.

ALTER TABLE documents ADD COLUMN IF NOT EXISTS ai_scan JSONB;
