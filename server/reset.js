// Reset the demo database. Run with: npm run reset
// This clears the PostgreSQL schema. Start the server again to recreate and seed it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const legacyDataDir = path.join(__dirname, '..', 'data');

try {
  await pool.query(`
    DROP TABLE IF EXISTS
      notifications, events, offers, request_documents, loan_requests,
      documents, sessions, borrower_profiles, users, institutions
    CASCADE
  `);
  fs.rmSync(legacyDataDir, { recursive: true, force: true });
  console.log('Demo data cleared in PostgreSQL. Start the server to recreate and seed it.');
} finally {
  await pool.end();
}
