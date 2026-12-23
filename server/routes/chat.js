import { one, all, run, insert, notify, makeRef } from '../db.js';
import { HttpError } from '../errors.js';
import { enforceRateLimit, alertUserExt } from '../services/core.js';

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
  const mine = row.sender_role === viewerRole;
  const readByOther = !mine
    ? false
    : viewerRole === 'borrower'
      ? Boolean(row.read_by_lender_at)
      : viewerRole === 'lender'
        ? Boolean(row.read_by_borrower_at)
        : false;
  return {
    id: row.id,
    senderRole: row.sender_role,
    body: row.body,
    createdAt: row.created_at,
    mine,
    readByOther,
    document: row.doc_id ? { id: row.doc_id, title: row.doc_title || 'Document', kind: row.doc_kind || 'other' } : null,
  };
}

const MESSAGE_SELECT = `SELECT m.*, d.id AS doc_id, d.title AS doc_title, d.kind AS doc_kind
  FROM deal_messages m LEFT JOIN documents d ON d.id = m.document_id`;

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

function previewOf(body) {
  const text = String(body || '').replace(/\s+/g, ' ').trim();
  return text.length > PREVIEW_LEN ? `${text.slice(0, PREVIEW_LEN - 1)}…` : text;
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

  async function unreadCountFor(user) {
    if (user.role === 'borrower') {
      const row = await one(
        `SELECT COUNT(*)::int AS count FROM deal_messages m
         JOIN loan_requests r ON r.id = m.request_id
         WHERE r.borrower_id = ? AND m.sender_role = 'lender' AND m.read_by_borrower_at IS NULL`,
        [user.id]
      );
      return row?.count || 0;
    }
    if (user.role === 'lender' && user.institutionId) {
      const row = await one(
        `SELECT COUNT(*)::int AS count FROM deal_messages
         WHERE lender_id = ? AND sender_role = 'borrower' AND read_by_lender_at IS NULL`,
        [user.institutionId]
      );
      return row?.count || 0;
    }
    return 0;
  }

  // GET /api/chat/unread — total unread chat messages for the signed-in borrower or lender.
  app.get('/api/chat/unread', auth, asyncRoute(async (req, res) => {
    res.json({ unreadCount: await unreadCountFor(req.user) });
  }));

  // GET /api/chat/stream — server-sent events for incoming chat messages, unread totals and
  // live updates in the open chat. The browser falls back to slower polling if this is closed.
  app.get('/api/chat/stream', auth, asyncRoute(async (req, res) => {
    if (!['borrower', 'lender'].includes(req.user.role)) throw new HttpError(403, 'Chat stream is for borrowers and lenders only.');
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const isBorrower = req.user.role === 'borrower';
    const params = isBorrower ? [req.user.id] : [req.user.institutionId];
    const incomingWhere = isBorrower
      ? `m.sender_role = 'lender' AND EXISTS (SELECT 1 FROM loan_requests r WHERE r.id = m.request_id AND r.borrower_id = ?)`
      : `m.sender_role = 'borrower' AND m.lender_id = ?`;

    let closed = false;
    let ticking = false;
    const write = (event, data) => {
      if (closed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    let lastId = 0;
    const requested = Number(req.query.after);
    if (Number.isFinite(requested) && requested > 0) {
      lastId = Math.floor(requested);
    } else {
      const top = await one(`SELECT COALESCE(MAX(m.id), 0)::int AS id FROM deal_messages m WHERE ${incomingWhere}`, params);
      lastId = top?.id || 0;
    }

    async function tick() {
      if (closed || ticking) return;
      ticking = true;
      try {
        const rows = await all(
          `SELECT m.id, m.request_id, m.lender_id, m.sender_role, m.body, m.created_at
           FROM deal_messages m WHERE ${incomingWhere} AND m.id > ? ORDER BY m.id ASC LIMIT 25`,
          [...params, lastId]
        );
        if (rows.length) {
          const unreadCount = await unreadCountFor(req.user);
          for (const row of rows) {
            lastId = Math.max(lastId, row.id);
            write('chat', {
              requestId: row.request_id,
              lenderId: row.lender_id,
              messageId: row.id,
              senderRole: row.sender_role,
              preview: previewOf(row.body),
              createdAt: row.created_at,
              unreadCount,
            });
          }
          write('unread', { unreadCount });
        }
      } catch { /* keep the stream alive and retry on the next tick */ }
      finally { ticking = false; }
    }

    await tick();
    const unreadCount = await unreadCountFor(req.user).catch(() => 0);
    write('ready', { lastId, unreadCount, now: nowIso() });
    const poll = setInterval(() => void tick(), 2000);
    const heartbeat = setInterval(() => { if (!closed) res.write(': ping\n\n'); }, 20000);
    req.on('close', () => {
      closed = true;
      clearInterval(poll);
      clearInterval(heartbeat);
      res.end();
    });
  }));

  // GET /api/requests/:id/chat?lenderId=...
  // Borrower: every lender with a proposal on the request, one live thread at a time.
  // Lender: only their own thread with the borrower.
  // Admin: read-only view of every thread, used for safety reports and disputes.
  app.get('/api/requests/:id/chat', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');

    let role;
    let lenderId = null;
    let threads = [];
    let counterparty = null;

    if (req.user.role === 'borrower') {
      if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You do not have access to this request.');
      role = 'borrower';
      const lenderRows = await lenderRowsForRequest(requestId);
      if (lenderRows.length === 0) {
        return res.json({
          role, threads: [], activeLenderId: null, messages: [], counterparty: null,
          canSend: false, readOnlyReason: 'Chat opens when a lender submits a proposal.', attachableDocuments: [], polledAt: nowIso(),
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
      const winnerId = await acceptedLenderId(reqRow);
      const isWinner = Boolean(winnerId && winnerId === lenderId);
      const revealed = isWinner && reqRow.status === 'funded'
        ? await one(`SELECT name FROM users WHERE id = ?`, [reqRow.borrower_id])
        : null;
      counterparty = { name: revealed?.name || `Applicant #${reqRow.ref.slice(-4)}`, anonymous: !revealed };
      const stats = await messageStats(requestId, 'lender');
      const stat = stats.get(lenderId);
      threads = [threadPayload(enriched, stat?.unread || 0, stat?.lastAt || null)];
    } else if (req.user.role === 'admin') {
      role = 'admin';
      const lenderRows = await lenderRowsForRequest(requestId);
      if (lenderRows.length === 0) {
        return res.json({
          role, threads: [], activeLenderId: null, messages: [], counterparty: null,
          canSend: false, readOnlyReason: 'No lender has a proposal on this request yet.', attachableDocuments: [], polledAt: nowIso(),
        });
      }
      const requested = Number(req.query.lenderId);
      const pick = lenderRows.find((row) => row.lender_id === requested) || lenderRows[0];
      lenderId = pick.lender_id;
      const lastRows = await all(`SELECT lender_id, MAX(created_at) AS last_at FROM deal_messages WHERE request_id = ? GROUP BY lender_id`, [requestId]);
      const lastMap = new Map(lastRows.map((row) => [row.lender_id, row.last_at]));
      threads = lenderRows.map((row) => threadPayload(row, 0, lastMap.get(row.lender_id) || null));
      counterparty = { name: pick.institution_name, anonymous: false };
      try {
        await deps.logAdminAction?.(req.user, 'chat.viewed', 'request', requestId, `Viewed deal chat for request ${reqRow.ref} (read-only).`, { lenderId });
      } catch { /* audit must not block the read-only view */ }
    } else {
      throw new HttpError(403, 'You do not have access to this request.');
    }

    // Mark the other side's messages in this thread as read now that the viewer opened it.
    if (role === 'borrower' || role === 'lender') {
      const readColumn = role === 'borrower' ? 'read_by_borrower_at' : 'read_by_lender_at';
      const otherRole = role === 'borrower' ? 'lender' : 'borrower';
      await run(
        `UPDATE deal_messages SET ${readColumn} = ? WHERE request_id = ? AND lender_id = ? AND sender_role = ? AND ${readColumn} IS NULL`,
        [nowIso(), requestId, lenderId, otherRole]
      );
    }

    const rows = await all(
      `${MESSAGE_SELECT} WHERE m.request_id = ? AND m.lender_id = ? ORDER BY m.id DESC LIMIT 200`,
      [requestId, lenderId]
    );
    const messages = rows.reverse().map((row) => messagePayload(row, role));

    let attachableDocuments = [];
    if (role === 'borrower') {
      attachableDocuments = await all(
        `SELECT d.id, d.title, d.kind FROM request_documents rd JOIN documents d ON d.id = rd.document_id
         WHERE rd.request_id = ? AND d.deleted_at IS NULL ORDER BY d.id DESC`,
        [requestId]
      );
    }

    let canSend = true;
    let readOnlyReason = null;
    if (role === 'admin') {
      canSend = false;
      readOnlyReason = 'Admin view. Chat is read-only for Vouch operations.';
    } else if (reqRow.status === 'open') {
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
      attachableDocuments,
      polledAt: nowIso(),
    });
  }));

  // POST /api/requests/:id/chat  { body, lenderId?, documentId? }
  app.post('/api/requests/:id/chat', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (!['borrower', 'lender'].includes(req.user.role)) throw new HttpError(403, 'You do not have access to this request.');
    await enforceRateLimit(req, `chat-send:${req.user.id}`, 30, 60, 'You are sending messages too fast. Wait a moment and try again.');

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
      link = `/lender/requests/${requestId}?chat=${lenderId}`;
      notifTitle = `New message from ${reqRow.ref}`;
    } else {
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
      link = `/app/requests/${requestId}?chat=${lenderId}`;
      notifTitle = `New message from ${inst?.name || 'your lender'}`;
    }

    const body = cleanText(req.body?.body, MAX_LEN, 'Message') || '';
    let documentId = null;
    let docRow = null;
    if (req.body?.documentId !== undefined && req.body?.documentId !== null && req.body?.documentId !== '') {
      if (role !== 'borrower') throw new HttpError(400, 'Only the borrower can share request documents in chat.');
      const wanted = Number(req.body.documentId);
      if (!Number.isInteger(wanted) || wanted <= 0) throw new HttpError(400, 'Choose a document attached to this request.');
      docRow = await one(
        `SELECT d.id, d.title, d.kind FROM request_documents rd JOIN documents d ON d.id = rd.document_id
         WHERE rd.request_id = ? AND rd.document_id = ? AND d.deleted_at IS NULL`,
        [requestId, wanted]
      );
      if (!docRow) throw new HttpError(400, 'Choose a document attached to this request.');
      documentId = docRow.id;
    }
    if (!body.trim() && !documentId) throw new HttpError(400, 'Write a message first.');

    const now = nowIso();
    const id = await insert(
      `INSERT INTO deal_messages (request_id, lender_id, sender_id, sender_role, body, document_id, created_at, read_by_borrower_at, read_by_lender_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [requestId, lenderId, req.user.id, role, body, documentId, now, role === 'borrower' ? now : null, role === 'lender' ? now : null]
    );
    if (recipientId) {
      const text = body.trim()
        ? previewOf(body)
        : `Shared a document: ${docRow?.title || 'request document'}`;
      await notify(recipientId, { type: 'message', title: notifTitle, body: text, link, at: now }).catch(() => {});
      const senderInst = role === 'lender' ? await getInstitution(lenderId).catch(() => null) : null;
      await alertUserExt(recipientId, {
        type: 'message',
        title: notifTitle,
        body: role === 'lender'
          ? `${senderInst?.name || 'A lender'} sent a new message on ${reqRow.ref}. Open the chat to read it and reply.`
          : `You have a new message from the borrower on ${reqRow.ref}. Open the chat to read it and reply.`,
        link, email: true, sms: false, dedupeKey: `chat-email:${recipientId}:${requestId}:${lenderId}:${Math.floor(Date.now() / 600000)}`,
      }).catch(() => {});
    }
    const row = await one(`${MESSAGE_SELECT} WHERE m.id = ?`, [id]);
    res.status(201).json({ message: messagePayload(row, role) });
  }));

  // POST /api/requests/:id/chat/report { messageId, reason }
  // Reports a message and opens a high-priority dispute linked to the request.
  app.post('/api/requests/:id/chat/report', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (!['borrower', 'lender'].includes(req.user.role)) throw new HttpError(403, 'You do not have access to this request.');
    const messageId = Number(req.body?.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) throw new HttpError(400, 'Choose a message to report.');
    const reason = cleanText(req.body?.reason, 300, 'Reason', { required: true });
    if (reason.length < 5) throw new HttpError(400, 'Say what is wrong with the message.');
    const msg = await one(`SELECT * FROM deal_messages WHERE id = ? AND request_id = ?`, [messageId, requestId]);
    if (!msg) throw new HttpError(404, 'Message not found.');

    let role;
    if (req.user.role === 'borrower') {
      if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You do not have access to this request.');
      role = 'borrower';
      if (msg.sender_role === 'borrower') throw new HttpError(400, 'You can only report messages from the other side.');
    } else {
      const lenderId = requireInstitution(req);
      if (msg.lender_id !== lenderId) throw new HttpError(403, 'You can only report messages in your own chat.');
      if (msg.sender_role !== 'borrower') throw new HttpError(400, 'You can only report messages from the other side.');
      role = 'lender';
      const inst = await getInstitution(lenderId);
      if (!inst) throw new HttpError(403, 'Your lender profile is not linked to an institution.');
    }
    await enforceRateLimit(req, `chat-report:${req.user.id}`, 10, 3600, 'You have sent several reports. Vouch will review them first.');
    const existing = await one(`SELECT id FROM deal_message_reports WHERE message_id = ? AND reporter_id = ?`, [messageId, req.user.id]);
    if (existing) throw new HttpError(409, 'You already reported this message. Vouch is reviewing it.');

    const now = nowIso();
    let ref = `DSP-${makeRef().slice(4)}`;
    while (await one(`SELECT id FROM disputes WHERE ref = ?`, [ref])) ref = `DSP-${makeRef().slice(4)}`;
    const offerRow = await one(`SELECT id FROM offers WHERE request_id = ? AND lender_id = ? ORDER BY id DESC LIMIT 1`, [requestId, msg.lender_id]);
    const category = msg.sender_role === 'lender' ? 'lender_conduct' : 'borrower_conduct';
    const quoted = String(msg.body || '').trim() || '[document shared]';
    const description = `${req.user.name} reported a chat message from the ${msg.sender_role} on ${reqRow.ref}.\n\nReason: ${reason}\n\nQuoted message (${msg.created_at}):\n${quoted.slice(0, 800)}`;
    const disputeId = await insert(
      `INSERT INTO disputes (ref, request_id, offer_id, opened_by, party_role, category, subject, description, status, priority, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', 'high', ?, ?)`,
      [ref, requestId, offerRow?.id || null, req.user.id, role, category, `Chat message reported on ${reqRow.ref}`, description, now, now]
    );
    await insert(
      `INSERT INTO deal_message_reports (message_id, request_id, reporter_id, reporter_role, reason, dispute_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [messageId, requestId, req.user.id, role, reason, disputeId, now]
    );

    // Tell the other side and the operations inbox so the report is not missed.
    try {
      const otherUserId = role === 'borrower'
        ? (await one(`SELECT lender_user_id FROM offers WHERE id = ?`, [offerRow?.id || 0]))?.lender_user_id
        : reqRow.borrower_id;
      if (otherUserId) {
        await notify(otherUserId, {
          type: 'dispute', title: 'A chat message was reported',
          body: `Vouch is reviewing a message in your chat on ${reqRow.ref}. Keep talking on Vouch and do not delete anything.`,
          link: role === 'borrower' ? `/lender/requests/${requestId}?chat=${msg.lender_id}` : `/app/requests/${requestId}?chat=${msg.lender_id}`, at: now,
        }).catch(() => {});
      }
      const opsEmail = process.env.OPS_ALERT_EMAIL;
      if (opsEmail) {
        const { queueAlert } = await import('../alerts.js');
        await queueAlert({
          channel: 'email', toAddress: opsEmail, subject: `Chat message reported on ${reqRow.ref} (${ref})`,
          body: description, kind: 'ops',
        }).catch(() => {});
      }
    } catch { /* notifications must not block the report */ }

    res.status(201).json({ ok: true, disputeId, disputeRef: ref, messageId });
  }));
}
