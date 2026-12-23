import { one, all, insert, run } from '../db.js';
import { HttpError } from '../errors.js';
import { encryptBuffer, decryptBuffer } from '../vault.js';
import { alertUserExt } from '../services/core.js';

const nowIso = () => new Date().toISOString();
export const ID_TYPES = ['nrc', 'passport', 'drivers_licence'];

export function identityPayload(row, { includeNumber = false } = {}) {
  if (!row) return { status: 'none', verified: false, note: '', legalName: '', idType: '', idNumberLast4: '', submittedAt: null, reviewedAt: null };
  return {
    status: row.status,
    verified: row.status === 'verified',
    note: row.review_note || '',
    legalName: row.legal_name || '',
    dateOfBirth: row.date_of_birth || '',
    idType: row.id_type || '',
    idNumberLast4: row.id_number_last4 || '',
    idNumber: includeNumber && row.id_number_enc ? decryptBuffer(row.id_number_enc, row.id_number_iv, row.id_number_tag, 1).toString('utf8') : undefined,
    phone: row.phone || '',
    submittedAt: row.submitted_at || null,
    reviewedAt: row.reviewed_at || null,
  };
}

export async function borrowerIdentity(userId) {
  return identityPayload(await one(`SELECT * FROM borrower_identity_checks WHERE user_id = ?`, [userId]));
}

export async function isBorrowerIdentityVerified(userId) {
  const row = await one(`SELECT status FROM borrower_identity_checks WHERE user_id = ?`, [userId]);
  return row?.status === 'verified';
}

function ageFrom(dob) {
  const birth = new Date(`${dob}T00:00:00Z`);
  if (Number.isNaN(birth.getTime()) || birth.getTime() > Date.now()) return -1;
  const now = new Date();
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - birth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

export function registerIdentityRoutes(app, deps) {
  const { asyncRoute, auth, requireRole, cleanText } = deps;

  app.get('/api/identity', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    res.json({ identity: await borrowerIdentity(req.user.id) });
  }));

  app.post('/api/identity', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    const existing = await one(`SELECT * FROM borrower_identity_checks WHERE user_id = ?`, [req.user.id]);
    if (existing?.status === 'verified') return res.json({ identity: identityPayload(existing) });

    const legalName = cleanText(req.body?.legalName, 100, 'Full legal name', { required: true });
    if (legalName.length < 3 || !/\s/.test(legalName.trim())) {
      throw new HttpError(400, 'Enter your full legal name as it appears on your ID.');
    }
    const dateOfBirth = String(req.body?.dateOfBirth || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || ageFrom(dateOfBirth) < 0) {
      throw new HttpError(400, 'Enter your date of birth as YYYY-MM-DD.');
    }
    if (ageFrom(dateOfBirth) < 18) throw new HttpError(400, 'You must be at least 18 years old to use Vouch.');
    const idType = String(req.body?.idType || '').trim();
    if (!ID_TYPES.includes(idType)) throw new HttpError(400, 'Choose an ID type: NRC, passport or driver’s licence.');
    const rawNumber = cleanText(req.body?.idNumber, 40, 'ID number', { required: true }).replace(/\s+/g, '');
    if (rawNumber.length < 5) throw new HttpError(400, 'Enter the ID number shown on your document.');
    const phone = cleanText(req.body?.phone, 24, 'Phone');
    const last4 = rawNumber.slice(-4);
    const encrypted = encryptBuffer(Buffer.from(rawNumber, 'utf8'));
    const now = nowIso();

    let rowId;
    if (existing) {
      rowId = existing.id;
      await run(
        `UPDATE borrower_identity_checks
         SET legal_name = ?, date_of_birth = ?, id_type = ?, id_number_enc = ?, id_number_iv = ?, id_number_tag = ?, id_number_last4 = ?, phone = ?,
             status = 'pending', review_note = '', reviewed_by = NULL, reviewed_at = NULL, submitted_at = ?, updated_at = ?
         WHERE id = ?`,
        [legalName, dateOfBirth, idType, encrypted.ciphertext, encrypted.iv, encrypted.tag, last4, phone, now, now, existing.id]
      );
    } else {
      rowId = await insert(
        `INSERT INTO borrower_identity_checks (user_id, legal_name, date_of_birth, id_type, id_number_enc, id_number_iv, id_number_tag, id_number_last4, phone, status, submitted_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
        [req.user.id, legalName, dateOfBirth, idType, encrypted.ciphertext, encrypted.iv, encrypted.tag, last4, phone, now, now, now]
      );
    }
    const row = await one(`SELECT * FROM borrower_identity_checks WHERE id = ?`, [rowId]);
    res.json({ identity: identityPayload(row) });
  }));

  // -------------------------------------------------------------------------
  // Admin review of borrower identity checks
  // -------------------------------------------------------------------------

  app.get('/api/admin/identity-checks', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const status = String(req.query.status || 'all');
    const where = ['pending', 'verified', 'rejected'].includes(status) ? 'WHERE c.status = ?' : '';
    const params = where ? [status] : [];
    const rows = await all(
      `SELECT c.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone
       FROM borrower_identity_checks c JOIN users u ON u.id = c.user_id
       ${where} ORDER BY CASE c.status WHEN 'pending' THEN 0 WHEN 'rejected' THEN 1 ELSE 2 END, c.submitted_at DESC, c.id DESC LIMIT 200`,
      params
    );
    const counts = await one(
      `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
              COUNT(*) FILTER (WHERE status = 'verified')::int AS verified,
              COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
       FROM borrower_identity_checks`
    );
    res.json({
      counts,
      checks: rows.map((row) => ({
        ...identityPayload(row, { includeNumber: true }),
        id: row.id,
        userId: row.user_id,
        accountName: row.user_name,
        accountEmail: row.user_email,
        accountPhone: row.user_phone || '',
      })),
    });
  }));

  app.post('/api/admin/identity-checks/:id/review', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const row = await one(`SELECT * FROM borrower_identity_checks WHERE id = ?`, [id]);
    if (!row) throw new HttpError(404, 'Identity check not found.');
    const status = String(req.body?.status || '').trim();
    if (!['verified', 'rejected'].includes(status)) throw new HttpError(400, 'Choose verified or rejected.');
    const note = cleanText(req.body?.note, 300, 'Review note');
    if (status === 'rejected' && note.trim().length < 4) throw new HttpError(400, 'Write a short reason so the borrower knows what to fix.');
    const now = nowIso();
    await run(
      `UPDATE borrower_identity_checks SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ? WHERE id = ?`,
      [status, note, req.user.id, now, now, id]
    );
    try {
      await deps.logAdminAction?.(req.user, `identity.${status}`, 'user', row.user_id, `Borrower identity check ${status}.`, { checkId: id });
    } catch { /* audit must not block the review */ }
    try {
      await alertUserExt(row.user_id, {
        type: 'security',
        title: status === 'verified' ? 'Your identity check is verified' : 'Your identity check needs another look',
        body: status === 'verified'
          ? 'Vouch verified your ID details. You can now sign closing records as a borrower.'
          : `Vouch could not verify your ID details. ${note || 'Check the details, correct them and submit again.'}`,
        link: '/app/requests',
        email: true, sms: false, dedupeKey: `identity:${id}:${status}:${now}`,
      });
    } catch { /* alerts must not block the review */ }
    const updated = await one(`SELECT * FROM borrower_identity_checks WHERE id = ?`, [id]);
    res.json({ ok: true, check: { ...identityPayload(updated, { includeNumber: true }), id: updated.id, userId: updated.user_id } });
  }));
}
