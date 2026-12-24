import multer from 'multer';
import { one, all, run, insert, notify, makeRef } from '../db.js';
import { HttpError } from '../errors.js';
import { enforceRateLimit, alertUserExt } from '../services/core.js';
import { SUPPORT_CATEGORY_LABELS } from './supportChat.js';

const nowIso = () => new Date().toISOString();
const MAX_LEN = 1500;
const PREVIEW_LEN = 140;
const MAX_CHAT_FILES = 3;
const MAX_CHAT_ATTACH_TOTAL_BYTES = 4 * 1024 * 1024 + 4096;
const OFFER_RANK = { active: 0, accepted: 1, declined: 2, withdrawn: 3, expired: 4 };

const chatUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_CHAT_ATTACH_TOTAL_BYTES, files: MAX_CHAT_FILES },
});
const readChatFiles = chatUpload.array('files', MAX_CHAT_FILES);
function uploadChatFiles(req, res, next) {
  readChatFiles(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return next(new HttpError(400, 'Attachments for one message must be 4 MB or less in total.'));
      }
      if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(new HttpError(400, `Attach up to ${MAX_CHAT_FILES} files to one message.`));
      }
    }
    return next(new HttpError(400, 'Could not read the attached files. Try again.'));
  });
}

function parseIncomingEnvelope(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { throw new HttpError(400, 'The encrypted message could not be read.'); }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'The encrypted message could not be read.');
  }
  return value;
}

function attachmentPayload(row) {
  return { id: row.id, sizeBytes: row.size_bytes };
}

async function attachmentsByMessage(rows) {
  const ids = [...new Set(rows.map((row) => row.id).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;
  const attachments = await all(
    `SELECT id, message_id, size_bytes FROM deal_message_attachments WHERE message_id IN (${ids.map(() => '?').join(',')}) ORDER BY id ASC`,
    ids
  );
  for (const row of attachments) {
    if (!map.has(row.message_id)) map.set(row.message_id, []);
    map.get(row.message_id).push(row);
  }
  return map;
}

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

function messagePayload(row, viewerRole, attachmentRows = []) {
  const mine = row.sender_role === viewerRole;
  const readByOther = !mine
    ? false
    : viewerRole === 'borrower'
      ? Boolean(row.read_by_lender_at)
      : viewerRole === 'lender'
        ? Boolean(row.read_by_borrower_at)
        : false;
  const readByOtherAt = !mine
    ? null
    : viewerRole === 'borrower'
      ? row.read_by_lender_at || null
      : viewerRole === 'lender'
        ? row.read_by_borrower_at || null
        : null;
  const encrypted = Boolean(row.e2ee_envelope);
  const canRead = viewerRole === 'borrower' || viewerRole === 'lender';
  return {
    id: row.id,
    senderRole: row.sender_role,
    body: encrypted ? '' : row.body,
    encrypted,
    // The envelope is only useful to the two chat parties. Admins see a locked placeholder.
    envelope: encrypted && canRead ? row.e2ee_envelope : null,
    attachments: canRead ? attachmentRows.map(attachmentPayload) : [],
    createdAt: row.created_at,
    mine,
    readByOther,
    readByOtherAt,
    pinned: Boolean(row.pinned_at),
    document: row.doc_id ? { id: row.doc_id, title: row.doc_title || 'Document', kind: row.doc_kind || 'other' } : null,
  };
}

const MESSAGE_SELECT = `SELECT m.*, d.id AS doc_id, d.title AS doc_title, d.kind AS doc_kind,
    (SELECT p.created_at FROM deal_message_pins p WHERE p.message_id = m.id LIMIT 1) AS pinned_at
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

  function initialsOf(name) {
    return String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase() || '').join('') || 'V';
  }

  function hubThread(row, viewerRole) {
    const isBorrower = viewerRole === 'borrower';
    const revealed = isBorrower || (row.request_status === 'funded' && Number(row.accepted_lender_id) === Number(row.lender_id));
    const lenderName = row.counterparty_name || 'Lender';
    const name = isBorrower
      ? lenderName
      : (revealed && row.borrower_name ? row.borrower_name : `Applicant #${String(row.request_ref || '').slice(-4)}`);
    return {
      kind: 'deal',
      requestId: row.request_id,
      lenderId: row.lender_id,
      requestRef: row.request_ref,
      requestTitle: row.purpose || `Request ${row.request_ref}`,
      requestStatus: row.request_status,
      amountCents: row.amount_cents,
      currencyCode: row.currency_code || 'ZMW',
      offerStatus: row.offer_status || 'expired',
      counterparty: {
        userId: isBorrower ? row.counterparty_user_id : row.borrower_id,
        name,
        accent: isBorrower ? (row.counterparty_accent || '#163C2E') : '#163C2E',
        initials: isBorrower ? (row.counterparty_initials || initialsOf(lenderName)) : initialsOf(name),
        anonymous: !isBorrower && !revealed,
      },
      unread: Number(row.unread) || 0,
      lastMessageAt: row.last_created_at || null,
      lastMessage: row.last_id ? {
        id: row.last_id,
        senderRole: row.last_sender_role,
        body: row.last_envelope ? '' : row.last_body,
        encrypted: Boolean(row.last_envelope),
        envelope: row.last_envelope || null,
        attachmentCount: Number(row.last_attachment_count) || 0,
        document: row.last_document_id ? { id: row.last_document_id, title: row.last_doc_title || 'Document' } : null,
        createdAt: row.last_created_at,
      } : null,
    };
  }

  // GET /api/messages/threads — unified inbox list for the dedicated Messages page.
  app.get('/api/messages/threads', auth, asyncRoute(async (req, res) => {
    if (!['borrower', 'lender'].includes(req.user.role)) throw new HttpError(403, 'Messages are available for borrower and lender accounts.');
    const isBorrower = req.user.role === 'borrower';
    const lenderIdFilter = isBorrower ? null : requireInstitution(req);
    const threadSql = `SELECT t.request_id, t.lender_id, lr.ref AS request_ref, lr.title AS purpose, lr.amount_cents, lr.currency_code, lr.status AS request_status,
        i.name AS counterparty_name, i.accent AS counterparty_accent, i.initials AS counterparty_initials,
        o.lender_user_id AS counterparty_user_id, o.status AS offer_status,
        u.name AS borrower_name, lr.borrower_id AS borrower_id,
        (SELECT lender_id FROM offers ao WHERE ao.id = lr.accepted_offer_id) AS accepted_lender_id,
        (SELECT COUNT(*)::int FROM deal_messages x WHERE x.request_id = t.request_id AND x.lender_id = t.lender_id AND x.sender_role = ? AND ${isBorrower ? 'x.read_by_borrower_at' : 'x.read_by_lender_at'} IS NULL) AS unread,
        m.id AS last_id, m.sender_role AS last_sender_role, m.body AS last_body, m.e2ee_envelope AS last_envelope, m.document_id AS last_document_id, m.created_at AS last_created_at, d.title AS last_doc_title,
        (SELECT COUNT(*)::int FROM deal_message_attachments da WHERE da.message_id = m.id) AS last_attachment_count
      FROM (SELECT DISTINCT request_id, lender_id FROM deal_messages) t
      JOIN loan_requests lr ON lr.id = t.request_id
      JOIN users u ON u.id = lr.borrower_id
      JOIN institutions i ON i.id = t.lender_id
      LEFT JOIN offers o ON o.id = (SELECT oo.id FROM offers oo WHERE oo.request_id = t.request_id AND oo.lender_id = t.lender_id ORDER BY CASE oo.status WHEN 'active' THEN 0 WHEN 'accepted' THEN 1 WHEN 'declined' THEN 2 ELSE 3 END, oo.id DESC LIMIT 1)
      JOIN deal_messages m ON m.id = (SELECT MAX(dm.id) FROM deal_messages dm WHERE dm.request_id = t.request_id AND dm.lender_id = t.lender_id)
      LEFT JOIN documents d ON d.id = m.document_id
      WHERE ${isBorrower ? 'lr.borrower_id = ?' : 't.lender_id = ?'}
      ORDER BY m.created_at DESC, m.id DESC LIMIT 100`;
    const threadRows = await all(threadSql, [isBorrower ? 'lender' : 'borrower', isBorrower ? req.user.id : lenderIdFilter]);
    const supportRows = await all(
      `SELECT c.*,
         (SELECT COUNT(*)::int FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.sender_role = 'admin' AND sm.is_internal = FALSE AND sm.created_at > COALESCE(c.user_last_read_at, '1970-01-01T00:00:00.000Z')) AS unread,
         (SELECT CASE WHEN sm.e2ee_envelope IS NOT NULL THEN 'Encrypted message' ELSE COALESCE(NULLIF(sm.body, ''), 'Sent an attachment') END FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.is_internal = FALSE ORDER BY sm.id DESC LIMIT 1) AS last_preview,
         (SELECT (sm.e2ee_envelope IS NOT NULL) FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.is_internal = FALSE ORDER BY sm.id DESC LIMIT 1) AS last_encrypted,
         (SELECT sm.sender_role FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.is_internal = FALSE ORDER BY sm.id DESC LIMIT 1) AS last_role
       FROM support_conversations c WHERE c.user_id = ? ORDER BY c.updated_at DESC, c.id DESC LIMIT 30`,
      [req.user.id]
    );
    res.json({
      role: req.user.role,
      threads: threadRows.map((row) => hubThread(row, req.user.role)),
      support: supportRows.map((row) => ({
        id: row.id,
        ref: row.ref,
        subject: row.subject || SUPPORT_CATEGORY_LABELS[row.category] || 'Support conversation',
        categoryLabel: SUPPORT_CATEGORY_LABELS[row.category] || row.category,
        status: row.status,
        unread: Number(row.unread) || 0,
        lastPreview: row.last_preview || '',
        lastEncrypted: Boolean(row.last_encrypted),
        lastRole: row.last_role || null,
        updatedAt: row.updated_at,
      })),
      polledAt: nowIso(),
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
      counterparty = { name: pick.institution_name, anonymous: false, userId: pick.lender_user_id || null };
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
      counterparty = { name: revealed?.name || `Applicant #${reqRow.ref.slice(-4)}`, anonymous: !revealed, userId: reqRow.borrower_id };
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
    const attachmentMap = await attachmentsByMessage(rows);
    const messages = rows.reverse().map((row) => messagePayload(row, role, attachmentMap.get(row.id) || []));
    const pinnedIds = messages.filter((message) => message.pinned).map((message) => message.id);
    let typing = [];
    if (role === 'borrower' || role === 'lender') {
      const activeSince = new Date(Date.now() - 7000).toISOString();
      const typingRows = await all(
        `SELECT t.user_role, u.name FROM deal_typing t LEFT JOIN users u ON u.id = t.user_id
         WHERE t.request_id = ? AND t.lender_id = ? AND t.updated_at > ? AND t.user_id <> ?`,
        [requestId, lenderId, activeSince, req.user.id]
      );
      typing = typingRows.map((row) => ({ role: row.user_role, name: row.user_role === 'lender' ? (role === 'borrower' ? (threads.find((t) => t.lenderId === lenderId)?.lender?.name || 'Lender') : 'Your team') : (counterparty?.anonymous ? 'The borrower' : (counterparty?.name || 'The borrower')) }));
    }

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
      pinnedMessageIds: pinnedIds,
      typing,
      polledAt: nowIso(),
    });
  }));

  // POST /api/requests/:id/chat/typing { lenderId? } — short-lived typing presence for the other party.
  app.post('/api/requests/:id/chat/typing', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (!['borrower', 'lender'].includes(req.user.role)) throw new HttpError(403, 'You do not have access to this request.');
    let role = req.user.role;
    let lenderId;
    if (role === 'borrower') {
      if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You do not have access to this request.');
      lenderId = Number(req.body?.lenderId);
      if (!Number.isInteger(lenderId) || lenderId <= 0) throw new HttpError(400, 'Choose a lender.');
      if (!(await lenderOfferRow(requestId, lenderId))) throw new HttpError(403, 'That lender does not have a proposal on this request.');
    } else {
      lenderId = requireInstitution(req);
      if (!(await lenderOfferRow(requestId, lenderId))) throw new HttpError(403, 'Chat opens after you submit a proposal for this request.');
    }
    await run(
      `INSERT INTO deal_typing (request_id, lender_id, user_id, user_role, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (request_id, lender_id, user_id) DO UPDATE SET user_role = EXCLUDED.user_role, updated_at = EXCLUDED.updated_at`,
      [requestId, lenderId, req.user.id, role, nowIso()]
    );
    res.json({ ok: true });
  }));

  // POST /api/requests/:id/chat/pin { messageId, lenderId? } — pin or unpin a message in a deal thread.
  app.post('/api/requests/:id/chat/pin', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (!['borrower', 'lender'].includes(req.user.role)) throw new HttpError(403, 'You do not have access to this request.');
    const messageId = Number(req.body?.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) throw new HttpError(400, 'Choose a message to pin.');
    let lenderId;
    if (req.user.role === 'borrower') {
      if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You do not have access to this request.');
      lenderId = Number(req.body?.lenderId);
      if (!Number.isInteger(lenderId) || lenderId <= 0) throw new HttpError(400, 'Choose a lender.');
    } else {
      lenderId = requireInstitution(req);
    }
    const msg = await one(`SELECT id FROM deal_messages WHERE id = ? AND request_id = ? AND lender_id = ?`, [messageId, requestId, lenderId]);
    if (!msg) throw new HttpError(404, 'Message not found in this chat.');
    const existing = await one(`SELECT id FROM deal_message_pins WHERE message_id = ?`, [messageId]);
    if (existing) {
      await run(`DELETE FROM deal_message_pins WHERE id = ?`, [existing.id]);
      return res.json({ ok: true, pinned: false });
    }
    const count = await one(`SELECT COUNT(*)::int AS count FROM deal_message_pins WHERE request_id = ? AND lender_id = ?`, [requestId, lenderId]);
    if (count.count >= 10) throw new HttpError(400, 'You can pin up to 10 messages in one chat. Unpin one first.');
    await run(`INSERT INTO deal_message_pins (request_id, lender_id, message_id, pinned_by, pinned_by_name, created_at) VALUES (?, ?, ?, ?, ?, ?)`, [requestId, lenderId, messageId, req.user.id, req.user.name, nowIso()]);
    res.json({ ok: true, pinned: true });
  }));

  // POST /api/requests/:id/chat  { body, lenderId?, documentId?, e2ee?, files? }
  // Encrypted attachments arrive as multipart files that are already ciphertext.
  app.post('/api/requests/:id/chat', auth, uploadChatFiles, asyncRoute(async (req, res) => {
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
    const incomingEnvelope = parseIncomingEnvelope(req.body?.e2ee);
    const incomingFiles = Array.isArray(req.files) ? req.files.filter((file) => file && file.buffer) : [];
    if (incomingFiles.length > MAX_CHAT_FILES) throw new HttpError(400, `Attach up to ${MAX_CHAT_FILES} files to one message.`);
    let attachmentBytes = 0;
    for (const file of incomingFiles) attachmentBytes += file.buffer.length;
    if (attachmentBytes > MAX_CHAT_ATTACH_TOTAL_BYTES) throw new HttpError(400, 'Attachments for one message must be 4 MB or less in total.');
    if (incomingFiles.length && !incomingEnvelope) {
      throw new HttpError(400, 'Attachments must be encrypted on your device before upload. Refresh the page and try again.');
    }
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
    // End-to-end encrypted messages carry a signed envelope and no plaintext.
    // Once either side has encryption keys, the server refuses plaintext messages.
    const activeKeys = await all(
      `SELECT user_id, device_id FROM user_key_devices WHERE revoked_at IS NULL AND user_id IN (?, ?)`,
      [req.user.id, recipientId]
    );
    const recipientDevices = activeKeys.filter((row) => Number(row.user_id) === Number(recipientId)).map((row) => row.device_id);
    const senderDevices = activeKeys.filter((row) => Number(row.user_id) === Number(req.user.id)).map((row) => row.device_id);
    let envelopeToStore = null;
    if (incomingEnvelope) {
      if (body.trim()) throw new HttpError(400, 'Send an encrypted message or plain text, not both.');
      if (JSON.stringify(incomingEnvelope).length > 240000) throw new HttpError(400, 'This encrypted message is too large.');
      const meta = incomingEnvelope.meta;
      if (meta !== undefined && (!meta || typeof meta !== 'object' || Array.isArray(meta) || typeof meta.iv !== 'string' || typeof meta.ct !== 'string')) {
        throw new HttpError(400, 'The encrypted message could not be read.');
      }
      if (incomingFiles.length && !meta) {
        throw new HttpError(400, 'The encrypted attachment details are missing. Refresh the page and try again.');
      }
      if (!incomingFiles.length && meta) {
        throw new HttpError(400, 'The encrypted attachment is missing its file.');
      }
      if (
        incomingEnvelope.v !== 1
        || incomingEnvelope.alg !== 'P256-ECDH-HKDF-SHA256-AES256GCM'
        || Number(incomingEnvelope.senderUserId) !== Number(req.user.id)
        || Number(incomingEnvelope.to) !== Number(recipientId)
        || typeof incomingEnvelope.senderDeviceId !== 'string'
        || typeof incomingEnvelope.iv !== 'string'
        || typeof incomingEnvelope.ct !== 'string'
        || typeof incomingEnvelope.sig !== 'string'
        || !incomingEnvelope.epk || typeof incomingEnvelope.epk !== 'object'
        || !incomingEnvelope.keys || typeof incomingEnvelope.keys !== 'object'
      ) {
        throw new HttpError(400, 'The encrypted message could not be read.');
      }
      if (!recipientDevices.length) {
        throw new HttpError(409, `${role === 'borrower' ? 'This lender' : 'The borrower'} has not set up end-to-end encryption yet. Ask them to open Messages to create their keys.`);
      }
      if (!senderDevices.includes(incomingEnvelope.senderDeviceId)) {
        throw new HttpError(400, 'This device key is not active. Refresh the page and try again.');
      }
      const needed = [
        ...recipientDevices.map((deviceId) => `${recipientId}:${deviceId}`),
        ...senderDevices.map((deviceId) => `${req.user.id}:${deviceId}`),
      ];
      for (const keyId of needed) {
        const entry = incomingEnvelope.keys[keyId];
        if (!entry || typeof entry.ct !== 'string' || typeof entry.iv !== 'string' || typeof entry.salt !== 'string') {
          throw new HttpError(400, 'The encrypted message is missing a key for an active device. Refresh and try again.');
        }
      }
      envelopeToStore = incomingEnvelope;
    } else {
      if (!body.trim() && !documentId) throw new HttpError(400, 'Write a message first.');
      if (activeKeys.length > 0) {
        throw new HttpError(409, 'This chat is end-to-end encrypted. Open Messages to send an encrypted message.');
      }
    }

    const now = nowIso();
    const id = await insert(
      `INSERT INTO deal_messages (request_id, lender_id, sender_id, sender_role, body, document_id, created_at, read_by_borrower_at, read_by_lender_at, e2ee_envelope, e2ee_version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)`,
      [requestId, lenderId, req.user.id, role, envelopeToStore ? '' : body, documentId, now, role === 'borrower' ? now : null, role === 'lender' ? now : null, envelopeToStore ? JSON.stringify(envelopeToStore) : null, envelopeToStore ? 1 : 0]
    );
    const savedAttachments = [];
    for (const file of incomingFiles) {
      const attachmentId = await insert(
        `INSERT INTO deal_message_attachments (message_id, request_id, lender_id, ciphertext, size_bytes, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, requestId, lenderId, file.buffer, file.buffer.length, now]
      );
      savedAttachments.push({ id: attachmentId, message_id: id, size_bytes: file.buffer.length });
    }
    if (recipientId) {
      const encrypted = Boolean(envelopeToStore);
      const text = encrypted
        ? (incomingFiles.length
            ? 'Sent an encrypted attachment. Open Messages to read it.'
            : documentId ? 'Shared a document in an encrypted chat.' : 'Sent an encrypted message. Open Messages to read it.')
        : body.trim()
          ? previewOf(body)
          : `Shared a document: ${docRow?.title || 'request document'}`;
      await notify(recipientId, { type: 'message', title: notifTitle, body: text, link, at: now }).catch(() => {});
      const senderInst = role === 'lender' ? await getInstitution(lenderId).catch(() => null) : null;
      await alertUserExt(recipientId, {
        type: 'message',
        title: notifTitle,
        body: encrypted
          ? (role === 'lender'
              ? `${senderInst?.name || 'A lender'} sent you an encrypted message on ${reqRow.ref}. Open Messages to read it.`
              : `You have an encrypted message from the borrower on ${reqRow.ref}. Open Messages to read it.`)
          : role === 'lender'
            ? `${senderInst?.name || 'A lender'} sent a new message on ${reqRow.ref}. Open the chat to read it and reply.`
            : `You have a new message from the borrower on ${reqRow.ref}. Open the chat to read it and reply.`,
        link, email: true, sms: false, dedupeKey: `chat-email:${recipientId}:${requestId}:${lenderId}:${Math.floor(Date.now() / 600000)}`,
      }).catch(() => {});
    }
    // Clear typing presence once the message is sent.
    await run(`DELETE FROM deal_typing WHERE request_id = ? AND lender_id = ? AND user_id = ?`, [requestId, lenderId, req.user.id]).catch(() => {});
    const row = await one(`${MESSAGE_SELECT} WHERE m.id = ?`, [id]);
    res.status(201).json({ message: messagePayload(row, role, savedAttachments) });
  }));

  // GET /api/chat/attachments/:id — stream encrypted attachment bytes to the two chat parties only.
  // The server cannot read the file. The browser decrypts it with the key inside the signed message envelope.
  app.get('/api/chat/attachments/:id', auth, asyncRoute(async (req, res) => {
    if (!['borrower', 'lender'].includes(req.user.role)) {
      throw new HttpError(403, 'Deal chat attachments are available for borrower and lender accounts.');
    }
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(404, 'Attachment not found.');
    const row = await one(
      `SELECT a.id, a.ciphertext, a.size_bytes, m.lender_id, lr.borrower_id
       FROM deal_message_attachments a
       JOIN deal_messages m ON m.id = a.message_id
       JOIN loan_requests lr ON lr.id = m.request_id
       WHERE a.id = ?`,
      [id]
    );
    if (!row) throw new HttpError(404, 'Attachment not found.');
    if (req.user.role === 'borrower') {
      if (Number(row.borrower_id) !== Number(req.user.id)) throw new HttpError(403, 'You do not have access to this attachment.');
    } else {
      const lenderId = requireInstitution(req);
      if (Number(row.lender_id) !== Number(lenderId)) throw new HttpError(403, 'You do not have access to this attachment.');
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(row.size_bytes));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(row.ciphertext);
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
    const quoted = msg.e2ee_envelope
      ? '[Encrypted message: only the borrower and lender can read the content]'
      : (String(msg.body || '').trim() || '[document shared]');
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
