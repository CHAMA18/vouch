import { one, all, run, insert, withTx, notify, addEvent } from '../db.js';
import { HttpError } from '../errors.js';
import { buildRepaymentSchedule } from '../finance.js';
import { queueUserAlert, processOutbox, queueAlert, claimDedupe, appBaseUrl } from '../alerts.js';
import { formatMoneyExt } from './core.js';

const nowIso = () => new Date().toISOString();
const MINUTE = 60000;

// ---------------------------------------------------------------------------
// Accepted-to-funded closing: atomic acceptance, signatures, funding proof,
// repayment schedule, and an append-only audit log.
// ---------------------------------------------------------------------------

export async function logClosingAudit(closingId, requestId, actor, action, summary, metadata = {}) {
  await run(
    `INSERT INTO closing_audit_log (closing_id, request_id, actor_user_id, actor_role, actor_name, action, summary, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?)`,
    [closingId, requestId, actor?.id ?? null, actor?.role || 'system', actor?.name || 'Vouch', action, summary, JSON.stringify(metadata || {}), nowIso()]
  );
}

export async function performAcceptance(user, offerId, idempotencyKey = '') {
  const result = await withTx(async () => {
    const peek = await one(`SELECT * FROM offers WHERE id = ?`, [offerId]);
    if (!peek) throw new HttpError(404, 'Proposal not found.');
    const reqRow = await one(`SELECT * FROM loan_requests WHERE id = ? FOR UPDATE`, [peek.request_id]);
    if (!reqRow) throw new HttpError(404, 'Request not found.');
    if (reqRow.borrower_id !== user.id) throw new HttpError(403, 'You can only accept a proposal on your own request.');
    const offer = await one(`SELECT * FROM offers WHERE id = ? FOR UPDATE`, [offerId]);
    if (!offer) throw new HttpError(404, 'Proposal not found.');

    if (reqRow.status === 'funded' && reqRow.accepted_offer_id === offer.id) {
      const existing = await one(`SELECT id FROM deal_closings WHERE request_id = ?`, [reqRow.id]);
      return { ok: true, requestId: reqRow.id, offerId: offer.id, closingId: existing?.id || null, idempotent: true, alreadyFunded: true, reqRow, offer, others: [], winner: null };
    }
    if (reqRow.status !== 'open') throw new HttpError(409, 'This request is no longer open. No offer can be accepted.');
    if (offer.status !== 'active') throw new HttpError(409, 'That proposal is no longer live. Choose another live offer.');
    if (new Date(offer.valid_until).getTime() <= Date.now()) throw new HttpError(409, 'That proposal has expired. Ask the lender for fresh terms.');

    const now = nowIso();
    const others = await all(`SELECT * FROM offers WHERE request_id = ? AND id <> ? AND status = 'active'`, [reqRow.id, offer.id]);
    const updated = await run(
      `UPDATE loan_requests SET status = 'funded', accepted_offer_id = ?, accepted_at = ?, accept_idempotency_key = ?, closing_status = 'in_progress', updated_at = ?
       WHERE id = ? AND status = 'open'`,
      [offer.id, now, idempotencyKey || reqRow.accept_idempotency_key || null, now, reqRow.id]
    );
    if (!updated.rowCount) throw new HttpError(409, 'This request was just closed by another action. Refresh to see the live state.');
    await run(`UPDATE offers SET status = 'accepted', updated_at = ? WHERE id = ?`, [now, offer.id]);
    await run(`UPDATE offers SET status = 'declined', updated_at = ? WHERE request_id = ? AND id <> ? AND status = 'active'`, [now, reqRow.id, offer.id]);
    await run(`UPDATE offers SET status = 'expired', updated_at = ? WHERE request_id = ? AND status = 'active' AND valid_until <= ?`, [now, reqRow.id, now]);

    const winner = await one(`SELECT * FROM institutions WHERE id = ?`, [offer.lender_id]);
    const currency = offer.currency_code || reqRow.currency_code || 'ZMW';
    const amountText = formatMoneyExt(offer.amount_cents, currency);
    await addEvent(reqRow.id, 'borrower', user.name, 'accepted', `${user.name} accepted ${winner?.name || 'the lender'}’s proposal. The request is funded and closing has started.`, now);

    const closingId = await insert(
      `INSERT INTO deal_closings (request_id, offer_id, borrower_id, lender_id, lender_user_id, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'in_progress', ?, ?)`,
      [reqRow.id, offer.id, reqRow.borrower_id, offer.lender_id, offer.lender_user_id, now, now]
    );
    const schedule = buildRepaymentSchedule({
      amountCents: offer.amount_cents, rateBps: offer.rate_bps, termMonths: offer.term_months,
      feeBps: offer.fee_bps, monthlyPaymentCents: offer.monthly_payment_cents,
    }, new Date(now));
    const scheduleId = await insert(
      `INSERT INTO repayment_schedules (closing_id, request_id, offer_id, currency_code, principal_cents, fee_cents, total_interest_cents, monthly_payment_cents, term_months, first_due_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [closingId, reqRow.id, offer.id, currency, schedule.principalCents, schedule.feeCents, schedule.totalInterestCents, schedule.monthlyPaymentCents, schedule.termMonths, schedule.firstDueDate || now.slice(0, 10), now]
    );
    for (const item of schedule.installments) {
      await run(
        `INSERT INTO repayment_installments (schedule_id, number, due_date, payment_cents, principal_cents, interest_cents, balance_cents) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [scheduleId, item.number, item.dueDate, item.paymentCents, item.principalCents, item.interestCents, item.balanceCents]
      );
    }
    await logClosingAudit(closingId, reqRow.id, { id: user.id, role: 'borrower', name: user.name }, 'accepted', `${user.name} accepted ${winner?.name || 'the lender'}’s proposal.`, { offerId: offer.id, aprBps: offer.apr_bps, amountCents: offer.amount_cents, currency });
    await logClosingAudit(closingId, reqRow.id, null, 'closing_opened', 'Closing checklist created with the repayment schedule.', { scheduleId, installments: schedule.installments.length });
    if (idempotencyKey) await logClosingAudit(closingId, reqRow.id, null, 'idempotency_recorded', 'Acceptance recorded with an idempotency key for safe retries.', { idempotencyKey });

    await notify(offer.lender_user_id, {
      type: 'won', title: 'You won the deal',
      body: `${reqRow.ref} was accepted at ${(offer.apr_bps / 100).toFixed(2)}% APR for ${amountText}. Sign the closing record and upload proof of funding.`,
      link: `/lender/requests/${reqRow.id}`, at: now,
    });
    await notify(reqRow.borrower_id, {
      type: 'accepted', title: 'Your loan offer was accepted',
      body: `You accepted ${winner?.name || 'the lender'}’s proposal for ${amountText}. Sign the closing record, wait for funding proof, then acknowledge the repayment schedule.`,
      link: `/app/requests/${reqRow.id}`, at: now,
    });
    for (const other of others) {
      await notify(other.lender_user_id, {
        type: 'lost', title: 'Request funded with another lender',
        body: `${reqRow.ref} is now closed. The borrower accepted a different proposal.`,
        link: `/lender/requests/${reqRow.id}`, at: now,
      });
    }
    return { ok: true, requestId: reqRow.id, offerId: offer.id, closingId, idempotent: false, alreadyFunded: false, reqRow, offer, others, winner };
  });

  if (!result.alreadyFunded) {
    try {
      const currency = result.offer.currency_code || 'ZMW';
      const amountText = formatMoneyExt(result.offer.amount_cents, currency);
      const lenderLink = `/lender/requests/${result.reqRow.id}`;
      const borrowerLink = `/app/requests/${result.reqRow.id}`;
      await queueUserAlert(result.offer.lender_user_id, {
        email: true, sms: true, subject: 'You won the deal on Vouch',
        body: `${result.reqRow.ref} was accepted at ${(result.offer.apr_bps / 100).toFixed(2)}% APR for ${amountText}.\n\nOpen closing: ${appBaseUrl()}${lenderLink}\n\nSign the closing record, upload funding proof, and track the repayment schedule.`,
        smsBody: `Vouch: You won ${result.reqRow.ref} at ${(result.offer.apr_bps / 100).toFixed(2)}% APR for ${amountText}. Sign and upload funding proof: ${appBaseUrl()}${lenderLink}`,
        kind: 'won', dedupeKey: `accept-won:${result.offer.id}`,
      });
      await queueUserAlert(result.reqRow.borrower_id, {
        email: true, sms: true, subject: 'Your loan offer was accepted',
        body: `You accepted ${result.winner?.name || 'the lender'}’s proposal for ${amountText}.\n\nOpen closing: ${appBaseUrl()}${borrowerLink}\n\nNext steps: sign the closing record, wait for funding proof, then acknowledge the repayment schedule.`,
        smsBody: `Vouch: Offer accepted for ${amountText}. Finish closing: ${appBaseUrl()}${borrowerLink}`,
        kind: 'accepted', dedupeKey: `accept-borrower:${result.offer.id}`,
      });
      for (const other of result.others) {
        await queueUserAlert(other.lender_user_id, {
          email: true, sms: false, subject: 'Request funded with another lender',
          body: `${result.reqRow.ref} is now closed. The borrower accepted a different proposal.`,
          kind: 'lost', dedupeKey: `accept-lost:${other.id}`,
        });
      }
      await processOutbox(12);
    } catch (error) {
      console.error('Acceptance alerts failed:', error?.message || error);
    }
  }
  return { ok: result.ok, requestId: result.requestId, offerId: result.offerId, closingId: result.closingId, idempotent: result.idempotent, alreadyFunded: result.alreadyFunded };
}

export async function generateClosingPayload(closingId) {
  const c = await one(
    `SELECT dc.*, lr.ref AS req_ref, lr.title AS req_title, lr.amount_cents AS req_amount_cents, lr.term_months AS req_term_months,
       lr.currency_code AS req_currency, lr.published_at AS req_published_at, lr.expires_at AS req_expires_at,
       o.amount_cents, o.rate_bps, o.term_months, o.fee_bps, o.monthly_payment_cents, o.apr_bps, o.total_interest_cents,
       o.total_cost_cents, o.currency_code, o.valid_until, i.name AS lender_name, i.type AS lender_type, i.accent AS lender_accent,
       i.initials AS lender_initials, i.verified AS lender_verified, bu.name AS borrower_name, bu.email AS borrower_email,
       lu.name AS lender_user_name, lu.email AS lender_user_email
     FROM deal_closings dc
     JOIN loan_requests lr ON lr.id = dc.request_id
     JOIN offers o ON o.id = dc.offer_id
     JOIN institutions i ON i.id = dc.lender_id
     JOIN users bu ON bu.id = dc.borrower_id
     LEFT JOIN users lu ON lu.id = dc.lender_user_id
     WHERE dc.id = ?`,
    [closingId]
  );
  if (!c) return null;
  const scheduleRow = await one(`SELECT * FROM repayment_schedules WHERE closing_id = ?`, [closingId]);
  const installments = scheduleRow
    ? await all(`SELECT * FROM repayment_installments WHERE schedule_id = ? ORDER BY number ASC`, [scheduleRow.id])
    : [];
  const signatures = await all(`SELECT * FROM closing_signatures WHERE closing_id = ? ORDER BY created_at ASC`, [closingId]);
  const fundingDoc = c.funding_proof_document_id
    ? await one(`SELECT id, title, original_name, mime_type, size_bytes, scan_status, created_at FROM closing_documents WHERE id = ?`, [c.funding_proof_document_id])
    : null;
  const allClosingDocs = await all(`SELECT id, kind, title, original_name, mime_type, size_bytes, uploaded_by, created_at FROM closing_documents WHERE closing_id = ? ORDER BY created_at DESC, id DESC`, [closingId]);
  const extraDocs = allClosingDocs.filter((doc) => Number(doc.id) !== Number(c.funding_proof_document_id || 0));
  const audit = await all(`SELECT * FROM closing_audit_log WHERE closing_id = ? ORDER BY created_at ASC, id ASC`, [closingId]);
  const payout = await one(
    `SELECT id, type, provider, account_name, account_number_last4, account_number_mask, currency_code FROM payout_destinations
     WHERE user_id = ? AND deleted_at IS NULL AND is_default = TRUE ORDER BY id DESC LIMIT 1`,
    [c.borrower_id]
  );
  const identityRow = await one(`SELECT status, review_note, submitted_at, reviewed_at FROM borrower_identity_checks WHERE user_id = ?`, [c.borrower_id]);
  const identity = {
    status: identityRow?.status || 'none',
    verified: identityRow?.status === 'verified',
    note: identityRow?.review_note || '',
    submittedAt: identityRow?.submitted_at || null,
    reviewedAt: identityRow?.reviewed_at || null,
  };
  const borrowerSigned = Boolean(c.borrower_signed_at);
  const lenderSigned = Boolean(c.lender_signed_at);
  const fundingUploaded = Boolean(c.funding_proof_document_id);
  const scheduleAcknowledged = Boolean(c.schedule_acknowledged_at);
  const completed = Boolean(c.completed_at);
  const checklist = [
    { key: 'borrower_signature', label: 'Borrower signs the closing record', done: borrowerSigned, detail: borrowerSigned ? `Signed ${c.borrower_signed_at}` : 'Waiting for the borrower signature.' },
    { key: 'lender_signature', label: 'Lender signs the closing record', done: lenderSigned, detail: lenderSigned ? `Signed ${c.lender_signed_at}` : 'Waiting for the lender signature.' },
    { key: 'funding_proof', label: 'Lender uploads proof of funding', done: fundingUploaded, detail: fundingUploaded ? `Uploaded ${c.funding_confirmed_at}` : 'Waiting for the lender to upload proof of funding.' },
    { key: 'schedule_acknowledgement', label: 'Borrower acknowledges the repayment schedule', done: scheduleAcknowledged, detail: scheduleAcknowledged ? `Acknowledged ${c.schedule_acknowledged_at}` : 'Waiting for the borrower to confirm the schedule.' },
  ];
  const nextStep = completed ? 'complete'
    : !borrowerSigned ? 'borrower_signature'
    : !lenderSigned ? 'lender_signature'
    : !fundingUploaded ? 'funding_proof'
    : !scheduleAcknowledged ? 'schedule_acknowledgement'
    : 'complete';
  return {
    id: c.id,
    requestId: c.request_id,
    offerId: c.offer_id,
    status: completed ? 'completed' : 'in_progress',
    completed,
    completedAt: c.completed_at || null,
    createdAt: c.created_at,
    updatedAt: c.updated_at,
    nextStep,
    identity,
    progress: { done: checklist.filter((item) => item.done).length, total: checklist.length },
    checklist,
    request: { id: c.request_id, ref: c.req_ref, title: c.req_title, currencyCode: c.req_currency || 'ZMW' },
    terms: {
      amountCents: c.amount_cents, rateBps: c.rate_bps, termMonths: c.term_months, feeBps: c.fee_bps,
      monthlyPaymentCents: c.monthly_payment_cents, aprBps: c.apr_bps, totalInterestCents: c.total_interest_cents,
      totalCostCents: c.total_cost_cents, currencyCode: c.currency_code || c.req_currency || 'ZMW', validUntil: c.valid_until,
    },
    parties: {
      borrower: { id: c.borrower_id, name: c.borrower_name, email: c.borrower_email },
      lender: { institutionId: c.lender_id, name: c.lender_name, type: c.lender_type, accent: c.lender_accent, initials: c.lender_initials, verified: Boolean(c.lender_verified), userId: c.lender_user_id || null, userName: c.lender_user_name || '', userEmail: c.lender_user_email || '' },
      payoutMethod: payout || null,
    },
    signatures: signatures.map((sig) => ({
      id: sig.id, signerRole: sig.signer_role, signerName: sig.signer_name, signerEmail: sig.signer_email,
      signatureHash: sig.signature_hash, documentVersion: sig.document_version, createdAt: sig.created_at,
    })),
    fundingProof: fundingDoc,
    fundingConfirmedAt: c.funding_confirmed_at || null,
    documents: extraDocs.map((doc) => ({
      id: doc.id, kind: doc.kind, title: doc.title, originalName: doc.original_name, mimeType: doc.mime_type,
      sizeBytes: doc.size_bytes, uploadedBy: Number(doc.uploaded_by) === Number(c.borrower_id) ? 'borrower' : 'lender', createdAt: doc.created_at,
    })),
    fundsReceived: { confirmedAt: c.funds_received_confirmed_at || null, note: c.funds_received_note || '' },
    schedule: scheduleRow ? {
      id: scheduleRow.id, currencyCode: scheduleRow.currency_code, principalCents: scheduleRow.principal_cents,
      feeCents: scheduleRow.fee_cents, totalInterestCents: scheduleRow.total_interest_cents,
      monthlyPaymentCents: scheduleRow.monthly_payment_cents, termMonths: scheduleRow.term_months,
      firstDueDate: scheduleRow.first_due_date,
      acknowledgedAt: c.schedule_acknowledged_at || null,
      installments: installments.map((row) => ({
        number: row.number, dueDate: row.due_date, paymentCents: row.payment_cents,
        principalCents: row.principal_cents, interestCents: row.interest_cents, balanceCents: row.balance_cents,
      })),
    } : null,
    audit: audit.map((row) => ({
      id: row.id, actorRole: row.actor_role, actorName: row.actor_name, action: row.action,
      summary: row.summary, metadata: row.metadata, createdAt: row.created_at,
    })),
  };
}

export async function maybeCompleteClosing(closingId) {
  const outcome = await withTx(async () => {
    const c = await one(`SELECT * FROM deal_closings WHERE id = ? FOR UPDATE`, [closingId]);
    if (!c || c.completed_at) return { newlyCompleted: false };
    if (!c.borrower_signed_at || !c.lender_signed_at || !c.funding_proof_document_id || !c.schedule_acknowledged_at) return { newlyCompleted: false };
    const now = nowIso();
    await run(`UPDATE deal_closings SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?`, [now, now, closingId]);
    await run(`UPDATE loan_requests SET closing_status = 'completed', closing_completed_at = ?, updated_at = ? WHERE id = ?`, [now, now, c.request_id]);
    await addEvent(c.request_id, 'system', 'Vouch', 'closing_completed', 'Closing is complete: signatures, funding proof and repayment schedule are all recorded.', now);
    await logClosingAudit(closingId, c.request_id, null, 'closing_completed', 'All closing steps are complete.', {});
    await notify(c.borrower_id, { type: 'closing', title: 'Closing is complete', body: 'Your signature, funding proof and repayment schedule are all recorded. Repayment starts on the first due date in your schedule.', link: `/app/requests/${c.request_id}`, at: now });
    if (c.lender_user_id) await notify(c.lender_user_id, { type: 'closing', title: 'Closing is complete', body: 'Both signatures, funding proof and the repayment schedule are recorded for this deal.', link: `/lender/requests/${c.request_id}`, at: now });
    return { newlyCompleted: true, closing: { ...c, completed_at: now }, requestId: c.request_id };
  });

  if (outcome.newlyCompleted) {
    try {
      const { closing, requestId } = outcome;
      const reqRow = await one(`SELECT ref FROM loan_requests WHERE id = ?`, [requestId]);
      const ref = reqRow?.ref || `request ${requestId}`;
      await queueUserAlert(closing.borrower_id, {
        email: true, sms: true, subject: 'Deal closing complete',
        body: `All closing steps for ${ref} are complete. Open your request to view the signed record and repayment schedule.`,
        smsBody: `Vouch: Closing for ${ref} is complete. View the signed record and repayment schedule in your account.`,
        kind: 'closing', dedupeKey: `closing-complete:${closing.id}:borrower`,
      });
      if (closing.lender_user_id) {
        await queueUserAlert(closing.lender_user_id, {
          email: true, sms: true, subject: 'Deal closing complete',
          body: `All closing steps for ${ref} are complete. The signed record, funding proof and repayment schedule are saved.`,
          smsBody: `Vouch: Closing for ${ref} is complete.`,
          kind: 'closing', dedupeKey: `closing-complete:${closing.id}:lender`,
        });
      }
      await processOutbox(8);
    } catch (error) {
      console.error('Closing completion alerts failed:', error?.message || error);
    }
  }
  return outcome.newlyCompleted;
}

// ---------------------------------------------------------------------------
// Reminders, retention, and opportunistic maintenance
// ---------------------------------------------------------------------------

export async function runReminders() {
  const now = new Date();
  const nowStr = now.toISOString();
  const result = { firstLook: 0, requestExpiry: 0, offerExpiry: 0, queued: 0, closingReminders: 0 };

  const ending = await all(
    `SELECT lr.*, i.name AS lender_name FROM loan_requests lr JOIN institutions i ON i.id = lr.first_look_lender_id
     WHERE lr.status = 'open' AND lr.first_look_expires_at IS NOT NULL AND lr.first_look_expires_at > ? AND lr.first_look_expires_at <= ?`,
    [nowStr, new Date(now.getTime() + 10 * MINUTE).toISOString()]
  );
  for (const r of ending) {
    const key = `reminder:first-look:${r.id}`;
    if (!(await claimDedupe(key))) continue;
    const minutes = Math.max(1, Math.round((new Date(r.first_look_expires_at).getTime() - now.getTime()) / MINUTE));
    const title = `Your first look ends in about ${minutes} minutes`;
    const body = `Request ${r.ref} opens to every lender at ${new Date(r.first_look_expires_at).toISOString().slice(11, 16)} UTC. Submit or update your proposal before the window ends.`;
    const recipients = r.first_look_claimed_by_user_id
      ? [{ id: r.first_look_claimed_by_user_id }]
      : await all(`SELECT id FROM users WHERE institution_id = ? AND suspended_at IS NULL`, [r.first_look_lender_id]);
    for (const recipient of recipients) {
      await notify(recipient.id, { type: 'first_look_reminder', title, body, link: `/lender/requests/${r.id}`, at: nowStr });
      const queued = await queueUserAlert(recipient.id, {
        email: true, sms: true, subject: title,
        body: `${body}\n\nOpen Vouch: ${appBaseUrl()}/lender/requests/${r.id}`,
        smsBody: `Vouch: ${body}`, kind: 'first_look_reminder', dedupeKey: `${key}:${recipient.id}`,
      });
      if (queued.email || queued.sms) result.queued += 1;
      break; // The claimant gets the reminder; colleagues still see the live countdown in the deal room.
    }
    result.firstLook += 1;
  }

  const requestExpiring = await all(
    `SELECT * FROM loan_requests WHERE status = 'open' AND expires_at > ? AND expires_at <= ?`,
    [nowStr, new Date(now.getTime() + 2 * 3600000).toISOString()]
  );
  for (const r of requestExpiring) {
    const key = `reminder:request-expiry:${r.id}`;
    if (!(await claimDedupe(key))) continue;
    const title = 'Your request expires in under 2 hours';
    const body = `Request ${r.ref} stops accepting proposals at ${new Date(r.expires_at).toISOString().slice(11, 16)} UTC. Review your live offers or publish again later.`;
    await notify(r.borrower_id, { type: 'expiring', title, body, link: `/app/requests/${r.id}`, at: nowStr });
    const queued = await queueUserAlert(r.borrower_id, {
      email: true, sms: true, subject: title,
      body: `${body}\n\nOpen Vouch: ${appBaseUrl()}/app/requests/${r.id}`,
      smsBody: `Vouch: ${body}`, kind: 'request_expiring', dedupeKey: key,
    });
    if (queued.email || queued.sms) result.queued += 1;
    result.requestExpiry += 1;
  }

  const offersExpiring = await all(
    `SELECT o.*, lr.ref AS req_ref, lr.borrower_id AS borrower_id, u.name AS lender_name
     FROM offers o JOIN loan_requests lr ON lr.id = o.request_id JOIN users u ON u.id = o.lender_user_id
     WHERE o.status = 'active' AND lr.status = 'open' AND o.valid_until > ? AND o.valid_until <= ?`,
    [nowStr, new Date(now.getTime() + 2 * 3600000).toISOString()]
  );
  for (const o of offersExpiring) {
    const key = `reminder:offer-expiry:${o.id}:${new Date(o.valid_until).toISOString().slice(0, 16)}`;
    if (!(await claimDedupe(key))) continue;
    const title = 'An offer is about to expire';
    const body = `${o.lender_name}’s proposal on ${o.req_ref} expires at ${new Date(o.valid_until).toISOString().slice(11, 16)} UTC. Accept it or ask for new terms.`;
    await notify(o.borrower_id, { type: 'expiring', title, body, link: `/app/requests/${o.request_id}`, at: nowStr });
    const queued = await queueUserAlert(o.borrower_id, {
      email: true, sms: true, subject: title,
      body: `${body}\n\nOpen Vouch: ${appBaseUrl()}/app/requests/${o.request_id}`,
      smsBody: `Vouch: ${body}`, kind: 'offer_expiring', dedupeKey: key,
    });
    if (queued.email || queued.sms) result.queued += 1;
    result.offerExpiry += 1;
  }

  try {
    const { runClosingReminders } = await import('../routes/features.js');
    result.closingReminders = await runClosingReminders();
  } catch { /* closing reminders are best effort */ }

  return result;
}

export async function runRetentionCleanup(dryRun = false) {
  const now = nowIso();
  const candidates = await all(
    `SELECT d.id, d.user_id, d.title, d.deletion_requested_at, d.retention_until FROM documents d
     WHERE d.deleted_at IS NULL AND (d.deletion_requested_at IS NOT NULL OR (d.retention_until IS NOT NULL AND d.retention_until <= ?))`,
    [now]
  );
  const result = { checked: candidates.length, deleted: 0, skippedAttached: 0, chatMessagesPurged: 0, dryRun: Boolean(dryRun), details: [] };
  // Chat retention: messages on closed or funded requests are removed after 24 months.
  // Messages linked to a report or dispute are kept so the case record stays complete.
  const chatCutoff = new Date(Date.now() - 730 * 86400000).toISOString();
  const chatPurgeFilter = `m.request_id = lr.id AND lr.status <> 'open' AND m.created_at < ?
       AND NOT EXISTS (SELECT 1 FROM deal_message_reports r WHERE r.message_id = m.id)`;
  if (dryRun) {
    const row = await one(`SELECT COUNT(*)::int AS count FROM deal_messages m JOIN loan_requests lr ON lr.id = m.request_id WHERE ${chatPurgeFilter}`, [chatCutoff]);
    result.chatMessagesPurged = row?.count || 0;
  } else {
    const purged = await run(`DELETE FROM deal_messages m USING loan_requests lr WHERE ${chatPurgeFilter}`, [chatCutoff]);
    result.chatMessagesPurged = purged.rowCount || 0;
  }
  for (const doc of candidates) {
    if (dryRun) {
      const open = await one(`SELECT COUNT(*)::int AS count FROM request_documents rd JOIN loan_requests lr ON lr.id = rd.request_id WHERE rd.document_id = ? AND lr.status = 'open'`, [doc.id]);
      if (open.count > 0) { result.skippedAttached += 1; result.details.push({ id: doc.id, skipped: 'attached_open_request' }); }
      else { result.deleted += 1; result.details.push({ id: doc.id, wouldDelete: true, reason: doc.deletion_requested_at ? 'deletion_request' : 'retention_expired' }); }
      continue;
    }
    const open = await one(`SELECT COUNT(*)::int AS count FROM request_documents rd JOIN loan_requests lr ON lr.id = rd.request_id WHERE rd.document_id = ? AND lr.status = 'open'`, [doc.id]);
    if (open.count > 0) { result.skippedAttached += 1; result.details.push({ id: doc.id, skipped: 'attached_open_request' }); continue; }
    await run(`UPDATE documents SET file_data = NULL, encryption_iv = NULL, encryption_tag = NULL, deleted_at = ?, scan_status = 'deleted' WHERE id = ?`, [now, doc.id]);
    await run(`DELETE FROM document_access_tokens WHERE document_id = ?`, [doc.id]);
    await run(
      `INSERT INTO document_access_log (document_id, user_id, actor_role, actor_name, actor_email, action, metadata, created_at) VALUES (?, NULL, 'system', 'Vouch retention', '', 'retention_deleted', ?::jsonb, ?)`,
      [doc.id, JSON.stringify({ reason: doc.deletion_requested_at ? 'deletion_request' : 'retention_expired' }), now]
    );
    await run(
      `INSERT INTO admin_audit_log (admin_user_id, admin_name, admin_email, action, target_type, target_id, summary, metadata, created_at) VALUES (NULL, 'Vouch retention', '', 'document.retention_deleted', 'document', ?, ?, ?::jsonb, ?)`,
      [String(doc.id), `Deleted stored file for document "${doc.title}".`, JSON.stringify({ ownerId: doc.user_id }), now]
    );
    result.deleted += 1;
    result.details.push({ id: doc.id, deleted: true });
  }
  return result;
}

let maintenanceRunning = false;
let lastMaintenanceAt = 0;
let lastRetentionAt = 0;

export function maybeRunMaintenance() {
  if (maintenanceRunning) return;
  const now = Date.now();
  if (now - lastMaintenanceAt < 20000) return;
  lastMaintenanceAt = now;
  maintenanceRunning = true;
  (async () => {
    try {
      await runReminders();
      await processOutbox(10);
      if (Date.now() - lastRetentionAt > 10 * 60 * 1000) {
        lastRetentionAt = Date.now();
        await runRetentionCleanup(false);
      }
    } catch (error) {
      console.error('Maintenance failed:', error?.message || error);
    } finally {
      maintenanceRunning = false;
    }
  })();
}
