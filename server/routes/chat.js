import { one, all, run, insert, notify } from '../db.js';
import { HttpError } from '../errors.js';

const nowIso = () => new Date().toISOString();
const MAX_LEN = 1500;
const PREVIEW_LEN = 140;
const OFFER_RANK = { active: 0, accepted: 1, declined: 2, withdrawn: 3, expired: 4 };

function offerSummary(row) {
  return {
    id: row.id,
    status: row.status,
    amountCents: row.amount_cents,
    rateBps: row.rate_bps,
    termMonths: row.term_months,
    feeBps: row.fee_bps,
    monthlyPaymentCents: row.monthly_payment_cents,
    aprBps: row.apr_bps,
    currencyCode: row.currency_code || 'ZMW',
    updatedAt: row.updated_at,
  };
}

function messagePayload(row, viewerRole) {
  return {
    id: row.id,
    senderRole: row.sender_role,
    body: row.body,
    createdAt: row.created_at,
    mine: row.sender_role === viewerRole,
  };
}

function threadPayload(row, unread, lastMessageAt) {
  return {
    lenderId: row.lender_id,
    lender: {
      id: row.lender_id,
      name: row.institution_name,
      accent: row.institution_accent || '#163C2E',
      initials: row.institution_initials || '',
    },
    offer: offerSummary(row),
    unread,
    lastMessageAt: lastMessageAt || null,
  };
}

export function registerChatRoutes(app, deps) {
  const { asyncRoute, auth, requireInstitution, getInstitution, cleanText } = deps;

  async function lenderOfferRow(requestId, lenderId) {
    const rows = await all(`SELECT * FROM offers WHERE request_id = ? AND lender_id = ?`, [requestId, lenderId]);
    if (rows.length === 0) return null;
    return rows.sort((a, b) => (OFFER_RANK[a.status] ?? 5) - (OFFER_RANK[b.status] ?? 5) || b.id - a.id)[0];
  }

  async function lenderRowsForRequest(requestId) {
    const rows = await all(
      `SELECT o.*, i.name AS institution_name, i.accent AS institution_accent, i.initials AS institution_initials
       FROM offers o JOIN institutions i ON i.id = o.lender_id
       WHERE o.request_id = ? ORDER BY o.updated_at DESC, o.id DESC`,
      [requestId]
    );
    const best = new Map();
    for (const row of rows) {
      const current = best.get(row.lender_id);
      if (!current || (OFFER_RANK[row.status] ?? 5) < (OFFER_RANK[current.status] ?? 5)) best.set(row.lender_id, row);
    }
    return [...best.values()];
  }

  async function messageStats(requestId, viewerRole) {
    const readColumn = viewerRole === 'borrower' ? 'read_by_borrower_at' : 'read_by_lender_at';
    const senderRole = viewerRole === 'borrower' ? 'lender' : 'borrower';
    const rows = await all(
      `SELECT lender_id,
         COUNT(*) FILTER (WHERE sender_role = ? AND ${readColumn} IS NULL)::int AS unread,
         MAX(created_at) AS last_at
       FROM deal_messages WHERE request_id = ? GROUP BY lender_id`,
      [senderRole, requestId]
    );
    const map = new Map();
    for (const row of rows) {
      map.set(row.lender_id, { unread: Number(row.unread) || 0, lastAt: row.last_at || null });
    }
    return map;
  }

  async function acceptedLenderId(reqRow) {
    if (!reqRow.accepted_offer_id) return null;
    const accepted = await one(`SELECT lender_id FROM offers WHERE id = ?`, [reqRow.accepted_offer_id]);
    return accepted?.lender_id ?? null;
  }

  // GET /api/chat/unread — total unread chat messages for the signed-in borrower or lender.
  app.get('/api/chat/unread', auth, asyncRoute(async (req, res) => {
    let unreadCount = 0;
    if (req.user.role === 'borrower') {
      const row = await one(
        `SELECT COUNT(*)::int AS count FROM deal_messages m
         JOIN loan_requests r ON r.id = m.request_id
         WHERE r.borrower_id = ? AND m.sender_role = 'lender' AND m.read_by_borrower_at IS NULL`,
        [req.user.id]
      );
      unreadCount = row?.count || 0;
    } else if (req.user.role === 'lender' && req.user.institutionId) {
      const row = await one(
        `SELECT COUNT(*)::int AS count FROM deal_messages
         WHERE lender_id = ? AND sender_role = 'borrower' AND read_by_lender_at IS NULL`,
        [req.user.institutionId]
      );
      unreadCount = row?.count || 0;
    }
    res.json({ unreadCount });
  }));

  // GET /api/requests/:id/chat?lenderId=...
  // Borrower: every lender with a proposal on the request, one live thread at a time.
  // Lender: only their own thread with the borrower.
  app.get('/api/requests/:id/chat', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');

    let role;
    let lenderId = null;
    let lenderRows = [];
    let threads = [];
    let counterparty = null;

    if (req.user.role === 'borrower') {
      if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You do not have access to this request.');
      role = 'borrower';
      lenderRows = await lenderRowsForRequest(requestId);
      if (lenderRows.length === 0) {
        return res.json({
          role, threads: [], activeLenderId: null, messages: [], counterparty: null,
          canSend: false, readOnlyReason: 'Chat opens when a lender submits a proposal.', polledAt: nowIso(),
        });
      }
      const requested = Number(req.query.lenderId);
      const wantsLender = Number.isInteger(requested) && requested > 0;
      let pick = wantsLender ? lenderRows.find((row) => row.lender_id === requested) : null;
      if (wantsLender && !pick) throw new HttpError(403, 'That lender does not have a proposal on this request.');
      const stats = await messageStats(requestId, 'borrower');
      if (!pick) {
        pick = [...lenderRows].sort((a, b) => {
          const ta = stats.get(a.lender_id)?.lastAt ? new Date(stats.get(a.lender_id).lastAt).getTime() : 0;
          const tb = stats.get(b.lender_id)?.lastAt ? new Date(stats.get(b.lender_id).lastAt).getTime() : 0;
          return tb - ta;
        })[0];
      }
      lenderId = pick.lender_id;
      threads = lenderRows.map((row) => {
        const stat = stats.get(row.lender_id);
        return { ...threadPayload(row, stat?.unread || 0, stat?.lastAt || null), lenderId: row.lender_id };
      });
      counterparty = { name: pick.institution_name, anonymous: false };
    } else if (req.user.role === 'lender') {
      role = 'lender';
      lenderId = requireInstitution(req);
      const inst = await getInstitution(lenderId);
      if (!inst) throw new HttpError(403, 'Your lender profile is not linked to an institution.');
      const row = await lenderOfferRow(requestId, lenderId);
      if (!row) throw new HttpError(403, 'Chat opens after you submit a proposal for this request.');
      const enriched = {
        ...row, lender_id: lenderId,
        institution_name: inst.name, institution_accent: inst.accent, institution_initials: inst.initials,
      };
      lenderRows = [enriched];
      const winnerId = await acceptedLenderId(reqRow);
      const isWinner = Boolean(winnerId && winnerId === lenderId);
      const revealed = isWinner && reqRow.status === 'funded'
        ? await one(`SELECT name FROM users WHERE id = ?`, [reqRow.borrower_id])
        : null;
      counterparty = { name: revealed?.name || `Applicant #${reqRow.ref.slice(-4)}`, anonymous: !revealed };
      const stats = await messageStats(requestId, 'lender');
      const stat = stats.get(lenderId);
      threads = [threadPayload(enriched, stat?.unread || 0, stat?.lastAt || null)];
    } else {
      throw new HttpError(403, 'You do not have access to this request.');
    }

    // Mark the other side's messages in this thread as read now that the viewer opened it.
    const readColumn = role === 'borrower' ? 'read_by_borrower_at' : 'read_by_lender_at';
    const otherRole = role === 'borrower' ? 'lender' : 'borrower';
    await run(
      `UPDATE deal_messages SET ${readColumn} = ? WHERE request_id = ? AND lender_id = ? AND sender_role = ? AND ${readColumn} IS NULL`,
      [nowIso(), requestId, lenderId, otherRole]
    );

    const rows = await all(
      `SELECT * FROM deal_messages WHERE request_id = ? AND lender_id = ? ORDER BY id DESC LIMIT 200`,
      [requestId, lenderId]
    );
    const messages = rows.reverse().map((row) => messagePayload(row, role));

    let canSend = true;
    let readOnlyReason = null;
    if (reqRow.status === 'open') {
      canSend = true;
    } else if (reqRow.status === 'funded') {
      const winnerId = await acceptedLenderId(reqRow);
      const allowed = role === 'borrower' || (winnerId !== null && winnerId === lenderId);
      canSend = allowed;
      if (!allowed) readOnlyReason = 'This request was funded by another lender. Chat is read-only.';
    } else {
      canSend = false;
      readOnlyReason = 'This request is closed. Chat is read-only.';
    }

    res.json({
      role,
      threads: threads.map((thread) => ({ ...thread, unread: thread.lenderId === lenderId ? 0 : thread.unread })),
      activeLenderId: lenderId,
      messages,
      counterparty,
      canSend,
      readOnlyReason,
      polledAt: nowIso(),
    });
  }));

  // POST /api/requests/:id/chat  { body, lenderId? }
  app.post('/api/requests/:id/chat', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    const body = cleanText(req.body?.body, MAX_LEN, 'Message', { required: true });
    if (!body) throw new HttpError(400, 'Write a message first.');

    let role;
    let lenderId;
    let lenderRow;
    let recipientId;
    let link;
    let notifTitle;

    if (req.user.role === 'borrower') {
      if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You can only message lenders on your own request.');
      role = 'borrower';
      lenderId = Number(req.body?.lenderId);
      if (!Number.isInteger(lenderId) || lenderId <= 0) throw new HttpError(400, 'Choose a lender to message.');
      lenderRow = await lenderOfferRow(requestId, lenderId);
      if (!lenderRow) throw new HttpError(403, 'That lender does not have a proposal on this request.');
      if (reqRow.status !== 'open' && reqRow.status !== 'funded') throw new HttpError(409, 'This request is closed. Chat is read-only.');
      recipientId = lenderRow.lender_user_id;
      link = `/lender/requests/${requestId}`;
      notifTitle = `New message from ${reqRow.ref}`;
    } else if (req.user.role === 'lender') {
      role = 'lender';
      lenderId = requireInstitution(req);
      lenderRow = await lenderOfferRow(requestId, lenderId);
      if (!lenderRow) throw new HttpError(403, 'Chat opens after you submit a proposal for this request.');
      if (reqRow.status !== 'open' && reqRow.status !== 'funded') throw new HttpError(409, 'This request is closed. Chat is read-only.');
      if (reqRow.status === 'funded') {
        const winnerId = await acceptedLenderId(reqRow);
        if (winnerId !== lenderId) throw new HttpError(409, 'This request was funded by another lender. Chat is read-only.');
      }
      const inst = await getInstitution(lenderId);
      recipientId = reqRow.borrower_id;
      link = `/app/requests/${requestId}`;
      notifTitle = `New message from ${inst?.name || 'your lender'}`;
    } else {
      throw new HttpError(403, 'You do not have access to this request.');
    }

    const now = nowIso();
    const id = await insert(
      `INSERT INTO deal_messages (request_id, lender_id, sender_id, sender_role, body, created_at, read_by_borrower_at, read_by_lender_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [requestId, lenderId, req.user.id, role, body, now, role === 'borrower' ? now : null, role === 'lender' ? now : null]
    );
    if (recipientId) {
      const preview = body.length > PREVIEW_LEN ? `${body.slice(0, PREVIEW_LEN - 1)}…` : body;
      await notify(recipientId, { type: 'message', title: notifTitle, body: preview, link, at: now }).catch(() => {});
    }
    const row = await one(`SELECT * FROM deal_messages WHERE id = ?`, [id]);
    res.status(201).json({ message: messagePayload(row, role) });
  }));
}
