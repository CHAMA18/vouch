import { api } from './api';

// End-to-end encryption for deal chat.
// Private keys are generated in this browser, stored as non-extractable CryptoKeys in
// IndexedDB, and never sent to the server. The server stores public keys and ciphertext.

export interface E2eeKeyDevice {
  userId: number;
  deviceId: string;
  label: string;
  ecdhPublicJwk: JsonWebKey;
  ecdsaPublicJwk: JsonWebKey;
  fingerprint: string;
  createdAt: string;
  lastSeenAt: string;
  revokedAt: string | null;
}

export interface E2eeEnvelopeKey {
  salt: string;
  iv: string;
  ct: string;
}

export interface E2eeEnvelopeMeta {
  iv: string;
  ct: string;
}

export interface E2eeEnvelope {
  v: 1;
  alg: 'P256-ECDH-HKDF-SHA256-AES256GCM';
  senderUserId: number;
  senderDeviceId: string;
  to: number;
  epk: JsonWebKey;
  iv: string;
  ct: string;
  keys: Record<string, E2eeEnvelopeKey>;
  /** Encrypted attachment metadata and keys. The server cannot read it. */
  meta?: E2eeEnvelopeMeta;
  sigAlg: 'ECDSA-P256-SHA256';
  sig: string;
}

export interface E2eeAttachmentInput {
  name: string;
  mimeType: string;
  bytes: ArrayBuffer;
}

export interface E2eeAttachmentMeta {
  name: string;
  mimeType: string;
  sizeBytes: number;
  iv: string;
  key: string;
}

export interface DecryptedDealEnvelope {
  text: string;
  attachments: E2eeAttachmentMeta[];
}

export interface E2eeIdentity {
  userId: number;
  deviceId: string;
  label: string;
  ecdhPrivateKey: CryptoKey;
  ecdsaPrivateKey: CryptoKey;
  ecdhPublicJwk: JsonWebKey;
  ecdsaPublicJwk: JsonWebKey;
  fingerprint: string;
}

interface StoredIdentity {
  userId: number;
  deviceId: string;
  label: string;
  ecdhPrivateKey: CryptoKey;
  ecdsaPrivateKey: CryptoKey;
  ecdhPublicJwk: JsonWebKey;
  ecdsaPublicJwk: JsonWebKey;
}

const DB_NAME = 'vouch-e2ee-v1';
const STORE = 'identity';
const encoder = new TextEncoder();
const decoder = new TextDecoder();
const ENVELOPE_ALG = 'P256-ECDH-HKDF-SHA256-AES256GCM' as const;
const cache = new Map<number, Promise<E2eeIdentity>>();
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('This browser cannot store encryption keys. Use a modern browser with site storage enabled.'));
        return;
      }
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'userId' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('Could not open secure key storage in this browser.'));
    });
  }
  return dbPromise;
}

async function readStored(userId: number): Promise<StoredIdentity | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).get(userId);
    request.onsuccess = () => resolve((request.result as StoredIdentity | undefined) || null);
    request.onerror = () => reject(new Error('Could not read the encryption key for this browser.'));
  });
}

async function writeStored(record: StoredIdentity): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new Error('Could not save the encryption key in this browser. Enable site data and try again.'));
    tx.onabort = () => reject(new Error('Could not save the encryption key in this browser. Enable site data and try again.'));
  });
}

function bufToB64(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function b64ToBuf(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function publicJwk(jwk: JsonWebKey): JsonWebKey {
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
}

function subtleOrThrow(): SubtleCrypto {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('This browser does not support the encryption needed for secure chat. Open Vouch in a modern browser over HTTPS.');
  }
  return crypto.subtle;
}

function deviceLabel(): string {
  const platform = typeof navigator !== 'undefined' ? (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || '' : '';
  const name = platform || 'Browser';
  return `${name} device`.slice(0, 60);
}

async function createIdentity(userId: number): Promise<StoredIdentity> {
  const subtle = subtleOrThrow();
  const deviceId = crypto.randomUUID();
  const label = deviceLabel();

  const ecdhPair = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const ecdhPublicJwk = publicJwk(await subtle.exportKey('jwk', ecdhPair.publicKey));
  // Re-import the private key as non-extractable so page scripts cannot export it.
  const ecdhPrivateRaw = await subtle.exportKey('jwk', ecdhPair.privateKey);
  const ecdhPrivateKey = await subtle.importKey('jwk', ecdhPrivateRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);

  const ecdsaPair = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const ecdsaPublicJwk = publicJwk(await subtle.exportKey('jwk', ecdsaPair.publicKey));
  const ecdsaPrivateRaw = await subtle.exportKey('jwk', ecdsaPair.privateKey);
  const ecdsaPrivateKey = await subtle.importKey('jwk', ecdsaPrivateRaw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);

  // Drop references to the extractable private material.
  ecdhPrivateRaw.d = undefined;
  ecdsaPrivateRaw.d = undefined;

  const record: StoredIdentity = { userId, deviceId, label, ecdhPrivateKey, ecdsaPrivateKey, ecdhPublicJwk, ecdsaPublicJwk };
  await writeStored(record);
  return record;
}

async function registerDevice(record: StoredIdentity): Promise<E2eeIdentity> {
  const res = await api<{ key: E2eeKeyDevice }>('/api/e2ee/keys', {
    method: 'POST',
    body: JSON.stringify({
      deviceId: record.deviceId,
      label: record.label,
      ecdhPublicJwk: record.ecdhPublicJwk,
      ecdsaPublicJwk: record.ecdsaPublicJwk,
    }),
  });
  return { ...record, fingerprint: res.key.fingerprint };
}

// Load this browser's key pair, create it once if missing, and make sure the public half is registered.
export function ensureIdentity(userId: number): Promise<E2eeIdentity> {
  const cached = cache.get(userId);
  if (cached) return cached;
  const promise = (async () => {
    const stored = (await readStored(userId)) || (await createIdentity(userId));
    return registerDevice(stored);
  })();
  cache.set(userId, promise);
  promise.catch(() => { cache.delete(userId); });
  return promise;
}

// Install a recovered identity (from an encrypted key backup) as this browser's key.
// The previous local device key, if any, is revoked so new messages stop wrapping to it.
export async function installRecoveredIdentity(userId: number, data: {
  deviceId: string;
  label: string;
  ecdhPrivateJwk: JsonWebKey;
  ecdsaPrivateJwk: JsonWebKey;
  ecdhPublicJwk: JsonWebKey;
  ecdsaPublicJwk: JsonWebKey;
}): Promise<E2eeIdentity> {
  const subtle = subtleOrThrow();
  const ecdhPrivateKey = await subtle.importKey('jwk', data.ecdhPrivateJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const ecdsaPrivateKey = await subtle.importKey('jwk', data.ecdsaPrivateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const ecdhPublicJwk = publicJwk(data.ecdhPublicJwk);
  const ecdsaPublicJwk = publicJwk(data.ecdsaPublicJwk);
  const record: StoredIdentity = { userId, deviceId: data.deviceId, label: data.label || 'Recovery key', ecdhPrivateKey, ecdsaPrivateKey, ecdhPublicJwk, ecdsaPublicJwk };
  const previous = await readStored(userId);
  await writeStored(record);
  if (previous && previous.deviceId !== record.deviceId) {
    await api(`/api/e2ee/keys/${encodeURIComponent(previous.deviceId)}`, { method: 'DELETE' }).catch(() => {});
  }
  const canonical = `vouch-e2ee-pub-v1|ecdh|${ecdhPublicJwk.crv}|${ecdhPublicJwk.x}|${ecdhPublicJwk.y}|ecdsa|${ecdsaPublicJwk.crv}|${ecdsaPublicJwk.x}|${ecdsaPublicJwk.y}`;
  const digest = await subtle.digest('SHA-256', encoder.encode(canonical));
  const fingerprint = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  const identity: E2eeIdentity = { ...record, fingerprint };
  cache.set(userId, Promise.resolve(identity));
  return identity;
}

export async function fetchKeyDirectory(userIds: number[]): Promise<E2eeKeyDevice[]> {
  const unique = [...new Set(userIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (!unique.length) return [];
  const res = await api<{ keys: E2eeKeyDevice[] }>(`/api/e2ee/keys?userIds=${unique.join(',')}`);
  return res.keys || [];
}

export async function revokeThisDevice(userId: number): Promise<void> {
  const identity = await ensureIdentity(userId);
  await api(`/api/e2ee/keys/${encodeURIComponent(identity.deviceId)}`, { method: 'DELETE' });
}

function wrapInfo(senderUserId: number, recipientUserId: number, targetUserId: number, targetDeviceId: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`vouch-e2ee-v1-wrap|${senderUserId}|${recipientUserId}|${targetUserId}|${targetDeviceId}`);
}

async function deriveWrapKey(sharedBits: ArrayBuffer, salt: BufferSource, info: BufferSource): Promise<CryptoKey> {
  const subtle = subtleOrThrow();
  const hkdf = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function signingInput(envelope: Pick<E2eeEnvelope, 'v' | 'alg' | 'senderUserId' | 'senderDeviceId' | 'to' | 'epk' | 'iv' | 'ct' | 'keys' | 'meta'>): string {
  const epk = envelope.epk || {};
  const keyParts = Object.keys(envelope.keys || {}).sort().map((keyId) => {
    const entry = envelope.keys[keyId];
    return `${keyId}:${entry?.salt}:${entry?.iv}:${entry?.ct}`;
  });
  const meta = envelope.meta ? `|meta|${envelope.meta.iv}|${envelope.meta.ct}` : '';
  return `vouch-e2ee-v1|${envelope.v}|${envelope.alg}|${envelope.senderUserId}|${envelope.senderDeviceId}|${envelope.to}|${epk.kty}|${epk.crv}|${epk.x}|${epk.y}|${envelope.iv}|${envelope.ct}|${keyParts.join('|')}${meta}`;
}

export async function encryptEnvelopeWithAttachments({
  text, attachments = [], senderUserId, recipientUserId, identity, devices,
}: {
  text: string;
  attachments?: E2eeAttachmentInput[];
  senderUserId: number;
  recipientUserId: number;
  identity: E2eeIdentity;
  devices: E2eeKeyDevice[];
}): Promise<{ envelope: E2eeEnvelope; encryptedFiles: Uint8Array<ArrayBuffer>[] }> {
  const subtle = subtleOrThrow();
  const active = devices.filter((device) => !device.revokedAt && (Number(device.userId) === senderUserId || Number(device.userId) === recipientUserId));
  const peerHasKeys = active.some((device) => Number(device.userId) === recipientUserId);
  if (!peerHasKeys) {
    throw new Error('The other person has not set up end-to-end encryption yet. Ask them to open Messages and create their keys.');
  }
  if (!active.some((device) => Number(device.userId) === senderUserId && device.deviceId === identity.deviceId)) {
    throw new Error('This device key is not active. Refresh the page and try again.');
  }

  const contentKeyBytes = crypto.getRandomValues(new Uint8Array(32));
  const contentKey = await subtle.importKey('raw', contentKeyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
  const contentIv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv: contentIv }, contentKey, encoder.encode(text));

  let meta: E2eeEnvelopeMeta | undefined;
  const encryptedFiles: Uint8Array<ArrayBuffer>[] = [];
  if (attachments.length) {
    const metaList: E2eeAttachmentMeta[] = [];
    for (const attachment of attachments) {
      const fileKeyBytes = crypto.getRandomValues(new Uint8Array(32));
      const fileKey = await subtle.importKey('raw', fileKeyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
      const fileIv = crypto.getRandomValues(new Uint8Array(12));
      const fileCiphertext = await subtle.encrypt({ name: 'AES-GCM', iv: fileIv }, fileKey, attachment.bytes);
      encryptedFiles.push(new Uint8Array(fileCiphertext));
      metaList.push({
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.bytes.byteLength,
        iv: bufToB64(fileIv),
        key: bufToB64(fileKeyBytes),
      });
    }
    const metaIv = crypto.getRandomValues(new Uint8Array(12));
    const metaCiphertext = await subtle.encrypt({ name: 'AES-GCM', iv: metaIv }, contentKey, encoder.encode(JSON.stringify(metaList)));
    meta = { iv: bufToB64(metaIv), ct: bufToB64(metaCiphertext) };
  }

  const ephemeralPair = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const epk = publicJwk(await subtle.exportKey('jwk', ephemeralPair.publicKey));

  const keys: Record<string, E2eeEnvelopeKey> = {};
  const seen = new Set<string>();
  for (const device of active) {
    const keyId = `${device.userId}:${device.deviceId}`;
    if (seen.has(keyId)) continue;
    seen.add(keyId);
    const targetPublic = await subtle.importKey('jwk', device.ecdhPublicJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await subtle.deriveBits({ name: 'ECDH', public: targetPublic }, ephemeralPair.privateKey, 256);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const wrapKey = await deriveWrapKey(shared, salt, wrapInfo(senderUserId, recipientUserId, Number(device.userId), device.deviceId));
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await subtle.encrypt({ name: 'AES-GCM', iv: wrapIv }, wrapKey, contentKeyBytes);
    keys[keyId] = { salt: bufToB64(salt), iv: bufToB64(wrapIv), ct: bufToB64(wrapped) };
  }

  const base = {
    v: 1 as const,
    alg: ENVELOPE_ALG,
    senderUserId,
    senderDeviceId: identity.deviceId,
    to: recipientUserId,
    epk,
    iv: bufToB64(contentIv),
    ct: bufToB64(ciphertext),
    keys,
    ...(meta ? { meta } : {}),
  };
  const signature = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.ecdsaPrivateKey, encoder.encode(signingInput(base)));
  return { envelope: { ...base, sigAlg: 'ECDSA-P256-SHA256', sig: bufToB64(signature) }, encryptedFiles };
}

export async function encryptEnvelope(args: {
  text: string;
  senderUserId: number;
  recipientUserId: number;
  identity: E2eeIdentity;
  devices: E2eeKeyDevice[];
}): Promise<E2eeEnvelope> {
  const { envelope } = await encryptEnvelopeWithAttachments(args);
  return envelope;
}

export async function decryptEnvelopeWithAttachments({
  envelope, myUserId, identity, devices,
}: {
  envelope: E2eeEnvelope;
  myUserId: number;
  identity: E2eeIdentity;
  devices: E2eeKeyDevice[];
}): Promise<DecryptedDealEnvelope> {
  const subtle = subtleOrThrow();
  if (!envelope || envelope.v !== 1 || envelope.alg !== ENVELOPE_ALG || !envelope.epk || !envelope.keys) {
    throw new Error('This message uses an encryption format this app does not support.');
  }
  if (envelope.meta && (typeof envelope.meta.iv !== 'string' || typeof envelope.meta.ct !== 'string')) {
    throw new Error('The encrypted message could not be read.');
  }
  const senderDevice = devices.find((device) => Number(device.userId) === Number(envelope.senderUserId) && device.deviceId === envelope.senderDeviceId);
  if (!senderDevice) throw new Error('Cannot confirm who sent this message. The sender device is not in the key directory.');
  const verifyKey = await subtle.importKey('jwk', senderDevice.ecdsaPublicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const valid = await subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    verifyKey,
    b64ToBuf(envelope.sig) as BufferSource,
    encoder.encode(signingInput(envelope)) as BufferSource
  );
  if (!valid) throw new Error('Signature check failed. This message may have been changed.');

  const entry = envelope.keys[`${myUserId}:${identity.deviceId}`];
  if (!entry) throw new Error('This message was sent before this device was added to the chat. Read it on your other device.');

  const ephemeralPublic = await subtle.importKey('jwk', envelope.epk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: ephemeralPublic }, identity.ecdhPrivateKey, 256);
  const wrapKey = await deriveWrapKey(shared, b64ToBuf(entry.salt) as BufferSource, wrapInfo(Number(envelope.senderUserId), Number(envelope.to), myUserId, identity.deviceId) as BufferSource);
  const rawContentKey = await subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(entry.iv) as BufferSource }, wrapKey, b64ToBuf(entry.ct) as BufferSource);
  const contentKey = await subtle.importKey('raw', rawContentKey, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(envelope.iv) as BufferSource }, contentKey, b64ToBuf(envelope.ct) as BufferSource);

  let attachments: E2eeAttachmentMeta[] = [];
  if (envelope.meta) {
    let metaPlain: ArrayBuffer;
    try {
      metaPlain = await subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(envelope.meta.iv) as BufferSource }, contentKey, b64ToBuf(envelope.meta.ct) as BufferSource);
    } catch {
      throw new Error('The attachment details could not be verified. This message may have been changed.');
    }
    let parsed: unknown;
    try { parsed = JSON.parse(decoder.decode(metaPlain)); } catch { throw new Error('The attachment details could not be read.'); }
    if (!Array.isArray(parsed) || parsed.length > 3) throw new Error('The attachment details could not be read.');
    attachments = parsed.map((item) => {
      const entryMeta = item as Partial<E2eeAttachmentMeta> | null;
      if (
        !entryMeta || typeof entryMeta !== 'object'
        || typeof entryMeta.name !== 'string'
        || typeof entryMeta.mimeType !== 'string'
        || typeof entryMeta.sizeBytes !== 'number' || !Number.isFinite(entryMeta.sizeBytes) || entryMeta.sizeBytes < 0
        || typeof entryMeta.iv !== 'string'
        || typeof entryMeta.key !== 'string'
      ) {
        throw new Error('The attachment details could not be read.');
      }
      return {
        name: entryMeta.name.slice(0, 160),
        mimeType: entryMeta.mimeType.slice(0, 100),
        sizeBytes: entryMeta.sizeBytes,
        iv: entryMeta.iv,
        key: entryMeta.key,
      };
    });
  }
  return { text: decoder.decode(plain), attachments };
}

export async function decryptEnvelope(args: {
  envelope: E2eeEnvelope;
  myUserId: number;
  identity: E2eeIdentity;
  devices: E2eeKeyDevice[];
}): Promise<string> {
  const decoded = await decryptEnvelopeWithAttachments(args);
  return decoded.text;
}

const SAFE_ATTACHMENT_MIME_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'];

export function safeAttachmentMimeType(value: string): string {
  return SAFE_ATTACHMENT_MIME_TYPES.includes(value) ? value : 'application/octet-stream';
}

export async function decryptAttachmentBytes({
  ciphertext, meta,
}: {
  ciphertext: Uint8Array;
  meta: E2eeAttachmentMeta;
}): Promise<ArrayBuffer> {
  const subtle = subtleOrThrow();
  let keyBytes: Uint8Array;
  let iv: Uint8Array;
  try {
    keyBytes = b64ToBuf(meta.key);
    iv = b64ToBuf(meta.iv);
  } catch {
    throw new Error('The attachment key is not valid.');
  }
  if (keyBytes.length !== 32 || iv.length !== 12) throw new Error('The attachment key is not valid.');
  const key = await subtle.importKey('raw', keyBytes as BufferSource, { name: 'AES-GCM' }, false, ['decrypt']);
  try {
    return await subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ciphertext as BufferSource);
  } catch {
    throw new Error('This attachment could not be verified. It may have been changed.');
  }
}

export async function fetchChatAttachmentCiphertext(id: number): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(`/api/chat/attachments/${id}`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/octet-stream' },
    });
  } catch {
    throw new Error('Cannot reach the Vouch server to load this attachment.');
  }
  if (!response.ok) {
    let message = 'Could not load this attachment.';
    try {
      const data = await response.json() as { error?: string };
      if (data?.error) message = data.error;
    } catch { /* keep the generic message */ }
    throw new Error(message);
  }
  return new Uint8Array(await response.arrayBuffer());
}

export interface E2eeSupportEnvelope {
  v: 1;
  alg: 'P256-ECDH-HKDF-SHA256-AES256GCM';
  scope: 'support';
  senderUserId: number;
  senderDeviceId: string;
  toUserIds: number[];
  epk: JsonWebKey;
  iv: string;
  ct: string;
  keys: Record<string, E2eeEnvelopeKey>;
  sigAlg: 'ECDSA-P256-SHA256';
  sig: string;
}

export async function fetchSupportKeyDirectory(conversationId?: number): Promise<E2eeKeyDevice[]> {
  const query = conversationId ? `?conversationId=${conversationId}` : '';
  const res = await api<{ keys: E2eeKeyDevice[] }>(`/api/e2ee/support-keys${query}`);
  return res.keys || [];
}

function supportWrapInfo(senderUserId: number, senderDeviceId: string, targetUserId: number, targetDeviceId: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`vouch-e2ee-v1-support-wrap|${senderUserId}|${senderDeviceId}|${targetUserId}|${targetDeviceId}`);
}

function supportSigningInput(envelope: Pick<E2eeSupportEnvelope, 'v' | 'alg' | 'scope' | 'senderUserId' | 'senderDeviceId' | 'toUserIds' | 'epk' | 'iv' | 'ct' | 'keys'>): string {
  const epk = envelope.epk || {};
  const keyParts = Object.keys(envelope.keys || {}).sort().map((keyId) => {
    const entry = envelope.keys[keyId];
    return `${keyId}:${entry?.salt}:${entry?.iv}:${entry?.ct}`;
  });
  return `vouch-e2ee-support-v1|${envelope.v}|${envelope.alg}|${envelope.scope}|${envelope.senderUserId}|${envelope.senderDeviceId}|${(envelope.toUserIds || []).join(',')}|${epk.kty}|${epk.crv}|${epk.x}|${epk.y}|${envelope.iv}|${envelope.ct}|${keyParts.join('|')}`;
}

// Encrypt one support message for every active device of the user and every active admin device.
export async function encryptSupportEnvelope({
  text, senderUserId, identity, devices, targetUserId,
}: {
  text: string;
  senderUserId: number;
  identity: E2eeIdentity;
  devices: E2eeKeyDevice[];
  /** Admins pass the portal user in the conversation. Portal users leave this empty. */
  targetUserId?: number | null;
}): Promise<E2eeSupportEnvelope> {
  const subtle = subtleOrThrow();
  const active = devices.filter((device) => !device.revokedAt);
  if (!active.some((device) => Number(device.userId) === senderUserId && device.deviceId === identity.deviceId)) {
    throw new Error('This device key is not active. Refresh the page and try again.');
  }
  if (targetUserId) {
    if (!active.some((device) => Number(device.userId) === Number(targetUserId))) {
      throw new Error('This user has not set up end-to-end encryption yet. Ask them to open the support chat to create their keys.');
    }
  } else if (!active.some((device) => Number(device.userId) !== senderUserId)) {
    throw new Error('Vouch Support has not set up secure chat keys yet. Try again shortly.');
  }

  const contentKeyBytes = crypto.getRandomValues(new Uint8Array(32));
  const contentKey = await subtle.importKey('raw', contentKeyBytes, { name: 'AES-GCM' }, false, ['encrypt']);
  const contentIv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv: contentIv }, contentKey, encoder.encode(text));

  const ephemeralPair = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const epk = publicJwk(await subtle.exportKey('jwk', ephemeralPair.publicKey));

  const keys: Record<string, E2eeEnvelopeKey> = {};
  const seen = new Set<string>();
  const toUserIds = new Set<number>();
  for (const device of active) {
    toUserIds.add(Number(device.userId));
    const keyId = `${device.userId}:${device.deviceId}`;
    if (seen.has(keyId)) continue;
    seen.add(keyId);
    const targetPublic = await subtle.importKey('jwk', device.ecdhPublicJwk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const shared = await subtle.deriveBits({ name: 'ECDH', public: targetPublic }, ephemeralPair.privateKey, 256);
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const wrapKey = await deriveWrapKey(shared, salt, supportWrapInfo(senderUserId, identity.deviceId, Number(device.userId), device.deviceId));
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await subtle.encrypt({ name: 'AES-GCM', iv: wrapIv }, wrapKey, contentKeyBytes);
    keys[keyId] = { salt: bufToB64(salt), iv: bufToB64(wrapIv), ct: bufToB64(wrapped) };
  }

  const base = {
    v: 1 as const,
    alg: ENVELOPE_ALG,
    scope: 'support' as const,
    senderUserId,
    senderDeviceId: identity.deviceId,
    toUserIds: [...toUserIds].sort((a, b) => a - b),
    epk,
    iv: bufToB64(contentIv),
    ct: bufToB64(ciphertext),
    keys,
  };
  const signature = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, identity.ecdsaPrivateKey, encoder.encode(supportSigningInput(base)));
  return { ...base, sigAlg: 'ECDSA-P256-SHA256', sig: bufToB64(signature) };
}

export async function decryptSupportEnvelope({
  envelope, myUserId, identity, devices,
}: {
  envelope: E2eeSupportEnvelope;
  myUserId: number;
  identity: E2eeIdentity;
  devices: E2eeKeyDevice[];
}): Promise<string> {
  const subtle = subtleOrThrow();
  if (!envelope || envelope.v !== 1 || envelope.alg !== ENVELOPE_ALG || envelope.scope !== 'support' || !envelope.epk || !envelope.keys) {
    throw new Error('This message uses an encryption format this app does not support.');
  }
  const senderDevice = devices.find((device) => Number(device.userId) === Number(envelope.senderUserId) && device.deviceId === envelope.senderDeviceId);
  if (!senderDevice) throw new Error('Cannot confirm who sent this message. The sender device is not in the key directory.');
  const verifyKey = await subtle.importKey('jwk', senderDevice.ecdsaPublicJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const valid = await subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    verifyKey,
    b64ToBuf(envelope.sig) as BufferSource,
    encoder.encode(supportSigningInput(envelope)) as BufferSource
  );
  if (!valid) throw new Error('Signature check failed. This message may have been changed.');

  const entry = envelope.keys[`${myUserId}:${identity.deviceId}`];
  if (!entry) throw new Error('This message was encrypted for a different device. Open the device that was active when it was sent.');

  const ephemeralPublic = await subtle.importKey('jwk', envelope.epk, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: ephemeralPublic }, identity.ecdhPrivateKey, 256);
  const wrapKey = await deriveWrapKey(shared, b64ToBuf(entry.salt) as BufferSource, supportWrapInfo(Number(envelope.senderUserId), envelope.senderDeviceId, myUserId, identity.deviceId) as BufferSource);
  const rawContentKey = await subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(entry.iv) as BufferSource }, wrapKey, b64ToBuf(entry.ct) as BufferSource);
  const contentKey = await subtle.importKey('raw', rawContentKey, { name: 'AES-GCM' }, false, ['decrypt']);
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(envelope.iv) as BufferSource }, contentKey, b64ToBuf(envelope.ct) as BufferSource);
  return decoder.decode(plain);
}

// A short code both people can compare on a call or in person to confirm no one sits in the middle.
export async function safetyNumberFor(fingerprintA: string, fingerprintB: string): Promise<string> {
  const subtle = subtleOrThrow();
  const sorted = [fingerprintA, fingerprintB].sort();
  const groups: string[] = [];
  let round = 0;
  while (groups.length < 12) {
    const digest = new Uint8Array(await subtle.digest('SHA-256', encoder.encode(`vouch-e2ee-safety-v1|${sorted[0]}|${sorted[1]}|${round}`)));
    const view = new DataView(digest.buffer);
    for (let offset = 0; offset + 4 <= digest.length && groups.length < 12; offset += 4) {
      groups.push(String(view.getUint32(offset) % 100000).padStart(5, '0'));
    }
    round += 1;
  }
  return groups.join(' ');
}

export function formatFingerprint(fingerprint: string): string {
  return String(fingerprint || '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();
}

const pinKey = (myUserId: number) => `vouch-e2ee-pins:${myUserId}`;
const pinField = (peerUserId: number, deviceId: string) => `${peerUserId}:${deviceId}`;

export function loadPins(myUserId: number): Record<string, string> {
  try {
    const raw = localStorage.getItem(pinKey(myUserId));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' ? parsed as Record<string, string> : {};
  } catch {
    return {};
  }
}

export function savePins(myUserId: number, pins: Record<string, string>): void {
  try {
    localStorage.setItem(pinKey(myUserId), JSON.stringify(pins));
  } catch { /* pins stay in memory if storage is blocked */ }
}
