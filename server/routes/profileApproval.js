import { one, all, run, insert, withTx } from '../db.js';
import { HttpError } from '../errors.js';
import { alertUserExt } from '../services/core.js';
import {
  PROFILE_FIELDS, snapshotFromProfile, diffSnapshots, changePayload,
} from '../profileChanges.js';

const STATUSES = ['pending', 'approved', 'rejected', 'withdrawn'];
const nowIso = () => new Date().toISOString();

function adminRequestPayload(row) {
  return {
    ...changePayload(row),
    user: {
      id: row.user_id,
      name: row.user_name || 'Borrower',
      email: row.user_email || '',
      phone: row.user_phone || '',
    },
  };
}

async function statusCounts() {
  const rows = await all(`SELECT status, COUNT(*)::int AS count FROM profile_change_requests GROUP BY status`);
  const counts = { pending: 0, approved: 0, rejected: 0, withdrawn: 0, total: 0 };
  for (const row of rows) {
    if (row.status in counts) counts[row.status] = row.count;
    counts.total += row.count;
  }
  return counts;
}

export function registerProfileApprovalRoutes(app, deps) {
  const { asyncRoute, auth, requireRole, logAdminAction, cleanText, cleanQuery } = deps;

  // -------------------------------------------------------------------------
  // Borrower: view or withdraw the pending profile change
  // -------------------------------------------------------------------------

  app.get('/api/profile/change-request', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    const pendingRow = await one(
      `SELECT * FROM profile_change_requests WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`,
      [req.user.id]
    );
    const latestRow = await one(
      `SELECT * FROM profile_change_requests WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
      [req.user.id]
    );
    res.json({
      pending: pendingRow ? changePayload(pendingRow) : null,
      latest: latestRow ? changePayload(latestRow) : null,
    });
  }));

  app.post('/api/profile/change-request/withdraw', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    const pendingRow = await one(
      `SELECT * FROM profile_change_requests WHERE user_id = ? AND status = 'pending' ORDER BY id DESC LIMIT 1`,
      [req.user.id]
    );
    if (!pendingRow) throw new HttpError(404, 'There is no profile change waiting for approval.');
    const now = nowIso();
    await run(
      `UPDATE profile_change_requests SET status = 'withdrawn', reviewed_at = ? WHERE id = ? AND status = 'pending'`,
      [now, pendingRow.id]
    );
    res.json({ ok: true, latest: changePayload({ ...pendingRow, status: 'withdrawn', reviewed_at: now }) });
  }));

  // -------------------------------------------------------------------------
  // Admin: review borrower profile change requests
  // -------------------------------------------------------------------------

  app.get('/api/admin/profile-change-requests/count', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
    const row = await one(`SELECT COUNT(*)::int AS count FROM profile_change_requests WHERE status = 'pending'`);
    res.json({ pending: row?.count || 0 });
  }));

  app.get('/api/admin/profile-change-requests', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const status = STATUSES.includes(String(req.query.status)) ? String(req.query.status) : '';
    const q = cleanQuery(req.query.q);
    const where = [];
    const params = [];
    if (status) { where.push('r.status = ?'); params.push(status); }
    if (q) {
      where.push(`(u.name ILIKE ? OR u.email ILIKE ? OR COALESCE(u.phone, '') ILIKE ?)`);
      params.push(...Array(3).fill(`%${q}%`));
    }
    const rows = await all(
      `SELECT r.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone
       FROM profile_change_requests r JOIN users u ON u.id = r.user_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END, r.created_at DESC, r.id DESC
       LIMIT 200`,
      params
    );
    res.json({
      requests: rows.map(adminRequestPayload),
      counts: await statusCounts(),
      query: { status, q },
    });
  }));

  app.post('/api/admin/profile-change-requests/:id/approve', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid profile change request.');
    const note = cleanText(req.body?.note, 500, 'Review note');
    const outcome = await withTx(async () => {
      const request = await one(`SELECT * FROM profile_change_requests WHERE id = ? FOR UPDATE`, [id]);
      if (!request) throw new HttpError(404, 'Profile change request not found.');
      if (request.status !== 'pending') throw new HttpError(409, 'This profile change request was already reviewed.');
      const profile = await one(`SELECT * FROM borrower_profiles WHERE user_id = ? FOR UPDATE`, [request.user_id]);
      if (!profile || !profile.onboarded) throw new HttpError(409, 'This borrower no longer has an active income profile.');
      const current = snapshotFromProfile(profile);
      const requested = typeof request.requested_changes === 'string' ? JSON.parse(request.requested_changes) : request.requested_changes;
      if (diffSnapshots(current, request.current_snapshot).length > 0) {
        throw new HttpError(409, 'The borrower profile changed after this request was sent. Reject it and ask the borrower to submit a new request.');
      }
      const changedFields = diffSnapshots(current, requested).map((item) => item.field);
      if (!changedFields.length) throw new HttpError(409, 'This request matches the current profile and does not need approval.');
      await run(
        `UPDATE borrower_profiles SET location = ?, occupation = ?, employer = ?, employment_type = ?, monthly_income_cents = ?, monthly_debts_cents = ? WHERE user_id = ?`,
        [requested.location, requested.occupation, requested.employer, requested.employmentType, requested.monthlyIncomeCents, requested.monthlyDebtsCents, request.user_id]
      );
      const now = nowIso();
      await run(
        `UPDATE profile_change_requests SET status = 'approved', admin_id = ?, admin_name = ?, review_note = ?, reviewed_at = ? WHERE id = ?`,
        [req.user.id, req.user.name || 'Vouch admin', note, now, id]
      );
      const user = await one(`SELECT name, email FROM users WHERE id = ?`, [request.user_id]);
      return { userId: request.user_id, userName: user?.name || 'Borrower', changedFields };
    });

    await logAdminAction(
      req.user,
      'profile_change.approved',
      'profile_change_request',
      id,
      `Approved income profile change for ${outcome.userName}.`,
      { changedFields: outcome.changedFields, note }
    );
    await alertUserExt(outcome.userId, {
      type: 'profile',
      title: 'Your income profile change is approved',
      body: 'Vouch approved your profile update. Your lender snapshot now shows the new figures.',
      link: '/app/profile',
      email: true,
      dedupeKey: `profile-change:${id}:approved`,
    }).catch(() => {});

    const updated = await one(
      `SELECT r.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone
       FROM profile_change_requests r JOIN users u ON u.id = r.user_id WHERE r.id = ?`,
      [id]
    );
    res.json({ ok: true, request: adminRequestPayload(updated), counts: await statusCounts() });
  }));

  app.post('/api/admin/profile-change-requests/:id/reject', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Invalid profile change request.');
    const note = cleanText(req.body?.note, 500, 'Review note');
    if (note.trim().length < 4) throw new HttpError(400, 'Add a short reason so the borrower knows why the change was rejected.');
    const outcome = await withTx(async () => {
      const request = await one(`SELECT * FROM profile_change_requests WHERE id = ? FOR UPDATE`, [id]);
      if (!request) throw new HttpError(404, 'Profile change request not found.');
      if (request.status !== 'pending') throw new HttpError(409, 'This profile change request was already reviewed.');
      const now = nowIso();
      await run(
        `UPDATE profile_change_requests SET status = 'rejected', admin_id = ?, admin_name = ?, review_note = ?, reviewed_at = ? WHERE id = ?`,
        [req.user.id, req.user.name || 'Vouch admin', note, now, id]
      );
      const user = await one(`SELECT name, email FROM users WHERE id = ?`, [request.user_id]);
      return { userId: request.user_id, userName: user?.name || 'Borrower' };
    });

    await logAdminAction(
      req.user,
      'profile_change.rejected',
      'profile_change_request',
      id,
      `Rejected income profile change for ${outcome.userName}.`,
      { note }
    );
    await alertUserExt(outcome.userId, {
      type: 'profile',
      title: 'Your income profile change was not approved',
      body: `Vouch did not approve this profile change. Reason: ${note}`,
      link: '/app/profile',
      email: true,
      dedupeKey: `profile-change:${id}:rejected`,
    }).catch(() => {});

    const updated = await one(
      `SELECT r.*, u.name AS user_name, u.email AS user_email, u.phone AS user_phone
       FROM profile_change_requests r JOIN users u ON u.id = r.user_id WHERE r.id = ?`,
      [id]
    );
    res.json({ ok: true, request: adminRequestPayload(updated), counts: await statusCounts() });
  }));
}
