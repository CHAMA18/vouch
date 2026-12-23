import test from 'node:test';
import assert from 'node:assert/strict';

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

test('Marketplace flow: new-request alerts, public bidding, live chat, attachments, report, identity check and acceptance', async () => {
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

  try {
    await admin.api('/api/admin/auth/login', { json: { email: process.env.ADMIN_EMAIL, password: process.env.ADMIN_PASSWORD }, expect: 200 });

    // Two lenders sign up first and the admin verifies both institutions, so they can receive new-request alerts
    const setupLender = async (client, name, email) => {
      const res = await client.api('/api/auth/register', {
        json: { name: `${name} Contact`, email, password, role: 'lender', institutionName: name, institutionType: 'Microfinance', phone: '+260977000333', acceptLegal: true }, expect: 201,
      });
      await client.api('/api/auth/verify-email', { json: { token: res.data.devVerificationToken }, expect: 200 });
      await client.api('/api/legal/consents', { json: { type: 'lender_disclosures' }, expect: 200 });
      const institutionId = res.data.institution.id;
      const detail = await admin.api(`/api/admin/institutions/${institutionId}`, { expect: 200 });
      const contactId = detail.data.institution.contacts[0].id;
      await admin.api(`/api/admin/institutions/${institutionId}/contacts/${contactId}`, { method: 'PATCH', json: { approved: true }, expect: 200 });
      await admin.api(`/api/admin/institutions/${institutionId}/review`, { json: { verified: true, notes: 'Marketplace flow test verification.' }, expect: 200 });
      return { institutionId, name };
    };
    const instA = await setupLender(lenderA, `Kwacha Capital ${stamp}`, `market-lender-a-${stamp}@example.com`);
    await setupLender(lenderB, `Zambezi Finance ${stamp}`, `market-lender-b-${stamp}@example.com`);

    // Borrower signs up, verifies email, completes the profile, uploads proof and publishes a request
    const bEmail = `market-borrower-${stamp}@example.com`;
    const bReg = await borrower.api('/api/auth/register', {
      json: { name: 'Chanda Phiri', email: bEmail, password, role: 'borrower', phone: '+260971000222', acceptLegal: true }, expect: 201,
    });
    await borrower.api('/api/auth/verify-email', { json: { token: bReg.data.devVerificationToken }, expect: 200 });
    await borrower.api('/api/profile', {
      method: 'PATCH',
      json: { location: 'Ndola', occupation: 'Nurse', employer: 'Copperbelt Health', employmentType: 'Full-time', monthlyIncomeCents: 1000000, monthlyDebtsCents: 50000 }, expect: 200,
    });
    const upload = await borrower.api('/api/documents', { form: { kind: 'payslip', title: 'October payslip', file: { buffer: PDF, type: 'application/pdf', name: 'payslip-october-2026.pdf' } }, expect: 201 });
    const docId = upload.data.document.id;
    const published = await borrower.api('/api/requests', {
      json: { title: 'Working capital for a shop', purposeCategory: 'Business', note: 'Stock for the busy season', amountCents: 400000, termMonths: 12, offerWindowHours: 24, currencyCode: 'ZMW', documentIds: [docId], shareConsent: true }, expect: 201,
    });
    const requestId = published.data.id;
    const requestRef = published.data.ref;

    // Every verified lender hears about the new request in the app, by email and by SMS
    const alertsA = await lenderA.api('/api/notifications', { expect: 200 });
    assert.ok(alertsA.data.notifications.some((n) => n.type === 'new_request' && n.link === `/lender/requests/${requestId}`));
    assert.ok(alertsA.data.notifications.some((n) => n.type === 'new_request'));
    const outbox = await pool.query(`SELECT channel, kind, status FROM alert_outbox WHERE kind = 'new_request' AND body LIKE $1`, [`%${requestRef}%`]);
    assert.ok(outbox.rows.some((row) => row.channel === 'email'));
    assert.ok(outbox.rows.some((row) => row.channel === 'sms'));

    // First look: lender A claims and bids
    await lenderA.api(`/api/requests/${requestId}/claim`, { method: 'POST', expect: 200 });
    await lenderA.api(`/api/requests/${requestId}/offers`, { json: { amountCents: 400000, rateBps: 1500, termMonths: 12, feeBps: 250, validHours: 24, note: 'First proposal.' }, expect: 201 });
    await lenderB.api(`/api/requests/${requestId}/offers`, { json: { amountCents: 400000, rateBps: 1300, termMonths: 12, feeBps: 150, validHours: 24, note: 'Too early.' }, expect: 409 });

    // Chat needs a proposal: lender B cannot open chat yet
    await lenderB.api(`/api/requests/${requestId}/chat`, { expect: 403 });

    // Lender A starts the chat; the borrower sees the anonymous thread and replies
    const msgA = await lenderA.api(`/api/requests/${requestId}/chat`, { json: { body: 'Hello, I can fund within two working days.' }, expect: 201 });
    assert.equal(msgA.data.message.senderRole, 'lender');
    const borrowerChat0 = await borrower.api(`/api/requests/${requestId}/chat`, { expect: 200 });
    assert.equal(borrowerChat0.data.threads.length, 1);
    assert.equal(borrowerChat0.data.messages[0].body, 'Hello, I can fund within two working days.');
    assert.ok(borrowerChat0.data.attachableDocuments.some((doc) => doc.id === docId));
    const lenderAView = await lenderA.api(`/api/requests/${requestId}/chat`, { expect: 200 });
    assert.equal(lenderAView.data.counterparty.anonymous, true);
    assert.equal(lenderAView.data.counterparty.name, `Applicant #${requestRef.slice(-4)}`);

    // After the first-look window ends, lender B bids lower and the borrower opens a thread with B
    await pool.query(`UPDATE loan_requests SET first_look_expires_at = $1 WHERE id = $2`, [new Date(Date.now() - 60000).toISOString(), requestId]);
    const offerB = await lenderB.api(`/api/requests/${requestId}/offers`, { json: { amountCents: 400000, rateBps: 1150, termMonths: 12, feeBps: 100, validHours: 24, note: 'Lower rate for the shop.' }, expect: 201 });
    const offerBId = offerB.data.offer.id;
    const borrowerChat1 = await borrower.api(`/api/requests/${requestId}/chat`, { expect: 200 });
    assert.equal(borrowerChat1.data.threads.length, 2);
    const bThread = borrowerChat1.data.threads.find((thread) => thread.lender.name.startsWith('Zambezi Finance'));
    assert.ok(bThread);
    assert.ok(borrowerChat1.data.threads.some((thread) => thread.lender.name === instA.name));
    const lenderBId = bThread.lenderId;
    await borrower.api(`/api/requests/${requestId}/chat`, { json: { lenderId: lenderBId, body: 'Can you confirm the monthly payment?' }, expect: 201 });
    const bChat = await lenderB.api(`/api/requests/${requestId}/chat`, { expect: 200 });
    assert.equal(bChat.data.counterparty.anonymous, true);
    assert.ok(bChat.data.messages.some((m) => m.body === 'Can you confirm the monthly payment?'));
    // Borrower's message shows as read once lender B opens the thread
    const borrowerAfterRead = await borrower.api(`/api/requests/${requestId}/chat?lenderId=${lenderBId}`, { expect: 200 });
    const borrowerOwn = borrowerAfterRead.data.messages.find((m) => m.body === 'Can you confirm the monthly payment?');
    assert.equal(borrowerOwn.readByOther, true);

    const msgB = await lenderB.api(`/api/requests/${requestId}/chat`, { json: { body: 'Yes, the payment is shown in the proposal breakdown.' }, expect: 201 });
    assert.equal(msgB.data.message.senderRole, 'lender');
    // Borrower shares a request document in the chat
    const docMsg = await borrower.api(`/api/requests/${requestId}/chat`, { json: { lenderId: lenderBId, body: '', documentId: docId }, expect: 201 });
    assert.equal(docMsg.data.message.document.id, docId);
    const bChat2 = await lenderB.api(`/api/requests/${requestId}/chat`, { expect: 200 });
    assert.ok(bChat2.data.messages.some((m) => m.document && m.document.title === 'October payslip'));

    // Unread counts: borrower has one unread reply from B; lender B has none after reading
    const unreadBorrower = await borrower.api('/api/chat/unread', { expect: 200 });
    assert.ok(unreadBorrower.data.unreadCount >= 1);
    const unreadB = await lenderB.api('/api/chat/unread', { expect: 200 });
    assert.equal(unreadB.data.unreadCount, 0);
    // Opening the thread marks the reply as read
    const borrowerRead = await borrower.api(`/api/requests/${requestId}/chat?lenderId=${lenderBId}`, { expect: 200 });
    assert.ok(borrowerRead.data.messages.some((m) => m.id === msgB.data.message.id));
    const lastBorrowerMessage = borrowerRead.data.messages[borrowerRead.data.messages.length - 1];
    assert.equal(lastBorrowerMessage.readByOther, true);

    // Reporting a message opens a linked, high-priority dispute; a second report is blocked
    const report = await borrower.api(`/api/requests/${requestId}/chat/report`, { json: { messageId: msgA.data.message.id, reason: 'Asked me to pay a fee outside the platform.' }, expect: 201 });
    assert.ok(report.data.disputeRef.startsWith('DSP-'));
    await borrower.api(`/api/requests/${requestId}/chat/report`, { json: { messageId: msgA.data.message.id, reason: 'Same message again.' }, expect: 409 });
    await lenderA.api(`/api/requests/${requestId}/chat/report`, { json: { messageId: msgA.data.message.id, reason: 'Reporting my own message.' }, expect: 400 });
    const reportRow = await pool.query(`SELECT dispute_id, reason FROM deal_message_reports WHERE message_id = $1`, [msgA.data.message.id]);
    assert.equal(reportRow.rows.length, 1);
    assert.ok(reportRow.rows[0].dispute_id);

    // Admin can read every thread but cannot send
    const adminChat = await admin.api(`/api/requests/${requestId}/chat?lenderId=${lenderBId}`, { expect: 200 });
    assert.equal(adminChat.data.role, 'admin');
    assert.equal(adminChat.data.canSend, false);
    assert.equal(adminChat.data.threads.length, 2);
    assert.ok(adminChat.data.messages.some((m) => m.body.includes('payment is shown')));
    await admin.api(`/api/requests/${requestId}/chat`, { json: { lenderId: lenderBId, body: 'Admin should not send.' }, expect: 403 });

    // Chat posts are rate limited: 30 messages a minute
    let limited = false;
    for (let i = 0; i < 31; i += 1) {
      const res = await lenderB.api(`/api/requests/${requestId}/chat`, { json: { body: `Rate limit probe ${i}` } });
      if (res.status === 429) { limited = true; break; }
    }
    assert.equal(limited, true, 'the 31st message inside one minute should be rate limited');

    // Alert outbox holds email alerts for new chat messages
    const chatAlerts = await pool.query(`SELECT channel, kind FROM alert_outbox WHERE kind = 'message'`);
    assert.ok(chatAlerts.rows.some((row) => row.channel === 'email'));
    const unreadNotif = await lenderB.api('/api/notifications', { expect: 200 });
    assert.ok(unreadNotif.data.notifications.some((n) => n.type === 'message' && n.link === `/lender/requests/${requestId}?chat=${lenderBId}`));
    const borrowerNotif = await borrower.api('/api/notifications', { expect: 200 });
    assert.ok(borrowerNotif.data.notifications.some((n) => n.type === 'message' && n.link === `/app/requests/${requestId}?chat=${lenderBId}`));

    // Acceptance: the borrower must verify identity first, then accepts lender B's lower offer
    await borrower.api('/api/identity', { json: { legalName: 'Chanda Phiri', dateOfBirth: '1995-08-21', idType: 'nrc', idNumber: '334455/11/2' }, expect: 200 });
    const pending = await admin.api('/api/admin/identity-checks?status=pending', { expect: 200 });
    const check = pending.data.checks.find((item) => item.accountEmail === bEmail);
    assert.ok(check);
    await admin.api(`/api/admin/identity-checks/${check.id}/review`, { json: { status: 'verified', note: 'Checked against payslip name.' }, expect: 200 });
    const accept = await borrower.api(`/api/offers/${offerBId}/accept`, { method: 'POST', headers: { 'Idempotency-Key': `market-accept-${stamp}` }, expect: 200 });
    assert.ok(accept.data.closingId);

    // Winning lender sees the real borrower name in chat; the losing lender is read-only
    const winnerChat = await lenderB.api(`/api/requests/${requestId}/chat`, { expect: 200 });
    assert.equal(winnerChat.data.counterparty.name, 'Chanda Phiri');
    assert.equal(winnerChat.data.counterparty.anonymous, false);
    assert.equal(winnerChat.data.canSend, true);
    const loserChat = await lenderA.api(`/api/requests/${requestId}/chat`, { expect: 200 });
    assert.equal(loserChat.data.canSend, false);
    await lenderA.api(`/api/requests/${requestId}/chat`, { json: { lenderId: undefined, body: 'Can I still talk?' }, expect: 409 });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await pool.end().catch(() => {});
  }
});
