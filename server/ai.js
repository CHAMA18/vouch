// AI document scanner. Reads an uploaded proof file with an OpenAI-compatible
// vision model and returns the proof type, month covered and key facts.
// When no API key is configured, a local heuristic scanner reads the file name
// so uploads still work and the form can fill the proof type.

import jpeg from 'jpeg-js';

const DOC_KINDS = ['payslip', 'contract', 'deal', 'bank_statement', 'other'];
const KIND_LABELS = { payslip: 'Payslip', contract: 'Contract', deal: 'Signed deal', bank_statement: 'Bank statement', other: 'Document' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH_PATTERN = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const MAX_FIELDS = 12;
const MAX_FIELD_CHARS = 120;

const DEFAULT_CLOUDFLARE_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct';

function cloudflareConfig() {
  const accountId = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiKey = String(process.env.CLOUDFLARE_API_TOKEN || process.env.CF_API_TOKEN || '').trim();
  if (!accountId || !apiKey) return null;
  return {
    apiKey,
    accountId,
    model: String(process.env.CLOUDFLARE_AI_MODEL || process.env.AI_MODEL || DEFAULT_CLOUDFLARE_MODEL).trim(),
  };
}

export function aiConfig() {
  const directKey = String(process.env.OPENAI_API_KEY || process.env.AI_API_KEY || '').trim();
  const gatewayToken = String(process.env.NEON_AI_GATEWAY_TOKEN || '').trim();
  const gatewayHost = String(process.env.NEON_AI_GATEWAY_BASE_URL || '').trim().replace(/\/+$/, '');
  const explicitBase = String(process.env.OPENAI_BASE_URL || '').trim().replace(/\/+$/, '');
  const cloudflare = cloudflareConfig();
  const useCloudflare = !directKey && Boolean(cloudflare);
  const useGateway = !directKey && !useCloudflare && Boolean(gatewayToken && gatewayHost);
  const apiKey = directKey || (useCloudflare ? cloudflare.apiKey : useGateway ? gatewayToken : '');
  const baseUrl = explicitBase || (useCloudflare
    ? `https://api.cloudflare.com/client/v4/accounts/${cloudflare.accountId}/ai/v1`
    : useGateway ? `${gatewayHost}/v1` : 'https://api.openai.com/v1');
  const provider = !apiKey ? 'none' : useCloudflare ? 'cloudflare' : useGateway ? 'neon-gateway' : explicitBase ? 'openai-compatible' : 'openai';
  const model = useCloudflare
    ? cloudflare.model
    : process.env.OPENAI_MODEL || process.env.AI_MODEL || (useGateway ? 'glm-5-3-flash' : 'gpt-4o-mini');
  return {
    apiKey,
    baseUrl,
    model,
    provider,
    configured: Boolean(apiKey),
    accountId: useCloudflare ? cloudflare.accountId : undefined,
  };
}

// A second, optional AI provider is tried when the first one fails or hits its daily limit.
// Configure it with AI_FALLBACK_API_KEY, AI_FALLBACK_BASE_URL and AI_FALLBACK_MODEL.
export function aiCandidates() {
  const config = aiConfig();
  const list = [];
  if (config.configured) {
    list.push({ provider: config.provider, apiKey: config.apiKey, baseUrl: config.baseUrl, model: config.model, accountId: config.accountId });
  }
  const fallbackKey = String(process.env.AI_FALLBACK_API_KEY || '').trim();
  if (fallbackKey) {
    list.push({
      provider: String(process.env.AI_FALLBACK_PROVIDER || 'fallback').trim(),
      apiKey: fallbackKey,
      baseUrl: String(process.env.AI_FALLBACK_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, ''),
      model: String(process.env.AI_FALLBACK_MODEL || 'gpt-4o-mini').trim(),
    });
  }
  return list;
}

export function aiScannerInfo() {
  const config = aiConfig();
  const candidates = aiCandidates();
  const primary = candidates[0] || null;
  const configured = candidates.length > 0;
  return {
    configured,
    engine: configured ? 'ai' : 'heuristic',
    provider: primary?.provider || 'none',
    model: primary?.model || '',
    providers: candidates.map((item) => item.provider),
    fallbackConfigured: candidates.length > 1,
  };
}

export function monthLabel(period) {
  if (!/^\d{4}-\d{2}$/.test(String(period || ''))) return '';
  const [year, month] = String(period).split('-').map(Number);
  if (month < 1 || month > 12) return '';
  return `${MONTHS[month - 1]} ${year}`;
}

function periodFromText(text) {
  const value = String(text || '');
  const monthFirst = value.match(new RegExp(`\\b${MONTH_PATTERN}[a-z]*[\\s,._-]*(\\d{4})\\b`, 'i'));
  if (monthFirst) {
    const month = MONTHS.findIndex((name) => name.toLowerCase().startsWith(monthFirst[1].toLowerCase().slice(0, 3))) + 1;
    if (month) return `${monthFirst[2]}-${String(month).padStart(2, '0')}`;
  }
  const isoFirst = value.match(/\b(20\d{2})[-_/ ](0[1-9]|1[0-2])\b/);
  if (isoFirst) return `${isoFirst[1]}-${isoFirst[2]}`;
  return '';
}

function kindFromText(text) {
  const value = String(text || '').toLowerCase();
  if (/payslip|pay\s*slip|salary|payroll|pay\s*stub/.test(value)) return 'payslip';
  if (/bank\s*statement|statement|account\s*history/.test(value)) return 'bank_statement';
  if (/contract|employment|agreement/.test(value)) return 'contract';
  if (/signed\s*deal|deal|invoice|client|quote/.test(value)) return 'deal';
  return '';
}

export function heuristicDocumentScan({ filename = '', mimeType = '', sizeBytes = 0 } = {}) {
  const base = String(filename).replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const kind = kindFromText(base) || '';
  const period = periodFromText(base);
  const month = monthLabel(period);
  const title = kind && month ? `${KIND_LABELS[kind]}, ${month}` : base.slice(0, 100) || KIND_LABELS[kind || 'other'];
  return {
    ok: true,
    engine: 'heuristic',
    configured: false,
    kind: kind || '',
    title,
    period,
    issuer: '',
    summary: period ? `Detected from the file name. Month: ${month}.` : 'Detected from the file name. Check the type before you add this file.',
    confidence: kind ? 0.4 : 0,
    fields: {},
    file: { mimeType, sizeBytes },
  };
}

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function cleanScan(raw) {
  const out = {};
  const data = raw && typeof raw === 'object' ? raw : {};
  out.kind = DOC_KINDS.includes(data.kind) ? data.kind : '';
  out.period = /^\d{4}-(0[1-9]|1[0-2])$/.test(String(data.period || '')) ? String(data.period) : '';
  out.title = cleanText(data.title, 100);
  out.issuer = cleanText(data.issuer, 80);
  out.summary = cleanText(data.summary, 280);
  const confidence = Number(data.confidence);
  out.confidence = Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0;
  out.fields = {};
  if (data.fields && typeof data.fields === 'object') {
    for (const [key, value] of Object.entries(data.fields).slice(0, MAX_FIELDS)) {
      if (value === null || value === undefined) continue;
      if (typeof value !== 'string' && typeof value !== 'number') continue;
      const text = cleanText(value, MAX_FIELD_CHARS);
      if (text) out.fields[cleanText(key, 30).replace(/[^a-zA-Z0-9 _.-]/g, '') || 'field'] = text;
    }
  }
  return out;
}

function documentContent(buffer, mimeType, filename) {
  const base64 = buffer.toString('base64');
  if (mimeType === 'application/pdf') {
    return { type: 'file', file: { filename: filename || 'document.pdf', file_data: `data:application/pdf;base64,${base64}` } };
  }
  return { type: 'image_url', image_url: { url: `data:${mimeType};base64,${base64}` } };
}

async function cloudflarePdfText(config, buffer, filename) {
  const form = new FormData();
  form.append('files', new Blob([buffer], { type: 'application/pdf' }), filename || 'document.pdf');
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${config.accountId}/ai/tomarkdown`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.apiKey}` },
    signal: AbortSignal.timeout(10000),
    body: form,
  });
  if (!response.ok) throw new Error(`PDF text extraction returned ${response.status}`);
  const data = await response.json();
  const first = Array.isArray(data?.result) ? data.result[0] : null;
  if (!first || first.format === 'error') return '';
  const raw = String(first.data || '');
  const marker = /^##\s+Contents\s*$/m.exec(raw);
  const body = marker ? raw.slice(marker.index + marker[0].length) : raw;
  return body
    .replace(/^###\s+Page\s+\d+\s*$/gm, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 12000);
}

const MAX_PDF_IMAGE_PAGES = 3;
const MAX_PDF_PAGE_EDGE = 1600;
let pdfiumLibraryPromise = null;

async function pdfiumLibrary() {
  if (!pdfiumLibraryPromise) {
    pdfiumLibraryPromise = import('@hyzyla/pdfium/inline')
      .then(({ PDFiumLibrary }) => PDFiumLibrary.init({ disableBase64Warning: true }))
      .catch((error) => {
        pdfiumLibraryPromise = null;
        throw error;
      });
  }
  return pdfiumLibraryPromise;
}

async function pdfPageImages(buffer) {
  const library = await pdfiumLibrary();
  const document = await library.loadDocument(new Uint8Array(buffer));
  try {
    const pageCount = document.getPageCount();
    const images = [];
    for (let index = 0; index < Math.min(pageCount, MAX_PDF_IMAGE_PAGES); index += 1) {
      const page = document.getPage(index);
      try {
        const { originalWidth, originalHeight } = page.getOriginalSize();
        const longest = Math.max(originalWidth || 612, originalHeight || 792);
        const scale = Math.max(0.5, Math.min(2, MAX_PDF_PAGE_EDGE / longest));
        const rendered = await page.render({ scale, render: 'bitmap' });
        if (!rendered?.data?.length) continue;
        const encoded = jpeg.encode({ data: Buffer.from(rendered.data), width: rendered.width, height: rendered.height }, 82);
        if (!encoded?.data?.length) continue;
        images.push(`data:image/jpeg;base64,${Buffer.from(encoded.data).toString('base64')}`);
      } finally {
        page.close();
      }
    }
    return { images, pageCount };
  } finally {
    document.destroy();
  }
}

const SYSTEM_PROMPT = [
  'You are a document scanner for Vouch, a loan marketplace in Zambia. Read the attached proof document and return one JSON object only.',
  'Use this shape:',
  '{"kind":"payslip|contract|deal|bank_statement|other","period":"YYYY-MM or empty","title":"short title under 80 characters, for example Payslip, November 2026","issuer":"employer, bank or client name or empty","summary":"one short sentence with the key facts","confidence":0.0,"fields":{}}',
  'Rules:',
  '- kind payslip: proof of pay. Put employer, employeeName, grossPay, netPay, currency in fields. period is the month paid.',
  '- payslip deductions: read every deduction line. For each debt or repayment deduction (for example loan repayment, salary advance, garnishee, credit union, microfinance, hire purchase), add a field with a short clear key and the amount as shown, for example loanRepayment or salaryAdvance.',
  '- payslip totals: add totalDeductions when the payslip shows total deductions. Add existingDebt as the total monthly amount taken for loan or debt repayments. Do not count tax, pension or insurance as existing debt. Use an empty string when no debt deduction is shown.',
  '- When a payslip shows debt deductions, state the total existing debt in the summary.',
  '- kind bank_statement: bank account statement. Put bankName, accountName, statementFrom, statementTo, closingBalance in fields. period is the month of statementTo.',
  '- kind contract: employment or work contract. Put employer, employeeName, startDate in fields.',
  '- kind deal: signed client deal, agreement or invoice. Put clientName, amount in fields.',
  '- kind other: any other proof document.',
  '- Use the exact words in the document. Do not guess. Use an empty string when a value is not shown.',
  '- Every field value must be a short string or number, not a list or object.',
  '- Show money with its currency code when shown, for example ZMW 12,400.00. Mask account numbers to the last 4 digits.',
  '- Write titles and summaries in simple English.',
].join('\n');

async function scanWithCandidate(config, { buffer, mimeType, filename, fallback }) {
  const apiKey = config.apiKey;
  const baseUrl = config.baseUrl;
  {
    const isCloudflare = config.provider === 'cloudflare';
    let userContent;
    if (isCloudflare && mimeType === 'application/pdf') {
      let text = '';
      try {
        text = await cloudflarePdfText(config, buffer, filename);
      } catch {
        text = '';
      }
      if (text.length >= 20) {
        userContent = [
          { type: 'text', text: `Scan this file: ${filename || 'document'}. Return the JSON object only.\n\nDocument text:\n${text}` },
        ];
      } else {
        const { images, pageCount } = await pdfPageImages(buffer);
        if (!images.length) throw new Error('No readable text or pages were found in this PDF');
        const note = pageCount > images.length
          ? `Pages 1 to ${images.length} of ${pageCount} are attached as images.`
          : `Attached as ${images.length} page ${images.length === 1 ? 'image' : 'images'}.`;
        userContent = [
          { type: 'text', text: `Scan this file: ${filename || 'document'}. ${note} Return the JSON object only.` },
          ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
        ];
      }
    } else {
      userContent = [
        { type: 'text', text: `Scan this file: ${filename || 'document'}. Return the JSON object only.` },
        documentContent(buffer, mimeType, filename),
      ];
    }
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(22000),
      body: JSON.stringify({
        model: info.model,
        temperature: 0,
        max_tokens: isCloudflare ? 900 : 700,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: SYSTEM_PROMPT },
          { role: 'user', content: userContent },
        ],
      }),
    });
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 220);
      throw new Error(`AI scanner returned ${response.status}${detail ? `: ${detail}` : ''}`);
    }
    const data = await response.json();
    const content = data?.choices?.[0]?.message?.content;
    const text = Array.isArray(content) ? content.map((part) => part?.text || '').join('') : String(content || '');
    const jsonText = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    const scan = cleanScan(JSON.parse(jsonText));
    const kind = scan.kind || fallback.kind || 'other';
    const period = scan.period || fallback.period || '';
    const month = monthLabel(period);
    return {
      ok: true,
      engine: 'ai',
      configured: true,
      model: config.model,
      provider: config.provider,
      kind,
      title: scan.title || (month ? `${KIND_LABELS[kind] || 'Document'}, ${month}` : fallback.title),
      period,
      issuer: scan.issuer,
      summary: scan.summary || fallback.summary,
      confidence: scan.confidence,
      fields: scan.fields,
      file: { mimeType, sizeBytes: buffer?.length || 0 },
    };
  }
}

export async function scanDocument({ buffer, mimeType, filename }) {
  const candidates = aiCandidates();
  const info = aiScannerInfo();
  const fallback = heuristicDocumentScan({ filename, mimeType, sizeBytes: buffer?.length || 0 });
  if (!candidates.length) return fallback;
  let lastError = null;
  for (const candidate of candidates) {
    try {
      return await scanWithCandidate(candidate, { buffer, mimeType, filename, fallback });
    } catch (error) {
      lastError = error;
      console.error(`AI scanner (${candidate.provider}) failed:`, String(error?.message || error).slice(0, 200));
    }
  }
  return {
    ...fallback,
    ok: true,
    engine: 'heuristic',
    configured: true,
    model: info.model,
    error: `AI scan could not read this file (${String(lastError?.message || 'scan failed').slice(0, 160)}). Basic scan used.`,
  };
}
