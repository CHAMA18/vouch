import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  decryptEnvelopeWithAttachments, encryptEnvelopeWithAttachments, ensureIdentity, fetchKeyDirectory, loadPins, savePins, safetyNumberFor,
  type E2eeAttachmentInput, type E2eeAttachmentMeta, type E2eeEnvelope, type E2eeIdentity, type E2eeKeyDevice,
} from '../lib/e2ee';
import { errorMessage } from '../lib/api';

export interface E2eeMessageLike {
  id: number;
  body: string;
  encrypted?: boolean;
  envelope?: E2eeEnvelope | null;
}

export interface DecryptedMessage {
  status: 'ok' | 'error';
  text?: string;
  attachments?: E2eeAttachmentMeta[];
  error?: string;
}

export type PeerTrustState = 'verified' | 'new' | 'changed' | 'empty';

export interface E2eeChatState {
  identity: E2eeIdentity | null;
  identityError: string;
  keys: E2eeKeyDevice[];
  keysLoaded: boolean;
  keysError: string;
  myDevices: E2eeKeyDevice[];
  peerDevices: E2eeKeyDevice[];
  decrypted: Record<number, DecryptedMessage>;
  peerTrust: PeerTrustState;
  safetyNumbers: Record<string, string>;
  pins: Record<string, string>;
  sendReady: boolean;
  refreshKeys: () => void;
  trustPeer: () => void;
  encrypt: (text: string, attachments?: E2eeAttachmentInput[]) => Promise<{ envelope: E2eeEnvelope; encryptedFiles: Uint8Array<ArrayBuffer>[] }>;
}

export function useE2ee(
  myUserId: number | undefined,
  peerUserId: number | null | undefined,
  messages: E2eeMessageLike[]
): E2eeChatState {
  const [identity, setIdentity] = useState<E2eeIdentity | null>(null);
  const [identityError, setIdentityError] = useState('');
  const [keys, setKeys] = useState<E2eeKeyDevice[]>([]);
  const [keysLoaded, setKeysLoaded] = useState(false);
  const [keysError, setKeysError] = useState('');
  const [tick, setTick] = useState(0);
  const [decrypted, setDecrypted] = useState<Record<number, DecryptedMessage>>({});
  const [pins, setPins] = useState<Record<string, string>>({});
  const [safetyNumbers, setSafetyNumbers] = useState<Record<string, string>>({});
  const decryptedRef = useRef<Record<number, DecryptedMessage>>({});
  const peerKey = peerUserId || 0;

  // Create or load this browser's key pair once per signed-in user.
  useEffect(() => {
    let cancelled = false;
    if (!myUserId) return;
    setIdentityError('');
    ensureIdentity(myUserId)
      .then((next) => { if (!cancelled) setIdentity(next); })
      .catch((err) => { if (!cancelled) setIdentityError(errorMessage(err)); });
    return () => { cancelled = true; };
  }, [myUserId]);

  // Public key directory for me and the other person. Refreshes so newly added devices work without a reload.
  useEffect(() => {
    let cancelled = false;
    if (!myUserId) return;
    fetchKeyDirectory(peerKey ? [myUserId, peerKey] : [myUserId])
      .then((next) => {
        if (cancelled) return;
        setKeys(next);
        setKeysLoaded(true);
        setKeysError('');
      })
      .catch((err) => {
        if (cancelled) return;
        setKeysError(errorMessage(err));
        setKeysLoaded(true);
      });
    return () => { cancelled = true; };
  }, [myUserId, peerKey, tick, identity?.deviceId]);

  useEffect(() => {
    if (!myUserId || !peerUserId) return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 10000);
    const onFocus = () => setTick((value) => value + 1);
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [myUserId, peerUserId]);

  useEffect(() => {
    decryptedRef.current = {};
    setDecrypted({});
    setSafetyNumbers({});
    if (myUserId) setPins(loadPins(myUserId));
  }, [myUserId, peerUserId]);

  const myDevices = useMemo(() => keys.filter((device) => Number(device.userId) === Number(myUserId) && !device.revokedAt), [keys, myUserId]);
  const peerDevices = useMemo(() => keys.filter((device) => Number(device.userId) === Number(peerUserId) && !device.revokedAt), [keys, peerUserId]);

  // Decrypt messages in this thread. Unverified or tampered messages never render as text.
  useEffect(() => {
    if (!myUserId) return;
    let cancelled = false;
    const run = async () => {
      const next = { ...decryptedRef.current };
      let changed = false;
      for (const message of messages) {
        if (!message.encrypted) continue;
        const current = next[message.id];
        if (current?.status === 'ok') continue;
        if (!message.envelope) {
          if (!current) {
            next[message.id] = { status: 'error', error: 'This message is locked.' };
            changed = true;
          }
          continue;
        }
        if (!identity || !keys.length) continue;
        try {
          const decoded = await decryptEnvelopeWithAttachments({ envelope: message.envelope, myUserId, identity, devices: keys });
          next[message.id] = { status: 'ok', text: decoded.text, attachments: decoded.attachments };
          changed = true;
        } catch (err) {
          const text = errorMessage(err) || 'Could not decrypt this message.';
          if (current?.error !== text) {
            next[message.id] = { status: 'error', error: text };
            changed = true;
          }
        }
      }
      if (!cancelled && changed) {
        decryptedRef.current = next;
        setDecrypted(next);
      }
    };
    void run();
    return () => { cancelled = true; };
  }, [messages, identity, keys, myUserId]);

  const peerTrust = useMemo<PeerTrustState>(() => {
    if (!peerDevices.length) return 'empty';
    let hasNew = false;
    for (const device of peerDevices) {
      const pin = pins[`${peerUserId}:${device.deviceId}`];
      if (!pin) hasNew = true;
      else if (pin !== device.fingerprint) return 'changed';
    }
    return hasNew ? 'new' : 'verified';
  }, [peerDevices, pins, peerUserId]);

  useEffect(() => {
    let cancelled = false;
    if (!identity || !peerDevices.length) return;
    (async () => {
      const next: Record<string, string> = {};
      for (const device of peerDevices) {
        next[device.deviceId] = await safetyNumberFor(identity.fingerprint, device.fingerprint);
      }
      if (!cancelled) setSafetyNumbers(next);
    })().catch(() => {});
    return () => { cancelled = true; };
  }, [identity, peerDevices]);

  const refreshKeys = useCallback(() => setTick((value) => value + 1), []);

  const trustPeer = useCallback(() => {
    if (!myUserId || !peerUserId) return;
    const next = { ...loadPins(myUserId) };
    for (const device of peerDevices) next[`${peerUserId}:${device.deviceId}`] = device.fingerprint;
    savePins(myUserId, next);
    setPins(next);
  }, [myUserId, peerUserId, peerDevices]);

  const encrypt = useCallback(async (text: string, attachments: E2eeAttachmentInput[] = []) => {
    if (!myUserId || !peerUserId) throw new Error('Choose a conversation first.');
    if (!identity) throw new Error(identityError || 'Encryption keys are still loading. Try again in a moment.');
    return encryptEnvelopeWithAttachments({
      text, attachments, senderUserId: myUserId, recipientUserId: peerUserId, identity, devices: keys,
    });
  }, [myUserId, peerUserId, identity, identityError, keys]);

  const sendReady = Boolean(myUserId && peerUserId && identity && keysLoaded && !keysError && peerDevices.length > 0);

  return {
    identity, identityError, keys, keysLoaded, keysError, myDevices, peerDevices, decrypted,
    peerTrust, safetyNumbers, pins, sendReady, refreshKeys, trustPeer, encrypt,
  };
}
