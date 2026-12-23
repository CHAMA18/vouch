import { one, all, insert, run, makeRef } from '../db.js';
import { HttpError } from '../errors.js';
import { queueAlert, queueAndProcess, appBaseUrl } from '../alerts.js';
import { alertUserExt } from '../services/core.js';
import { can } from '../rbac.js';

const nowIso = () => new Date().toISOString();
export const DISPUTE_CATEGORIES = ['closing', 'funding', 'documents', 'lender_conduct', 'borrower_conduct', 'fees', 'privacy', 'account', 'other'];
export const DISPUTE_STATUSES = ['open', 'under_review', 'awaiting_user', 'resolved', 'closed'];

export function disputePayload(row) {
  return {
    id: row.id, ref: row.ref, requestId: row.request_id || null, offerId: row.offer_id || null,
    requestRef: row.request_ref || null, requestTitle: row.request_title || null,
    category: row.category, subject: row.subject, description: row.description,
    status: row.status, priority: row.priority || 'normal', resolution: row.resolution || '',
    openedBy: row.opened_by, openerName: row.opener_name || '', openerEmail: row.opener_email || '',
    openerRole: row.party_role || row.opener_role || '',
    resolvedAt: row.resolved_at || null, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

async function disputeForUser(id, user) {
  const row = await one(
    `SELECT d.*, u.name AS opener_name, u.email AS opener_email, u.role AS opener_role,
       lr.ref AS request_ref, lr.title AS request_title
     FROM disputes d JOIN users u ON u.id = d.opened_by LEFT JOIN loan_requests lr ON lr.id = d.request_id
     WHERE d.id = ?`,
    [id]
  );
  if (!row) throw new HttpError(404, 'Dispute not found.');
  if (user.role !== 'admin' && row.opened_by !== user.id) throw new HttpError(403, 'You do not have access to this dispute.');
  return row;
}

export function registerSupportRoutes(app, deps) {
  const { asyncRoute, auth, requireInstitution, getInstitution, cleanText } = deps;

  app.post('/api/disputes', auth, asyncRoute(async (req, res) => {
    if (req.user.role === 'admin') throw new HttpError(400, 'Use the admin dispute tools to open a case.');
    if (!can(req.user.role, 'support.open')) throw new HttpError(403, 'Your role does not include permission to open disputes.');
    const category = String(req.body?.category ?? '').trim();
    if (!DISPUTE_CATEGORIES.includes(category)) throw new HttpError(400, 'Choose a valid dispute category.');
    const subject = cleanText(req.body?.subject, 120, 'Subject', { required: true });
    if (subject.length < 4) throw new HttpError(400, 'Write a short subject for the dispute.');
    const description = cleanText(req.body?.description, 2000, 'Description', { required: true });
    if (description.length < 10) throw new HttpError(400, 'Describe what happened in at least 10 characters.');
    const requestId = req.body?.requestId ? Number(req.body.requestId) : null;
    const offerId = req.body?.offerId ? Number(req.body.offerId) : null;
    let reqRow = null;
    if (requestId) {
      reqRow = await one(`SELECT lr.*, i.name AS first_look_name FROM loan_requests lr LEFT JOIN institutions i ON i.id = lr.first_look_lender_id WHERE lr.id = ?`, [requestId]);
      if (!reqRow) throw new HttpError(404, 'Request not found.');
      if (req.user.role === 'borrower' && reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You can only link your own request.');
      if (req.user.role === 'lender') {
        const lenderId = requireInstitution(req);
        const inst = await getInstitution(lenderId);
        if (!inst?.verified) throw new HttpError(403, 'Verified lenders only can open a dispute about a request.');
      }
    }
    if (offerId) {
      const offer = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
      if (!offer) throw new HttpError(404, 'Proposal not found.');
      if (requestId && offer.request_id !== requestId) throw new HttpError(400, 'That proposal does not belong to the selected request.');
      if (req.user.role === 'lender' && offer.lender_id !== requireInstitution(req)) throw new HttpError(403, 'You can only link your own institution’s proposal.');
    }
    if (['closing', 'funding'].includes(category) && (!reqRow || !reqRow.accepted_offer_id)) {
      throw new HttpError(400, 'Closing and funding disputes need a request with an accepted offer.');
    }
    if (['closing', 'funding', 'documents'].includes(category) && !reqRow) throw new HttpError(400, 'Link the request this dispute is about.');
    const priority = ['closing', 'funding', 'documents'].includes(category) ? 'high' : 'normal';
    const now = nowIso();
    let ref = `DSP-${makeRef().slice(4)}`;
    while (await one(`SELECT id FROM disputes WHERE ref = ?`, [ref])) ref = `DSP-${makeRef().slice(4)}`;
    const info = await (async () => {
      const id = await insert(
        `INSERT INTO disputes (ref, request_id, offer_id, opened_by, party_role, category, subject, description, status, priority, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
        [ref, requestId, offerId, req.user.id, req.user.role, category, subject, description, priority, now, now]
      );
      await insert(
        `INSERT INTO dispute_messages (dispute_id, author_id, author_role, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [id, req.user.id, req.user.role, req.user.name, description, now]
      );
      return { id, ref };
    })();

    const opsEmail = process.env.OPS_ALERT_EMAIL;
    if (opsEmail) {
      await queueAlert({
        channel: 'email', toAddress: opsEmail, subject: `New ${category} dispute ${ref}`,
        body: `A new dispute was opened on Vouch.\n\nReference: ${ref}\nCategory: ${category}\nPriority: ${priority}\nFrom: ${req.user.name} (${req.user.email})\nRequest: ${reqRow?.ref || 'not linked'}\n\nSubject: ${subject}\n\n${description}\n\nReview it in the admin console under Disputes.`,
        kind: 'ops',
      });
    }
    res.status(201).json({ dispute: { id: info.id, ref: info.ref, category, subject, description, status: 'open', priority, requestId, offerId, createdAt: now } });
  }));

  app.get('/api/disputes', auth, asyncRoute(async (req, res) => {
    const rows = await all(
      `SELECT d.*, lr.ref AS request_ref, lr.title AS request_title,
         (SELECT COUNT(*)::int FROM dispute_messages dm WHERE dm.dispute_id = d.id) AS messages_count
       FROM disputes d LEFT JOIN loan_requests lr ON lr.id = d.request_id
       WHERE d.opened_by = ? ORDER BY d.created_at DESC, d.id DESC`,
      [req.user.id]
    );
    res.json({ disputes: rows.map((row) => ({ ...disputePayload(row), messagesCount: row.messages_count || 0 })) });
  }));

  app.get('/api/disputes/:id', auth, asyncRoute(async (req, res) => {
    const row = await disputeForUser(Number(req.params.id), req.user);
    const messages = await all(
      `SELECT id, author_id, author_role, author_name, body, created_at FROM dispute_messages WHERE dispute_id = ? ORDER BY created_at ASC, id ASC`,
      [row.id]
    );
    res.json({
      dispute: disputePayload(row),
      messages: messages.map((m) => ({
        id: m.id, authorRole: m.author_role === 'admin' ? 'admin' : m.author_role === 'lender' ? 'lender' : 'borrower',
        authorName: m.author_name, body: m.body, createdAt: m.created_at, mine: m.author_id === req.user.id,
      })),
    });
  }));

  app.post('/api/disputes/:id/messages', auth, asyncRoute(async (req, res) => {
    const row = await disputeForUser(Number(req.params.id), req.user);
    if (row.status === 'closed') throw new HttpError(409, 'This dispute is closed. Open a new dispute if you need more help.');
    const body = cleanText(req.body?.body, 2000, 'Message', { required: true });
    if (!body) throw new HttpError(400, 'Write a message.');
    const now = nowIso();
    const id = await insert(
      `INSERT INTO dispute_messages (dispute_id, author_id, author_role, author_name, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      [row.id, req.user.id, row.status === 'resolved' ? 'user' : req.user.role, req.user.name, body, now]
    );
    const nextStatus = row.status === 'resolved' ? 'open' : row.status === 'awaiting_user' ? 'under_review' : row.status;
    await run(
      `UPDATE disputes SET status = ?, resolved_at = CASE WHEN ? = 'open' THEN NULL ELSE resolved_at END, updated_at = ? WHERE id = ?`,
      [nextStatus, nextStatus, now, row.id]
    );
    const opsEmail = process.env.OPS_ALERT_EMAIL;
    if (opsEmail) {
      await queueAlert({ channel: 'email', toAddress: opsEmail, subject: `New reply on dispute ${row.ref}`, body: `${req.user.name} (${req.user.email}) replied on dispute ${row.ref}.\n\n${body}\n\nOpen the admin console under Disputes to reply.`, kind: 'ops' });
    }
    res.status(201).json({ message: { id, authorRole: req.user.role === 'admin' ? 'admin' : req.user.role, authorName: req.user.name, body, createdAt: now, mine: true }, status: nextStatus });
  }));

  // Server-sent events keep in-app alerts live. The client still loads the first
  // page from /api/notifications, then passes the newest id as ?after=.
  app.get('/api/notifications/stream', auth, asyncRoute(async (req, res) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const mapNotification = (row) => ({
      id: row.id, type: row.type, title: row.title, body: row.body, link: row.link, readAt: row.read_at, createdAt: row.created_at,
    });
    let lastId = 0;
    if (req.query.after !== undefined) {
      const parsed = Number(req.query.after);
      lastId = Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
    } else {
      const top = await one(`SELECT COALESCE(MAX(id), 0)::int AS id FROM notifications WHERE user_id = ?`, [req.user.id]);
      lastId = top?.id || 0;
    }

    // The same stream carries incoming deal chat messages and the chat unread count,
    // so chat does not need its own event stream connection.
    const isChatUser = req.user.role === 'borrower' || (req.user.role === 'lender' && Boolean(req.user.institutionId));
    const chatParams = !isChatUser ? [] : req.user.role === 'borrower' ? [req.user.id] : [req.user.institutionId];
    const chatIncomingWhere = req.user.role === 'borrower'
      ? `m.sender_role = 'lender' AND EXISTS (SELECT 1 FROM loan_requests r WHERE r.id = m.request_id AND r.borrower_id = ?)`
      : `m.sender_role = 'borrower' AND m.lender_id = ?`;
    async function chatUnreadCount() {
      if (!isChatUser) return 0;
      if (req.user.role === 'borrower') {
        const row = await one(
          `SELECT COUNT(*)::int AS count FROM deal_messages m
           JOIN loan_requests r ON r.id = m.request_id
           WHERE r.borrower_id = ? AND m.sender_role = 'lender' AND m.read_by_borrower_at IS NULL`,
          [req.user.id]
        );
        return row?.count || 0;
      }
      const row = await one(
        `SELECT COUNT(*)::int AS count FROM deal_messages
         WHERE lender_id = ? AND sender_role = 'borrower' AND read_by_lender_at IS NULL`,
        [req.user.institutionId]
      );
      return row?.count || 0;
    }
    let chatLastId = 0;
    if (isChatUser) {
      const topChat = await one(`SELECT COALESCE(MAX(m.id), 0)::int AS id FROM deal_messages m WHERE ${chatIncomingWhere}`, chatParams);
      chatLastId = topChat?.id || 0;
    }

    // Support chat also rides on this stream: new admin replies and the support unread badge.
    const EPOCH_ISO = '1970-01-01T00:00:00.000Z';
    const isSupportUser = req.user.role === 'borrower' || req.user.role === 'lender';
    let supportLastId = 0;
    if (isSupportUser) {
      const topSupport = await one(
        `SELECT COALESCE(MAX(sm.id), 0)::int AS id FROM support_messages sm
         JOIN support_conversations sc ON sc.id = sm.conversation_id
         WHERE sc.user_id = ? AND sm.sender_role = 'admin' AND sm.is_internal = FALSE`,
        [req.user.id]
      );
      supportLastId = topSupport?.id || 0;
    }
    async function supportUnreadCount() {
      if (!isSupportUser) return 0;
      const row = await one(
        `SELECT COUNT(*)::int AS count FROM support_messages sm
         JOIN support_conversations sc ON sc.id = sm.conversation_id
         WHERE sc.user_id = ? AND sm.sender_role = 'admin' AND sm.is_internal = FALSE
           AND sm.created_at > COALESCE(sc.user_last_read_at, ?)`,
        [req.user.id, EPOCH_ISO]
      );
      return row?.count || 0;
    }
    const chatPreview = (body) => {
      const text = String(body || '').replace(/\s+/g, ' ').trim();
      return text.length > 140 ? `${text.slice(0, 139)}…` : text;
    };

    let closed = false;
    let ticking = false;
    const write = (event, data) => {
      if (closed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    async function sendUnread() {
      const row = await one(`SELECT COUNT(*)::int AS count FROM notifications WHERE user_id = ? AND read_at IS NULL`, [req.user.id]);
      write('unread', { unreadCount: row?.count || 0 });
    }
    async function sendChatUnread() {
      if (!isChatUser) return;
      write('chat_unread', { unreadCount: await chatUnreadCount() });
    }
    async function sendSupportUnread() {
      if (!isSupportUser) return;
      write('support_unread', { unreadCount: await supportUnreadCount() });
    }
    async function tick() {
      if (closed || ticking) return;
      ticking = true;
      try {
        const rows = await all(`SELECT * FROM notifications WHERE user_id = ? AND id > ? ORDER BY id ASC LIMIT 50`, [req.user.id, lastId]);
        if (rows.length) {
          for (const row of rows) {
            lastId = Math.max(lastId, row.id);
            write('notification', mapNotification(row));
          }
          await sendUnread();
        }
      } catch { /* keep the stream alive and retry on the next tick */ }
      try {
        if (isChatUser) {
          const chatRows = await all(
            `SELECT m.id, m.request_id, m.lender_id, m.sender_role, m.body, m.created_at
             FROM deal_messages m WHERE ${chatIncomingWhere} AND m.id > ? ORDER BY m.id ASC LIMIT 25`,
            [...chatParams, chatLastId]
          );
          if (chatRows.length) {
            const unreadChat = await chatUnreadCount();
            for (const row of chatRows) {
              chatLastId = Math.max(chatLastId, row.id);
              write('chat', {
                requestId: row.request_id, lenderId: row.lender_id, messageId: row.id,
                senderRole: row.sender_role, preview: chatPreview(row.body), createdAt: row.created_at,
                unreadCount: unreadChat,
              });
            }
            write('chat_unread', { unreadCount: unreadChat });
          }
        }
      } catch { /* keep the stream alive and retry on the next tick */ }
      try {
        if (isSupportUser) {
          const supportRows = await all(
            `SELECT sm.id, sm.conversation_id, sm.body, sm.e2ee_envelope, sm.created_at
             FROM support_messages sm JOIN support_conversations sc ON sc.id = sm.conversation_id
             WHERE sc.user_id = ? AND sm.sender_role = 'admin' AND sm.is_internal = FALSE AND sm.id > ?
             ORDER BY sm.id ASC LIMIT 25`,
            [req.user.id, supportLastId]
          );
          if (supportRows.length) {
            const unreadSupport = await supportUnreadCount();
            for (const row of supportRows) {
              supportLastId = Math.max(supportLastId, row.id);
              write('support', {
                conversationId: row.conversation_id, messageId: row.id,
                preview: row.e2ee_envelope ? 'Encrypted message' : chatPreview(row.body), createdAt: row.created_at, unreadCount: unreadSupport,
              });
            }
            write('support_unread', { unreadCount: unreadSupport });
          }
        }
      } catch { /* keep the stream alive and retry on the next tick */ }
      finally { ticking = false; }
    }
    await tick();
    await sendUnread().catch(() => {});
    await sendChatUnread().catch(() => {});
    await sendSupportUnread().catch(() => {});
    write('ready', { lastId, now: nowIso() });
    const poll = setInterval(() => void tick(), 2000);
    const heartbeat = setInterval(() => { if (!closed) res.write(': ping\n\n'); }, 20000);
    req.on('close', () => {
      closed = true;
      clearInterval(poll);
      clearInterval(heartbeat);
      res.end();
    });
  }));
}
