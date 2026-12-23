import path from 'node:path';
import crypto from 'node:crypto';
import { one, all, run, insert, DOC_META_COLUMNS } from '../db.js';
import { HttpError } from '../errors.js';
import { hashToken, newToken, clientIp, userAgent, normalizePhone } from '../security.js';
import {
  ALLOWED_MIME, encryptBuffer, decryptBuffer, encryptText, scanBuffer, previewHtml, hasProductionVaultKey,
} from '../vault.js';
import { appBaseUrl, alertProviders } from '../alerts.js';
import { alertUserExt, enforceRateLimit } from '../services/core.js';
import { aiScannerInfo, scanDocument } from '../ai.js';
import { can } from '../rbac.js';

const nowIso = () => new Date().toISOString();
const DOC_KINDS = ['payslip', 'contract', 'deal', 'bank_statement', 'other'];
const INST_KINDS = ['business_registration', 'tax_clearance', 'license', 'bank_statement', 'other'];
const LINK_TTL_MS = 5 * 60 * 1000;

function safeFilename(name) {
  return path.basename(String(name || 'document')).replace(/[\u0000-\u001f]/g, '').replace(/["\\]/g, '_').slice(0, 160) || 'document';
}

export function registerVaultRoutes(app, deps) {
  const { asyncRoute, auth, requireRole, requirePermission, requireInstitution, getInstitution, serializeInstitution, serializeDoc, canLenderAccessDocs, upload, cleanText, cleanEmail, logAdminAction } = deps;

  async function logDocAccess(docId, user, action, req, metadata = {}) {
    let actorName = user.role === 'admin' ? 'Vouch operations' : user.role === 'borrower' ? 'Borrower' : 'Lender';
    if (user.role === 'lender' && user.institutionId) {
      const inst = await getInstitution(user.institutionId);
      if (inst) actorName = `Lender · ${inst.name}`;
    }
    await run(
      `INSERT INTO document_access_log (document_id, user_id, actor_role, actor_name, actor_email, action, ip, user_agent, metadata, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)`,
      [docId, user.id, user.role, actorName, user.email, action, clientIp(req), userAgent(req), JSON.stringify(metadata || {}), nowIso()]
    );
    if (user.role === 'admin' && !metadata.skipAdminAudit) {
      await logAdminAction(user, `document.${action}`, 'document', docId, `Document ${action} by operations (${actorName}).`, { actorRole: 'admin', ...metadata }).catch(() => {});
    }
  }

  async function authorizeDocAccess(doc, user) {
    if (doc.user_id === user.id) return true;
    if (user.role === 'admin') return true;
    if (user.role === 'lender' && user.institutionId) {
      const requests = await all(
        `SELECT lr.* FROM loan_requests lr JOIN request_documents rd ON rd.request_id = lr.id WHERE rd.document_id = ?`,
        [doc.id]
      );
      for (const reqRow of requests) {
        if (await canLenderAccessDocs(reqRow, user.institutionId)) return true;
      }
    }
    return false;
  }

  // -------------------------------------------------------------------------
  // Borrower document vault
  // -------------------------------------------------------------------------

  app.get('/api/documents', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    const docs = await all(
      `SELECT ${DOC_META_COLUMNS} FROM documents WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at DESC, id DESC`,
      [req.user.id]
    );
    res.json({
      documents: docs.map(serializeDoc),
      vault: {
        maxFiles: 30, maxBytes: 4 * 1024 * 1024, linkTtlSeconds: 300,
        encryption: 'AES-256-GCM at rest', scanEngine: process.env.CLAMD_HOST ? 'clamav+heuristic' : process.env.VIRUSTOTAL_API_KEY ? 'virustotal+heuristic' : 'heuristic',
        keyConfigured: hasProductionVaultKey(),
        aiScanner: aiScannerInfo(),
      },
    });
  }));

  app.post('/api/documents', auth, requireRole('borrower'), upload.single('file'), asyncRoute(async (req, res) => {
    if (!req.file) throw new HttpError(400, 'Choose a file to upload.');
    const requestedKind = cleanText(req.body?.kind, 30, 'Document type');
    if (requestedKind && requestedKind !== 'auto' && !DOC_KINDS.includes(requestedKind)) throw new HttpError(400, 'Choose a valid document type.');
    const originalName = safeFilename(req.file.originalname);
    const countRow = await one(`SELECT COUNT(*)::int AS count FROM documents WHERE user_id = ? AND deleted_at IS NULL`, [req.user.id]);
    if (countRow.count >= 30) throw new HttpError(400, 'Your vault can hold up to 30 documents. Remove one to add another.');

    const scan = await scanBuffer(req.file.buffer, req.file.mimetype);
    if (!scan.clean) {
      throw new HttpError(422, `This file was blocked by the malware scan: ${scan.details?.reason || 'malicious content was found'}.`);
    }
    if (aiScannerInfo().configured) {
      await enforceRateLimit(req, `ai-scan:${req.user.id}`, 60, 86400, 'You reached the limit of 60 AI document scans in one day. Try again tomorrow.');
    }
    const aiScan = await scanDocument({ buffer: req.file.buffer, mimeType: req.file.mimetype, filename: originalName });
    const kind = requestedKind && requestedKind !== 'auto' ? requestedKind : (DOC_KINDS.includes(aiScan.kind) ? aiScan.kind : 'other');
    const title = cleanText(req.body?.title, 100, 'Document title') || cleanText(aiScan.title, 100, 'Document title') || originalName.replace(/\.[^.]+$/, '').slice(0, 100);
    const encrypted = encryptBuffer(req.file.buffer);
    const retentionDays = Math.min(730, Math.max(30, Number(req.body?.retentionDays) || 365));
    const now = nowIso();
    const retentionUntil = new Date(Date.now() + retentionDays * 86400000).toISOString();
    const storedName = `${cryptoRandom()}${ALLOWED_MIME[req.file.mimetype]}`;
    const docId = await insert(
      `INSERT INTO documents (user_id, kind, title, original_name, stored_name, mime_type, size_bytes, file_data,
         encryption_version, encryption_iv, encryption_tag, scan_status, scan_engine, scan_details, scanned_at, retention_until, created_at, ai_scan)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'clean', ?, ?::jsonb, ?, ?, ?, ?::jsonb)`,
      [req.user.id, kind, title, originalName, storedName, req.file.mimetype, req.file.size, encrypted.ciphertext,
        encrypted.iv, encrypted.tag, scan.engine, JSON.stringify(scan.details || {}), now, retentionUntil, now, JSON.stringify(aiScan)]
    );
    await logDocAccess(docId, req.user, 'uploaded', req, { scanEngine: scan.engine, sizeBytes: req.file.size, retentionUntil, aiScanEngine: aiScan.engine });
    const doc = await one(`SELECT ${DOC_META_COLUMNS} FROM documents WHERE id = ?`, [docId]);
    res.status(201).json({ document: serializeDoc(doc), scan: { status: 'clean', engine: scan.engine }, aiScan, retentionUntil });
  }));

  app.post('/api/documents/:id/download-link', auth, asyncRoute(async (req, res) => {
    const doc = await one(`SELECT * FROM documents WHERE id = ?`, [Number(req.params.id)]);
    if (!doc || doc.deleted_at) throw new HttpError(404, 'Document not found or already deleted.');
    if (!(await authorizeDocAccess(doc, req.user))) throw new HttpError(403, 'This document is locked for your account.');
    if (!doc.file_data) throw new HttpError(404, 'The document file is missing from storage.');
    const raw = newToken();
    const expiresAt = new Date(Date.now() + LINK_TTL_MS).toISOString();
    await insert(
      `INSERT INTO document_access_tokens (token_hash, document_id, user_id, purpose, expires_at, uses, max_uses, created_at, ip)
       VALUES (?, ?, ?, 'preview', ?, 0, 50, ?, ?)`,
      [hashToken(raw), doc.id, req.user.id, expiresAt, nowIso(), clientIp(req)]
    );
    await logDocAccess(doc.id, req.user, 'link_created', req, { expiresAt, ttlSeconds: LINK_TTL_MS / 1000 });
    res.json({
      url: `${appBaseUrl()}/api/documents/preview/${raw}`,
      rawUrl: `${appBaseUrl()}/api/documents/raw/${raw}`,
      downloadUrl: `${appBaseUrl()}/api/documents/download/${raw}`,
      expiresAt, expiresInSeconds: LINK_TTL_MS / 1000, watermark: true,
    });
  }));

  async function validateDocToken(raw, req) {
    const tokenRow = await one(`SELECT * FROM document_access_tokens WHERE token_hash = ?`, [hashToken(String(raw || ''))]);
    if (!tokenRow) throw new HttpError(404, 'This document link is not valid.');
    if (tokenRow.user_id !== req.user.id) throw new HttpError(403, 'This link was issued to another account.');
    if (new Date(tokenRow.expires_at).getTime() <= Date.now() || tokenRow.uses >= tokenRow.max_uses) {
      throw new HttpError(410, 'This preview link has expired. Open the document again for a fresh link.');
    }
    const doc = await one(`SELECT * FROM documents WHERE id = ?`, [tokenRow.document_id]);
    if (!doc || doc.deleted_at || !doc.file_data) throw new HttpError(404, 'The document is no longer available.');
    if (!(await authorizeDocAccess(doc, req.user))) throw new HttpError(403, 'This document is locked for your account.');
    await run(`UPDATE document_access_tokens SET uses = uses + 1 WHERE id = ?`, [tokenRow.id]);
    return { tokenRow, doc };
  }

  app.get('/api/documents/preview/:token', auth, asyncRoute(async (req, res) => {
    const { tokenRow, doc } = await validateDocToken(req.params.token, req);
    await logDocAccess(doc.id, req.user, 'preview', req, { expiresAt: tokenRow.expires_at });
    const raw = String(req.params.token);
    const html = previewHtml({
      doc, viewer: { name: req.user.name, email: req.user.email }, token: raw,
      rawUrl: `/api/documents/raw/${raw}`, expiresAt: tokenRow.expires_at,
      requestRef: String(req.query.ref || '').slice(0, 30),
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'none'; frame-src 'self'; object-src 'self'; img-src 'self' data: blob:; base-uri 'none'; form-action 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.send(html);
  }));

  async function sendDocFile(req, res, disposition) {
    const { tokenRow, doc } = await validateDocToken(req.params.token, req);
    await logDocAccess(doc.id, req.user, disposition === 'attachment' ? 'download' : 'view', req, { expiresAt: tokenRow.expires_at });
    const plain = decryptBuffer(doc.file_data, doc.encryption_iv, doc.encryption_tag, doc.encryption_version || 0);
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeFilename(doc.original_name)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(plain);
  }

  app.get('/api/documents/raw/:token', auth, asyncRoute(async (req, res) => sendDocFile(req, res, 'inline')));
  app.get('/api/documents/download/:token', auth, asyncRoute(async (req, res) => sendDocFile(req, res, 'attachment')));

  app.get('/api/documents/:id/activity', auth, asyncRoute(async (req, res) => {
    const doc = await one(`SELECT id, user_id, title FROM documents WHERE id = ?`, [Number(req.params.id)]);
    if (!doc) throw new HttpError(404, 'Document not found.');
    if (doc.user_id !== req.user.id && req.user.role !== 'admin') throw new HttpError(403, 'You cannot view this document’s access log.');
    const rows = await all(`SELECT * FROM document_access_log WHERE document_id = ? ORDER BY created_at DESC, id DESC LIMIT 100`, [doc.id]);
    res.json({
      document: { id: doc.id, title: doc.title },
      activity: rows.map((row) => ({
        id: row.id, action: row.action, actorRole: row.actor_role, actorName: row.actor_name,
        ip: req.user.role === 'admin' || row.user_id === req.user.id ? row.ip : '',
        createdAt: row.created_at, metadata: row.metadata || {},
      })),
    });
  }));

  async function clearDocumentBytes(doc, req, reason) {
    const now = nowIso();
    await run(
      `UPDATE documents SET file_data = NULL, encryption_iv = NULL, encryption_tag = NULL, deleted_at = ?, deletion_requested_at = COALESCE(deletion_requested_at, ?), scan_status = 'deleted' WHERE id = ?`,
      [now, now, doc.id]
    );
    await run(`DELETE FROM document_access_tokens WHERE document_id = ?`, [doc.id]);
    await logDocAccess(doc.id, req.user, 'deleted', req, { reason });
    await logAdminAction(req.user, 'document.deleted', 'document', doc.id, `${req.user.name} deleted the stored file for "${doc.title}".`, { reason, ownerId: doc.user_id }).catch(() => {});
  }

  app.delete('/api/documents/:id', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    const doc = await one(`SELECT * FROM documents WHERE id = ? AND user_id = ?`, [Number(req.params.id), req.user.id]);
    if (!doc || doc.deleted_at) throw new HttpError(404, 'Document not found.');
    const attached = (await one(`SELECT COUNT(*)::int AS count FROM request_documents WHERE document_id = ?`, [doc.id])).count;
    if (attached > 0) throw new HttpError(409, 'This document is attached to a request. Use the deletion request or keep it so the request record stays complete.');
    await clearDocumentBytes(doc, req, 'owner_deleted');
    res.json({ ok: true, deleted: true });
  }));

  app.post('/api/documents/:id/deletion-request', auth, requireRole('borrower'), asyncRoute(async (req, res) => {
    const doc = await one(`SELECT * FROM documents WHERE id = ? AND user_id = ?`, [Number(req.params.id), req.user.id]);
    if (!doc || doc.deleted_at) throw new HttpError(404, 'Document not found.');
    const openCount = (await one(
      `SELECT COUNT(*)::int AS count FROM request_documents rd JOIN loan_requests lr ON lr.id = rd.request_id WHERE rd.document_id = ? AND lr.status = 'open'`,
      [doc.id]
    )).count;
    if (openCount > 0) throw new HttpError(409, 'This document is attached to an open request. Withdraw the request before requesting deletion.');
    const attached = (await one(`SELECT COUNT(*)::int AS count FROM request_documents WHERE document_id = ?`, [doc.id])).count;
    if (attached === 0) {
      await clearDocumentBytes(doc, req, 'deletion_request');
      return res.json({ ok: true, deleted: true, queued: false });
    }
    const now = nowIso();
    await run(`UPDATE documents SET deletion_requested_at = ? WHERE id = ?`, [now, doc.id]);
    await logDocAccess(doc.id, req.user, 'deletion_requested', req, {});
    res.json({ ok: true, deleted: false, queued: true, message: 'Deletion is queued. Retention cleanup removes the stored file on the next run.' });
  }));

  // -------------------------------------------------------------------------
  // Lender verification profile, contacts and institution documents
  // -------------------------------------------------------------------------

  async function lenderInstitutionPayload(row) {
    const contacts = await all(`SELECT * FROM institution_contacts WHERE institution_id = ? ORDER BY approved ASC, created_at ASC, id ASC`, [row.id]);
    const documents = await all(
      `SELECT id, kind, title, original_name, mime_type, size_bytes, scan_status, scan_engine, created_at FROM institution_documents WHERE institution_id = ? ORDER BY created_at DESC, id DESC`,
      [row.id]
    );
    const requirements = [
      { key: 'businessName', label: 'Registered business name', met: Boolean(row.name && row.name.length >= 2) },
      { key: 'registrationNo', label: 'Business registration number', met: Boolean(row.registration_no) },
      { key: 'licenseNo', label: 'Lending licence or exemption reference', met: Boolean(row.license_no) },
      { key: 'taxId', label: 'Tax identification number', met: Boolean(row.tax_id) },
      { key: 'contact', label: 'Approved contact person', met: contacts.some((c) => c.approved) },
      { key: 'documents', label: 'At least one verification document', met: documents.length > 0 },
    ];
    return {
      ...serializeInstitution(row),
      legalName: row.legal_name || '', registrationNo: row.registration_no || '', taxId: row.tax_id || '',
      licenseNo: row.license_no || '', website: row.website || '', country: row.country || 'Zambia',
      city: row.city || '', address: row.address || '', contactEmail: row.contact_email || '', contactPhone: row.contact_phone || '',
      submittedAt: row.submitted_at || null, reviewedAt: row.reviewed_at || null, verificationNotes: row.verification_notes || '',
      suspendedAt: row.suspended_at || null, suspendedReason: row.suspended_reason || '',
      approvalStatus: row.suspended_at ? 'suspended' : row.verified ? 'approved' : 'pending',
      requirements,
      contacts: contacts.map((c) => ({
        id: c.id, userId: c.user_id || null, name: c.name, roleTitle: c.role_title || '', email: c.email || '',
        phone: c.phone || '', idNumber: c.id_number || '', approved: Boolean(c.approved),
        approvedAt: c.approved_at || null, createdAt: c.created_at,
      })),
      documents: documents.map((d) => ({
        id: d.id, kind: d.kind, title: d.title, originalName: d.original_name, mimeType: d.mime_type,
        sizeBytes: d.size_bytes, scanStatus: d.scan_status || 'clean', scanEngine: d.scan_engine || '', createdAt: d.created_at,
      })),
    };
  }

  app.get('/api/lender/institution', auth, requireRole('lender'), requirePermission('institution.view'), asyncRoute(async (req, res) => {
    const row = await getInstitution(requireInstitution(req));
    if (!row) throw new HttpError(404, 'Institution not found.');
    const payload = await lenderInstitutionPayload(row);
    res.json({ institution: payload, canBid: payload.verified && !payload.suspended, canClaim: payload.verified && !payload.suspended });
  }));

  const INST_FIELDS = {
    legalName: ['legal_name', 120], registrationNo: ['registration_no', 60], taxId: ['tax_id', 60],
    licenseNo: ['license_no', 80], website: ['website', 160], country: ['country', 60],
    city: ['city', 60], address: ['address', 200], tagline: ['tagline', 160], about: ['about', 1000],
  };
  const IDENTITY_FIELDS = ['legalName', 'registrationNo', 'taxId', 'licenseNo', 'country'];

  app.patch('/api/lender/institution', auth, requireRole('lender'), requirePermission('institution.manage'), asyncRoute(async (req, res) => {
    const institutionId = requireInstitution(req);
    const existing = await getInstitution(institutionId);
    if (!existing) throw new HttpError(404, 'Institution not found.');
    const body = req.body ?? {};
    const updates = [];
    const params = [];
    const changes = {};
    let identityChanged = false;
    for (const [key, [column, max]] of Object.entries(INST_FIELDS)) {
      if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
      const value = cleanText(body[key], max, key);
      if (key === 'tagline' && value.length < 2 && value) throw new HttpError(400, 'Tagline is too short.');
      if (String(existing[column] || '') !== value) {
        updates.push(`${column} = ?`); params.push(value); changes[key] = value;
        if (IDENTITY_FIELDS.includes(key)) identityChanged = true;
      }
    }
    for (const [key, column, kind] of [['contactEmail', 'contact_email', 'email'], ['contactPhone', 'contact_phone', 'phone']]) {
      if (!Object.prototype.hasOwnProperty.call(body, key)) continue;
      const raw = String(body[key] ?? '').trim();
      let value = '';
      if (raw) {
        if (kind === 'email') value = cleanEmail(raw);
        else { value = normalizePhone(raw); if (value === null) throw new HttpError(400, 'Enter a valid contact phone number with country code.'); }
      }
      if (String(existing[column] || '') !== value) { updates.push(`${column} = ?`); params.push(value); changes[key] = value; }
    }
    if (!updates.length) throw new HttpError(400, 'No changes were provided.');
    const now = nowIso();
    const reopen = Boolean(existing.verified) && identityChanged;
    if (reopen) { updates.push('verified = FALSE', 'reviewed_at = NULL', 'reviewed_by = NULL'); changes.verificationReopened = true; }
    updates.push('submitted_at = ?'); params.push(now);
    params.push(institutionId);
    await run(`UPDATE institutions SET ${updates.join(', ')} WHERE id = ?`, params);
    if (reopen) {
      const users = await all(`SELECT id FROM users WHERE institution_id = ? AND suspended_at IS NULL`, [institutionId]);
      for (const user of users) {
        await alertUserExt(user.id, {
          type: 'info', title: 'Institution verification reopened',
          body: 'Your business identity details changed, so Vouch must review the institution again before you can claim or bid.',
          link: '/lender/verification', email: true, dedupeKey: `verification-reopened:${institutionId}:${now}`,
        }).catch(() => {});
      }
    }
    const row = await getInstitution(institutionId);
    const payload = await lenderInstitutionPayload(row);
    res.json({ ok: true, institution: payload, canBid: payload.verified && !payload.suspended, canClaim: payload.verified && !payload.suspended, reopened: reopen });
  }));

  app.post('/api/lender/institution/documents', auth, requireRole('lender'), requirePermission('institution.manage'), upload.single('file'), asyncRoute(async (req, res) => {
    const institutionId = requireInstitution(req);
    if (!req.file) throw new HttpError(400, 'Choose a file to upload.');
    const kind = cleanText(req.body?.kind, 40, 'Document type', { required: true });
    if (!INST_KINDS.includes(kind)) throw new HttpError(400, 'Choose a valid institution document type.');
    const count = (await one(`SELECT COUNT(*)::int AS count FROM institution_documents WHERE institution_id = ?`, [institutionId])).count;
    if (count >= 12) throw new HttpError(400, 'You can upload up to 12 institution documents. Ask Vouch support to remove an old one.');
    const originalName = safeFilename(req.file.originalname);
    const title = cleanText(req.body?.title, 100, 'Document title') || originalName.replace(/\.[^.]+$/, '').slice(0, 100);
    const scan = await scanBuffer(req.file.buffer, req.file.mimetype);
    if (!scan.clean) throw new HttpError(422, `This file was blocked by the malware scan: ${scan.details?.reason || 'malicious content was found'}.`);
    const encrypted = encryptBuffer(req.file.buffer);
    const now = nowIso();
    const id = await insert(
      `INSERT INTO institution_documents (institution_id, uploaded_by, kind, title, original_name, mime_type, size_bytes, file_data, encryption_version, encryption_iv, encryption_tag, scan_status, scan_engine, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'clean', ?, ?)`,
      [institutionId, req.user.id, kind, title, originalName, req.file.mimetype, req.file.size, encrypted.ciphertext, encrypted.iv, encrypted.tag, scan.engine, now]
    );
    await run(`UPDATE institutions SET submitted_at = COALESCE(submitted_at, ?) WHERE id = ?`, [now, institutionId]);
    const doc = await one(`SELECT id, kind, title, original_name, mime_type, size_bytes, scan_status, created_at FROM institution_documents WHERE id = ?`, [id]);
    res.status(201).json({ document: { id: doc.id, kind: doc.kind, title: doc.title, originalName: doc.original_name, mimeType: doc.mime_type, sizeBytes: doc.size_bytes, scanStatus: doc.scan_status, createdAt: doc.created_at } });
  }));

  app.get('/api/institution-documents/:id/file', auth, asyncRoute(async (req, res) => {
    const doc = await one(`SELECT * FROM institution_documents WHERE id = ?`, [Number(req.params.id)]);
    if (!doc || !doc.file_data) throw new HttpError(404, 'Institution document not found.');
    if (req.user.role === 'lender') {
      if (!can(req.user.role, 'institution.view')) throw new HttpError(403, 'Your role does not include permission to view institution documents.');
      if (doc.institution_id !== requireInstitution(req)) throw new HttpError(403, 'This document belongs to another institution.');
    } else if (req.user.role !== 'admin') {
      throw new HttpError(403, 'You do not have access to this document.');
    }
    const plain = decryptBuffer(doc.file_data, doc.encryption_iv, doc.encryption_tag, doc.encryption_version || 0);
    if (req.user.role === 'admin') {
      await logAdminAction(req.user, 'institution_document.viewed', 'institution_document', doc.id, `Viewed institution document "${doc.title}".`, { institutionId: doc.institution_id, kind: doc.kind }).catch(() => {});
    }
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename(doc.original_name)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(plain);
  }));

  app.post('/api/lender/institution/contacts', auth, requireRole('lender'), requirePermission('institution.manage'), asyncRoute(async (req, res) => {
    const institutionId = requireInstitution(req);
    const count = (await one(`SELECT COUNT(*)::int AS count FROM institution_contacts WHERE institution_id = ?`, [institutionId])).count;
    if (count >= 10) throw new HttpError(400, 'Up to 10 contact persons can be listed. Remove one before adding another.');
    const name = cleanText(req.body?.name, 80, 'Contact name', { required: true });
    if (name.length < 2) throw new HttpError(400, 'Enter the contact person’s full name.');
    const roleTitle = cleanText(req.body?.roleTitle, 80, 'Role');
    const email = req.body?.email ? cleanEmail(req.body.email) : '';
    const rawPhone = String(req.body?.phone ?? '').trim();
    const phone = rawPhone ? normalizePhone(rawPhone) : '';
    if (phone === null) throw new HttpError(400, 'Enter a valid phone number with country code.');
    const idNumber = cleanText(req.body?.idNumber, 40, 'ID or passport number');
    const now = nowIso();
    const id = await insert(
      `INSERT INTO institution_contacts (institution_id, user_id, name, role_title, email, phone, id_number, approved, created_at, updated_at)
       VALUES (?, NULL, ?, ?, ?, ?, ?, FALSE, ?, ?)`,
      [institutionId, name, roleTitle, email, phone, idNumber, now, now]
    );
    res.status(201).json({ contact: { id, name, roleTitle, email, phone, idNumber, approved: false, createdAt: now } });
  }));

  app.delete('/api/lender/institution/contacts/:id', auth, requireRole('lender'), requirePermission('institution.manage'), asyncRoute(async (req, res) => {
    const institutionId = requireInstitution(req);
    const contact = await one(`SELECT * FROM institution_contacts WHERE id = ? AND institution_id = ?`, [Number(req.params.id), institutionId]);
    if (!contact) throw new HttpError(404, 'Contact person not found.');
    if (contact.approved) throw new HttpError(409, 'Approved contacts can only be removed by Vouch operations.');
    await run(`DELETE FROM institution_contacts WHERE id = ?`, [contact.id]);
    res.json({ ok: true });
  }));

  // -------------------------------------------------------------------------
  // Admin lender verification actions
  // -------------------------------------------------------------------------

  async function institutionUsers(institutionId) {
    return all(`SELECT id FROM users WHERE institution_id = ? AND suspended_at IS NULL AND deleted_at IS NULL`, [institutionId]);
  }

  app.post('/api/admin/institutions/:id/review', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const existing = await getInstitution(id);
    if (!existing) throw new HttpError(404, 'Institution not found.');
    if (typeof req.body?.verified !== 'boolean') throw new HttpError(400, 'Choose whether the institution is verified.');
    const notes = cleanText(req.body?.notes, 500, 'Review notes');
    const now = nowIso();
    await run(
      `UPDATE institutions SET verified = ?, verification_notes = ?, reviewed_at = ?, reviewed_by = ?, submitted_at = COALESCE(submitted_at, ?) WHERE id = ?`,
      [req.body.verified, notes, now, req.user.id, now, id]
    );
    const users = await institutionUsers(id);
    for (const user of users) {
      await alertUserExt(user.id, {
        type: 'info',
        title: req.body.verified ? 'Your institution is verified' : 'Institution verification update',
        body: req.body.verified
          ? `${existing.name} can now claim first looks and submit proposals on Vouch.`
          : `Vouch has not approved verification for ${existing.name}. ${notes || 'Check the verification page for the next step.'}`,
        link: '/lender/verification', email: true, dedupeKey: `institution-review:${id}:${now}`,
      }).catch(() => {});
    }
    await logAdminAction(req.user, req.body.verified ? 'institution.verified' : 'institution.unverified', 'institution', id, `${req.body.verified ? 'Verified' : 'Did not verify'} ${existing.name}.`, { verified: req.body.verified, notes });
    res.json({ ok: true, institution: await deps.adminInstitutionSummary(await getInstitution(id)) });
  }));

  app.post('/api/admin/institutions/:id/suspend', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const existing = await getInstitution(id);
    if (!existing) throw new HttpError(404, 'Institution not found.');
    const reason = cleanText(req.body?.reason, 240, 'Reason', { required: true });
    if (reason.length < 3) throw new HttpError(400, 'Give a short reason for the suspension.');
    const now = nowIso();
    await run(`UPDATE institutions SET suspended_at = ?, suspension_reason = ? WHERE id = ?`, [now, reason, id]);
    await run(`DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE institution_id = ?)`, [id]);
    const users = await institutionUsers(id);
    for (const user of users) {
      await alertUserExt(user.id, {
        type: 'info', title: 'Your institution is suspended', body: `Vouch suspended ${existing.name}. Reason: ${reason}. Contact Vouch support to appeal.`,
        link: '/lender/verification', email: true, sms: true, dedupeKey: `institution-suspended:${id}:${now}`,
      }).catch(() => {});
    }
    await logAdminAction(req.user, 'institution.suspended', 'institution', id, `Suspended ${existing.name}.`, { reason, affectedUsers: users.length });
    res.json({ ok: true });
  }));

  app.post('/api/admin/institutions/:id/reactivate', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const existing = await getInstitution(id);
    if (!existing) throw new HttpError(404, 'Institution not found.');
    await run(`UPDATE institutions SET suspended_at = NULL, suspension_reason = NULL WHERE id = ?`, [id]);
    const users = await institutionUsers(id);
    for (const user of users) {
      await alertUserExt(user.id, {
        type: 'info', title: 'Your institution is active again', body: `Vouch reactivated ${existing.name}. Sign in to continue.`,
        link: '/lender', email: true, dedupeKey: `institution-reactivated:${id}:${nowIso()}`,
      }).catch(() => {});
    }
    await logAdminAction(req.user, 'institution.reactivated', 'institution', id, `Reactivated ${existing.name}.`, {});
    res.json({ ok: true });
  }));

  app.patch('/api/admin/institutions/:id/contacts/:contactId', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const contactId = Number(req.params.contactId);
    if (typeof req.body?.approved !== 'boolean') throw new HttpError(400, 'Choose whether the contact is approved.');
    const contact = await one(`SELECT * FROM institution_contacts WHERE id = ? AND institution_id = ?`, [contactId, id]);
    if (!contact) throw new HttpError(404, 'Contact person not found.');
    const now = nowIso();
    await run(
      `UPDATE institution_contacts SET approved = ?, approved_at = ?, approved_by = ?, updated_at = ? WHERE id = ?`,
      [req.body.approved, req.body.approved ? now : null, req.body.approved ? req.user.id : null, now, contactId]
    );
    if (contact.user_id) {
      await alertUserExt(contact.user_id, {
        type: 'info', title: req.body.approved ? 'You are an approved contact person' : 'Contact approval removed',
        body: req.body.approved ? `${contact.name} is now listed as an approved contact person for this institution.` : `${contact.name} is no longer an approved contact person.`,
        link: '/lender/verification', email: true, dedupeKey: `contact-approval:${contactId}:${now}`,
      }).catch(() => {});
    }
    await logAdminAction(req.user, req.body.approved ? 'institution.contact_approved' : 'institution.contact_unapproved', 'institution_contact', contactId, `${req.body.approved ? 'Approved' : 'Unapproved'} contact ${contact.name}.`, { institutionId: id });
    res.json({ ok: true });
  }));

  app.post('/api/admin/users/:id/verify-email', auth, requireRole('admin'), asyncRoute(async (req, res) => {
    const id = Number(req.params.id);
    const target = await one(`SELECT id, name, email FROM users WHERE id = ?`, [id]);
    if (!target) throw new HttpError(404, 'User not found.');
    const now = nowIso();
    await run(`UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?) WHERE id = ?`, [now, id]);
    await run(`UPDATE auth_tokens SET used_at = ? WHERE user_id = ? AND purpose = 'email_verify' AND used_at IS NULL`, [now, id]);
    await logAdminAction(req.user, 'user.email_verified', 'user', id, `Manually verified email for ${target.name} (${target.email}).`, {});
    res.json({ ok: true });
  }));
}

function cryptoRandom() {
  return crypto.randomUUID();
}
