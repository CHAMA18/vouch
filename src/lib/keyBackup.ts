import { api } from './api';
import { installRecoveredIdentity } from './e2ee';

// Recovery phrase backup for deal chat encryption keys.
// A separate recovery key pair is made in the browser. Its private half is locked with
// the phrase (PBKDF2-SHA256 + AES-256-GCM) before upload. The phrase never leaves this device.

const WORDS = [
  'amber', 'apple', 'arrow', 'badge', 'basket', 'beacon', 'berry', 'bloom', 'bridge', 'butter', 'candle', 'cedar', 'cherry', 'circle', 'cloud', 'copper',
  'coral', 'cotton', 'crown', 'crystal', 'daisy', 'delta', 'desert', 'dream', 'eagle', 'earth', 'ember', 'falcon', 'feather', 'field', 'flame', 'forest',
  'garden', 'ginger', 'glass', 'golden', 'harbor', 'hazel', 'honey', 'island', 'ivory', 'jasmine', 'jungle', 'kettle', 'lantern', 'lemon', 'linen', 'lotus',
  'mango', 'maple', 'meadow', 'mirror', 'mountain', 'nectar', 'ocean', 'olive', 'orange', 'orchid', 'paper', 'peach', 'pepper', 'planet', 'pocket', 'prism',
] as const;

export const RECOVERY_WORD_COUNT = 16;
const ITERATIONS = 250000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toB64(input: ArrayBuffer | Uint8Array): string {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary);
}

function fromB64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function subtleOrThrow(): SubtleCrypto {
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    throw new Error('This browser cannot create a recovery phrase. Open Vouch in a modern browser over HTTPS.');
  }
  return crypto.subtle;
}

export function generateRecoveryPhrase(): string {
  const bytes = new Uint8Array(RECOVERY_WORD_COUNT);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => WORDS[byte % WORDS.length]).join(' ');
}

export function normalizeRecoveryPhrase(value: string): string {
  return value.toLowerCase().trim().split(/\s+/).filter(Boolean).join(' ');
}

function validatePhrase(value: string): string {
  const normalized = normalizeRecoveryPhrase(value);
  const words = normalized ? normalized.split(' ') : [];
  if (words.length !== RECOVERY_WORD_COUNT || words.some((word) => !(WORDS as readonly string[]).includes(word))) {
    throw new Error(`Enter all ${RECOVERY_WORD_COUNT} words of your recovery phrase, separated by spaces.`);
  }
  return normalized;
}

async function derivePhraseKey(phrase: string, salt: BufferSource, iterations: number): Promise<CryptoKey> {
  const subtle = subtleOrThrow();
  const material = await subtle.importKey('raw', encoder.encode(phrase), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function publicJwk(jwk: JsonWebKey): JsonWebKey {
  return { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y };
}

export interface RecoveryBackupMeta {
  deviceId: string;
  createdAt: string;
  updatedAt: string;
}

export async function getRecoveryStatus(): Promise<RecoveryBackupMeta | null> {
  const res = await api<{ backup: RecoveryBackupMeta | null }>('/api/e2ee/recovery');
  if (!res.backup) return null;
  return { deviceId: res.backup.deviceId, createdAt: res.backup.createdAt, updatedAt: res.backup.updatedAt };
}

// Create a new recovery key and save its encrypted private half. The returned phrase is shown once.
// A new backup replaces any older phrase for this account.
export async function createKeyBackup(): Promise<{ phrase: string; deviceId: string }> {
  const subtle = subtleOrThrow();
  const phrase = generateRecoveryPhrase();
  const deviceId = `recovery-${crypto.randomUUID()}`;
  const ecdhPair = (await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
  const ecdsaPair = (await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const ecdhPublicJwk = publicJwk(await subtle.exportKey('jwk', ecdhPair.publicKey));
  const ecdsaPublicJwk = publicJwk(await subtle.exportKey('jwk', ecdsaPair.publicKey));
  const ecdhPrivateJwk = await subtle.exportKey('jwk', ecdhPair.privateKey);
  const ecdsaPrivateJwk = await subtle.exportKey('jwk', ecdsaPair.privateKey);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await derivePhraseKey(phrase, salt, ITERATIONS);
  const plaintext = encoder.encode(JSON.stringify({ ecdhPrivateJwk, ecdsaPrivateJwk }));
  const ciphertext = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  ecdhPrivateJwk.d = undefined;
  ecdsaPrivateJwk.d = undefined;
  await api('/api/e2ee/recovery', {
    method: 'POST',
    body: JSON.stringify({
      deviceId,
      label: 'Recovery key',
      ecdhPublicJwk,
      ecdsaPublicJwk,
      kdf: 'PBKDF2-SHA256',
      iterations: ITERATIONS,
      salt: toB64(salt),
      iv: toB64(iv),
      ciphertext: toB64(ciphertext),
    }),
  });
  return { phrase, deviceId };
}

interface RecoveryRecord extends RecoveryBackupMeta {
  label: string;
  ecdhPublicJwk: JsonWebKey;
  ecdsaPublicJwk: JsonWebKey;
  fingerprint: string;
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

// Unlock the saved recovery key with the phrase and make it this browser's chat key.
export async function restoreKeyBackup(userId: number, phraseInput: string): Promise<void> {
  const phrase = validatePhrase(phraseInput);
  const res = await api<{ backup: RecoveryRecord | null }>('/api/e2ee/recovery');
  const backup = res.backup;
  if (!backup) throw new Error('This account has no saved recovery phrase. Create one on a browser where your chat keys work.');
  const subtle = subtleOrThrow();
  try {
    const key = await derivePhraseKey(phrase, fromB64(backup.salt), backup.iterations);
    const plaintext = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(backup.iv) }, key, fromB64(backup.ciphertext));
    const parsed = JSON.parse(decoder.decode(plaintext)) as { ecdhPrivateJwk?: JsonWebKey; ecdsaPrivateJwk?: JsonWebKey };
    if (!parsed.ecdhPrivateJwk?.d || !parsed.ecdsaPrivateJwk?.d) throw new Error('bad backup');
    await installRecoveredIdentity(userId, {
      deviceId: backup.deviceId,
      label: backup.label || 'Recovery key',
      ecdhPublicJwk: backup.ecdhPublicJwk,
      ecdsaPublicJwk: backup.ecdsaPublicJwk,
      ecdhPrivateJwk: parsed.ecdhPrivateJwk,
      ecdsaPrivateJwk: parsed.ecdsaPrivateJwk,
    });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('The recovery phrase')) throw err;
    throw new Error('That recovery phrase did not unlock the saved key. Check the words and order, then try again.');
  }
}
