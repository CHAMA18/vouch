import path from 'node:path';
import crypto from 'node:crypto';
import { one, all, run, insert, withTx, notify, addEvent } from '../db.js';
import { HttpError } from '../errors.js';
import { ALLOWED_MIME, encryptBuffer, decryptBuffer, scanBuffer } from '../vault.js';
import { sha256Hex, clientIp, userAgent } from '../security.js';
import {
  logClosingAudit, generateClosingPayload, maybeCompleteClosing,
} from '../services/deals.js';
import { alertUserExt } from '../services/core.js';
import { can } from '../rbac.js';

const nowIso = () => new Date().toISOString();

function safeFilename(name) {
  return path.basename(String(name || 'funding-proof')).replace(/[\u0000-\u001f]/g, '').replace(/["\\]/g, '_').slice(0, 160) || 'funding-proof';
}

export function registerDealsRoutes(app, deps) {
  const { asyncRoute, auth, requireRole, requirePermission, requireInstitution, getInstitution, requireConsent, validateOfferBody, offerBase, serializeOffer, upload, cleanText } = deps;

  async function closingContext(requestId, user) {
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (!reqRow.accepted_offer_id) throw new HttpError(404, 'This request has no accepted offer yet.');
    const closing = await one(`SELECT * FROM deal_closings WHERE request_id = ?`, [requestId]);
    if (!closing) throw new HttpError(404, 'Closing record not found.');
    const isBorrower = user.role === 'borrower' && reqRow.borrower_id === user.id;
    const isLenderWinner = user.role === 'lender' && Boolean(user.institutionId) && user.institutionId === closing.lender_id;
    const isAdmin = user.role === 'admin';
    if (!isBorrower && !isLenderWinner && !isAdmin) throw new HttpError(403, 'You do not have access to this closing record.');
    return { reqRow, closing, isBorrower, isLenderWinner, isAdmin };
  }

  async function closingResponse(requestId, user) {
    const ctx = await closingContext(requestId, user);
    const payload = await generateClosingPayload(ctx.closing.id);
    return {
      closing: payload,
      viewer: {
        role: ctx.isAdmin ? 'admin' : ctx.isBorrower ? 'borrower' : 'lender',
        canSignBorrower: ctx.isBorrower && can(user.role, 'closing.sign') && !ctx.closing.borrower_signed_at && !ctx.closing.completed_at && Boolean(payload.identity?.verified),
        canSignLender: ctx.isLenderWinner && can(user.role, 'closing.sign') && !ctx.closing.lender_signed_at && !ctx.closing.completed_at,
        canUploadFunding: ctx.isLenderWinner && can(user.role, 'closing.fund') && !ctx.closing.funding_proof_document_id && !ctx.closing.completed_at,
        canAcknowledgeSchedule: ctx.isBorrower && !ctx.closing.schedule_acknowledged_at && !ctx.closing.completed_at,
        canAddClosingDocuments: (ctx.isBorrower || ctx.isLenderWinner) && !ctx.closing.completed_at,
        canConfirmFunds: ctx.isBorrower && !ctx.closing.funds_received_confirmed_at,
      },
    };
  }

  // -------------------------------------------------------------------------
  // Closing checklist routes
  // -------------------------------------------------------------------------

  app.get('/api/requests/:id/closing', auth, asyncRoute(async (req, res) => {
    res.json(await closingResponse(Number(req.params.id), req.user));
  }));

  app.post('/api/requests/:id/closing/sign', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const ctx = await closingContext(requestId, req.user);
    if (ctx.isAdmin) throw new HttpError(403, 'Only the borrower and the winning lender can sign.');
    if ((ctx.isBorrower || ctx.isLenderWinner) && !can(req.user.role, 'closing.sign')) {
      throw new HttpError(403, 'Your role does not include permission to sign closing records.');
    }
    const signerRole = ctx.isBorrower ? 'borrower' : 'lender';
    const allowed = signerRole === 'borrower' ? !ctx.closing.borrower_signed_at : !ctx.closing.lender_signed_at;
    if (!allowed) return res.json({ ok: true, alreadySigned: true, ...(await closingResponse(requestId, req.user)) });
    if (signerRole === 'borrower') {
      const identity = await one(`SELECT status FROM borrower_identity_checks WHERE user_id = ?`, [req.user.id]);
      if (identity?.status !== 'verified') {
        throw new HttpError(403, 'Verify your identity before you sign the closing record. Add your ID details in the closing checklist and wait for Vouch to approve them.');
      }
    }
    if (req.body?.consent !== true) throw new HttpError(400, 'Tick the box to sign the closing record electronically.');
    const signatureName = cleanText(req.body?.signatureName, 80, 'Signature name', { required: true }) || req.user.name;
    if (signatureName.length < 2) throw new HttpError(400, 'Type your full name as your electronic signature.');
    const signatureText = cleanText(req.body?.signatureText, 120, 'Signature text') || signatureName;

    const signResult = await withTx(async () => {
      const closing = await one(`SELECT * FROM deal_closings WHERE id = ? FOR UPDATE`, [ctx.closing.id]);
      const column = signerRole === 'borrower' ? 'borrower_signed_at' : 'lender_signed_at';
      if (closing[column]) return { alreadySigned: true, otherPartyId: signerRole === 'borrower' ? closing.lender_user_id : closing.borrower_id };
      const offer = await one(`SELECT * FROM offers WHERE id = ?`, [closing.offer_id]);
      const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [closing.request_id]);
      const existing = await one(`SELECT id FROM closing_signatures WHERE closing_id = ? AND signer_role = ?`, [closing.id, signerRole]);
      const now = nowIso();
      if (!existing) {
        const canonical = JSON.stringify({
          closingId: closing.id, requestId: closing.request_id, offerId: closing.offer_id,
          amountCents: offer.amount_cents, rateBps: offer.rate_bps, termMonths: offer.term_months, feeBps: offer.fee_bps,
          monthlyPaymentCents: offer.monthly_payment_cents, aprBps: offer.apr_bps, totalCostCents: offer.total_cost_cents,
          currencyCode: offer.currency_code || 'ZMW', signerRole, signerName: signatureName, signerEmail: req.user.email, signedAt: now,
        });
        await run(
          `INSERT INTO closing_signatures (closing_id, signer_user_id, signer_role, signer_name, signer_email, signature_text, signature_hash, ip, user_agent, document_version, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'v1', ?)`,
          [closing.id, req.user.id, signerRole, signatureName, req.user.email, signatureText, sha256Hex(canonical), clientIp(req), userAgent(req), now]
        );
      }
      await run(`UPDATE deal_closings SET ${column} = ?, updated_at = ? WHERE id = ?`, [now, now, closing.id]);
      await logClosingAudit(closing.id, closing.request_id, { id: req.user.id, role: signerRole, name: signatureName }, 'signature', `${signatureName} signed the closing record as ${signerRole}.`, { signerRole, signerEmail: req.user.email, signatureHash: sha256Hex(`${closing.id}:${signerRole}:${signatureName}:${now}`) });
      await addEvent(closing.request_id, req.user.role, signatureName, 'closing_signed', `${signatureName} signed the closing record as ${signerRole}.`, now);
      const otherPartyId = signerRole === 'borrower' ? closing.lender_user_id : closing.borrower_id;
      await notify(otherPartyId, {
        type: 'closing', title: signerRole === 'borrower' ? 'Borrower signed the closing record' : 'Lender signed the closing record',
        body: `${reqRow.ref}: the ${signerRole} signature is recorded. ${signerRole === 'borrower' ? 'The lender still needs to sign and upload proof of funding.' : 'Upload proof of funding, then the borrower acknowledges the repayment schedule.'}`,
        link: signerRole === 'borrower' ? `/lender/requests/${closing.request_id}` : `/app/requests/${closing.request_id}`, at: now,
      });
      return { alreadySigned: false, otherPartyId, requestId: closing.request_id };
    });

    try {
      if (!signResult.alreadySigned && signResult.otherPartyId) {
        await alertUserExt(signResult.otherPartyId, {
          type: 'closing',
          title: signerRole === 'borrower' ? 'Borrower signed the closing record' : 'Lender signed the closing record',
          body: `Request closing step done: ${signerRole} signature recorded. Open the closing checklist to see the next step.`,
          link: signerRole === 'borrower' ? `/lender/requests/${requestId}` : `/app/requests/${requestId}`,
          email: true, sms: signerRole === 'lender', dedupeKey: `closing-sign:${ctx.closing.id}:${signerRole}`,
        }).catch(() => {});
      }
    } catch { /* alerts must not block signing */ }
    await maybeCompleteClosing(ctx.closing.id);
    res.json({ ok: true, ...(await closingResponse(requestId, req.user)) });
  }));

  app.post('/api/requests/:id/closing/funding-proof', auth, requireRole('lender'), requirePermission('closing.fund'), upload.single('file'), asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const ctx = await closingContext(requestId, req.user);
    if (!ctx.isLenderWinner) throw new HttpError(403, 'Only the winning lender can upload proof of funding.');
    if (ctx.closing.funding_proof_document_id) throw new HttpError(409, 'Proof of funding is already recorded for this closing.');
    if (ctx.closing.completed_at) throw new HttpError(409, 'This closing is already complete.');
    if (!req.file) throw new HttpError(400, 'Choose a proof of funding file to upload.');
    const scan = await scanBuffer(req.file.buffer, req.file.mimetype);
    if (!scan.clean) throw new HttpError(422, `This file was blocked by the malware scan: ${scan.details?.reason || 'malicious content was found'}.`);
    const encrypted = encryptBuffer(req.file.buffer);
    const originalName = safeFilename(req.file.originalname);
    const title = cleanText(req.body?.title, 100, 'Document title') || 'Proof of funding';
    const storedName = `${crypto.randomUUID()}${ALLOWED_MIME[req.file.mimetype]}`;

    const outcome = await withTx(async () => {
      const closing = await one(`SELECT * FROM deal_closings WHERE id = ? FOR UPDATE`, [ctx.closing.id]);
      if (closing.funding_proof_document_id) throw new HttpError(409, 'Proof of funding is already recorded for this closing.');
      const now = nowIso();
      const docId = await insert(
        `INSERT INTO closing_documents (closing_id, uploaded_by, kind, title, original_name, mime_type, size_bytes, file_data, encryption_version, encryption_iv, encryption_tag, scan_status, created_at)
         VALUES (?, ?, 'funding_proof', ?, ?, ?, ?, ?, 1, ?, ?, 'clean', ?)`,
        [closing.id, req.user.id, title, originalName, req.file.mimetype, req.file.size, encrypted.ciphertext, encrypted.iv, encrypted.tag, now]
      );
      await run(`UPDATE deal_closings SET funding_proof_document_id = ?, funding_confirmed_at = ?, updated_at = ? WHERE id = ?`, [docId, now, now, closing.id]);
      await logClosingAudit(closing.id, closing.request_id, { id: req.user.id, role: 'lender', name: req.user.name }, 'funding_proof', `Proof of funding uploaded: ${originalName}.`, { documentId: docId, fileName: originalName, scanEngine: scan.engine, storedName });
      await addEvent(closing.request_id, 'lender', req.user.name, 'funding_proof', 'The winning lender uploaded proof of funding.', now);
      await notify(closing.borrower_id, {
        type: 'closing', title: 'Funding proof uploaded', body: 'Your lender uploaded proof of funding. Check it, then acknowledge the repayment schedule to complete closing.',
        link: `/app/requests/${closing.request_id}`, at: now,
      });
      return { closing, now };
    });

    try {
      await alertUserExt(outcome.closing.borrower_id, {
        type: 'closing', title: 'Funding proof uploaded',
        body: 'Your lender uploaded proof of funding. Open closing to check it and acknowledge your repayment schedule.',
        link: `/app/requests/${requestId}`, email: true, sms: true, dedupeKey: `closing-funding:${ctx.closing.id}`,
      });
    } catch { /* alerts must not block upload */ }
    await maybeCompleteClosing(ctx.closing.id);
    res.status(201).json({ ok: true, ...(await closingResponse(requestId, req.user)) });
  }));

  app.get('/api/requests/:id/closing/funding-proof', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const ctx = await closingContext(requestId, req.user);
    if (!ctx.closing.funding_proof_document_id) throw new HttpError(404, 'No proof of funding has been uploaded yet.');
    const doc = await one(`SELECT * FROM closing_documents WHERE id = ?`, [ctx.closing.funding_proof_document_id]);
    if (!doc || !doc.file_data) throw new HttpError(404, 'The funding proof file is missing.');
    const plain = decryptBuffer(doc.file_data, doc.encryption_iv, doc.encryption_tag, doc.encryption_version || 0);
    await logClosingAudit(ctx.closing.id, requestId, { id: req.user.id, role: req.user.role, name: req.user.name }, 'funding_proof_viewed', `${req.user.name} viewed the funding proof.`, { documentId: doc.id }).catch(() => {});
    if (req.user.role === 'admin') await deps.logAdminAction(req.user, 'closing.funding_proof_viewed', 'closing', ctx.closing.id, `Viewed funding proof for request ${ctx.reqRow.ref}.`, { documentId: doc.id }).catch(() => {});
    res.setHeader('Content-Type', doc.mime_type);
    res.setHeader('Content-Disposition', `inline; filename="${safeFilename(doc.original_name)}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(plain);
  }));

  app.post('/api/requests/:id/closing/schedule-ack', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const ctx = await closingContext(requestId, req.user);
    if (!ctx.isBorrower) throw new HttpError(403, 'Only the borrower can acknowledge the repayment schedule.');
    if (ctx.closing.schedule_acknowledged_at) return res.json({ ok: true, alreadyAcknowledged: true, ...(await closingResponse(requestId, req.user)) });
    if (req.body?.accepted !== true) throw new HttpError(400, 'Confirm that you have read and accept the repayment schedule.');
    if (ctx.closing.completed_at) throw new HttpError(409, 'This closing is already complete.');
    const outcome = await withTx(async () => {
      const closing = await one(`SELECT * FROM deal_closings WHERE id = ? FOR UPDATE`, [ctx.closing.id]);
      if (closing.schedule_acknowledged_at) return { already: true, closing };
      const now = nowIso();
      await run(`UPDATE deal_closings SET schedule_acknowledged_at = ?, updated_at = ? WHERE id = ?`, [now, now, closing.id]);
      await logClosingAudit(closing.id, closing.request_id, { id: req.user.id, role: 'borrower', name: req.user.name }, 'schedule_acknowledged', `${req.user.name} acknowledged the repayment schedule.`, {});
      await addEvent(closing.request_id, 'borrower', req.user.name, 'schedule_acknowledged', 'The borrower acknowledged the repayment schedule.', now);
      await notify(closing.lender_user_id, {
        type: 'closing', title: 'Borrower acknowledged the repayment schedule',
        body: ctx.closing.funding_proof_document_id ? 'All closing steps are now complete.' : 'The borrower still needs the lender signature and funding proof to complete closing.',
        link: `/lender/requests/${closing.request_id}`, at: now,
      });
      return { already: false, closing };
    });
    if (!outcome.already) {
      try {
        await alertUserExt(outcome.closing.lender_user_id, {
          type: 'closing', title: 'Borrower acknowledged the repayment schedule',
          body: 'Open the closing checklist to see whether any step remains.',
          link: `/lender/requests/${requestId}`, email: true, sms: false, dedupeKey: `closing-ack:${ctx.closing.id}`,
        });
      } catch { /* alerts must not block acknowledgement */ }
    }
    await maybeCompleteClosing(ctx.closing.id);
    res.json({ ok: true, ...(await closingResponse(requestId, req.user)) });
  }));

  // -------------------------------------------------------------------------
  // Structured negotiation
  // -------------------------------------------------------------------------

  function negotiationPayload(row) {
    return {
      id: row.id, offerId: row.offer_id, requestId: row.request_id, lenderId: row.lender_id,
      lender: { id: row.lender_id, name: row.lender_name || 'Lender', accent: row.lender_accent || '#163C2E', initials: row.lender_initials || '' },
      proposed: {
        amountCents: row.proposed_amount_cents, rateBps: row.proposed_rate_bps,
        termMonths: row.proposed_term_months, feeBps: row.proposed_fee_bps,
      },
      currentOffer: {
        status: row.offer_status, amountCents: row.offer_amount_cents, rateBps: row.offer_rate_bps,
        termMonths: row.offer_term_months, feeBps: row.offer_fee_bps, aprBps: row.offer_apr_bps,
        monthlyPaymentCents: row.offer_monthly_payment_cents,
      },
      message: row.message, status: row.status, responseMessage: row.response_message || '',
      respondedAt: row.responded_at || null, createdAt: row.created_at, updatedAt: row.updated_at,
    };
  }

  async function negotiationRows(where, params) {
    return all(
      `SELECT n.*, i.name AS lender_name, i.accent AS lender_accent, i.initials AS lender_initials,
         o.status AS offer_status, o.amount_cents AS offer_amount_cents, o.rate_bps AS offer_rate_bps,
         o.term_months AS offer_term_months, o.fee_bps AS offer_fee_bps, o.apr_bps AS offer_apr_bps,
         o.monthly_payment_cents AS offer_monthly_payment_cents
       FROM offer_negotiations n JOIN offers o ON o.id = n.offer_id JOIN institutions i ON i.id = n.lender_id
       WHERE ${where} ORDER BY n.created_at DESC, n.id DESC`,
      params
    );
  }

  app.get('/api/requests/:id/negotiations', auth, asyncRoute(async (req, res) => {
    const requestId = Number(req.params.id);
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [requestId]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (req.user.role === 'borrower') {
      if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You do not have access to this request.');
      const rows = await negotiationRows(`n.request_id = ?`, [requestId]);
      return res.json({ negotiations: rows.map(negotiationPayload) });
    }
    if (req.user.role === 'lender') {
      const lenderId = requireInstitution(req);
      const inst = await getInstitution(lenderId);
      if (!inst?.verified) throw new HttpError(403, 'Your institution is awaiting verification by Vouch.');
      const rows = await negotiationRows(`n.request_id = ? AND n.lender_id = ?`, [requestId, lenderId]);
      return res.json({ negotiations: rows.map(negotiationPayload) });
    }
    if (req.user.role === 'admin') {
      const rows = await negotiationRows(`n.request_id = ?`, [requestId]);
      return res.json({ negotiations: rows.map(negotiationPayload) });
    }
    throw new HttpError(403, 'You do not have access to this request.');
  }));

  app.post('/api/offers/:id/negotiation', auth, requireRole('borrower'), requirePermission('offer.accept'), asyncRoute(async (req, res) => {
    const offerId = Number(req.params.id);
    const offer = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
    if (!offer) throw new HttpError(404, 'Proposal not found.');
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ?`, [offer.request_id]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (reqRow.borrower_id !== req.user.id) throw new HttpError(403, 'You can only negotiate a proposal on your own request.');
    if (reqRow.status !== 'open') throw new HttpError(409, 'This request is no longer open.');
    if (offer.status !== 'active') throw new HttpError(409, 'Only a live proposal can be negotiated.');
    if (new Date(offer.valid_until).getTime() <= Date.now()) throw new HttpError(409, 'That proposal has expired. Ask for fresh terms once it is renewed.');
    const open = await one(`SELECT id FROM offer_negotiations WHERE offer_id = ? AND status = 'open'`, [offer.id]);
    if (open) throw new HttpError(409, 'You already have an open negotiation for this proposal. Wait for the lender’s reply.');
    const values = validateOfferBody({
      amountCents: req.body?.amountCents ?? offer.amount_cents,
      rateBps: req.body?.rateBps ?? offer.rate_bps,
      termMonths: req.body?.termMonths ?? offer.term_months,
      feeBps: req.body?.feeBps ?? offer.fee_bps,
      validHours: 24, note: '',
    }, reqRow.amount_cents);
    if (values.amountCents === offer.amount_cents && values.rateBps === offer.rate_bps
      && values.termMonths === offer.term_months && values.feeBps === offer.fee_bps) {
      throw new HttpError(400, 'Change at least one term before sending a negotiation request.');
    }
    const message = cleanText(req.body?.message, 500, 'Message', { required: true });
    if (message.length < 5) throw new HttpError(400, 'Add a short message for the lender.');
    const inst = await getInstitution(offer.lender_id);
    const now = nowIso();
    const info = await withTx(async () => {
      const id = await insert(
        `INSERT INTO offer_negotiations (offer_id, request_id, borrower_id, lender_id, proposed_amount_cents, proposed_rate_bps, proposed_term_months, proposed_fee_bps, message, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`,
        [offer.id, reqRow.id, req.user.id, offer.lender_id, values.amountCents, values.rateBps, values.termMonths, values.feeBps, message, now, now]
      );
      await addEvent(reqRow.id, 'borrower', req.user.name, 'negotiation_requested', `${req.user.name} asked ${inst?.name || 'the lender'} for different terms.`, now);
      await notify(offer.lender_user_id, {
        type: 'negotiation', title: `${req.user.name} requested different terms`,
        body: `${reqRow.ref}: ${(values.rateBps / 100).toFixed(2)}% rate, ${(values.termMonths)} months, ${(values.feeBps / 100).toFixed(2)}% fee. Open the deal room to accept or decline.`,
        link: `/lender/requests/${reqRow.id}`, at: now,
      });
      return { id, reqRow, inst, values };
    });
    await alertUserExt(offer.lender_user_id, {
      type: 'negotiation', title: `${req.user.name} requested different terms`,
      body: `Request ${info.reqRow.ref}: proposed ${(info.values.rateBps / 100).toFixed(2)}% rate over ${info.values.termMonths} months. Accept or decline in the deal room.`,
      link: `/lender/requests/${info.reqRow.id}`, email: true, sms: true, dedupeKey: `negotiation-request:${info.id}`,
    }).catch(() => {});
    const rows = await negotiationRows(`n.id = ?`, [info.id]);
    res.status(201).json({ negotiation: negotiationPayload(rows[0]) });
  }));

  app.post('/api/offers/:id/negotiation/:negotiationId/response', auth, requireRole('lender'), requirePermission('offer.submit'), asyncRoute(async (req, res) => {
    const lenderId = requireInstitution(req);
    await requireConsent(req.user.id, 'lender_disclosures', 'Accept the current Lender Disclosures before responding to a negotiation.');
    const offerId = Number(req.params.id);
    const negotiationId = Number(req.params.negotiationId);
    const action = String(req.body?.action ?? '');
    if (!['accept', 'decline'].includes(action)) throw new HttpError(400, 'Choose accept or decline.');
    const responseMessage = cleanText(req.body?.responseMessage, 500, 'Response message');

    const info = await withTx(async () => {
      const offer = await one(`SELECT * FROM offers WHERE id = ? FOR UPDATE`, [offerId]);
      if (!offer) throw new HttpError(404, 'Proposal not found.');
      if (offer.lender_id !== lenderId) throw new HttpError(403, 'You can only respond to negotiations on your own institution’s proposal.');
      const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ? FOR UPDATE`, [offer.request_id]);
      if (!reqRow) throw new HttpError(404, 'Request not found.');
      const negotiation = await one(`SELECT * FROM offer_negotiations WHERE id = ? AND offer_id = ?`, [negotiationId, offer.id]);
      if (!negotiation) throw new HttpError(404, 'Negotiation request not found.');
      if (negotiation.status !== 'open') throw new HttpError(409, 'This negotiation request is already closed.');
      if (offer.status !== 'active') throw new HttpError(409, 'This proposal is no longer live.');
      if (reqRow.status !== 'open') throw new HttpError(409, 'This request is no longer open.');
      if (new Date(offer.valid_until).getTime() <= Date.now()) throw new HttpError(409, 'This proposal has expired. Wait for a fresh proposal from the borrower’s side.');
      const now = nowIso();
      const inst = await getInstitution(lenderId);
      if (action === 'decline') {
        await run(
          `UPDATE offer_negotiations SET status = 'declined', response_message = ?, responded_by = ?, responded_at = ?, updated_at = ? WHERE id = ?`,
          [responseMessage, req.user.id, now, now, negotiation.id]
        );
        await addEvent(reqRow.id, 'lender', inst?.name || 'Lender', 'negotiation_declined', `${inst?.name || 'The lender'} declined the requested terms.`, now);
        await notify(reqRow.borrower_id, {
          type: 'negotiation', title: `${inst?.name || 'Your lender'} declined the requested terms`,
          body: responseMessage || 'You can accept the live proposal, ask for other terms, or wait for another lender.',
          link: `/app/requests/${reqRow.id}`, at: now,
        });
        return { negotiationId: negotiation.id, reqRow, inst, status: 'declined', action, responseMessage, offerId: offer.id };
      }
      const values = validateOfferBody({
        amountCents: negotiation.proposed_amount_cents, rateBps: negotiation.proposed_rate_bps,
        termMonths: negotiation.proposed_term_months, feeBps: negotiation.proposed_fee_bps,
        validHours: 24, note: offer.note,
      }, reqRow.amount_cents);
      const o = offerBase(reqRow, lenderId, req.user.id, values);
      await run(
        `UPDATE offers SET amount_cents = ?, rate_bps = ?, term_months = ?, fee_bps = ?, monthly_payment_cents = ?, apr_bps = ?, total_interest_cents = ?, total_cost_cents = ?, valid_until = ?, updated_at = ? WHERE id = ?`,
        [o.amount_cents, o.rate_bps, o.term_months, o.fee_bps, o.monthly_payment_cents, o.apr_bps, o.total_interest_cents, o.total_cost_cents, o.valid_until, o.updated_at, offer.id]
      );
      await run(
        `UPDATE offer_negotiations SET status = 'accepted', response_message = ?, responded_by = ?, responded_at = ?, updated_at = ? WHERE id = ?`,
        [responseMessage, req.user.id, now, now, negotiation.id]
      );
      await addEvent(reqRow.id, 'lender', inst?.name || 'Lender', 'offer_negotiated', `${inst?.name || 'The lender'} accepted the requested terms and updated its proposal.`, now);
      await notify(reqRow.borrower_id, {
        type: 'negotiation', title: `${inst?.name || 'Your lender'} accepted your terms`,
        body: `The proposal now offers ${(o.rate_bps / 100).toFixed(2)}% rate for ${o.term_months} months. Review and accept it if the terms work for you.`,
        link: `/app/requests/${reqRow.id}`, at: now,
      });
      return { negotiationId: negotiation.id, reqRow, inst, status: 'accepted', action, responseMessage, offerId: offer.id, aprBps: o.apr_bps, rateBps: o.rate_bps, termMonths: o.term_months };
    });

    await alertUserExt(info.reqRow.borrower_id, {
      type: 'negotiation',
      title: info.status === 'accepted' ? `${info.inst?.name || 'Your lender'} accepted your terms` : `${info.inst?.name || 'Your lender'} declined the requested terms`,
      body: info.status === 'accepted'
        ? `The updated proposal is now ${(info.rateBps / 100).toFixed(2)}% rate for ${info.termMonths} months. Open the request to compare and accept.`
        : (info.responseMessage || 'You can accept the live proposal, ask for other terms, or wait for another lender.'),
      link: `/app/requests/${info.reqRow.id}`, email: true, sms: true,
      dedupeKey: `negotiation-response:${info.negotiationId}`,
    }).catch(() => {});

    const updatedOffer = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
    const rows = await negotiationRows(`n.id = ?`, [info.negotiationId]);
    res.json({ ok: true, negotiation: negotiationPayload(rows[0]), offer: await serializeOffer(updatedOffer) });
  }));
}
