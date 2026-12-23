import path from 'node:path';
import multer from 'multer';
import { one, all, run, insert, makeRef } from '../db.js';
import { HttpError } from '../errors.js';
import { queueAlert } from '../alerts.js';
import { alertUserExt, enforceRateLimit } from '../services/core.js';
import { ALLOWED_MIME, encryptBuffer, decryptBuffer, scanBuffer } from '../vault.js';

const nowIso = () => new Date().toISOString();
const EPOCH = '1970-01-01T00:00:00.000Z';
const MAX_SUPPORT_FILES = 3;
const MAX_SUPPORT_TOTAL_BYTES = 4 * 1024 * 1024;
const ATTACHMENT_COLUMNS = 'id, message_id, original_name, mime_type, size_bytes';

function safeFilename(name) {
  return path.basename(String(name || 'attachment')).replace(/[\u0000-\u001f\u007f]/g, '').replace(/["\\]/g, '_').slice(0, 160) || 'attachment';
}

function headerFilename(name) {
  return safeFilename(name).replace(/[^\x20-\x7e]/g, '_');
}

const supportUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_SUPPORT_TOTAL_BYTES, files: MAX_SUPPORT_FILES },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME[file.mimetype]) return cb(new HttpError(400, 'Attach a PDF, PNG, JPG or WebP file.'));
    cb(null, true);
  },
});
const uploadSupportFiles = supportUpload.array('files', MAX_SUPPORT_FILES);

export const SUPPORT_CATEGORIES = [
  'account', 'request', 'offers', 'closing', 'documents', 'privacy', 'payments', 'technical', 'other',
];
export const SUPPORT_CATEGORY_LABELS = {
  account: 'Account and sign-in',
  request: 'My request',
  offers: 'Offers and proposals',
  closing: 'Closing and signing',
  documents: 'Documents and proof',
  privacy: 'Privacy and data',
  payments: 'Fees and payments',
  technical: 'Something is not working',
  other: 'Something else',
};
export const SUPPORT_STATUSES = ['open', 'awaiting_user', 'resolved', 'closed'];
export const SUPPORT_PRIORITIES = ['low', 'normal', 'high', 'urgent'];

const SUPPORT_PREVIEW_EXPR = `CASE WHEN sm.e2ee_envelope IS NOT NULL THEN 'Encrypted message' ELSE COALESCE(NULLIF(sm.body, ''), 'Sent an attachment') END`;

const CONV_SELECT = `SELECT c.*, u.name AS user_name, u.email AS user_email, u.role AS user_role,
    i.name AS institution_name,
    (SELECT ${SUPPORT_PREVIEW_EXPR} FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.is_internal = FALSE ORDER BY sm.id DESC LIMIT 1) AS last_message_preview,
    (SELECT (sm.e2ee_envelope IS NOT NULL) FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.is_internal = FALSE ORDER BY sm.id DESC LIMIT 1) AS last_message_encrypted,
    (SELECT sm.sender_role FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.is_internal = FALSE ORDER BY sm.id DESC LIMIT 1) AS last_message_role
  FROM support_conversations c
  JOIN users u ON u.id = c.user_id
  LEFT JOIN institutions i ON i.id = c.institution_id`;

const ADMIN_CONV_SELECT = CONV_SELECT.replace(
  'SELECT c.*,',
  `SELECT c.*, (SELECT COUNT(*)::int FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.sender_role = 'user' AND sm.is_internal = FALSE AND sm.created_at > COALESCE(c.admin_last_read_at, '${EPOCH}')) AS unread,`
);

function previewOf(body, max = 160) {
  const text = String(body || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

const SUPPORT_ENVELOPE_ALG = 'P256-ECDH-HKDF-SHA256-AES256GCM';

function parseIncomingEnvelope(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  let value = raw;
  if (typeof raw === 'string') {
    try { value = JSON.parse(raw); } catch { throw new HttpError(400, 'The encrypted message could not be read.'); }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'The encrypted message could not be read.');
  return value;
}

// Validate a support chat envelope. It must be wrapped for every active device of the
// portal user and every active device of an active admin, and for nothing else.
async function validateSupportEnvelope({ incomingEnvelope, senderUserId, portalUserId, senderRole }) {
  if (JSON.stringify(incomingEnvelope).length > 240000) throw new HttpError(400, 'This encrypted message is too large.');
  const adminDevices = await all(
    `SELECT kd.user_id, kd.device_id FROM user_key_devices kd JOIN users u ON u.id = kd.user_id
     WHERE u.role = 'admin' AND u.suspended_at IS NULL AND kd.revoked_at IS NULL`
  );
  if (!adminDevices.length) {
    throw new HttpError(409, 'Vouch Support has not set up secure chat keys yet. Try again shortly.');
  }
  const userDevices = await all(
    `SELECT user_id, device_id FROM user_key_devices WHERE user_id = ? AND revoked_at IS NULL`,
    [portalUserId]
  );
  if (senderRole === 'admin' && !userDevices.length) {
    throw new HttpError(409, 'This user has not set up end-to-end encryption yet. Ask them to open the support chat to create their keys.');
  }
  const required = new Map();
  for (const row of [...userDevices, ...adminDevices]) {
    required.set(`${row.user_id}:${row.device_id}`, row);
  }
  const requiredTo = [...new Set([...required.values()].map((row) => Number(row.user_id)))].sort((a, b) => a - b);
  const env = incomingEnvelope;
  const envTo = Array.isArray(env.toUserIds) ? [...new Set(env.toUserIds.map(Number))].sort((a, b) => a - b) : null;
  if (
    env.v !== 1
    || env.alg !== SUPPORT_ENVELOPE_ALG
    || env.scope !== 'support'
    || Number(env.senderUserId) !== Number(senderUserId)
    || typeof env.senderDeviceId !== 'string'
    || typeof env.iv !== 'string'
    || typeof env.ct !== 'string'
    || typeof env.sig !== 'string'
    || !env.epk || typeof env.epk !== 'object'
    || !env.keys || typeof env.keys !== 'object'
    || !envTo
    || envTo.length !== requiredTo.length
    || envTo.some((value, index) => value !== requiredTo[index])
  ) {
    throw new HttpError(400, 'The encrypted message could not be read.');
  }
  const senderKeyId = `${senderUserId}:${env.senderDeviceId}`;
  if (!required.has(senderKeyId)) {
    throw new HttpError(400, 'This device key is not active. Refresh the page and try again.');
  }
  if (Object.keys(env.keys).length !== required.size) {
    throw new HttpError(400, 'The encrypted message is missing a key for an active device. Refresh and try again.');
  }
  for (const keyId of required.keys()) {
    const entry = env.keys[keyId];
    if (!entry || typeof entry.ct !== 'string' || typeof entry.iv !== 'string' || typeof entry.salt !== 'string') {
      throw new HttpError(400, 'The encrypted message is missing a key for an active device. Refresh and try again.');
    }
  }
  return env;
}

function conversationPayload(row, { forAdmin = false } = {}) {
  return {
    id: row.id,
    ref: row.ref,
    subject: row.subject || SUPPORT_CATEGORY_LABELS[row.category] || 'Support conversation',
    category: row.category,
    categoryLabel: SUPPORT_CATEGORY_LABELS[row.category] || row.category,
    status: row.status,
    priority: row.priority || 'normal',
    contextPage: row.context_page || '',
    rating: row.rating || null,
    ratingComment: row.rating_comment || '',
    lastMessageAt: row.last_message_at || null,
    lastMessagePreview: previewOf(row.last_message_preview || '', 120),
    lastMessageEncrypted: Boolean(row.last_message_encrypted),
    lastMessageRole: row.last_message_role || null,
    closedAt: row.closed_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    unread: Number(row.unread) || 0,
    userName: forAdmin ? row.user_name : undefined,
    userEmail: forAdmin ? row.user_email : undefined,
    userRole: forAdmin ? row.user_role : undefined,
    userId: forAdmin ? row.user_id : undefined,
    institutionName: forAdmin ? row.institution_name || '' : undefined,
  };
}

function attachmentPayload(row, side) {
  const mimeType = ALLOWED_MIME[row.mime_type] ? row.mime_type : 'application/octet-stream';
  return {
    id: row.id,
    name: row.original_name,
    mimeType,
    sizeBytes: row.size_bytes,
    isImage: mimeType.startsWith('image/'),
    url: `${side === 'admin' ? '/api/admin/support-chat' : '/api/support-chat'}/attachments/${row.id}`,
  };
}

function messagePayload(row, side, files = []) {
  const mine = row.sender_role === side;
  return {
    id: row.id,
    conversationId: row.conversation_id,
    senderRole: row.sender_role,
    senderName: row.sender_role === 'user' ? (side === 'user' ? 'You' : row.sender_name) : row.sender_role === 'admin' ? 'Vouch Support' : 'Vouch',
    body: row.e2ee_envelope ? '' : row.body,
    encrypted: Boolean(row.e2ee_envelope),
    envelope: row.e2ee_envelope || null,
    mine,
    internal: Boolean(row.is_internal),
    createdAt: row.created_at,
    attachments: files.map((file) => attachmentPayload(file, side)),
  };
}

export function registerSupportChatRoutes(app, deps) {
  const { asyncRoute, auth, requireRole, cleanText, logAdminAction } = deps;

  function requirePortalUser(req) {
    if (!['borrower', 'lender'].includes(req.user?.role)) {
      throw new HttpError(403, 'Support chat is available for borrower and lender accounts.');
    }
    return req.user;
  }

  async function userUnreadCount(userId) {
    const row = await one(
      `SELECT COUNT(*)::int AS count
       FROM support_messages sm JOIN support_conversations c ON c.id = sm.conversation_id
       WHERE c.user_id = ? AND sm.sender_role = 'admin' AND sm.is_internal = FALSE
         AND sm.created_at > COALESCE(c.user_last_read_at, ?)`,
      [userId, EPOCH]
    );
    return row?.count || 0;
  }

  async function adminUnreadCount() {
    const row = await one(
      `SELECT COUNT(*)::int AS count
       FROM support_messages sm JOIN support_conversations c ON c.id = sm.conversation_id
       WHERE sm.sender_role = 'user' AND c.status <> 'closed'
         AND sm.created_at > COALESCE(c.admin_last_read_at, ?)`,
      [EPOCH]
    );
    return row?.count || 0;
  }

  async function conversationForUser(id, userId) {
    const row = await one(`${CONV_SELECT} WHERE c.id = ? AND c.user_id = ?`, [id, userId]);
    if (!row) throw new HttpError(404, 'Conversation not found.');
    return row;
  }

  async function messageRows(conversationId, { includeInternal = false, limit = 300 } = {}) {
    const rows = await all(
      `SELECT * FROM support_messages WHERE conversation_id = ? ${includeInternal ? '' : 'AND is_internal = FALSE'}
       ORDER BY id DESC LIMIT ?`,
      [conversationId, limit]
    );
    return rows.reverse();
  }

  async function filesByMessage(rows) {
    const map = new Map();
    const ids = [...new Set(rows.map((row) => row.id).filter(Boolean))];
    if (!ids.length) return map;
    const files = await all(
      `SELECT ${ATTACHMENT_COLUMNS} FROM support_attachments WHERE message_id IN (${ids.map(() => '?').join(',')}) ORDER BY id ASC`,
      ids
    );
    for (const file of files) {
      if (!map.has(file.message_id)) map.set(file.message_id, []);
      map.get(file.message_id).push(file);
    }
    return map;
  }

  async function messagePayloads(rows, side) {
    const files = await filesByMessage(rows);
    return rows.map((row) => messagePayload(row, side, files.get(row.id) || []));
  }

  async function messageWithFiles(row, side) {
    const files = await all(`SELECT ${ATTACHMENT_COLUMNS} FROM support_attachments WHERE message_id = ? ORDER BY id ASC`, [row.id]);
    return messagePayload(row, side, files);
  }

  // Scan and encrypt files before any message row is written, so a blocked file never leaves a blank message.
  async function prepareSupportFiles(files) {
    const list = Array.isArray(files) ? files.filter((file) => file && file.buffer) : [];
    if (!list.length) return [];
    if (list.length > MAX_SUPPORT_FILES) throw new HttpError(400, `Attach up to ${MAX_SUPPORT_FILES} files to one message.`);
    let totalBytes = 0;
    for (const file of list) totalBytes += file.buffer.length;
    if (totalBytes > MAX_SUPPORT_TOTAL_BYTES) throw new HttpError(400, 'Attachments for one message must be 4 MB or less in total.');
    const prepared = [];
    for (const file of list) {
      if (!ALLOWED_MIME[file.mimetype]) throw new HttpError(400, 'Attach a PDF, PNG, JPG or WebP file.');
      const scan = await scanBuffer(file.buffer, file.mimetype);
      if (!scan.clean) {
        throw new HttpError(422, `This file was blocked by the malware scan: ${scan.details?.reason || 'malicious content was found'}.`);
      }
      const encrypted = encryptBuffer(file.buffer);
      prepared.push({
        originalName: safeFilename(file.originalname),
        mimeType: file.mimetype,
        sizeBytes: file.buffer.length,
        encrypted,
      });
    }
    return prepared;
  }

  async function saveSupportFiles(prepared, { conversationId, messageId, uploadedBy, now }) {
    const saved = [];
    for (const file of prepared) {
      const id = await insert(
        `INSERT INTO support_attachments (conversation_id, message_id, uploaded_by, original_name, mime_type, size_bytes, file_data, encryption_version, encryption_iv, encryption_tag, scan_status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'clean', ?)`,
        [conversationId, messageId, uploadedBy, file.originalName, file.mimeType, file.sizeBytes, file.encrypted.ciphertext, file.encrypted.iv, file.encrypted.tag, now]
      );
      saved.push({ id, message_id: messageId, original_name: file.originalName, mime_type: file.mimeType, size_bytes: file.sizeBytes });
    }
    return saved;
  }

  function sendSupportAttachment(req, res, row) {
    if (!row.file_data) throw new HttpError(404, 'The attachment file is missing.');
    let buffer;
    try {
      buffer = decryptBuffer(row.file_data, row.encryption_iv, row.encryption_tag, row.encryption_version || 1);
    } catch {
      throw new HttpError(500, 'Could not open this attachment.');
    }
    const mime = ALLOWED_MIME[row.mime_type] ? row.mime_type : 'application/octet-stream';
    const inline = mime.startsWith('image/') && req.query.download !== '1';
    res.setHeader('Content-Type', mime);
    res.setHeader('Content-Length', String(buffer.length));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${headerFilename(row.original_name)}"`);
    res.send(buffer);
  }

  async function alertOps(conversation, body) {
    const opsEmail = process.env.OPS_ALERT_EMAIL;
    if (!opsEmail) return;
    await queueAlert({
      channel: 'email',
      toAddress: opsEmail,
      subject: `Support chat ${conversation.ref}: ${conversation.subject || conversation.category}`,
      body,
      kind: 'support',
    }).catch(() => {});
  }

  // ---------------------------------------------------------------------------
  // Portal user endpoints (borrower and lender)
  // ---------------------------------------------------------------------------

  // GET /api/support-chat — bootstrap for the support bubble.
  app.get('/api/support-chat', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    const unreadCount = await userUnreadCount(user.id);
    const active = await one(
      `${CONV_SELECT} WHERE c.user_id = ? AND c.status <> 'closed'
       ORDER BY c.updated_at DESC, c.id DESC LIMIT 1`,
      [user.id]
    );
    const recent = await all(
      `SELECT c.*,
         (SELECT COUNT(*)::int FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.sender_role = 'admin' AND sm.is_internal = FALSE AND sm.created_at > COALESCE(c.user_last_read_at, ?)) AS unread,
         (SELECT ${SUPPORT_PREVIEW_EXPR} FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.is_internal = FALSE ORDER BY sm.id DESC LIMIT 1) AS last_message_preview,
         (SELECT (sm.e2ee_envelope IS NOT NULL) FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.is_internal = FALSE ORDER BY sm.id DESC LIMIT 1) AS last_message_encrypted,
         (SELECT sm.sender_role FROM support_messages sm WHERE sm.conversation_id = c.id AND sm.is_internal = FALSE ORDER BY sm.id DESC LIMIT 1) AS last_message_role
       FROM support_conversations c WHERE c.user_id = ? ORDER BY c.updated_at DESC, c.id DESC LIMIT 15`,
      [EPOCH, user.id]
    );
    res.json({
      unreadCount,
      conversation: active ? conversationPayload(active) : null,
      messages: active ? await messagePayloads(await messageRows(active.id), 'user') : [],
      history: recent.map((row) => conversationPayload(row)),
      categories: SUPPORT_CATEGORIES.map((value) => ({ value, label: SUPPORT_CATEGORY_LABELS[value] })),
    });
  }));

  // GET /api/support-chat/unread — lightweight badge count.
  app.get('/api/support-chat/unread', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    res.json({ unreadCount: await userUnreadCount(user.id) });
  }));

  // GET /api/support-chat/conversations/:id — open a conversation and mark it read.
  app.get('/api/support-chat/conversations/:id', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    const id = Number(req.params.id);
    let row = await conversationForUser(id, user.id);
    const now = nowIso();
    await run(`UPDATE support_conversations SET user_last_read_at = ? WHERE id = ? AND user_id = ?`, [now, id, user.id]);
    row = await conversationForUser(id, user.id);
    const messages = await messageRows(id);
    res.json({
      conversation: conversationPayload(row),
      messages: await messagePayloads(messages, 'user'),
      unreadCount: await userUnreadCount(user.id),
    });
  }));

  // GET /api/support-chat/attachments/:id — stream an attachment to the conversation owner only.
  app.get('/api/support-chat/attachments/:id', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    const row = await one(
      `SELECT a.* FROM support_attachments a
       JOIN support_conversations c ON c.id = a.conversation_id
       WHERE a.id = ? AND c.user_id = ?`,
      [Number(req.params.id), user.id]
    );
    if (!row) throw new HttpError(404, 'Attachment not found.');
    sendSupportAttachment(req, res, row);
  }));

  // POST /api/support-chat/messages — send a message; creates or reopens a conversation.
  app.post('/api/support-chat/messages', auth, uploadSupportFiles, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    await enforceRateLimit(req, `support-chat:${user.id}`, 30, 60, 'You are sending messages too fast. Wait a moment and try again.');
    const incomingFiles = Array.isArray(req.files) ? req.files : [];
    const body = cleanText(req.body?.body, 2000, 'Message');
    const incomingEnvelope = parseIncomingEnvelope(req.body?.e2ee);
    if (!incomingEnvelope) throw new HttpError(409, 'Support chat is end-to-end encrypted. Reload the page and send an encrypted message.');
    if (body.trim()) throw new HttpError(400, 'Send an encrypted message or plain text, not both.');
    const envelopeToStore = await validateSupportEnvelope({
      incomingEnvelope, senderUserId: user.id, portalUserId: user.id, senderRole: 'user',
    });
    const prepared = await prepareSupportFiles(incomingFiles);
    const pageUrl = cleanText(req.body?.pageUrl, 300, 'Page');
    const requestedId = req.body?.conversationId ? Number(req.body.conversationId) : null;
    const wantsNew = req.body?.newConversation === true || req.body?.newConversation === 'true' || Boolean(req.body?.category && !requestedId);
    const category = SUPPORT_CATEGORIES.includes(String(req.body?.category)) ? String(req.body.category) : 'other';
    let subject = cleanText(req.body?.subject, 120, 'Subject');
    const now = nowIso();
    let conv = null;

    if (requestedId) {
      if (!Number.isInteger(requestedId) || requestedId <= 0) throw new HttpError(400, 'Conversation is not valid.');
      conv = await one(`SELECT * FROM support_conversations WHERE id = ? AND user_id = ?`, [requestedId, user.id]);
      if (!conv) throw new HttpError(404, 'Conversation not found.');
      if (conv.status === 'closed') throw new HttpError(409, 'This conversation is closed. Start a new conversation for new help.');
    } else if (!wantsNew) {
      conv = await one(
        `SELECT * FROM support_conversations WHERE user_id = ? AND status <> 'closed' ORDER BY updated_at DESC, id DESC LIMIT 1`,
        [user.id]
      );
    }

    if (!conv) {
      let ref = `SUP-${makeRef().slice(4)}`;
      while (await one(`SELECT id FROM support_conversations WHERE ref = ?`, [ref])) ref = `SUP-${makeRef().slice(4)}`;
      if (!subject) subject = SUPPORT_CATEGORY_LABELS[category] || 'Support request';
      const convId = await insert(
        `INSERT INTO support_conversations (ref, user_id, role, institution_id, subject, category, status, priority, context_page, user_agent, user_last_read_at, admin_last_read_at, last_message_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', 'normal', ?, ?, ?, NULL, ?, ?, ?)`,
        [ref, user.id, user.role, user.institutionId || null, subject, category, pageUrl, String(req.headers['user-agent'] || '').slice(0, 300), now, now, now, now]
      );
      conv = await one(`SELECT * FROM support_conversations WHERE id = ?`, [convId]);
    }

    const messageId = await insert(
      `INSERT INTO support_messages (conversation_id, sender_id, sender_role, sender_name, body, e2ee_envelope, e2ee_version, created_at) VALUES (?, ?, 'user', ?, '', ?::jsonb, 1, ?)`,
      [conv.id, user.id, user.name, JSON.stringify(envelopeToStore), now]
    );
    const savedFiles = await saveSupportFiles(prepared, { conversationId: conv.id, messageId, uploadedBy: user.id, now });
    const wasResolved = conv.status === 'resolved';
    await run(
      `UPDATE support_conversations
       SET status = 'open', closed_at = NULL, context_page = CASE WHEN ? <> '' THEN ? ELSE context_page END,
           last_message_at = ?, updated_at = ?, user_last_read_at = ?,
           subject = CASE WHEN subject = '' THEN ? ELSE subject END
       WHERE id = ?`,
      [pageUrl, pageUrl, now, now, now, subject || SUPPORT_CATEGORY_LABELS[category] || 'Support request', conv.id]
    );

    const fresh = await one(`${CONV_SELECT} WHERE c.id = ?`, [conv.id]);
    const instName = user.institutionId ? (await one(`SELECT name FROM institutions WHERE id = ?`, [user.institutionId]))?.name : null;
    if (fresh.status === 'open' && (conv.last_message_at === null || wasResolved || !conv.admin_last_read_at)) {
      await alertOps(
        fresh,
        `A ${user.role}${instName ? ` from ${instName}` : ''} sent an end-to-end encrypted support chat message.\n\nReference: ${fresh.ref}\nFrom: ${user.name} (${user.email})\nPage: ${pageUrl || 'not supplied'}\nSubject: ${fresh.subject}\n\nOpen the admin console under Support inbox to read and reply.${savedFiles.length ? `\n\nAttachments (${savedFiles.length}): ${savedFiles.map((file) => file.original_name).join(', ')}` : ''}`
      );
    }

    const row = await one(`SELECT * FROM support_messages WHERE id = ?`, [messageId]);
    res.status(201).json({
      conversation: conversationPayload(fresh),
      message: messagePayload(row, 'user', savedFiles),
      unreadCount: await userUnreadCount(user.id),
    });
  }));

  // POST /api/support-chat/conversations/:id/read — clear unread admin replies.
  app.post('/api/support-chat/conversations/:id/read', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    const id = Number(req.params.id);
    await conversationForUser(id, user.id);
    await run(`UPDATE support_conversations SET user_last_read_at = ? WHERE id = ? AND user_id = ?`, [nowIso(), id, user.id]);
    res.json({ ok: true, unreadCount: await userUnreadCount(user.id) });
  }));

  // POST /api/support-chat/conversations/:id/close — the user ends the conversation.
  app.post('/api/support-chat/conversations/:id/close', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    const id = Number(req.params.id);
    const conv = await conversationForUser(id, user.id);
    if (conv.status === 'closed') return res.json({ conversation: conversationPayload(conv) });
    const now = nowIso();
    await run(`UPDATE support_conversations SET status = 'closed', closed_at = ?, updated_at = ?, user_last_read_at = ? WHERE id = ?`, [now, now, now, id]);
    await insert(
      `INSERT INTO support_messages (conversation_id, sender_id, sender_role, sender_name, body, created_at) VALUES (?, NULL, 'system', 'Vouch', ?, ?)`,
      [id, 'You closed this conversation.', now]
    );
    const fresh = await conversationForUser(id, user.id);
    res.json({ conversation: conversationPayload(fresh) });
  }));

  // POST /api/support-chat/conversations/:id/rating — 1 to 5 stars and an optional note.
  app.post('/api/support-chat/conversations/:id/rating', auth, asyncRoute(async (req, res) => {
    const user = requirePortalUser(req);
    const id = Number(req.params.id);
    await conversationForUser(id, user.id);
    const rating = Number(req.body?.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'Choose a rating from 1 to 5 stars.');
    const comment = cleanText(req.body?.comment, 500, 'Comment');
    await run(`UPDATE support_conversations SET rating = ?, rating_comment = ?, updated_at = ? WHERE id = ? AND user_id = ?`, [rating, comment, nowIso(), id, user.id]);
    res.json({ ok: true });
  }));

  // ---------------------------------------------------------------------------
  // Admin inbox endpoints
  // ---------------------------------------------------------------------------

  async function adminSummary() {
    const unreadTotal = await adminUnreadCount();
    const open = await one(`SELECT COUNT(*)::int AS count FROM support_conversations WHERE status IN ('open', 'awaiting_user')`);
    return { unreadTotal, openCount: open?.count || 0 };
  }

  app.get('/api/admin/support-chat/unread', auth, requireRole('admin'), asyncRoute(async (_req, res) => {
    res.json(await adminSummary());
  }));

  // Live stream for the admin console: every new support message (user or admin) and the unread totals.
  // The server checks for new rows on a short timer and pushes events, so the console does not poll.
  app.get('/api/admin/support-chat/stream', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let lastId = 0;
    if (req.query.after !== undefined) {
      const parsed = Number(req.query.after);
      lastId = Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
    } else {
      const top = await one(`SELECT COALESCE(MAX(id), 0)::int AS id FROM support_messages`);
      lastId = top?.id || 0;
    }

    let closed = false;
    let ticking = false;
    const write = (event, data) => {
      if (closed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    async function tick() {
      if (closed || ticking) return;
      ticking = true;
      try {
        const rows = await all(`SELECT * FROM support_messages WHERE id > ? ORDER BY id ASC LIMIT 50`, [lastId]);
        if (rows.length) {
          let summary = null;
          for (const row of rows) {
            lastId = Math.max(lastId, row.id);
            const convRow = await one(`${ADMIN_CONV_SELECT} WHERE c.id = ?`, [row.conversation_id]);
            if (!convRow) continue;
            if (!summary) summary = await adminSummary();
            const fileRows = await all(`SELECT ${ATTACHMENT_COLUMNS} FROM support_attachments WHERE message_id = ? ORDER BY id ASC`, [row.id]);
            write('message', {
              message: messagePayload(row, 'admin', fileRows),
              conversation: conversationPayload(convRow, { forAdmin: true }),
              unreadTotal: summary.unreadTotal,
              openCount: summary.openCount,
            });
          }
          if (!summary) summary = await adminSummary();
          write('unread', summary);
        }
      } catch { /* keep the stream alive and retry on the next tick */ }
      finally { ticking = false; }
    }

    await tick();
    write('ready', { ...(await adminSummary()), now: nowIso() });
    const poll = setInterval(() => void tick(), 1500);
    const heartbeat = setInterval(() => { if (!closed) res.write(': ping\n\n'); }, 20000);
    req.on('close', () => {
      closed = true;
      clearInterval(poll);
      clearInterval(heartbeat);
      res.end();
    });
  }));

  // GET /api/admin/support-chat/report?days=30 — response times, ratings, volume, topics and staff performance.
  app.get('/api/admin/support-chat/report', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const requested = Number(req.query.days);
    const days = [7, 30, 90, 365].includes(requested) ? requested : 30;
    const now = new Date();
    const cutoff = new Date(now.getTime() - days * 86400000).toISOString();
    const fromDate = cutoff.slice(0, 10);
    const toDate = now.toISOString().slice(0, 10);

    const convStats = await one(
      `SELECT COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'open')::int AS open,
         COUNT(*) FILTER (WHERE status = 'awaiting_user')::int AS awaiting_user,
         COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved,
         COUNT(*) FILTER (WHERE status = 'closed')::int AS closed,
         COUNT(*) FILTER (WHERE role = 'borrower')::int AS borrowers,
         COUNT(*) FILTER (WHERE role = 'lender')::int AS lenders,
         COUNT(*) FILTER (WHERE priority IN ('high', 'urgent'))::int AS high_priority,
         COUNT(DISTINCT user_id)::int AS unique_users,
         COALESCE(AVG((SELECT COUNT(*) FROM support_messages sm WHERE sm.conversation_id = support_conversations.id AND sm.is_internal = FALSE)), 0)::float AS avg_messages
       FROM support_conversations WHERE created_at >= ?`,
      [cutoff]
    );
    const msgStats = await one(
      `SELECT COUNT(*) FILTER (WHERE is_internal = FALSE)::int AS public_messages,
         COUNT(*) FILTER (WHERE is_internal = TRUE)::int AS internal_notes
       FROM support_messages WHERE created_at >= ?`,
      [cutoff]
    );
    const dailyRows = await all(
      `SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
         COALESCE(c.conv, 0)::int AS conversations,
         COALESCE(m.msgs, 0)::int AS messages
       FROM generate_series(?::date, ?::date, interval '1 day') AS d(day)
       LEFT JOIN (SELECT created_at::date AS day, COUNT(*)::int AS conv FROM support_conversations WHERE created_at >= ? GROUP BY 1) c ON c.day = d.day
       LEFT JOIN (SELECT created_at::date AS day, COUNT(*)::int AS msgs FROM support_messages WHERE created_at >= ? AND is_internal = FALSE GROUP BY 1) m ON m.day = d.day
       ORDER BY d.day ASC`,
      [fromDate, toDate, cutoff, cutoff]
    );

    const firstResponse = await one(
      `WITH first_user AS (
         SELECT conversation_id, MIN(created_at) AS at FROM support_messages WHERE sender_role = 'user' GROUP BY conversation_id
       ), first_admin AS (
         SELECT conversation_id, MIN(created_at) AS at FROM support_messages WHERE sender_role = 'admin' AND is_internal = FALSE GROUP BY conversation_id
       )
       SELECT COUNT(*) FILTER (WHERE a.at IS NOT NULL)::int AS answered,
         COUNT(*) FILTER (WHERE a.at IS NULL)::int AS waiting,
         ROUND(AVG(EXTRACT(EPOCH FROM (a.at - u.at))) FILTER (WHERE a.at IS NOT NULL))::int AS avg_seconds,
         ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY CASE WHEN a.at IS NOT NULL THEN EXTRACT(EPOCH FROM (a.at - u.at)) END))::int AS median_seconds,
         ROUND(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY CASE WHEN a.at IS NOT NULL THEN EXTRACT(EPOCH FROM (a.at - u.at)) END))::int AS p90_seconds
       FROM support_conversations c
       JOIN first_user u ON u.conversation_id = c.id
       LEFT JOIN first_admin a ON a.conversation_id = c.id
       WHERE c.created_at >= ?`,
      [cutoff]
    );

    const orderedCte = `WITH ordered AS (
      SELECT sm.conversation_id, sm.sender_id, sm.sender_role, sm.created_at, sm.is_internal,
        LAG(sm.sender_role) OVER (PARTITION BY sm.conversation_id ORDER BY sm.created_at, sm.id) AS prev_role,
        LAG(sm.created_at) OVER (PARTITION BY sm.conversation_id ORDER BY sm.created_at, sm.id) AS prev_at
      FROM support_messages sm
      JOIN support_conversations sc ON sc.id = sm.conversation_id
      WHERE sm.is_internal = FALSE AND sc.created_at >= ?
    )`;
    const replyStats = await one(
      `${orderedCte}
       SELECT COUNT(*) FILTER (WHERE sender_role = 'admin')::int AS replies,
         COUNT(*) FILTER (WHERE sender_role = 'admin' AND prev_role = 'user')::int AS measured,
         ROUND(AVG(EXTRACT(EPOCH FROM (created_at - prev_at))) FILTER (WHERE sender_role = 'admin' AND prev_role = 'user'))::int AS avg_seconds,
         ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY CASE WHEN sender_role = 'admin' AND prev_role = 'user' THEN EXTRACT(EPOCH FROM (created_at - prev_at)) END))::int AS median_seconds,
         ROUND(PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY CASE WHEN sender_role = 'admin' AND prev_role = 'user' THEN EXTRACT(EPOCH FROM (created_at - prev_at)) END))::int AS p90_seconds
       FROM ordered`,
      [cutoff]
    );

    const staffRows = await all(
      `${orderedCte},
       replies AS (
         SELECT sender_id, COUNT(*)::int AS replies,
           COUNT(*) FILTER (WHERE prev_role = 'user')::int AS measured,
           ROUND(AVG(EXTRACT(EPOCH FROM (created_at - prev_at))) FILTER (WHERE prev_role = 'user'))::int AS avg_seconds,
           ROUND(PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY CASE WHEN prev_role = 'user' THEN EXTRACT(EPOCH FROM (created_at - prev_at)) END))::int AS median_seconds
         FROM ordered WHERE sender_role = 'admin' AND sender_id IS NOT NULL GROUP BY sender_id
       ), handled AS (
         SELECT sender_id, COUNT(DISTINCT conversation_id)::int AS handled,
           COUNT(DISTINCT conversation_id) FILTER (WHERE status IN ('resolved', 'closed'))::int AS resolved
         FROM (
           SELECT DISTINCT sm.sender_id, sm.conversation_id, c.status
           FROM support_messages sm JOIN support_conversations c ON c.id = sm.conversation_id
           WHERE sm.sender_role = 'admin' AND sm.is_internal = FALSE AND sm.sender_id IS NOT NULL AND c.created_at >= ?
         ) x GROUP BY sender_id
       ), notes AS (
         SELECT sender_id, COUNT(*)::int AS notes FROM support_messages
         WHERE is_internal = TRUE AND sender_id IS NOT NULL AND created_at >= ? GROUP BY sender_id
       ), scores AS (
         SELECT x.sender_id, ROUND(AVG(c.rating)::numeric, 2)::float AS avg_rating, COUNT(c.rating)::int AS rated
         FROM (SELECT DISTINCT sender_id, conversation_id FROM support_messages WHERE sender_role = 'admin' AND is_internal = FALSE AND sender_id IS NOT NULL) x
         JOIN support_conversations c ON c.id = x.conversation_id AND c.created_at >= ?
         WHERE c.rating IS NOT NULL AND c.rating BETWEEN 1 AND 5
         GROUP BY x.sender_id
       )
       SELECT r.sender_id, u.name, u.email, r.replies, r.measured, r.avg_seconds, r.median_seconds,
         COALESCE(h.handled, 0)::int AS handled, COALESCE(h.resolved, 0)::int AS resolved,
         COALESCE(n.notes, 0)::int AS notes, COALESCE(s.avg_rating, 0)::float AS avg_rating, COALESCE(s.rated, 0)::int AS rated
       FROM replies r JOIN users u ON u.id = r.sender_id
       LEFT JOIN handled h ON h.sender_id = r.sender_id
       LEFT JOIN notes n ON n.sender_id = r.sender_id
       LEFT JOIN scores s ON s.sender_id = r.sender_id
       ORDER BY r.replies DESC, u.name ASC`,
      [cutoff, cutoff, cutoff, cutoff]
    );

    const ratingRow = await one(
      `SELECT COUNT(*)::int AS count, COALESCE(ROUND(AVG(rating)::numeric, 2), 0)::float AS average,
         COUNT(*) FILTER (WHERE rating = 5)::int AS five,
         COUNT(*) FILTER (WHERE rating = 4)::int AS four,
         COUNT(*) FILTER (WHERE rating = 3)::int AS three,
         COUNT(*) FILTER (WHERE rating = 2)::int AS two,
         COUNT(*) FILTER (WHERE rating = 1)::int AS one
       FROM support_conversations WHERE created_at >= ? AND rating BETWEEN 1 AND 5`,
      [cutoff]
    );
    const topicRows = await all(
      `SELECT category, COUNT(*)::int AS count FROM support_conversations WHERE created_at >= ? GROUP BY category ORDER BY count DESC, category ASC`,
      [cutoff]
    );
    const recentComments = await all(
      `SELECT ref, subject, rating, rating_comment, updated_at FROM support_conversations
       WHERE rating IS NOT NULL AND rating_comment <> '' ORDER BY updated_at DESC LIMIT 6`
    );

    const total = convStats.total || 0;
    const closedOut = (convStats.resolved || 0) + (convStats.closed || 0);
    const ratingCount = ratingRow.count || 0;
    const positive = (ratingRow.five || 0) + (ratingRow.four || 0);
    res.json({
      range: { days, from: cutoff, to: now.toISOString() },
      generatedAt: nowIso(),
      volume: {
        total,
        open: convStats.open || 0,
        awaitingUser: convStats.awaiting_user || 0,
        resolved: convStats.resolved || 0,
        closed: convStats.closed || 0,
        borrowers: convStats.borrowers || 0,
        lenders: convStats.lenders || 0,
        highPriority: convStats.high_priority || 0,
        uniqueUsers: convStats.unique_users || 0,
        publicMessages: msgStats.public_messages || 0,
        internalNotes: msgStats.internal_notes || 0,
        avgMessagesPerConversation: Math.round((Number(convStats.avg_messages) || 0) * 10) / 10,
        resolutionPct: total > 0 ? Math.round((closedOut / total) * 1000) / 10 : 0,
      },
      daily: dailyRows.map((row) => ({ date: row.date, conversations: row.conversations, messages: row.messages })),
      response: {
        firstResponse: {
          answered: firstResponse.answered || 0,
          waiting: firstResponse.waiting || 0,
          averageSeconds: firstResponse.avg_seconds ?? null,
          medianSeconds: firstResponse.median_seconds ?? null,
          p90Seconds: firstResponse.p90_seconds ?? null,
        },
        replies: {
          totalReplies: replyStats.replies || 0,
          measured: replyStats.measured || 0,
          averageSeconds: replyStats.avg_seconds ?? null,
          medianSeconds: replyStats.median_seconds ?? null,
          p90Seconds: replyStats.p90_seconds ?? null,
        },
      },
      ratings: {
        count: ratingCount,
        average: Number(ratingRow.average) || 0,
        positivePct: ratingCount > 0 ? Math.round((positive / ratingCount) * 1000) / 10 : 0,
        distribution: [
          { stars: 5, count: ratingRow.five || 0 },
          { stars: 4, count: ratingRow.four || 0 },
          { stars: 3, count: ratingRow.three || 0 },
          { stars: 2, count: ratingRow.two || 0 },
          { stars: 1, count: ratingRow.one || 0 },
        ],
        recentComments: recentComments.map((row) => ({
          ref: row.ref, subject: row.subject, rating: row.rating, comment: row.rating_comment, updatedAt: row.updated_at,
        })),
      },
      topics: topicRows.map((row) => ({
        category: row.category,
        label: SUPPORT_CATEGORY_LABELS[row.category] || row.category,
        count: row.count,
        sharePct: total > 0 ? Math.round((row.count / total) * 1000) / 10 : 0,
      })),
      staff: staffRows.map((row) => ({
        adminId: row.sender_id,
        name: row.name,
        email: row.email,
        replies: row.replies || 0,
        measured: row.measured || 0,
        conversationsHandled: row.handled || 0,
        resolvedConversations: row.resolved || 0,
        internalNotes: row.notes || 0,
        averageReplySeconds: row.avg_seconds ?? null,
        medianReplySeconds: row.median_seconds ?? null,
        averageRating: row.rated > 0 ? Number(row.avg_rating) : null,
        ratedConversations: row.rated || 0,
      })),
    });
  }));

  app.get('/api/admin/support-chat/conversations', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 120);
    const status = SUPPORT_STATUSES.includes(String(req.query.status)) ? String(req.query.status) : '';
    const priority = SUPPORT_PRIORITIES.includes(String(req.query.priority)) ? String(req.query.priority) : '';
    const where = [];
    const params = [];
    if (q) {
      where.push(`(c.ref ILIKE ? OR c.subject ILIKE ? OR u.name ILIKE ? OR u.email ILIKE ?)`);
      params.push(...Array(4).fill(`%${q}%`));
    }
    if (status) { where.push(`c.status = ?`); params.push(status); }
    if (priority) { where.push(`c.priority = ?`); params.push(priority); }
    const rows = await all(
      `${ADMIN_CONV_SELECT}
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY CASE c.status WHEN 'open' THEN 0 WHEN 'awaiting_user' THEN 1 WHEN 'resolved' THEN 2 ELSE 3 END,
         CASE c.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
         c.updated_at DESC, c.id DESC LIMIT 200`,
      params
    );
    const statusRows = await all(`SELECT status, COUNT(*)::int AS count FROM support_conversations GROUP BY status`);
    const counts = { total: 0, open: 0, awaiting_user: 0, resolved: 0, closed: 0 };
    for (const row of statusRows) { counts.total += row.count; if (row.status in counts) counts[row.status] = row.count; }
    res.json({
      conversations: rows.map((row) => conversationPayload(row, { forAdmin: true })),
      counts,
      unreadTotal: await adminUnreadCount(),
      query: { q, status, priority },
    });
  }));

  app.get('/api/admin/support-chat/conversations/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    let row = await one(`${CONV_SELECT} WHERE c.id = ?`, [id]);
    if (!row) throw new HttpError(404, 'Conversation not found.');
    await run(`UPDATE support_conversations SET admin_last_read_at = ? WHERE id = ?`, [nowIso(), id]);
    row = await one(`${CONV_SELECT} WHERE c.id = ?`, [id]);
    const messages = await messageRows(id, { includeInternal: true, limit: 400 });
    res.json({
      conversation: conversationPayload(row, { forAdmin: true }),
      messages: await messagePayloads(messages, 'admin'),
      ...(await adminSummary()),
    });
  }));

  // GET /api/admin/support-chat/attachments/:id — admin view or download of a support attachment.
  app.get('/api/admin/support-chat/attachments/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const row = await one(`SELECT * FROM support_attachments WHERE id = ?`, [Number(req.params.id)]);
    if (!row) throw new HttpError(404, 'Attachment not found.');
    sendSupportAttachment(req, res, row);
  }));

  app.post('/api/admin/support-chat/conversations/:id/messages', auth, requireRole('admin'), uploadSupportFiles, asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const conv = await one(`SELECT * FROM support_conversations WHERE id = ?`, [id]);
    if (!conv) throw new HttpError(404, 'Conversation not found.');
    const incomingFiles = Array.isArray(req.files) ? req.files : [];
    const internal = req.body?.internal === true || req.body?.internal === 'true';
    if (internal && incomingFiles.length) throw new HttpError(400, 'Attachments cannot be added to internal notes.');
    const body = cleanText(req.body?.body, 2000, 'Message');
    const incomingEnvelope = internal ? null : parseIncomingEnvelope(req.body?.e2ee);
    if (!internal && conv.status === 'closed') throw new HttpError(409, 'Reopen the conversation before replying.');
    let envelopeToStore = null;
    if (internal) {
      if (!body) throw new HttpError(400, 'Write a reply.');
    } else {
      if (!incomingEnvelope) throw new HttpError(409, 'Support chat is end-to-end encrypted. Reload the page and send an encrypted reply.');
      if (body.trim()) throw new HttpError(400, 'Send an encrypted message or plain text, not both.');
      envelopeToStore = await validateSupportEnvelope({
        incomingEnvelope, senderUserId: req.user.id, portalUserId: conv.user_id, senderRole: 'admin',
      });
    }
    const prepared = await prepareSupportFiles(incomingFiles);
    const now = nowIso();
    const messageId = envelopeToStore
      ? await insert(
        `INSERT INTO support_messages (conversation_id, sender_id, sender_role, sender_name, body, is_internal, e2ee_envelope, e2ee_version, created_at) VALUES (?, ?, 'admin', ?, '', FALSE, ?::jsonb, 1, ?)`,
        [id, req.user.id, req.user.name, JSON.stringify(envelopeToStore), now]
      )
      : await insert(
        `INSERT INTO support_messages (conversation_id, sender_id, sender_role, sender_name, body, is_internal, created_at) VALUES (?, ?, 'admin', ?, ?, TRUE, ?)`,
        [id, req.user.id, req.user.name, body, now]
      );
    const savedFiles = await saveSupportFiles(prepared, { conversationId: id, messageId, uploadedBy: req.user.id, now });
    if (internal) {
      await run(`UPDATE support_conversations SET updated_at = ?, admin_last_read_at = ? WHERE id = ?`, [now, now, id]);
    } else {
      if (conv.status === 'closed') throw new HttpError(409, 'Reopen the conversation before replying.');
      await run(
        `UPDATE support_conversations SET status = 'awaiting_user', closed_at = NULL, last_message_at = ?, updated_at = ?, admin_last_read_at = ? WHERE id = ?`,
        [now, now, now, id]
      );
      const link = conv.role === 'lender' ? '/lender/support' : '/app/support';
      await alertUserExt(conv.user_id, {
        type: 'support',
        title: `Vouch Support replied (${conv.ref})`,
        body: 'You have a new encrypted reply from Vouch Support. Open the support chat to read it.',
        link,
        email: true,
        dedupeKey: `support-reply:${messageId}`,
      }).catch(() => {});
    }
    await logAdminAction?.(
      req.user,
      internal ? 'support.note_added' : 'support.replied',
      'support_conversation',
      id,
      internal ? `Added an internal note on support conversation ${conv.ref}.` : `Replied to support conversation ${conv.ref}.`,
      { internal, attachments: savedFiles.map((file) => file.original_name) }
    ).catch(() => {});
    const row = await one(`SELECT * FROM support_messages WHERE id = ?`, [messageId]);
    const fresh = await one(`${CONV_SELECT} WHERE c.id = ?`, [id]);
    res.status(201).json({
      message: messagePayload(row, 'admin', savedFiles),
      conversation: conversationPayload(fresh, { forAdmin: true }),
    });
  }));

  app.patch('/api/admin/support-chat/conversations/:id', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const conv = await one(`SELECT * FROM support_conversations WHERE id = ?`, [id]);
    if (!conv) throw new HttpError(404, 'Conversation not found.');
    const updates = [];
    const params = [];
    const changes = {};
    if (req.body?.status !== undefined) {
      const status = String(req.body.status);
      if (!SUPPORT_STATUSES.includes(status)) throw new HttpError(400, 'Choose a valid conversation status.');
      updates.push('status = ?'); params.push(status); changes.status = status;
      updates.push('closed_at = ?'); params.push(status === 'closed' ? nowIso() : null);
    }
    if (req.body?.priority !== undefined) {
      const priority = String(req.body.priority);
      if (!SUPPORT_PRIORITIES.includes(priority)) throw new HttpError(400, 'Choose a valid priority.');
      updates.push('priority = ?'); params.push(priority); changes.priority = priority;
    }
    if (!updates.length) throw new HttpError(400, 'No changes were provided.');
    const now = nowIso();
    updates.push('updated_at = ?'); params.push(now); params.push(id);
    await run(`UPDATE support_conversations SET ${updates.join(', ')} WHERE id = ?`, params);
    await logAdminAction?.(req.user, 'support.updated', 'support_conversation', id, `Updated support conversation ${conv.ref}${changes.status ? ` (${changes.status})` : ''}.`, changes).catch(() => {});
    if (changes.status === 'resolved') {
      const link = conv.role === 'lender' ? '/lender/support' : '/app/support';
      await alertUserExt(conv.user_id, {
        type: 'support',
        title: `Support conversation ${conv.ref} was resolved`,
        body: 'Vouch Support marked this conversation as resolved. Reply in the support chat if you still need help.',
        link,
        email: true,
        dedupeKey: `support-resolved:${id}:${now}`,
      }).catch(() => {});
    }
    const row = await one(`${CONV_SELECT} WHERE c.id = ?`, [id]);
    res.json({ ok: true, conversation: conversationPayload(row, { forAdmin: true }) });
  }));
}
