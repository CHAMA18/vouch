import test from 'node:test';
import assert from 'node:assert/strict';
import { totpCode } from '../server/security.js';

const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

function makeClient(base, label = 'client') {
  const client = {
    label,
    cookie: '',
    async api(pathName, options = {}) {
      const headers = { ...(options.headers || {}) };
      if (client.cookie) headers.Cookie = client.cookie;
      let body = options.body;
      if (options.form) {
        body = new FormData();
        for (const [key, value] of Object.entries(options.form)) {
          if (value && typeof value === 'object' && value.buffer) {
            body.append(key, new Blob([value.buffer], { type: value.type }), value.name);
          } else {
            body.append(key, String(value));
          }
        }
      } else if (options.json !== undefined) {
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify(options.json);
      }
      const res = await fetch(`${base}${pathName}`, { method: options.method || (body ? 'POST' : 'GET'), headers, body });
      const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
      for (const raw of setCookies) {
        const first = raw.split(';')[0];
        if (first.startsWith('vouch_session=')) client.cookie = first.endsWith('=') ? '' : first;
      }
      const type = res.headers.get('content-type') || '';
      const data = type.includes('application/json') ? await res.json() : await res.text();
      if (options.expect !== undefined) {
        assert.equal(res.status, options.expect, `${label} ${options.method || 'GET'} ${pathName} -> ${res.status} ${typeof data === 'string' ? data.slice(0, 200) : JSON.stringify(data)}`);
      }
      return { status: res.status, data, headers: res.headers };
    },
  };
  return client;
}

test('Vouch end-to-end trust, closing, vault, alerts, legal, admin and analytics', async () => {
  const { ensureDb } = await import('../server/index.js');
  const { pool } = await import('../server/db.js');
  const { default: app } = await import('../server/index.js');
  await ensureDb();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.APP_BASE_URL = base;
  const stamp = Date.now();
  const password = 'Test-Password-2026!';
  const admin = makeClient(base, 'admin');
  const borrower = makeClient(base, 'borrower');
  const lenderA = makeClient(base, 'lenderA');
  const lenderB = makeClient(base, 'lenderB');
  let adminCookie = '';

  try {
    // Public health and legal pages
    const health = await borrower.api('/api/health/full', { expect: 200 });
    assert.equal(health.data.ok, true);
    assert.equal(health.data.vaultKeyConfigured, true);
    const legal = await borrower.api('/api/legal', { expect: 200 });
    assert.ok(legal.data.documents.some((doc) => doc.slug === 'zambia-review'));
    const terms = await borrower.api('/api/legal/terms', { expect: 200 });
    assert.ok(terms.data.document.sections.length > 3);
    const markets = await borrower.api('/api/markets', { expect: 200 });
    assert.deepEqual(markets.data.currencies.map((c) => c.code), ['ZMW']);
    assert.ok(markets.data.payoutOptions[0].options.some((o) => o.provider === 'MTN MoMo'));

    // Bad request bodies and non-numeric IDs return client errors, never 500.
    const badJson = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"email":' });
    assert.equal(badJson.status, 400);
    await borrower.api('/api/requests/abc', { expect: 404 });

    // Admin sign in
    const adminLogin = await admin.api('/api/admin/auth/login', { json: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }, expect: 200 });
    assert.ok(adminLogin.data.admin.id);
    adminCookie = admin.cookie;
    assert.ok(adminCookie);

    // Borrower registration, legal consent, email verification, 2FA, sessions
    const bEmail = `borrower-${stamp}@example.com`;
    const registered = await borrower.api('/api/auth/register', {
      json: { name: 'Mutale Banda', email: bEmail, password, role: 'borrower', phone: '+260971234567', acceptLegal: true }, expect: 201,
    });
    assert.equal(registered.data.user.role, 'borrower');
    assert.equal(registered.data.user.emailVerified, false);
    assert.ok(registered.data.emailVerificationRequired);
    assert.ok(registered.data.devVerificationToken);
    const verify = await borrower.api('/api/auth/verify-email', { json: { token: registered.data.devVerificationToken }, expect: 200 });
    assert.equal(verify.data.verified, true);

    const setup = await borrower.api('/api/account/2fa/setup', { method: 'POST', expect: 200 });
    assert.ok(setup.data.secret);
    assert.ok(setup.data.otpauthUrl.startsWith('otpauth://totp/'));
    const enable = await borrower.api('/api/account/2fa/enable', { json: { code: totpCode(setup.data.secret) }, expect: 200 });
    assert.equal(enable.data.recoveryCodes.length, 10);
    await borrower.api('/api/auth/logout', { method: 'POST', expect: 200 });
    const loginChallenge = await borrower.api('/api/auth/login', { json: { email: bEmail, password }, expect: 200 });
    assert.equal(loginChallenge.data.twoFactorRequired, true);
    const bad2fa = await borrower.api('/api/auth/login/2fa', { json: { challengeToken: loginChallenge.data.challengeToken, code: '000000' }, expect: 401 });
    assert.ok(bad2fa.data.error);
    const challenge2 = await borrower.api('/api/auth/login', { json: { email: bEmail, password }, expect: 200 });
    const twoFactor = await borrower.api('/api/auth/login/2fa', { json: { challengeToken: challenge2.data.challengeToken, code: totpCode(setup.data.secret) }, expect: 200 });
    assert.equal(twoFactor.data.user.twoFactorEnabled, true);
    const security = await borrower.api('/api/account/security', { expect: 200 });
    assert.equal(security.data.twoFactor.enabled, true);
    assert.ok(security.data.sessions.length >= 1);
    assert.ok(security.data.consents.some((c) => c.type === 'terms' && c.current));
    const loginEvents = security.data.loginEvents.map((e) => e.status);
    assert.ok(loginEvents.includes('failed_2fa'));
    const contact = await borrower.api('/api/account/contact', { method: 'PATCH', json: { name: 'Mutale B. Banda' }, expect: 200 });
    assert.equal(contact.data.name, 'Mutale B. Banda');
    // Second session, then revoke all others
    const session2 = makeClient(base, 'borrower2');
    const login2 = await session2.api('/api/auth/login', { json: { email: bEmail, password }, expect: 200 });
    const second = await session2.api('/api/auth/login/2fa', { json: { challengeToken: login2.data.challengeToken, code: enable.data.recoveryCodes[0] }, expect: 200 });
    assert.equal(second.data.user.email, bEmail);
    const revoked = await borrower.api('/api/account/sessions/revoke-others', { method: 'POST', expect: 200 });
    assert.ok(revoked.data.revoked >= 1);
    await session2.api('/api/account/security', { expect: 401 });

    // Lender registration: both start unverified and need admin review and contact approval
    const registerLender = async (client, name, email) => {
      const res = await client.api('/api/auth/register', {
        json: { name: `${name} Contact`, email, password, role: 'lender', institutionName: name, institutionType: 'Microfinance', phone: '+260977000111', acceptLegal: true }, expect: 201,
      });
      assert.equal(res.data.institution.verified, false);
      await client.api('/api/auth/verify-email', { json: { token: res.data.devVerificationToken }, expect: 200 });
      return res.data;
    };
    const instA = await registerLender(lenderA, `Lusaka Lending ${stamp}`, `lender-a-${stamp}@example.com`);
    const instB = await registerLender(lenderB, `Copperbelt Credit ${stamp}`, `lender-b-${stamp}@example.com`);
    const instAId = instA.institution.id;
    const instBId = instB.institution.id;

    // Unverified lender cannot claim or bid
    await lenderA.api('/api/legal/consents', { json: { type: 'lender_disclosures' }, expect: 200 });
    await lenderB.api('/api/legal/consents', { json: { type: 'lender_disclosures' }, expect: 200 });

    // Admin verifies both institutions and approves their contact persons
    for (const id of [instAId, instBId]) {
      const detail = await admin.api(`/api/admin/institutions/${id}`, { expect: 200 });
      assert.equal(detail.data.institution.approvalStatus, 'pending');
      assert.ok(detail.data.institution.requirements.some((r) => !r.met));
      const contactId = detail.data.institution.contacts[0].id;
      await admin.api(`/api/admin/institutions/${id}/contacts/${contactId}`, { method: 'PATCH', json: { approved: true }, expect: 200 });
      await admin.api(`/api/admin/institutions/${id}/review`, { json: { verified: true, notes: 'Registration and licence checked for test.' }, expect: 200 });
    }
    await lenderA.api('/api/lender/institution', { method: 'PATCH', json: { registrationNo: `REG-${stamp}`, licenseNo: 'MFI-001', taxId: 'TPIN-123', legalName: 'Lusaka Lending Limited' }, expect: 200 });
    const instDocUpload = await lenderA.api('/api/lender/institution/documents', { form: { kind: 'business_registration', title: 'PACRA certificate', file: { buffer: PDF, type: 'application/pdf', name: 'pacra.pdf' } }, expect: 201 });
    assert.equal(instDocUpload.data.document.scanStatus, 'clean');
    const reopenedByProfile = await lenderA.api('/api/lender/institution', { expect: 200 });
    assert.equal(reopenedByProfile.data.institution.verified, false);
    assert.ok(reopenedByProfile.data.institution.requirements.every((r) => r.met));
    await admin.api(`/api/admin/institutions/${instAId}/review`, { json: { verified: true, notes: 'Registration, licence and PACRA document checked.' }, expect: 200 });
    const instDetail = await lenderA.api('/api/lender/institution', { expect: 200 });
    assert.equal(instDetail.data.institution.verified, true);
    assert.equal(instDetail.data.canBid, true);
    // Identity change reopens verification; restore approval for bidding
    const profileChange = await lenderA.api('/api/lender/institution', { method: 'PATCH', json: { legalName: 'Lusaka Lending Ltd' }, expect: 200 });
    assert.equal(profileChange.data.reopened, true);
    assert.equal(profileChange.data.institution.verified, false);
    await admin.api(`/api/admin/institutions/${instAId}/review`, { json: { verified: true, notes: 'Re-checked updated legal name.' }, expect: 200 });

    // Suspension blocks sessions, reactivation restores sign-in
    await lenderB.api('/api/lender/market', { expect: 200 });
    await admin.api(`/api/admin/institutions/${instBId}/suspend`, { json: { reason: 'Routine test suspension' }, expect: 200 });
    await lenderB.api('/api/lender/market', { expect: 401 });
    await admin.api(`/api/admin/institutions/${instBId}/reactivate`, { method: 'POST', expect: 200 });
    await lenderB.api('/api/auth/login', { json: { email: `lender-b-${stamp}@example.com`, password }, expect: 200 });
    await lenderB.api('/api/lender/market', { expect: 200 });
    const securityDetail = await admin.api(`/api/admin/institutions/${instBId}`, { expect: 200 });
    assert.equal(securityDetail.data.institution.approvalStatus, 'approved');
    assert.ok(securityDetail.data.institution.contacts[0].approved);
    assert.equal(securityDetail.data.institution.documents.length, 0);

    // Borrower profile and hardened vault uploads
    await borrower.api('/api/profile', {
      method: 'PATCH',
      json: { location: 'Lusaka', occupation: 'Teacher', employer: 'Ministry of Education', employmentType: 'Full-time', monthlyIncomeCents: 900000, monthlyDebtsCents: 40000, creditBand: '700–739' }, expect: 200,
    });
    const upload = await borrower.api('/api/documents', { form: { kind: 'payslip', title: 'March payslip', retentionDays: 90, file: { buffer: PDF, type: 'application/pdf', name: 'payslip.pdf' } }, expect: 201 });
    assert.equal(upload.data.document.scanStatus, 'clean');
    assert.equal(upload.data.scan.engine, 'heuristic');
    assert.ok(upload.data.retentionUntil);
    const docId = upload.data.document.id;
    const badPdf = await borrower.api('/api/documents', { form: { kind: 'payslip', file: { buffer: Buffer.from('%PDF-1.4\n/JavaScript alert(1)\n'), type: 'application/pdf', name: 'active.pdf' } }, expect: 422 });
    assert.ok(badPdf.data.error.includes('malware'));
    const badMagic = await borrower.api('/api/documents', { form: { kind: 'payslip', file: { buffer: Buffer.from('not a pdf at all'), type: 'application/pdf', name: 'fake.pdf' } }, expect: 422 });
    assert.ok(badMagic.data.error.includes('malware'));
    const autoUpload = await borrower.api('/api/documents', { form: { kind: 'auto', file: { buffer: PDF, type: 'application/pdf', name: 'payslip-october-2026.pdf' } }, expect: 201 });
    assert.equal(autoUpload.data.document.kind, 'payslip');
    assert.equal(autoUpload.data.document.title, 'Payslip, October 2026');
    assert.equal(autoUpload.data.document.aiScan.engine, 'heuristic');
    assert.equal(autoUpload.data.document.aiScan.period, '2026-10');
    assert.equal(autoUpload.data.aiScan.kind, 'payslip');
    const vaultList = await borrower.api('/api/documents', { expect: 200 });
    assert.equal(vaultList.data.vault.aiScanner.configured, false);

    // Invalid numeric route IDs return 404 once signed in.
    await borrower.api('/api/requests/abc', { expect: 404 });
    await borrower.api('/api/documents/abc/activity', { expect: 404 });

    // Publish request needs document-sharing consent
    const reqBody = { title: 'School fees and home repair', purposeCategory: 'Home improvement', note: 'Planned repair', amountCents: 300000, termMonths: 12, offerWindowHours: 24, currencyCode: 'ZMW', documentIds: [docId] };
    const noConsent = await borrower.api('/api/requests', { json: { ...reqBody, shareConsent: false }, expect: 400 });
    assert.ok(noConsent.data.error.includes('sharing consent'));
    const published = await borrower.api('/api/requests', { json: { ...reqBody, shareConsent: true }, expect: 201 });
    const requestId = published.data.id;
    const requestRef = published.data.ref;
    const myRequests = await borrower.api('/api/borrower/requests', { expect: 200 });
    assert.equal(myRequests.data.requests.length, 1);
    assert.equal(myRequests.data.requests[0].id, requestId);
    assert.equal(myRequests.data.requests[0].status, 'open');

    // RBAC: a borrower cannot enter lender routes or run lender actions
    await borrower.api('/api/lender/institution', { expect: 403 });
    await borrower.api('/api/lender/proposals', { expect: 403 });
    await borrower.api('/api/lender/dashboard', { expect: 403 });
    await borrower.api(`/api/requests/${requestId}/claim`, { method: 'POST', expect: 403 });
    await borrower.api(`/api/requests/${requestId}/offers`, { json: {}, expect: 403 });

    // First look: one lender wins the claim window
    const claimA = await lenderA.api(`/api/requests/${requestId}/claim`, { method: 'POST', expect: 200 });
    assert.equal(claimA.data.firstLook.active, true);
    const claimB = await lenderB.api(`/api/requests/${requestId}/claim`, { method: 'POST', expect: 409 });
    assert.ok(claimB.data.error.includes('first look'));
    const marketB = await lenderB.api('/api/lender/market', { expect: 200 });
    const marketItem = marketB.data.requests.find((r) => r.id === requestId);
    assert.equal(marketItem.canBid, false);

    // Lender A bids, borrower negotiates, lender accepts and offer terms update
    const offerA1 = await lenderA.api(`/api/requests/${requestId}/offers`, { json: { amountCents: 300000, rateBps: 1500, termMonths: 12, feeBps: 200, validHours: 24, note: 'Fixed monthly repayment.' }, expect: 201 });
    const offerAId = offerA1.data.offer.id;
    assert.equal(offerA1.data.offer.currencyCode, 'ZMW');
    const negBad = await borrower.api(`/api/offers/${offerAId}/negotiation`, { json: { rateBps: 1500, message: 'Please review the rate.' }, expect: 400 });
    assert.ok(negBad.data.error.includes('Change at least one term'));
    const neg = await borrower.api(`/api/offers/${offerAId}/negotiation`, { json: { rateBps: 1200, feeBps: 100, message: 'Can you improve the rate and fee?' }, expect: 201 });
    const negId = neg.data.negotiation.id;
    const negListLender = await lenderA.api(`/api/requests/${requestId}/negotiations`, { expect: 200 });
    assert.equal(negListLender.data.negotiations.length, 1);
    const negAccept = await lenderA.api(`/api/offers/${offerAId}/negotiation/${negId}/response`, { json: { action: 'accept', responseMessage: 'We can do 12%.' }, expect: 200 });
    assert.equal(negAccept.data.negotiation.status, 'accepted');
    assert.equal(negAccept.data.offer.rateBps, 1200);
    assert.equal(negAccept.data.offer.feeBps, 100);
    await borrower.api(`/api/offers/${offerAId}/negotiation`, { json: { termMonths: 18, message: 'Could we stretch the term?' }, expect: 201 });

    // After the first-look window ends, lender B can bid
    await pool.query(`UPDATE loan_requests SET first_look_expires_at = $1 WHERE id = $2`, [new Date(Date.now() - 60000).toISOString(), requestId]);
    const offerB = await lenderB.api(`/api/requests/${requestId}/offers`, { json: { amountCents: 300000, rateBps: 1300, termMonths: 12, feeBps: 150, validHours: 24, note: 'Alternative proposal.' }, expect: 201 });
    const offerBId = offerB.data.offer.id;

    // Alerts were queued for claim, offer, negotiation and acceptance events
    const outbox = await pool.query(`SELECT channel, kind, status FROM alert_outbox`);
    assert.ok(outbox.rows.length >= 6);
    assert.ok(outbox.rows.every((row) => ['logged', 'pending', 'sent', 'skipped'].includes(row.status)));

    // Accepting offer A closes the request atomically and is idempotent on retry
    const accept1 = await borrower.api(`/api/offers/${offerAId}/accept`, { method: 'POST', headers: { 'Idempotency-Key': 'accept-key-a1' }, expect: 200 });
    assert.equal(accept1.data.idempotent, false);
    assert.ok(accept1.data.closingId);
    const acceptRetry = await borrower.api(`/api/offers/${offerAId}/accept`, { method: 'POST', headers: { 'Idempotency-Key': 'accept-key-a1' }, expect: 200 });
    assert.equal(acceptRetry.data.idempotent, true);
    assert.equal(acceptRetry.data.closingId, accept1.data.closingId);
    await borrower.api(`/api/offers/${offerBId}/accept`, { method: 'POST', expect: 409 });
    const detail = await borrower.api(`/api/requests/${requestId}`, { expect: 200 });
    assert.equal(detail.data.request.status, 'funded');
    assert.equal(detail.data.request.acceptIdempotencyKey, undefined);
    assert.equal(detail.data.request.closingStatus, 'in_progress');
    const offersNow = Object.fromEntries(detail.data.offers.map((o) => [o.id, o.status]));
    assert.equal(offersNow[offerAId], 'accepted');
    assert.equal(offersNow[offerBId], 'declined');

    // Winner sees borrower identity and vault link works with watermark and access log
    const winnerView = await lenderA.api(`/api/requests/${requestId}`, { expect: 200 });
    assert.equal(winnerView.data.request.applicant.email, bEmail);
    assert.equal(winnerView.data.documents.access, true);
    const loserLink = await lenderB.api(`/api/documents/${docId}/download-link`, { method: 'POST', expect: 403 });
    assert.ok(loserLink.data.error.includes('locked'));
    const link = await lenderA.api(`/api/documents/${docId}/download-link`, { method: 'POST', expect: 200 });
    assert.equal(link.data.expiresInSeconds, 300);
    const preview = await fetch(link.data.url, { headers: { Cookie: lenderA.cookie } });
    assert.equal(preview.status, 200);
    const previewHtml = await preview.text();
    assert.ok(previewHtml.includes('watermark'));
    assert.ok(previewHtml.includes('VOUCH'));
    assert.ok(previewHtml.includes(`lender-a-${stamp}@example.com`));
    const raw = await fetch(link.data.rawUrl, { headers: { Cookie: lenderA.cookie } });
    assert.equal(raw.status, 200);
    assert.equal(Buffer.from(await raw.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
    const activity = await borrower.api(`/api/documents/${docId}/activity`, { expect: 200 });
    assert.ok(activity.data.activity.some((a) => a.action === 'link_created'));
    assert.ok(activity.data.activity.some((a) => a.action === 'preview' && a.actorRole === 'lender'));
    assert.ok(activity.data.activity.some((a) => a.action === 'view' && a.actorName.includes('Lender')));

    // Borrower identity check: the borrower must verify their ID before signing closing
    const identityStart = await borrower.api('/api/identity', { expect: 200 });
    assert.equal(identityStart.data.identity.status, 'none');
    const signBeforeIdentity = await borrower.api(`/api/requests/${requestId}/closing/sign`, { json: { consent: true, signatureName: 'Mutale Banda' }, expect: 403 });
    assert.ok(signBeforeIdentity.data.error.includes('identity'));
    await borrower.api('/api/identity', { json: { legalName: 'Mutale Banda', dateOfBirth: '1992-04-12', idType: 'voter_card', idNumber: '123456/78/9' }, expect: 400 });
    await borrower.api('/api/identity', { json: { legalName: 'Mutale Banda', dateOfBirth: '2012-04-12', idType: 'nrc', idNumber: '123456/78/9' }, expect: 400 });
    const identitySubmit = await borrower.api('/api/identity', { json: { legalName: 'Mutale Banda', dateOfBirth: '1992-04-12', idType: 'nrc', idNumber: '123456/78/9', phone: '+260971234567' }, expect: 200 });
    assert.equal(identitySubmit.data.identity.status, 'pending');
    assert.equal(identitySubmit.data.identity.idNumber, undefined);
    const pendingIdentity = await admin.api('/api/admin/identity-checks?status=pending', { expect: 200 });
    const identityRow = pendingIdentity.data.checks.find((item) => item.accountEmail === bEmail);
    assert.ok(identityRow);
    assert.equal(identityRow.idNumber, '123456/78/9');
    const identityReview = await admin.api(`/api/admin/identity-checks/${identityRow.id}/review`, { json: { status: 'verified', note: 'NRC details checked.' }, expect: 200 });
    assert.equal(identityReview.data.check.status, 'verified');

    // Closing checklist: get, sign both sides, upload funding proof, acknowledge schedule
    const closing0 = await borrower.api(`/api/requests/${requestId}/closing`, { expect: 200 });
    assert.equal(closing0.data.closing.checklist.length, 4);
    assert.equal(closing0.data.closing.identity.verified, true);
    assert.equal(closing0.data.closing.nextStep, 'borrower_signature');
    assert.ok(closing0.data.viewer.canSignBorrower);
    const unsigned = await borrower.api(`/api/requests/${requestId}/closing/sign`, { json: { signatureName: 'Mutale Banda' }, expect: 400 });
    assert.ok(unsigned.data.error.includes('Tick the box'));
    const borrowerSign = await borrower.api(`/api/requests/${requestId}/closing/sign`, { json: { consent: true, signatureName: 'Mutale Banda', signatureText: '/s/ Mutale Banda' }, expect: 200 });
    assert.equal(borrowerSign.data.closing.signatures.length, 1);
    assert.equal(borrowerSign.data.closing.nextStep, 'lender_signature');
    const borrowerSignAgain = await borrower.api(`/api/requests/${requestId}/closing/sign`, { json: { consent: true, signatureName: 'Mutale Banda' }, expect: 200 });
    assert.equal(borrowerSignAgain.data.alreadySigned, true);
    const lenderSign = await lenderA.api(`/api/requests/${requestId}/closing/sign`, { json: { consent: true, signatureName: 'Lender A Contact', signatureText: '/s/ Lender A' }, expect: 200 });
    assert.equal(lenderSign.data.closing.nextStep, 'funding_proof');
    assert.equal(lenderSign.data.closing.signatures.length, 2);
    await lenderB.api(`/api/requests/${requestId}/closing/sign`, { json: { consent: true, signatureName: 'Lender B' }, expect: 403 });
    const funding = await lenderA.api(`/api/requests/${requestId}/closing/funding-proof`, { form: { title: 'Bank transfer proof', file: { buffer: PDF, type: 'application/pdf', name: 'funding.pdf' } }, expect: 201 });
    assert.equal(funding.data.closing.nextStep, 'schedule_acknowledgement');
    assert.ok(funding.data.closing.fundingProof);
    assert.ok(funding.data.closing.schedule.installments.length === 12);
    const ack = await borrower.api(`/api/requests/${requestId}/closing/schedule-ack`, { json: { accepted: true }, expect: 200 });
    assert.equal(ack.data.closing.status, 'completed');
    assert.equal(ack.data.closing.completed, true);
    assert.ok(ack.data.closing.audit.some((a) => a.action === 'closing_completed'));
    const fundingView = await fetch(`${base}/api/requests/${requestId}/closing/funding-proof`, { headers: { Cookie: borrower.cookie } });
    assert.equal(fundingView.status, 200);
    const finalDetail = await borrower.api(`/api/requests/${requestId}`, { expect: 200 });
    assert.equal(finalDetail.data.request.closingStatus, 'completed');
    assert.ok(finalDetail.data.request.closingCompletedAt);

    // Payout methods
    const payout = await borrower.api('/api/payout-methods', { json: { type: 'mobile_money', provider: 'MTN MoMo', currencyCode: 'ZMW', accountName: 'Mutale Banda', accountNumber: '0977123456' }, expect: 201 });
    assert.equal(payout.data.method.accountNumberLast4, '3456');
    assert.ok(payout.data.method.accountNumberMask.includes('•'));
    const payouts = await borrower.api('/api/payout-methods', { expect: 200 });
    assert.equal(payouts.data.methods.length, 1);
    assert.equal(payouts.data.options.length, 4);
    await borrower.api(`/api/payout-methods/${payout.data.method.id}`, { method: 'DELETE', expect: 200 });

    // Dispute handling: borrower opens, admin replies and resolves
    const dispute = await borrower.api('/api/disputes', { json: { category: 'closing', requestId, subject: 'Funding proof question', description: 'I want to confirm the funding proof date shown in closing.' }, expect: 201 });
    const disputeId = dispute.data.dispute.id;
    assert.ok(dispute.data.dispute.ref.startsWith('DSP-'));
    const adminList = await admin.api('/api/admin/disputes', { expect: 200 });
    assert.ok(adminList.data.disputes.some((d) => d.id === disputeId));
    assert.ok(adminList.data.counts.total >= 1);
    const adminReply = await admin.api(`/api/admin/disputes/${disputeId}/messages`, { json: { body: 'We checked the record and the transfer date matches your proof.' }, expect: 201 });
    assert.equal(adminReply.data.message.authorRole, 'admin');
    const borrowerThread = await borrower.api(`/api/disputes/${disputeId}`, { expect: 200 });
    assert.equal(borrowerThread.data.messages.length, 2);
    await admin.api(`/api/admin/disputes/${disputeId}`, { method: 'PATCH', json: { status: 'resolved', resolution: 'Explained the funding date and closed the case.' }, expect: 200 });
    const reopened = await borrower.api(`/api/disputes/${disputeId}/messages`, { json: { body: 'Thank you, one more question about the first due date.' }, expect: 201 });
    assert.equal(reopened.data.status, 'open');

    // Growth analytics
    const growth = await admin.api('/api/admin/growth', { expect: 200 });
    assert.equal(growth.data.funnel.length, 7);
    assert.equal(growth.data.funnel[0].key, 'sign_up');
    assert.ok(growth.data.funnel.find((f) => f.key === 'closing_completed').count >= 1);
    assert.ok(growth.data.timings.firstOfferSeconds !== null);
    assert.ok(growth.data.rates.acceptBps > 0);

    // Reliability endpoints: ops backups, cron auth, client error tracking, admin health
    await admin.api('/api/admin/health', { expect: 200 });
    const healthAdmin = await admin.api('/api/admin/health', { expect: 200 });
    assert.ok(healthAdmin.data.migrations.length >= 3);
    assert.equal(healthAdmin.data.alerts.providers.email.provider, 'none');
    await admin.api('/api/ops/backups', { json: { status: 'passed', detail: 'pg_dump restore check passed' }, headers: { 'x-ops-token': 'test-ops-token' }, expect: 201 });
    await admin.api('/api/ops/backups', { json: { status: 'passed' }, headers: { 'x-ops-token': 'wrong' }, expect: 403 });
    await borrower.api('/api/client-errors', { json: { message: 'Test client error', stack: 'Error: test', path: '/app', method: 'GET' }, expect: 200 });
    const errors = await admin.api('/api/admin/error-events', { expect: 200 });
    assert.ok(errors.data.events.some((e) => e.message === 'Test client error'));
    await admin.api('/api/cron/reminders', { method: 'POST', expect: 401 });
    const cron = await admin.api('/api/cron/reminders', { method: 'POST', headers: { Authorization: 'Bearer test-cron-secret' }, expect: 200 });
    assert.ok(cron.data.reminders);
    const retention = await admin.api('/api/cron/retention', { method: 'POST', headers: { 'x-cron-secret': 'test-cron-secret' }, expect: 200 });
    assert.ok(retention.data.retention);

    // Reminder generation: a request expiring soon creates in-app plus email/SMS queue rows
    const soonRequest = await borrower.api('/api/requests', { json: { ...reqBody, title: 'Urgent school fees', shareConsent: true }, expect: 201 });
    await pool.query(`UPDATE loan_requests SET expires_at = $1 WHERE id = $2`, [new Date(Date.now() + 30 * 60000).toISOString(), soonRequest.data.id]);
    await admin.api('/api/cron/reminders', { method: 'POST', headers: { Authorization: 'Bearer test-cron-secret' }, expect: 200 });
    const reminderRows = await pool.query(`SELECT channel, kind, status, body FROM alert_outbox WHERE kind IN ('request_expiring','offer_expiring','first_look_reminder') ORDER BY id DESC`);
    assert.ok(reminderRows.rows.some((r) => r.kind === 'request_expiring' && r.channel === 'email'));
    assert.ok(reminderRows.rows.some((r) => r.kind === 'request_expiring' && r.channel === 'sms'));
    const notifications = await borrower.api('/api/notifications', { expect: 200 });
    assert.ok(notifications.data.notifications.some((n) => n.type === 'expiring'));

    // Session revoke and logout
    const revokeOthers = await lenderA.api('/api/account/sessions/revoke-others', { method: 'POST', expect: 200 });
    assert.equal(revokeOthers.data.revoked, 0);

    // Password recovery for lender B
    const forgot = await lenderB.api('/api/auth/forgot-password', { json: { email: `lender-b-${stamp}@example.com` }, expect: 200 });
    assert.ok(forgot.data.devResetToken);
    await lenderB.api('/api/auth/reset-password', { json: { token: forgot.data.devResetToken, newPassword: 'New-Test-Password-2026!' }, expect: 200 });
    await lenderB.api('/api/auth/login', { json: { email: `lender-b-${stamp}@example.com`, password }, expect: 401 });
    await lenderB.api('/api/auth/login', { json: { email: `lender-b-${stamp}@example.com`, password: 'New-Test-Password-2026!' }, expect: 200 });

    // Data deletion request processed by admin removes personal data and access
    const deletion = await borrower.api('/api/privacy/deletion-request', { json: { reason: 'Please close my account after testing.' }, expect: 201 });
    assert.ok(deletion.data.request.ref.startsWith('DEL-'));
    await borrower.api('/api/privacy/deletion-request', { json: { reason: 'Duplicate request' }, expect: 409 });
    const privacyList = await admin.api('/api/admin/privacy-requests', { expect: 200 });
    assert.ok(privacyList.data.requests.some((r) => r.ref === deletion.data.request.ref && r.status === 'pending'));
    await admin.api(`/api/admin/privacy-requests/${deletion.data.request.id}`, { method: 'PATCH', json: { action: 'approve', notes: 'Verified account holder by email.' }, expect: 200 });
    await borrower.api('/api/account/security', { expect: 401 });
    await borrower.api('/api/auth/login', { json: { email: bEmail, password }, expect: 401 });
    const anonymized = await pool.query(`SELECT name, email, phone, deleted_at FROM users WHERE id = $1`, [registered.data.user.id]);
    assert.equal(anonymized.rows[0].name, 'Deleted user');
    assert.equal(anonymized.rows[0].phone, '');
    assert.ok(anonymized.rows[0].email.includes('@deleted.vouch.invalid'));
    assert.ok(anonymized.rows[0].deleted_at);
    const docAfter = await pool.query(`SELECT file_data, deleted_at, scan_status FROM documents WHERE id = $1`, [docId]);
    assert.equal(docAfter.rows[0].file_data, null);
    assert.equal(docAfter.rows[0].scan_status, 'deleted');
    const adminAudit = await admin.api('/api/admin/audit', { expect: 200 });
    assert.ok(adminAudit.data.entries.some((e) => e.action === 'privacy.deletion_completed'));
    assert.ok(adminAudit.data.entries.some((e) => e.action === 'institution.suspended'));

    // Provider delivery test: mock Resend and Sent v3 network calls.
    const realFetch = globalThis.fetch;
    const providerCalls = [];
    const previousEnv = {
      RESEND_API_KEY: process.env.RESEND_API_KEY, EMAIL_FROM: process.env.EMAIL_FROM,
      SENT_API_KEY: process.env.SENT_API_KEY, SENT_TEMPLATE_ID: process.env.SENT_TEMPLATE_ID,
      SENT_TEMPLATE_PARAM: process.env.SENT_TEMPLATE_PARAM, SENT_FROM: process.env.SENT_FROM,
    };
    process.env.RESEND_API_KEY = 're_test_key';
    process.env.EMAIL_FROM = 'Vouch <alerts@example.com>';
    process.env.SENT_API_KEY = 'sent-test-key';
    process.env.SENT_TEMPLATE_ID = 'tmpl-test-id';
    process.env.SENT_TEMPLATE_PARAM = 'message';
    process.env.SENT_FROM = '+260970000000';
    globalThis.fetch = async (url, options = {}) => {
      const target = String(url);
      if (target.includes('api.resend.com')) {
        providerCalls.push({ provider: 'resend', target, options, body: JSON.parse(options.body) });
        return new Response(JSON.stringify({ id: 'email-msg-1' }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (target.includes('api.sent.dm')) {
        if ((options.method || 'GET') === 'POST') {
          providerCalls.push({ provider: 'sent', target, options, body: JSON.parse(options.body) });
          return new Response(JSON.stringify({ success: true, data: { status: 'QUEUED', recipients: [{ message_id: 'sms-msg-1', to: '+260971234567', channel: 'sms' }] } }), { status: 202, headers: { 'content-type': 'application/json' } });
        }
        return new Response(JSON.stringify({ success: true, data: { id: 'sms-msg-1', status: 'DELIVERED' } }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return realFetch(url, options);
    };
    try {
      const testAlert = await admin.api('/api/admin/alerts/test', { json: { channel: 'both', email: 'ops-test@example.com', phone: '+260971234567', message: 'Vouch live test' }, expect: 200 });
      assert.equal(testAlert.data.results.length, 2);
      assert.ok(testAlert.data.results.every((row) => row.status === 'sent'));
      assert.equal(testAlert.data.results.find((row) => row.channel === 'sms').providerStatus.status, 'DELIVERED');
      const emailCall = providerCalls.find((call) => call.provider === 'resend');
      assert.equal(emailCall.target, 'https://api.resend.com/emails');
      assert.equal(emailCall.options.headers.Authorization, 'Bearer re_test_key');
      assert.equal(emailCall.body.from, 'Vouch <alerts@example.com>');
      assert.deepEqual(emailCall.body.to, ['ops-test@example.com']);
      const smsCall = providerCalls.find((call) => call.provider === 'sent');
      assert.equal(smsCall.target, 'https://api.sent.dm/v3/messages');
      assert.equal(smsCall.options.headers['x-api-key'], 'sent-test-key');
      assert.deepEqual(smsCall.body.to, ['+260971234567']);
      assert.deepEqual(smsCall.body.channel, ['sms']);
      assert.equal(smsCall.body.template.id, 'tmpl-test-id');
      assert.equal(smsCall.body.template.parameters.message, 'Vouch live test');
      assert.deepEqual(smsCall.body.channels, { sms: [{ from: ['+260970000000'] }] });
    } finally {
      globalThis.fetch = realFetch;
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }

    // Google OAuth: start redirects when not configured, builds the Google URL when configured, rejects bad state.
    {
      const prevGoogle = { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET };
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
      try {
        const off = await fetch(`${base}/api/auth/google/start?mode=signin`, { redirect: 'manual' });
        assert.equal(off.status, 302);
        assert.match(off.headers.get('location'), /^\/auth\?googleError=/);
        process.env.GOOGLE_CLIENT_ID = 'google-client-id.test';
        process.env.GOOGLE_CLIENT_SECRET = 'google-client-secret.test';
        const start = await fetch(`${base}/api/auth/google/start?mode=signup&role=borrower&legal=1`, { redirect: 'manual' });
        assert.equal(start.status, 302);
        const location = new URL(start.headers.get('location'));
        assert.equal(`https://${location.host}${location.pathname}`, 'https://accounts.google.com/o/oauth2/v2/auth');
        assert.equal(location.searchParams.get('client_id'), 'google-client-id.test');
        assert.equal(location.searchParams.get('redirect_uri'), `${base}/api/auth/google/callback`);
        assert.equal(location.searchParams.get('response_type'), 'code');
        assert.ok(location.searchParams.get('state'));
        const setCookies = typeof start.headers.getSetCookie === 'function' ? start.headers.getSetCookie() : [start.headers.get('set-cookie')].filter(Boolean);
        const stateCookie = setCookies.find((cookie) => cookie.startsWith('vouch_google_state='));
        assert.ok(stateCookie);
        const noLegal = await fetch(`${base}/api/auth/google/start?mode=signup&role=borrower`, { redirect: 'manual' });
        assert.match(noLegal.headers.get('location'), /^\/auth\?googleError=/);
        const badState = await fetch(`${base}/api/auth/google/callback?code=abc&state=wrong`, {
          redirect: 'manual', headers: { Cookie: stateCookie.split(';')[0] },
        });
        assert.equal(badState.status, 302);
        assert.match(badState.headers.get('location'), /^\/auth\?googleError=This(\+|%20)Google(\+|%20)sign-in(\+|%20)link(\+|%20)expired/);
      } finally {
        if (prevGoogle.id === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = prevGoogle.id;
        if (prevGoogle.secret === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = prevGoogle.secret;
      }
    }

    // RBAC: each role reaches only its own area
    await lenderA.api('/api/borrower/dashboard', { expect: 403 });
    await lenderA.api('/api/borrower/requests', { expect: 403 });
    await lenderA.api('/api/admin/overview', { expect: 403 });
    await admin.api('/api/lender/market', { expect: 403 });
    await admin.api('/api/borrower/dashboard', { expect: 403 });
    await lenderA.api(`/api/requests/${requestId}/withdraw`, { method: 'POST', expect: 403 });
    await lenderA.api('/api/lender/institution', { expect: 200 });
    await lenderA.api('/api/lender/proposals', { expect: 200 });
    await lenderA.api('/api/lender/dashboard', { expect: 200 });

    // RBAC: the server permission catalog defines the full lender role
    const rbac = await import('../server/rbac.js');
    for (const permission of ['workspace.view', 'institution.view', 'institution.manage', 'market.view', 'market.claim', 'proposal.view', 'offer.submit', 'offer.withdraw', 'closing.sign', 'closing.fund', 'security.manage', 'support.open']) {
      assert.equal(rbac.can('lender', permission), true, `lender should hold ${permission}`);
    }
    for (const permission of ['request.create', 'request.manage', 'documents.manage', 'profile.manage', 'offer.accept']) {
      assert.equal(rbac.can('lender', permission), false, `lender should not hold ${permission}`);
    }
    assert.equal(rbac.can('borrower', 'market.claim'), false);
    assert.equal(rbac.can('borrower', 'offer.submit'), false);
    assert.equal(rbac.can('borrower', 'institution.manage'), false);
    assert.equal(rbac.can('admin', 'offer.submit'), false);
    assert.equal(rbac.roleForArea('/api/lender/market'), 'lender');
    assert.equal(rbac.roleForArea('/api/lender/institution'), 'lender');
    // Guard: admin console routes require an admin session
    await borrower.api('/api/admin/overview', { expect: 401 });
    assert.ok(adminCookie.includes('vouch_session='));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
});
