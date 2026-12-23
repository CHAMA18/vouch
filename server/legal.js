// Published legal and consent documents. One source of truth for the app and API.
// These documents include Zambia-specific review notes and are not a substitute for advice from a Zambian legal practitioner.

export const LEGAL_VERSION = '2026-12-23';
export const LEGAL_OPERATOR = 'Vouch Zambia (the operator of vouch-seven-phi.vercel.app)';

const REVIEW_NOTE = 'Zambia review note: before launch with a licensed lender, a Zambian legal practitioner should confirm the Data Protection Act No. 3 of 2021, the Cyber Security and Cyber Crimes Act No. 2 of 2021, the Banking and Financial Services Act No. 7 of 2017, the Securities Act No. 41 of 2016, the Competition and Consumer Protection Act No. 24 of 2010, and National Payment Systems rules apply as described. This page records the planned controls and open review points.';

export const LEGAL_DOCUMENTS = {
  terms: {
    slug: 'terms',
    title: 'Terms of Service',
    version: LEGAL_VERSION,
    effectiveDate: '23 December 2026',
    summary: 'The rules for using Vouch, a marketplace that lets registered lending institutions send written proposals to borrowers in Zambia.',
    sections: [
      { heading: '1. What Vouch does', paragraphs: ['Vouch is a technology platform. Vouch does not lend money, does not set rates, does not take a fee from a borrower, and does not hold client funds. Registered lending institutions decide whether to make an offer. Borrowers decide which live offer to accept.', 'Vouch earns revenue from lenders through the fees in section 6. Vouch is not a bank, a deposit-taking institution, a credit bureau or a financial adviser.'] },
      { heading: '2. Eligibility and accounts', paragraphs: ['You must be at least 18 years old and give accurate information. You must keep your login details, one-time codes and recovery codes private. You must tell us at once if you believe someone else has access to your account.', 'Lending institutions must complete verification before they can claim a first look or submit a proposal. Vouch may pause or close an account that is unverified, suspended, or connected to fraud or abuse.'] },
      { heading: '3. How the marketplace works', paragraphs: ['A borrower publishes one request with a requested amount, term, purpose and proof documents. The first verified lender to claim gets a 15-minute first look. After that window ends, every verified lender may bid.', 'The first accepted live offer closes the request. Once accepted, the request cannot be withdrawn and the borrower and winning lender must complete the closing checklist: signatures, funding proof and the repayment schedule.'] },
      { heading: '4. Offers and disclosures', paragraphs: ['Every proposal must show the amount, nominal rate, term, origination fee, monthly payment, APR including fees and total amount payable. Only written terms on the platform count. Side agreements or changes outside the platform are not supported.', 'Borrowers and lenders can chat inside Vouch about a request. Keep deal talk on the platform. Do not share passwords, pay fees, or pressure anyone to move off Vouch. Messages may be reviewed by Vouch operations for safety, disputes and legal duties.', 'Lenders must follow all Zambian licensing, consumer protection and anti-money-laundering rules that apply to them.'] },
      { heading: '5. Closing and repayment', paragraphs: ['Accepting an offer creates a binding record of the agreed terms between the borrower and the lender. The closing checklist records electronic signatures, proof of funding and the repayment schedule. Repayment is made directly to the lender under the lender’s own agreement.', 'A lender must not charge a fee that was not disclosed in its accepted proposal.'] },
      { heading: '6. Fees and revenue', paragraphs: ['Vouch charges fees to lenders only. Vouch does not charge a fee to a borrower. Vouch uses a hybrid model with a success fee and a lender workspace fee.', 'Success fee. Vouch charges a success fee of 1% to 3% of the funded loan amount, with a minimum fee. The exact rate and minimum fee for each lender are in that lender’s fee schedule. Example: a K20,000 loan with a 2% success fee gives a fee of K400.', 'Lender workspace fee. Vouch may charge each lender a small monthly listing or workspace fee. For new lenders, Vouch may instead ask for a refundable deposit. The lender contract states which one applies and the amount. This fee covers platform costs when deal volume is low.', 'Fee trigger. A loan is “funded” when the lender disburses the loan and confirms the funding on Vouch. The success fee is due at that point. The lender contract sets the payment terms for fees and the notice Vouch gives before a fee changes.'] },
      { heading: '7. Documents and prohibited use', paragraphs: ['Use the document vault only for genuine proof of income and related documents that you have the right to share. Do not upload malicious code, another person’s documents without consent, or documents that are altered or forged.', 'Vouch may scan files for malware and may remove content that breaks these terms or the law.'] },
      { heading: '8. Disputes and complaints', paragraphs: ['Use the in-app dispute and complaint process first. Vouch may review the record, ask for information and, where needed, pause an account. Vouch does not decide the legal outcome of a contract between a borrower and a lender.', 'Nothing in these terms removes a right you may have under Zambian law to approach a regulator or a court.'] },
      { heading: '9. Liability and changes', paragraphs: ['Vouch provides the platform on an “as available” basis. Vouch is not responsible for a lender’s decision, a borrower’s repayment, or the acts of another user. Nothing limits liability that cannot be limited by Zambian law.', 'We will publish a new version with an effective date when these terms change. Where required, we will ask you to accept the new version.'] },
      { heading: '10. Governing law', paragraphs: ['These terms are governed by the laws of the Republic of Zambia.'] },
    ],
    reviewNotes: REVIEW_NOTE,
  },
  privacy: {
    slug: 'privacy',
    title: 'Privacy Policy',
    version: LEGAL_VERSION,
    effectiveDate: '23 December 2026',
    summary: 'How Vouch collects, uses, shares, stores and deletes personal data under Zambia’s Data Protection Act No. 3 of 2021.',
    sections: [
      { heading: '1. Who controls your data', paragraphs: [`Vouch operates the marketplace and acts as data controller for account, profile, document and marketplace data. A lending institution that receives your data through a request acts as a separate controller for its own lending records.`] },
      { heading: '2. Data we collect', bullets: ['Account data: name, email address, phone number, password hash, verification status and sign-in records.', 'Borrower profile: location, occupation, employer, employment type, income, debts and repayment headroom.', 'Documents: payslips, contracts, signed deals, bank statements and supporting files, including malware scan results and access logs.', 'Marketplace data: requests, proposals, negotiations, acceptances, closing signatures, funding proof and repayment schedule.', 'Deal chat: messages, shared request documents, read times, message reports and the records linked to a dispute.', 'Identity check data: your full legal name, date of birth, ID type, ID number (encrypted at rest) and review result. Vouch uses it to confirm you are who you say you are before you sign a closing record.', 'Security data: session records, device user agent, IP address, login alerts and audit records.', 'Lender verification data: business registration, tax and licence details, approved contact persons and identity documents.'] },
      { heading: '3. Why we use data', paragraphs: ['We use personal data to create accounts, verify identity, show requests to lenders, calculate offers, close accepted deals, prevent fraud, keep an audit trail, improve reliability and meet legal duties. Our lawful bases under the Data Protection Act include performance of a contract, consent, our legitimate interest in a safe marketplace and compliance with law.'] },
      { heading: '4. Who sees what', bullets: ['Lenders see an anonymous borrower snapshot and documents only under the first-look, open-bidding or winning-lender rules.', 'The winning lender sees the borrower name and email after acceptance so closing can start.', 'Vouch operations staff can view records and documents only through the audited admin console. This includes read-only access to deal chat when a message is reported or a dispute is open.', 'We do not sell personal data. We share data with service providers who host our database, email and SMS alerts, automated document scanning and error monitoring under contract, and with authorities where the law requires it.'] },
      { heading: '5. Security and retention', paragraphs: ['Documents are encrypted at rest, scanned for malware, read by an automated AI document scanner (a contracted service provider) to detect the document type and key facts, and served through short-lived links with watermarked previews. Every file open is logged.', 'We keep account and closing records for as long as the account or contract is active and for the period required by Zambian law. Documents have a retention date. Unattached files can be deleted at any time. You can request account deletion from the privacy page or within the app.', 'Deal chat messages on closed or funded requests are deleted after 24 months. Messages linked to a report or dispute are kept until the case and its legal duties end. Messages are removed from the live page once a request is closed to the reader under the marketplace rules.'] },
      { heading: '6. Your rights', bullets: ['Ask for a copy of your personal data and information about how we use it.', 'Ask us to correct inaccurate data or update your profile.', 'Ask us to delete data that we do not need to keep for law or a live contract.', 'Withdraw consent for optional sharing, alerts or marketing.', 'Object to processing based on legitimate interest and ask us to restrict processing.', 'Complain to the Office of the Data Protection Commissioner in Zambia.'] },
      { heading: '7. Cross-border processing', paragraphs: ['Our hosting and service providers may store data outside Zambia. Where data leaves Zambia, we use contractual and security measures required by the Data Protection Act No. 3 of 2021.'] },
      { heading: '8. Contact', paragraphs: ['Use the data deletion request form or the in-app complaints process. Include your account email so we can verify the request.'] },
    ],
    reviewNotes: REVIEW_NOTE,
  },
  document_sharing: {
    slug: 'document-sharing',
    title: 'Document-Sharing Consent',
    version: LEGAL_VERSION,
    effectiveDate: '23 December 2026',
    summary: 'What you agree to when you attach proof documents to a Vouch request, and the controls that protect them.',
    sections: [
      { heading: '1. What you consent to', paragraphs: ['When you publish a request and attach documents, you consent to Vouch sharing those documents with verified lending institutions only under the marketplace rules: the holder of the active first look, every verified lender during open bidding, and the winning lender after acceptance for closing.', 'You do not consent to lenders browsing your vault or to sharing unrelated documents. Only files you attach to a request are shared for that request.'] },
      { heading: '2. How files are protected', bullets: ['Files are scanned for malware before they enter the vault and rejected if malicious content is found.', 'Files are read by an automated AI scanner to detect the document type, month and key facts (such as employer, net pay or statement period). You can correct the type before you add a file.', 'Files are encrypted at rest with AES-256-GCM and served through short-lived links.', 'Previews carry a watermark with the viewer’s identity and time. Every preview, download and link creation is written to an access log you can read.', 'Access ends when a request is withdrawn, expired to a non-winning lender, or funded with another lender.'] },
      { heading: '3. Your choices and withdrawal', paragraphs: ['You can withdraw a request while it is open. Withdrawing sharing consent after publication stops future sharing but does not undo access already logged or records a lender must keep for its lending file. You can delete unattached documents at any time and request deletion of other data through the privacy process.'] },
      { heading: '4. Lenders’ duties', paragraphs: ['A lender may use shared documents only to assess and close the specific request. A lender must not copy, reuse or disclose the documents for another purpose and must comply with the Data Protection Act No. 3 of 2021.'] },
    ],
    reviewNotes: REVIEW_NOTE,
  },
  lender_disclosures: {
    slug: 'lender-disclosures',
    title: 'Lender Disclosures',
    version: LEGAL_VERSION,
    effectiveDate: '23 December 2026',
    summary: 'Rules and disclosures that every lending institution must accept before claiming a request or submitting a proposal.',
    sections: [
      { heading: '1. Eligibility and authority', paragraphs: ['You confirm that your institution is lawfully registered and, where required, licensed to provide the loans you offer in Zambia. You confirm that the person using this account is an approved contact person with authority to submit proposals.'] },
      { heading: '2. Honest, complete offers', paragraphs: ['Each proposal must disclose the amount, nominal annual rate, term, origination fee, monthly payment, APR including fees and total amount payable. You must not hide a fee, use misleading wording, or offer terms you do not intend to honour while the proposal is live.'] },
      { heading: '3. Same rules for every lender', paragraphs: ['All verified lenders use the same request view, the same first-look window, the same proposal limits and the same closing checklist. Borrower negotiations are structured and recorded for both sides. No lender may ask a borrower to pay a fee to win or to move a deal off the platform.'] },
      { heading: '4. Closing and funding', paragraphs: ['When a borrower accepts your proposal, you must sign the closing record, upload genuine proof of funding, and follow the agreed repayment schedule. You must tell Vouch if funding cannot be completed and respond to a dispute.'] },
      { heading: '5. Data protection and records', paragraphs: ['You may use borrower documents only to assess and close the request. You must keep your own lending records as Zambian law requires and report suspected fraud to Vouch through the dispute process.'] },
      { heading: '6. Suspension', paragraphs: ['Vouch may pause verification, stop new bids or suspend an institution that fails identity checks, breaks these rules, or creates risk for borrowers. Vouch will record the reason and notify the institution.'] },
    ],
    reviewNotes: REVIEW_NOTE,
  },
  complaints: {
    slug: 'complaints',
    title: 'Complaints and Dispute Handling',
    version: LEGAL_VERSION,
    effectiveDate: '23 December 2026',
    summary: 'How to raise a complaint or dispute about a request, proposal, closing, document access or account decision.',
    sections: [
      { heading: '1. What you can complain about', bullets: ['A closing step, signature, funding proof or repayment schedule for an accepted offer.', 'Document access, a watermark, an access log entry or suspected misuse of a file.', 'A lender’s or borrower’s conduct, a misleading proposal or a fee.', 'A verification, suspension or account decision.', 'Privacy or data deletion requests.'] },
      { heading: '2. How to raise a complaint', paragraphs: ['Open Support → Disputes in your workspace and choose the related request and category. Give a clear subject and what outcome you want. You can track every reply in the dispute thread. You can also ask Vouch operations to open a case by contacting the support address shown in the app.'] },
      { heading: '3. What happens next', paragraphs: ['Vouch sends an acknowledgement, reviews the audit record, and may ask both sides for information. Target first response is 2 business days and target resolution is 10 business days. Complex cases that need a lender’s records may take longer; you will be told why.', 'Vouch may pause a payout or account while a fraud or safety concern is reviewed. Vouch records each staff action in the audit trail.'] },
      { heading: '4. Outcome and escalation', paragraphs: ['Vouch can correct records, clarify a closing step, restrict an account or explain a decision. Vouch does not adjudicate the legal debt itself. If you are not satisfied, you may use any right you have under Zambian law, including approaching the relevant regulator or court.'] },
    ],
    reviewNotes: REVIEW_NOTE,
  },
  data_deletion: {
    slug: 'data-deletion',
    title: 'Data Deletion Requests',
    version: LEGAL_VERSION,
    effectiveDate: '23 December 2026',
    summary: 'How to ask Vouch to delete your account and personal data, what is removed, and what must be kept by law.',
    sections: [
      { heading: '1. How to make a request', paragraphs: ['Sign in and use the Data deletion request form, or open Settings → Security → Data deletion. We record the request with your account and email. You can also use the link on this page and we will contact you at the email you give us.'] },
      { heading: '2. What we delete', bullets: ['Your name, phone number, email address, password and login sessions.', 'Borrower profile details and payout destinations.', 'Document file contents in your vault, your closing uploads and their short-lived links.', 'Unread notifications and optional alert preferences.'] },
      { heading: '3. What we may keep', paragraphs: ['We may keep a minimal record of an accepted offer, closing audit entries, funding proof references and dispute records where Zambian law, accounting rules or a live contract requires us to keep evidence. We remove direct identifiers from these records where the law allows it and restrict access to Vouch operations.'] },
      { heading: '4. Timing', paragraphs: ['We verify the request, then aim to complete it within 30 days. We will tell you if a legal hold or a live dispute needs more time. Anonymous analytics that cannot identify you may continue to be used.'] },
    ],
    reviewNotes: REVIEW_NOTE,
  },
  zambia_review: {
    slug: 'zambia-review',
    title: 'Zambia Legal Review Checklist',
    version: LEGAL_VERSION,
    effectiveDate: '23 December 2026',
    summary: 'The specific Zambian legal review questions Vouch has documented for counsel before lender partnerships go live.',
    sections: [
      { heading: 'Data protection', bullets: ['Register or notify the Office of the Data Protection Commissioner as a data controller and appoint a data protection officer if required by the Data Protection Act No. 3 of 2021.', 'Confirm lawful basis wording, data subject request timelines, cross-border transfer terms and breach notification duties.', 'Confirm whether the Zambian data localisation expectations apply to lending documents.'] },
      { heading: 'Lending and licensing', bullets: ['Confirm that Vouch’s activity does not amount to unlicensed banking, deposit-taking, credit bureau or securities business under the Banking and Financial Services Act No. 7 of 2017 or the Securities Act No. 41 of 2016.', 'Require each lender to provide its BoZ, SEC or other licence details and keep evidence in the admin console.', 'Confirm disclosure of APR, fees, total cost and early repayment terms under the Competition and Consumer Protection Act No. 24 of 2010 and any credit marketing rules.'] },
      { heading: 'Contracts and signatures', bullets: ['Confirm that electronic signatures and audit records meet the Electronic Communications and Transactions Act No. 2 of 2021 (or the operative Zambian e-transactions law) and can be produced as evidence.', 'Confirm governing law, dispute resolution, consumer cooling-off and debt collection rules for the lender-borrower agreement.'] },
      { heading: 'Payments and mobile money', bullets: ['Before enabling mobile money or bank payouts, confirm the National Payment Systems Act No. 14 of 2007, Bank of Zambia payment rules and the terms of MTN MoMo, Airtel Money and Zamtel Kwacha or the chosen bank partner.', 'Keep payouts direct between borrower and lender unless a licensed payment provider is contracted.'] },
      { heading: 'Financial crime and cyber security', bullets: ['Adopt anti-money-laundering and know-your-customer procedures aligned with the Financial Intelligence Centre Act No. 10 of 2010 and Zambian AML regulations.', 'Align incident response, logging and reporting with the Cyber Security and Cyber Crimes Act No. 2 of 2021 and the Data Protection Act breach rules.', 'Document identity checks for lenders and approved contact persons.'] },
      { heading: 'Consumer complaints and fair treatment', bullets: ['Confirm complaint timeframes, escalation and record retention.', 'Confirm that borrowers can get a copy of their contract and repayment schedule free of charge.', 'Review all published pages with Zambian counsel and record the reviewer name and date at each release.'] },
    ],
    reviewNotes: 'This checklist is a working document for a qualified Zambian legal practitioner. It is not legal advice and does not replace a formal legal opinion.',
  },
};

export function legalMeta() {
  return Object.values(LEGAL_DOCUMENTS).map((doc) => ({
    slug: doc.slug,
    title: doc.title,
    version: doc.version,
    effectiveDate: doc.effectiveDate,
    summary: doc.summary,
  }));
}

export function getLegalDoc(slug) {
  return LEGAL_DOCUMENTS[String(slug || '').trim()] || null;
}
