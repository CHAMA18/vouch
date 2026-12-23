import crypto from 'node:crypto';
import net from 'node:net';

const FALLBACK_SECRET = 'vouch-local-development-encryption-key-change-in-production';

function deriveKey(secret) {
  return crypto.scryptSync(String(secret), 'vouch-vault-v1', 32);
}

function rawSecret() {
  return process.env.DOCUMENT_ENCRYPTION_KEY || process.env.APP_ENCRYPTION_KEY || FALLBACK_SECRET;
}

export function getVaultKey() {
  const secret = String(rawSecret()).trim();
  if (/^[0-9a-fA-F]{64}$/.test(secret)) return Buffer.from(secret, 'hex');
  try {
    const b64 = Buffer.from(secret, 'base64');
    if (b64.length === 32) return b64;
  } catch { /* fall through to scrypt */ }
  return deriveKey(secret);
}

export function hasProductionVaultKey() {
  return Boolean(process.env.DOCUMENT_ENCRYPTION_KEY || process.env.APP_ENCRYPTION_KEY);
}

export function encryptBuffer(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(Buffer.from(plain)), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { ciphertext, iv: iv.toString('hex'), tag: tag.toString('hex') };
}

export function decryptBuffer(ciphertext, ivHex, tagHex, version = 1) {
  if (!ciphertext) return Buffer.alloc(0);
  if (!version || version < 1) return Buffer.from(ciphertext);
  if (!ivHex || !tagHex) throw new Error('Encrypted document is missing its integrity data.');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getVaultKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext)), decipher.final()]);
}

export function encryptText(text) {
  const encrypted = encryptBuffer(Buffer.from(String(text ?? ''), 'utf8'));
  return `v1:${encrypted.iv}:${encrypted.tag}:${encrypted.ciphertext.toString('base64')}`;
}

export function decryptText(value) {
  const text = String(value ?? '');
  if (!text.startsWith('v1:')) return text;
  const [, iv, tag, data] = text.split(':');
  return decryptBuffer(Buffer.from(data, 'base64'), iv, tag, 1).toString('utf8');
}

export function maskSecret(value) {
  const raw = String(value ?? '');
  if (raw.length <= 4) return '••••';
  return `${'•'.repeat(Math.min(8, raw.length - 4))}${raw.slice(-4)}`;
}

export const ALLOWED_MIME = {
  'application/pdf': '.pdf',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
};

export function validateMagic(buffer, mime) {
  if (!buffer || buffer.length < 8) return false;
  if (mime === 'application/pdf') return buffer.subarray(0, 5).toString('latin1') === '%PDF-';
  if (mime === 'image/png') {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
      && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a;
  }
  if (mime === 'image/jpeg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === 'image/webp') return buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP';
  return false;
}

async function scanWithClamAv(buffer, timeoutMs = 6000) {
  const host = process.env.CLAMD_HOST;
  if (!host) return null;
  const port = Number(process.env.CLAMD_PORT) || 3310;
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const chunks = [];
    const finish = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(timeoutMs, () => finish({ error: 'ClamAV scan timed out.' }));
    socket.on('error', (error) => finish({ error: error.message }));
    socket.on('connect', () => {
      socket.write('zINSTREAM\0');
      const size = Buffer.alloc(4);
      size.writeUInt32BE(buffer.length, 0);
      socket.write(size);
      socket.write(buffer);
      socket.write(Buffer.alloc(4));
    });
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('end', () => {
      const response = Buffer.concat(chunks).toString('utf8');
      if (/FOUND/i.test(response)) return finish({ clean: false, engine: 'clamav', details: { response } });
      if (/OK/i.test(response)) return finish({ clean: true, engine: 'clamav', details: { response } });
      return finish({ error: response.slice(0, 200) || 'Unexpected ClamAV response.' });
    });
  });
}

async function lookupVirusTotal(buffer, hash) {
  const apiKey = process.env.VIRUSTOTAL_API_KEY;
  if (!apiKey) return null;
  try {
    const response = await fetch(`https://www.virustotal.com/api/v3/files/${hash}`, {
      headers: { 'x-apikey': apiKey },
      signal: AbortSignal.timeout(6000),
    });
    if (response.status === 404) return { clean: true, engine: 'virustotal', details: { note: 'Hash not known; heuristic scan used.' } };
    if (!response.ok) return { error: `VirusTotal returned ${response.status}.` };
    const data = await response.json();
    const stats = data?.data?.attributes?.last_analysis_stats || {};
    const malicious = Number(stats.malicious || 0) + Number(stats.suspicious || 0);
    return { clean: malicious === 0, engine: 'virustotal', details: { stats, permalink: `https://www.virustotal.com/gui/file/${hash}` } };
  } catch (error) {
    return { error: error?.message || 'VirusTotal lookup failed.' };
  }
}

// Heuristic scanner plus optional ClamAV and VirusTotal. Uploads that fail the
// heuristic or an external engine are rejected before they are stored.
export async function scanBuffer(buffer, mime) {
  const details = { checks: [] };
  if (!validateMagic(buffer, mime)) {
    return { clean: false, engine: 'signature', details: { reason: 'File content does not match its declared type.' } };
  }
  details.checks.push('magic-ok');
  const latin = buffer.subarray(0, Math.min(buffer.length, 512 * 1024)).toString('latin1');
  if (latin.includes('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE')) {
    return { clean: false, engine: 'signature', details: { reason: 'Known malware test signature found.' } };
  }
  if (mime === 'application/pdf') {
    const suspicious = ['/JavaScript', '/JS', '/Launch', '/OpenAction', '/EmbeddedFile', '/SubmitForm', '/RichMedia'];
    const found = suspicious.filter((token) => latin.includes(token));
    if (found.length) {
      return { clean: false, engine: 'heuristic', details: { reason: 'Active or embedded content found in the PDF.', tokens: found } };
    }
    details.checks.push('pdf-passive');
  }
  const hash = crypto.createHash('sha256').update(buffer).digest('hex');
  details.sha256 = hash;

  const clam = await scanWithClamAv(buffer).catch((error) => ({ error: error.message }));
  if (clam && !clam.error) return { clean: clam.clean, engine: clam.engine, details: { ...details, ...clam.details } };
  if (clam?.error) details.clamavError = clam.error;

  const vt = await lookupVirusTotal(buffer, hash);
  if (vt && !vt.error) return { clean: vt.clean, engine: vt.engine, details: { ...details, ...vt.details } };
  if (vt?.error) details.virustotalError = vt.error;

  return { clean: true, engine: 'heuristic', details };
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// A watermarked HTML preview. The watermark is applied by the server-owned
// preview page and repeats the viewer identity and time over the file.
export function previewHtml({ doc, viewer, token, rawUrl, expiresAt, requestRef }) {
  const safe = (value) => escapeHtml(value);
  const isImage = ['image/png', 'image/jpeg', 'image/webp'].includes(doc.mime_type);
  const stamp = `VOUCH • ${safe(viewer.name)} • ${safe(viewer.email)} • ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC${requestRef ? ` • ${safe(requestRef)}` : ''}`;
  const marks = Array.from({ length: 18 }).map(() => `<span>${stamp}</span>`).join('');
  const media = isImage
    ? `<img src="${rawUrl}" alt="Watermarked preview of ${safe(doc.title)}" />`
    : `<iframe src="${rawUrl}" title="Watermarked preview of ${safe(doc.title)}"></iframe>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<link rel="icon" href="/favicon.ico" sizes="any" />
<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
<title>Preview: ${safe(doc.title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; background: #0b1611; color: #eef3ea; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; min-height: 100vh; }
  header { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; padding: 12px 16px; background: #08120e; border-bottom: 1px solid rgba(255,255,255,.12); font-size: 12px; }
  header strong { font-size: 13px; }
  header span { color: rgba(238,243,234,.6); }
  .stage { position: relative; min-height: calc(100vh - 52px); overflow: hidden; background: #101a15; }
  .media { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
  .media img { max-width: 100%; max-height: calc(100vh - 52px); object-fit: contain; }
  .media iframe { width: 100%; height: calc(100vh - 52px); border: 0; background: #fff; }
  .watermark { pointer-events: none; position: absolute; inset: -30%; display: flex; flex-wrap: wrap; align-content: center; justify-content: center; gap: 46px 24px; transform: rotate(-28deg); opacity: .22; z-index: 5; overflow: hidden; }
  .watermark span { white-space: nowrap; font-size: 12px; font-weight: 800; color: #c8f169; mix-blend-mode: difference; letter-spacing: .03em; }
  .badge { position: fixed; left: 14px; bottom: 14px; z-index: 10; background: rgba(8,18,14,.88); border: 1px solid rgba(200,241,105,.35); color: #d8f79a; padding: 8px 12px; border-radius: 8px; font-size: 11px; font-weight: 700; }
  @media print { .watermark { opacity: .35; } .badge { display: none; } }
</style>
</head>
<body>
<header><strong>${safe(doc.title)}</strong><span>${safe(doc.kind)} • viewed by ${safe(viewer.name)} (${safe(viewer.email)}) • link expires ${safe(new Date(expiresAt).toISOString().slice(0, 16).replace('T', ' '))} UTC</span></header>
<div class="stage">
  <div class="media">${media}</div>
  <div class="watermark" aria-hidden="true">${marks}</div>
  <div class="badge">Watermarked preview • every access is logged</div>
</div>
</body>
</html>`;
}
