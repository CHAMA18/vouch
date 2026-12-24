import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowUpRight, CheckCheck, Clock, FileText, Flag, Inbox, KeyRound, Languages, LifeBuoy, LockKeyhole, MessageSquare,
  Paperclip, Pin, RefreshCw, Search, Send, ShieldAlert, ShieldCheck, X,
} from 'lucide-react';
import { SafeMessageText } from '../components/SafeMessageText';
import { VoiceRecorderButton } from '../components/VoiceRecorderButton';
import { useFlags } from '../components/SystemBanners';
import { api, errorMessage } from '../lib/api';
import { openDocument } from '../lib/docs';
import { formatFingerprint, type E2eeEnvelope, type E2eeSupportEnvelope } from '../lib/e2ee';
import { timeAgo } from '../lib/format';
import { useE2ee, type E2eeChatState } from '../hooks/useE2ee';
import { useSupportE2ee } from '../hooks/useSupportE2ee';
import { useAuth } from '../context/AuthContext';
import { DealChatAttachments } from '../components/DealChatAttachments';

interface HubMessage {
  id: number;
  senderRole: string;
  body: string;
  encrypted?: boolean;
  envelope?: E2eeEnvelope | null;
  attachmentCount?: number;
  document?: { id: number; title: string } | null;
  createdAt: string;
}

interface HubThread {
  kind: 'deal';
  requestId: number;
  lenderId: number;
  requestRef: string;
  requestTitle: string;
  requestStatus: string;
  amountCents: number;
  currencyCode: string;
  offerStatus: string;
  counterparty: { userId: number; name: string; accent: string; initials: string; anonymous: boolean };
  unread: number;
  lastMessageAt: string | null;
  lastMessage: HubMessage | null;
}

interface SupportSummary {
  id: number;
  ref: string;
  subject: string;
  categoryLabel: string;
  status: string;
  unread: number;
  lastPreview: string;
  lastEncrypted?: boolean;
  lastRole: string | null;
  updatedAt: string;
}

interface HubResponse {
  role: 'borrower' | 'lender';
  threads: HubThread[];
  support: SupportSummary[];
}

interface ChatMessage {
  id: number;
  senderRole: 'borrower' | 'lender';
  body: string;
  encrypted?: boolean;
  envelope?: E2eeEnvelope | null;
  attachments?: { id: number; sizeBytes: number }[];
  createdAt: string;
  mine: boolean;
  readByOther?: boolean;
  readByOtherAt?: string | null;
  pinned?: boolean;
  document?: { id: number; title: string; kind?: string } | null;
}

interface ChatResponse {
  role: string;
  activeLenderId: number | null;
  messages: ChatMessage[];
  counterparty: { name: string; anonymous: boolean; userId?: number | null } | null;
  canSend: boolean;
  readOnlyReason: string | null;
  attachableDocuments?: { id: number; title: string; kind: string }[];
  pinnedMessageIds?: number[];
  typing?: { role: string; name: string }[];
}

interface SupportAttachment {
  id: number;
  name: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  url: string;
}

interface SupportDetail {
  conversation: { id: number; ref: string; subject: string; status: string; categoryLabel: string };
  messages: {
    id: number; senderRole: 'user' | 'admin' | 'system'; senderName: string; body: string;
    encrypted?: boolean; envelope?: E2eeSupportEnvelope | null;
    createdAt: string; attachments?: SupportAttachment[];
  }[];
}

const dealKey = (requestId: number, lenderId: number) => `deal:${requestId}:${lenderId}`;
const STATUS_STYLE: Record<string, string> = {
  open: 'bg-warn-bg text-warn-fg',
  awaiting_user: 'bg-info-bg text-info-border',
  resolved: 'bg-mint-bg text-mint-fg',
  closed: 'bg-ink/[0.06] text-ink/50',
};
const SUPPORT_STATUS_LABEL: Record<string, string> = {
  open: 'Open', awaiting_user: 'Support replied', resolved: 'Resolved', closed: 'Closed',
};

const ATTACH_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,audio/*,application/pdf,image/png,image/jpeg,image/webp,audio/webm,audio/mp4,audio/ogg,audio/mpeg';
const ATTACH_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp', 'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'];
const MAX_ATTACH_FILES = 3;
const MAX_ATTACH_TOTAL_BYTES = 4 * 1024 * 1024;

function formatBytes(bytes: number): string {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function listPreview(thread: HubThread): string {
  const last = thread.lastMessage;
  if (!last) return 'No messages yet';
  if (last.encrypted) {
    if (last.document) return `Encrypted · ${last.document.title}`;
    if ((last.attachmentCount || 0) > 0) return last.attachmentCount === 1 ? 'Encrypted · 1 attachment' : `Encrypted · ${last.attachmentCount} attachments`;
    return 'Encrypted message';
  }
  if (last.body) return last.body.replace(/\s+/g, ' ').slice(0, 90);
  if (last.document) return `Document: ${last.document.title}`;
  return 'No messages yet';
}

function SecurityPanel({
  peerName, e2ee, onClose,
}: {
  peerName: string;
  e2ee: E2eeChatState;
  onClose: () => void;
}) {
  const changed = e2ee.peerTrust === 'changed';
  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-night/65 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Encryption details">
      <div className="max-h-[88vh] w-full max-w-[540px] overflow-y-auto rounded-[16px] border border-ink/10 bg-cream p-5 shadow-2xl sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className={`flex h-11 w-11 items-center justify-center rounded-[12px] ${changed ? 'bg-danger-bg text-danger-fg' : 'bg-lime text-ink'}`}>
              {changed ? <ShieldAlert size={21} /> : <ShieldCheck size={21} />}
            </span>
            <div>
              <h2 className="text-[18px] font-extrabold tracking-[-0.03em]">Encryption details</h2>
              <p className="text-[11.5px] font-semibold text-ink/50">End-to-end encrypted deal chat with {peerName}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full text-ink/45 transition hover:bg-ink/5 hover:text-ink" aria-label="Close encryption details">
            <X size={17} />
          </button>
        </div>

        {changed ? (
          <div className="mt-4 rounded-[10px] border border-danger-border bg-danger-bg px-3.5 py-3 text-[12px] font-bold text-danger-fg">
            The security code for {peerName} changed. This can happen when they use a new device. Call or meet them and compare the code below before you share private details.
          </div>
        ) : (
          <div className="mt-4 rounded-[10px] border border-mint-border bg-mint-bg px-3.5 py-3 text-[12px] font-semibold leading-relaxed text-mint-fg">
            Messages are locked on this device before they are sent. Only you and {peerName} can read them. Vouch stores ciphertext and cannot read it.
          </div>
        )}

        <div className="mt-4">
          <div className="flex items-center justify-between gap-2">
            <p className="eyebrow text-ink/40">Devices for {peerName}</p>
            <button type="button" onClick={e2ee.refreshKeys} className="inline-flex items-center gap-1 text-[11px] font-extrabold text-ink/50 transition hover:text-ink">
              <RefreshCw size={11} /> Refresh keys
            </button>
          </div>
          {e2ee.keysError ? (
            <p className="mt-2 rounded-[8px] border border-danger-border bg-danger-bg px-3 py-2 text-[11.5px] font-bold text-danger-fg">{e2ee.keysError}</p>
          ) : e2ee.peerDevices.length === 0 ? (
            <p className="mt-2 rounded-[10px] border border-ink/10 bg-white/70 px-3.5 py-3 text-[12px] font-medium text-ink/55">
              {peerName} has not created encryption keys yet. Ask them to open Messages. Sending unlocks when they join.
            </p>
          ) : (
            <ul className="mt-2 space-y-2.5">
              {e2ee.peerDevices.map((device) => {
                const pin = e2ee.pins[`${device.userId}:${device.deviceId}`];
                const state = !pin ? 'new' : pin !== device.fingerprint ? 'changed' : 'verified';
                return (
                  <li key={device.deviceId} className="rounded-[10px] border border-ink/10 bg-white/70 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex items-center gap-2 text-[12.5px] font-extrabold text-ink">
                        <KeyRound size={13} className="text-ink/45" /> {device.label || 'Browser device'}
                      </p>
                      <span className={`rounded-full px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.07em] ${
                        state === 'verified' ? 'bg-mint-bg text-mint-fg' : state === 'changed' ? 'bg-danger-bg text-danger-fg' : 'bg-warn-bg text-warn-fg'
                      }`}>
                        {state === 'verified' ? 'Verified' : state === 'changed' ? 'Code changed' : 'New device'}
                      </span>
                    </div>
                    <p className="mt-2 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/35">Safety code</p>
                    <p className="num mt-1 break-words font-mono text-[11.5px] font-bold leading-relaxed text-ink/75">
                      {e2ee.safetyNumbers[device.deviceId] || 'Creating code…'}
                    </p>
                    <p className="mt-1.5 break-all font-mono text-[9.5px] font-medium text-ink/35" title="Device key fingerprint">{formatFingerprint(device.fingerprint)}</p>
                  </li>
                );
              })}
            </ul>
          )}
          {e2ee.peerDevices.length > 0 && e2ee.peerTrust !== 'verified' ? (
            <button type="button" onClick={e2ee.trustPeer} className="btn btn-primary btn-sm mt-3 w-full">
              <ShieldCheck size={13} /> I compared the code · mark {peerName} as verified
            </button>
          ) : null}
        </div>

        <div className="mt-4 border-t border-ink/10 pt-4">
          <p className="eyebrow text-ink/40">Your device</p>
          {e2ee.identity ? (
            <div className="mt-2 rounded-[10px] border border-ink/10 bg-white/60 p-3.5">
              <p className="text-[12px] font-extrabold text-ink">{e2ee.identity.label || 'This browser'}</p>
              <p className="mt-1 break-all font-mono text-[9.5px] font-medium text-ink/40">{formatFingerprint(e2ee.identity.fingerprint)}</p>
              <p className="mt-1.5 text-[10.5px] font-medium text-ink/40">Private keys stay in this browser and cannot be exported.</p>
            </div>
          ) : (
            <p className="mt-2 text-[11.5px] font-medium text-ink/50">{e2ee.identityError || 'Creating this browser’s keys…'}</p>
          )}
        </div>

        <div className="mt-4 border-t border-ink/10 pt-4">
          <p className="eyebrow text-ink/40">How protection works</p>
          <ul className="mt-2 space-y-1.5 text-[11.5px] font-medium leading-relaxed text-ink/60">
            <li>• Each message uses a fresh AES-256-GCM key and a new one-time ECDH P-256 key pair.</li>
            <li>• Message keys are wrapped for each active device with HKDF-SHA-256 and encrypted separately.</li>
            <li>• Every message is signed with the sender’s ECDSA P-256 key, so tampering is detected before display.</li>
            <li>• The server keeps only public keys and ciphertext. It cannot read messages or attachments.</li>
          </ul>
        </div>

        <button type="button" onClick={onClose} className="btn btn-outline btn-sm mt-5 w-full">Close</button>
      </div>
    </div>
  );
}

export default function MessagesPage() {
  const { me } = useAuth();
  const role = me?.user.role === 'lender' ? 'lender' : 'borrower';
  const myId = me?.user.id;
  const [threads, setThreads] = useState<HubThread[]>([]);
  const [support, setSupport] = useState<SupportSummary[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [tab, setTab] = useState<'deals' | 'support'>('deals');
  const [selectedKey, setSelectedKey] = useState('');
  const [chat, setChat] = useState<ChatResponse | null>(null);
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');
  const [supportDetail, setSupportDetail] = useState<SupportDetail | null>(null);
  const [draft, setDraft] = useState('');
  const [attachDocId, setAttachDocId] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [showSecurity, setShowSecurity] = useState(false);
  const flags = useFlags();
  const [search, setSearch] = useState('');
  const [translations, setTranslations] = useState<Record<number, string>>({});
  const [translating, setTranslating] = useState<number | null>(null);
  const [translateError, setTranslateError] = useState('');
  const [reported, setReported] = useState<Record<number, string>>({});
  const [targetLang, setTargetLang] = useState(() => {
    try { return localStorage.getItem('vouch-translate-lang') || 'en'; } catch { return 'en'; }
  });
  const typingSentRef = useRef(0);
  const selectedKeyRef = useRef('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastCountRef = useRef(0);
  selectedKeyRef.current = selectedKey;

  const selectedDeal = useMemo(() => {
    if (!selectedKey.startsWith('deal:')) return null;
    const [, requestId, lenderId] = selectedKey.split(':');
    return { requestId: Number(requestId), lenderId: Number(lenderId) };
  }, [selectedKey]);
  const selectedSupportId = selectedKey.startsWith('support:') ? Number(selectedKey.split(':')[1]) : null;
  const activeThread = useMemo(
    () => threads.find((thread) => dealKey(thread.requestId, thread.lenderId) === selectedKey) || null,
    [threads, selectedKey]
  );

  const loadList = useCallback(async (silent = false) => {
    if (!silent) setListLoading(true);
    try {
      const res = await api<HubResponse>('/api/messages/threads');
      setThreads(res.threads);
      setSupport(res.support);
      setListError('');
      if (!selectedKeyRef.current) {
        if (res.threads.length) {
          setTab('deals');
          setSelectedKey(dealKey(res.threads[0].requestId, res.threads[0].lenderId));
        } else if (res.support.length) {
          setTab('support');
          setSelectedKey(`support:${res.support[0].id}`);
        }
      }
    } catch (err) {
      if (!silent) setListError(errorMessage(err));
    } finally {
      if (!silent) setListLoading(false);
    }
  }, []);

  useEffect(() => { void loadList(); }, [loadList]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadList(true);
    }, 15000);
    const onFocus = () => { if (document.visibilityState === 'visible') void loadList(true); };
    const onLive = () => { void loadList(true); };
    window.addEventListener('focus', onFocus);
    window.addEventListener('vouch-chat-live', onLive);
    window.addEventListener('vouch-support-live', onLive);
    window.addEventListener('vouch-chat-updated', onLive);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('vouch-chat-live', onLive);
      window.removeEventListener('vouch-support-live', onLive);
      window.removeEventListener('vouch-chat-updated', onLive);
    };
  }, [loadList]);

  // Load the selected deal thread and keep it current.
  useEffect(() => {
    setDraft('');
    setAttachDocId('');
    setFiles([]);
    if (fileRef.current) fileRef.current.value = '';
    setSendError('');
    setShowSecurity(false);
    lastCountRef.current = 0;
    if (!selectedDeal) {
      setChat(null);
      setChatLoading(false);
      setChatError('');
      return;
    }
    let cancelled = false;
    const load = async (silent = false) => {
      if (!silent) setChatLoading(true);
      try {
        const res = await api<ChatResponse>(`/api/requests/${selectedDeal.requestId}/chat?lenderId=${selectedDeal.lenderId}`);
        if (cancelled) return;
        setChat(res);
        setChatError('');
        if (!silent) {
          window.dispatchEvent(new Event('vouch-chat-updated'));
          void loadList(true);
        }
      } catch (err) {
        if (!cancelled && !silent) setChatError(errorMessage(err));
      } finally {
        if (!cancelled && !silent) setChatLoading(false);
      }
    };
    setChat(null);
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load(true);
    }, 5000);
    const onFocus = () => { if (document.visibilityState === 'visible') void load(true); };
    const onLive = (event: Event) => {
      const detail = (event as CustomEvent<{ requestId?: number }>).detail || {};
      if (!detail.requestId || detail.requestId === selectedDeal.requestId) void load(true);
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('vouch-chat-live', onLive);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('vouch-chat-live', onLive);
    };
  }, [selectedDeal, loadList]);

  // Load the selected support thread (read-only preview; replies stay in the support bubble).
  useEffect(() => {
    setSupportDetail(null);
    if (!selectedSupportId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await api<SupportDetail>(`/api/support-chat/conversations/${selectedSupportId}`);
        if (!cancelled) {
          setSupportDetail(res);
          window.dispatchEvent(new Event('vouch-chat-updated'));
          void loadList(true);
        }
      } catch { /* keep the last shown thread */ }
    };
    void load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 8000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [selectedSupportId, loadList]);

  const chatMessages = useMemo(() => chat?.messages || [], [chat]);
  const peerUserId = selectedDeal ? (chat?.counterparty?.userId ?? activeThread?.counterparty.userId ?? null) : null;
  const e2ee = useE2ee(myId, peerUserId, chatMessages);
  const supportMessages = useMemo(() => supportDetail?.messages || [], [supportDetail]);
  const supportE2ee = useSupportE2ee({ myUserId: myId, mode: 'user', messages: supportMessages });

  const peerName = chat?.counterparty?.name || activeThread?.counterparty.name || 'the other person';
  const textOf = (message: ChatMessage) => (message.encrypted ? (e2ee.decrypted[message.id]?.text || '') : message.body) || '';
  const filteredChatMessages = search.trim()
    ? chatMessages.filter((message) => `${textOf(message)} ${message.document?.title || ''}`.toLowerCase().includes(search.trim().toLowerCase()))
    : chatMessages;
  const pinnedMessages = chatMessages.filter((message) => message.pinned || chat?.pinnedMessageIds?.includes(message.id));

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (chatMessages.length !== lastCountRef.current) {
      lastCountRef.current = chatMessages.length;
      el.scrollTop = el.scrollHeight;
    }
  }, [chatMessages.length, selectedKey]);

  useEffect(() => {
    if (!supportDetail) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [supportDetail?.messages.length, selectedSupportId]);

  function selectDeal(thread: HubThread) {
    setSelectedKey(dealKey(thread.requestId, thread.lenderId));
    setSearch(''); setTranslations({}); setTranslateError('');
  }

  function notifyTyping() {
    if (!selectedDeal || !chat?.canSend) return;
    const now = Date.now();
    if (now - typingSentRef.current < 3000) return;
    typingSentRef.current = now;
    void api(`/api/requests/${selectedDeal.requestId}/chat/typing`, { method: 'POST', body: JSON.stringify({ lenderId: selectedDeal.lenderId }) }).catch(() => {});
    window.setTimeout(() => { typingSentRef.current = 0; }, 4000);
  }

  async function togglePin(messageId: number) {
    if (!selectedDeal) return;
    try {
      await api(`/api/requests/${selectedDeal.requestId}/chat/pin`, { method: 'POST', body: JSON.stringify({ messageId, lenderId: selectedDeal.lenderId }) });
      const res = await api<ChatResponse>(`/api/requests/${selectedDeal.requestId}/chat?lenderId=${selectedDeal.lenderId}`);
      setChat(res);
    } catch (err) { setSendError(errorMessage(err)); }
  }

  async function translateMessage(message: ChatMessage) {
    if (translating) return;
    const text = message.encrypted ? (e2ee.decrypted[message.id]?.text || '') : message.body;
    if (!text.trim()) return;
    setTranslating(message.id); setTranslateError('');
    try {
      try { localStorage.setItem('vouch-translate-lang', targetLang); } catch { /* private mode */ }
      const res = await api<{ translatedText: string }>('/api/translate', { method: 'POST', body: JSON.stringify({ text, target: targetLang }) });
      setTranslations((current) => ({ ...current, [message.id]: res.translatedText }));
    } catch (err) { setTranslateError(errorMessage(err)); }
    finally { setTranslating(null); }
  }

  async function reportMessage(message: ChatMessage) {
    if (!selectedDeal) return;
    const reason = window.prompt('Tell Vouch what is wrong with this message. Do not include passwords.');
    if (!reason || reason.trim().length < 5) return;
    try {
      const res = await api<{ disputeRef: string }>(`/api/requests/${selectedDeal.requestId}/chat/report`, { method: 'POST', body: JSON.stringify({ messageId: message.id, reason: reason.trim() }) });
      setReported((current) => ({ ...current, [message.id]: res.disputeRef }));
    } catch (err) { setSendError(errorMessage(err)); }
  }

  function addRecordedFile(file: File) {
    if (!ATTACH_TYPES.includes(file.type) && !file.type.startsWith('audio/')) { setSendError('This browser recorded an audio format Vouch cannot show. Try another browser.'); return; }
    if (files.length >= MAX_ATTACH_FILES) { setSendError(`You can attach up to ${MAX_ATTACH_FILES} files to one message.`); return; }
    const total = files.reduce((sum, item) => sum + item.size, 0) + file.size;
    if (total > MAX_ATTACH_TOTAL_BYTES) { setSendError('Attachments for one message must be 4 MB or less in total.'); return; }
    setSendError('');
    setFiles((current) => [...current, file]);
  }

  function selectSupport(item: SupportSummary) {
    setSelectedKey(`support:${item.id}`);
  }

  function openSupportBubble() {
    window.dispatchEvent(new Event('vouch-support-open'));
  }

  function addFiles(list: FileList | null) {
    if (!list?.length) return;
    const next = [...files];
    let problem = '';
    for (const file of Array.from(list)) {
      if (next.length >= MAX_ATTACH_FILES) {
        problem = `You can attach up to ${MAX_ATTACH_FILES} files to one message.`;
        break;
      }
      if (!ATTACH_TYPES.includes(file.type) && !file.type.startsWith('audio/')) {
        problem = 'Attach a PDF, image, or voice note.';
        continue;
      }
      const total = next.reduce((sum, item) => sum + item.size, 0) + file.size;
      if (total > MAX_ATTACH_TOTAL_BYTES) {
        problem = 'Attachments for one message must be 4 MB or less in total.';
        continue;
      }
      next.push(file);
    }
    setFiles(next);
    if (fileRef.current) fileRef.current.value = '';
    if (problem) setSendError(problem);
  }

  function removeFile(index: number) {
    setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  async function sendMessage(event?: FormEvent) {
    event?.preventDefault();
    if (!selectedDeal || !chat || sending) return;
    const text = draft.trim();
    const docId = attachDocId ? Number(attachDocId) : 0;
    if (!text && !docId && files.length === 0) return;
    if (!e2ee.sendReady) {
      setSendError(e2ee.keysError || e2ee.identityError || `Waiting for ${peerName} to set up encryption keys.`);
      return;
    }
    setSending(true);
    setSendError('');
    try {
      const attachmentInputs = await Promise.all(files.map(async (file) => ({
        name: file.name,
        mimeType: file.type,
        bytes: await file.arrayBuffer(),
      })));
      const { envelope, encryptedFiles } = await e2ee.encrypt(text, attachmentInputs);
      let res: { message: ChatMessage };
      if (encryptedFiles.length) {
        const form = new FormData();
        form.append('e2ee', JSON.stringify(envelope));
        if (role === 'borrower' && chat.activeLenderId) form.append('lenderId', String(chat.activeLenderId));
        if (docId) form.append('documentId', String(docId));
        encryptedFiles.forEach((bytes, index) => {
          form.append('files', new Blob([bytes], { type: 'application/octet-stream' }), `encrypted-${index}.bin`);
        });
        res = await api<{ message: ChatMessage }>(`/api/requests/${selectedDeal.requestId}/chat`, {
          method: 'POST',
          body: form,
        });
      } else {
        res = await api<{ message: ChatMessage }>(`/api/requests/${selectedDeal.requestId}/chat`, {
          method: 'POST',
          body: JSON.stringify({
            e2ee: envelope,
            lenderId: role === 'borrower' ? chat.activeLenderId : undefined,
            documentId: docId || undefined,
          }),
        });
      }
      setDraft('');
      setAttachDocId('');
      setFiles([]);
      if (fileRef.current) fileRef.current.value = '';
      setChat((current) => current ? {
        ...current,
        messages: current.messages.some((m) => m.id === res.message.id) ? current.messages : [...current.messages, res.message],
      } : current);
      window.setTimeout(() => {
        const el = scrollRef.current;
        if (el) el.scrollTop = el.scrollHeight;
      }, 60);
      void loadList(true);
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  function onDraftKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  }

  const visibleThreads = tab === 'deals' ? threads : [];
  const visibleSupport = tab === 'support' ? support : [];
  const totalUnread = threads.reduce((sum, item) => sum + item.unread, 0) + support.reduce((sum, item) => sum + item.unread, 0);

  const trustLabel = !e2ee.keysLoaded
    ? 'Checking keys…'
    : e2ee.keysError
      ? 'Key check failed'
      : e2ee.peerDevices.length === 0
        ? 'Waiting for keys'
        : e2ee.peerTrust === 'changed'
          ? 'Security code changed'
          : e2ee.peerTrust === 'verified'
            ? 'End-to-end encrypted · Verified'
            : 'End-to-end encrypted';
  const trustTone = e2ee.peerTrust === 'changed' || e2ee.keysError
    ? 'border-danger-border bg-danger-bg text-danger-fg'
    : e2ee.peerDevices.length === 0 || !e2ee.keysLoaded
      ? 'border-warn-border bg-warn-bg text-warn-fg'
      : 'border-mint-border bg-mint-bg text-mint-fg';

  return (
    <div>
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><LockKeyhole size={12} /> Secure inbox</p>
          <h1 className="mt-1 flex flex-wrap items-center gap-2.5 text-[28px] font-extrabold leading-tight tracking-[-0.04em]">
            Messages
            <span className="inline-flex items-center gap-1.5 rounded-full border border-mint-border bg-mint-bg px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.08em] text-mint-fg">
              <ShieldCheck size={12} /> End-to-end encrypted
            </span>
          </h1>
          <p className="mt-1.5 max-w-2xl text-[12.5px] font-medium leading-relaxed text-ink/50">
            Deal chats are locked on your device. Only you and the other party hold the keys. Verify the safety code to confirm no one sits in the middle.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {totalUnread > 0 ? <span className="rounded-full bg-coral px-2.5 py-1 text-[10.5px] font-extrabold text-ink">{totalUnread} unread</span> : null}
          <button type="button" onClick={() => { void loadList(true); }} className="btn btn-outline btn-sm">
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
      </header>

      {listError && !threads.length && !support.length ? (
        <div className="card p-6 text-center">
          <p className="text-[12.5px] font-bold text-danger-fg">{listError}</p>
          <button type="button" onClick={() => { void loadList(); }} className="btn btn-outline btn-sm mt-3">Try again</button>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[330px_minmax(0,1fr)]">
          {/* Thread list */}
          <aside className="card flex min-h-[460px] flex-col overflow-hidden lg:h-[calc(100dvh-280px)]" aria-label="Conversations">
            <div className="flex shrink-0 items-center gap-1 border-b border-ink/[0.07] p-2.5" role="tablist" aria-label="Conversation type">
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'deals'}
                onClick={() => setTab('deals')}
                className={`flex-1 rounded-[7px] px-3 py-2 text-[11.5px] font-extrabold transition ${tab === 'deals' ? 'bg-ink text-cream' : 'text-ink/50 hover:bg-ink/[0.04] hover:text-ink'}`}
              >
                Deal chats <span className="ml-1 opacity-60">{threads.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'support'}
                onClick={() => setTab('support')}
                className={`flex-1 rounded-[7px] px-3 py-2 text-[11.5px] font-extrabold transition ${tab === 'support' ? 'bg-ink text-cream' : 'text-ink/50 hover:bg-ink/[0.04] hover:text-ink'}`}
              >
                Support <span className="ml-1 opacity-60">{support.length}</span>
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
              {listLoading && !threads.length && !support.length ? (
                <div className="space-y-2 p-3">
                  {[0, 1, 2].map((item) => <div key={item} className="h-16 animate-pulse rounded-[8px] bg-ink/[0.05]" />)}
                </div>
              ) : tab === 'deals' && visibleThreads.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-5 py-12 text-center">
                  <span className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-ink/[0.05] text-ink/45"><LockKeyhole size={19} /></span>
                  <p className="mt-3 text-[13px] font-extrabold">No deal chats yet</p>
                  <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/45">A chat opens when a lender submits a proposal on your request.</p>
                </div>
              ) : tab === 'support' && visibleSupport.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-5 py-12 text-center">
                  <span className="flex h-11 w-11 items-center justify-center rounded-[10px] bg-ink/[0.05] text-ink/45"><LifeBuoy size={19} /></span>
                  <p className="mt-3 text-[13px] font-extrabold">No support chats yet</p>
                  <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/45">Open the support bubble at the bottom right to ask for help.</p>
                </div>
              ) : tab === 'deals' ? (
                <ul className="divide-y divide-ink/[0.06]">
                  {visibleThreads.map((thread) => {
                    const key = dealKey(thread.requestId, thread.lenderId);
                    const active = key === selectedKey;
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          onClick={() => selectDeal(thread)}
                          className={`flex w-full items-start gap-3 px-3.5 py-3 text-left transition ${active ? 'bg-ink/[0.05]' : 'hover:bg-ink/[0.03]'}`}
                        >
                          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-[11px] font-extrabold text-cream" style={{ backgroundColor: thread.counterparty.accent || '#163C2E' }}>
                            {thread.counterparty.initials || 'V'}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="truncate text-[12.5px] font-extrabold text-ink">{thread.counterparty.name}</span>
                              <span className="shrink-0 text-[9.5px] font-bold text-ink/35">{timeAgo(thread.lastMessageAt || new Date().toISOString())}</span>
                            </span>
                            <span className="mt-0.5 block truncate text-[10.5px] font-bold text-ink/40">{thread.requestRef} · {thread.requestTitle}</span>
                            <span className="mt-1 flex items-center justify-between gap-2">
                              <span className={`flex min-w-0 items-center gap-1 truncate text-[11px] font-medium ${thread.lastMessage?.encrypted ? 'text-ink/45' : 'text-ink/55'}`}>
                                {thread.lastMessage?.encrypted ? <LockKeyhole size={10} className="shrink-0" /> : null}
                                <span className="truncate">{listPreview(thread)}</span>
                              </span>
                              {thread.unread > 0 ? (
                                <span className="flex h-[17px] min-w-[17px] shrink-0 items-center justify-center rounded-full bg-coral px-1 text-[9.5px] font-extrabold text-ink">{thread.unread > 9 ? '9+' : thread.unread}</span>
                              ) : null}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <ul className="divide-y divide-ink/[0.06]">
                  {visibleSupport.map((item) => {
                    const key = `support:${item.id}`;
                    const active = key === selectedKey;
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          onClick={() => selectSupport(item)}
                          className={`flex w-full items-start gap-3 px-3.5 py-3 text-left transition ${active ? 'bg-ink/[0.05]' : 'hover:bg-ink/[0.03]'}`}
                        >
                          <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] bg-night text-[12px] font-extrabold text-lime">V</span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center justify-between gap-2">
                              <span className="truncate text-[12.5px] font-extrabold text-ink">{item.subject}</span>
                              <span className="shrink-0 text-[9.5px] font-bold text-ink/35">{timeAgo(item.updatedAt)}</span>
                            </span>
                            <span className="mt-0.5 block truncate text-[10.5px] font-bold text-ink/40">{item.ref} · {item.categoryLabel}</span>
                            <span className="mt-1 flex items-center justify-between gap-2">
                              <span className="flex min-w-0 items-center gap-1 truncate text-[11px] font-medium text-ink/55">
                                {item.lastEncrypted ? <LockKeyhole size={10} className="shrink-0" /> : null}
                                <span className="truncate">{item.lastRole === 'admin' ? 'Support: ' : ''}{item.lastPreview || 'No messages yet'}</span>
                              </span>
                              {item.unread > 0 ? (
                                <span className="flex h-[17px] min-w-[17px] shrink-0 items-center justify-center rounded-full bg-coral px-1 text-[9.5px] font-extrabold text-ink">{item.unread}</span>
                              ) : null}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
            <div className="shrink-0 border-t border-ink/[0.07] bg-paper px-3.5 py-2.5 text-[10px] font-semibold leading-relaxed text-ink/40">
              Deal chats and support chats use end-to-end encryption. Only you and the other party, or you and Vouch Support agents, hold the keys.
            </div>
          </aside>

          {/* Thread panel */}
          <section className="card flex min-h-[540px] flex-col overflow-hidden lg:h-[calc(100dvh-280px)]" aria-label="Conversation">
            {selectedDeal ? (
              chatLoading && !chat ? (
                <div className="flex flex-1 items-center justify-center">
                  <div className="h-6 w-6 animate-spin rounded-full border-2 border-ink/15 border-t-ink" aria-label="Loading conversation" />
                </div>
              ) : chatError && !chat ? (
                <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
                  <p className="text-[12.5px] font-bold text-danger-fg">{chatError}</p>
                  <button type="button" onClick={() => setSelectedKey('')} className="btn btn-outline btn-sm mt-3">Back to messages</button>
                </div>
              ) : chat ? (
                <>
                  {/* Header */}
                  <div className="shrink-0 border-b border-ink/[0.07] px-4 py-3.5 sm:px-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-[11.5px] font-extrabold text-cream" style={{ backgroundColor: activeThread?.counterparty.accent || '#163C2E' }}>
                          {activeThread?.counterparty.initials || 'V'}
                        </span>
                        <div className="min-w-0">
                          <h2 className="flex flex-wrap items-center gap-2 text-[15.5px] font-extrabold tracking-[-0.025em]">
                            <span className="truncate">{chat.counterparty?.name || peerName}</span>
                            {chat.counterparty?.anonymous ? (
                              <span className="rounded-full border border-ink/10 bg-white px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.07em] text-ink/45">Anonymous</span>
                            ) : null}
                          </h2>
                          <p className="mt-0.5 truncate text-[11px] font-bold text-ink/40">
                            {activeThread ? `${activeThread.requestRef} · ${activeThread.requestTitle}` : ''}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowSecurity(true)}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.07em] transition hover:opacity-85 ${trustTone}`}
                        title="Open encryption details and safety codes"
                      >
                        {e2ee.peerTrust === 'changed' || e2ee.keysError ? <ShieldAlert size={12} /> : <ShieldCheck size={12} />}
                        {trustLabel}
                      </button>
                    </div>
                    {e2ee.peerTrust === 'changed' ? (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-danger-border bg-danger-bg px-3 py-2 text-[11.5px] font-bold text-danger-fg">
                        <span>The security code for {peerName} changed. Verify it before you share private details.</span>
                        <button type="button" onClick={() => setShowSecurity(true)} className="underline">Check code</button>
                      </div>
                    ) : e2ee.peerDevices.length > 0 && e2ee.peerTrust === 'new' ? (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-warn-border bg-warn-bg px-3 py-2 text-[11.5px] font-bold text-warn-fg">
                        <span>New device key for {peerName}. Compare the safety code to confirm it is them.</span>
                        <button type="button" onClick={() => setShowSecurity(true)} className="underline">Verify code</button>
                      </div>
                    ) : null}
                  </div>

                  {/* Search, pinned messages, and translation language */}
                  <div className="flex flex-wrap items-center gap-2 border-b border-ink/[0.06] bg-paper px-4 py-2 sm:px-5">
                    <label className="relative flex min-w-[140px] flex-1 items-center">
                      <Search size={13} className="pointer-events-none absolute left-2.5 text-ink/35" />
                      <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search messages on this device" aria-label="Search messages in this chat" className="w-full rounded-full border border-ink/10 bg-white py-1.5 pl-8 pr-3 text-[11.5px] font-semibold text-ink/70 outline-none focus:border-ink/30" />
                    </label>
                    {flags.message_translation !== false && (
                      <label className="flex items-center gap-1.5 text-[10.5px] font-bold text-ink/45">
                        <Languages size={13} />
                        <select value={targetLang} onChange={(event) => setTargetLang(event.target.value)} aria-label="Translation language" className="rounded-full border border-ink/10 bg-white px-2 py-1 text-[10.5px] font-bold text-ink/65">
                          <option value="en">English</option><option value="bem">Bemba</option><option value="nya">Nyanja</option>
                          <option value="toi">Tonga</option><option value="loz">Lozi</option><option value="sw">Swahili</option>
                          <option value="fr">French</option><option value="pt">Portuguese</option><option value="es">Spanish</option>
                        </select>
                      </label>
                    )}
                  </div>
                  {pinnedMessages.length > 0 && (
                    <div className="border-b border-ink/[0.06] bg-lime-soft/60 px-4 py-2 sm:px-5" aria-label="Pinned messages">
                      <p className="flex items-center gap-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/45"><Pin size={11} /> Pinned</p>
                      <ul className="mt-1 space-y-1">
                        {pinnedMessages.slice(0, 3).map((message) => (
                          <li key={message.id} className="flex items-center justify-between gap-2 text-[11px] font-bold text-ink/65">
                            <span className="min-w-0 flex-1 truncate">{message.mine ? 'You' : peerName}: {textOf(message) || 'Encrypted attachment'}</span>
                            <button type="button" onClick={() => void togglePin(message.id)} className="shrink-0 text-[10px] font-extrabold text-ink/40 underline underline-offset-2 hover:text-ink">Unpin</button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Messages */}
                  <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-paper px-4 py-4 sm:px-5" aria-live="polite">
                    {chatMessages.length === 0 ? (
                      <div className="flex h-full flex-col items-center justify-center px-4 py-10 text-center">
                        <span className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-night text-lime"><LockKeyhole size={20} /></span>
                        <p className="mt-3 text-[13.5px] font-extrabold">Start a private, encrypted chat</p>
                        <p className="mt-1 max-w-sm text-[12px] font-medium leading-relaxed text-ink/45">
                          Messages are locked on your device before they leave it. {peerName} can read them, and no one else can.
                        </p>
                      </div>
                    ) : filteredChatMessages.length === 0 ? (
                      <p className="px-3 py-6 text-center text-[11.5px] font-semibold text-ink/40">No messages in this chat match “{search.trim()}”. Only messages loaded on this device can be searched.</p>
                    ) : filteredChatMessages.map((message) => {
                      const decoded = e2ee.decrypted[message.id];
                      const legacyText = !message.encrypted ? message.body : '';
                      const text = message.encrypted ? (decoded?.status === 'ok' ? decoded.text || '' : '') : legacyText;
                      return (
                        <div key={message.id} className={`flex ${message.mine ? 'justify-end' : 'justify-start'}`}>
                          <div className={`max-w-[86%] rounded-[12px] px-3.5 py-2.5 ${
                            message.mine
                              ? 'rounded-br-[4px] bg-night text-cream'
                              : 'rounded-bl-[4px] border border-ink/[0.08] bg-white text-ink'
                          }`}>
                            {!message.mine ? (
                              <p className="mb-1 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40">{peerName}</p>
                            ) : null}
                            {message.document ? (
                              <button
                                type="button"
                                onClick={() => { void openDocument(message.document!.id).catch(() => {}); }}
                                className={`mb-1.5 flex w-full items-center gap-2 rounded-[6px] border px-2.5 py-2 text-left text-[11.5px] font-extrabold transition ${
                                  message.mine ? 'border-white/15 bg-white/10 text-cream hover:bg-white/15' : 'border-ink/10 bg-cream text-ink hover:bg-lime-soft'
                                }`}
                                title="Open the watermarked preview"
                              >
                                <FileText size={13} className="shrink-0" />
                                <span className="min-w-0 truncate">{message.document.title}</span>
                              </button>
                            ) : null}
                            {message.encrypted ? (
                              decoded?.status === 'ok' ? (
                                text ? <SafeMessageText text={text} mine={message.mine} /> : null
                              ) : decoded?.status === 'error' ? (
                                <p className={`flex items-start gap-1.5 text-[11.5px] font-bold ${message.mine ? 'text-cream/70' : 'text-danger-fg'}`}>
                                  <ShieldAlert size={13} className="mt-0.5 shrink-0" /> {decoded.error}
                                </p>
                              ) : (
                                <p className={`flex items-center gap-1.5 text-[11.5px] font-bold ${message.mine ? 'text-cream/55' : 'text-ink/45'}`}>
                                  <LockKeyhole size={12} /> Decrypting on your device…
                                </p>
                              )
                            ) : text ? (
                              <SafeMessageText text={text} mine={message.mine} />
                            ) : null}
                            {translations[message.id] && (
                              <div className={`mt-1.5 rounded-[6px] border px-2.5 py-1.5 ${message.mine ? 'border-white/15 bg-white/10' : 'border-ink/10 bg-cream'}`}>
                                <p className={`text-[9px] font-extrabold uppercase tracking-[0.08em] ${message.mine ? 'text-cream/45' : 'text-ink/35'}`}>Translated</p>
                                <p className={`mt-0.5 whitespace-pre-wrap break-words text-[12px] font-medium leading-relaxed ${message.mine ? 'text-cream' : 'text-ink'}`}>{translations[message.id]}</p>
                              </div>
                            )}
                            {message.attachments?.length ? (
                              message.encrypted && decoded?.status === 'error' ? null : (
                                <div className="mt-2">
                                  <DealChatAttachments
                                    attachments={message.attachments}
                                    meta={decoded?.attachments || []}
                                    mine={message.mine}
                                  />
                                </div>
                              )
                            ) : null}
                            {!message.encrypted && text ? (
                              <p className={`mt-1 text-[9px] font-semibold ${message.mine ? 'text-cream/35' : 'text-ink/30'}`}>Sent before encryption was turned on for this chat.</p>
                            ) : null}
                            <div className={`mt-1 flex items-center justify-end gap-1.5 text-[9.5px] font-bold ${message.mine ? 'text-cream/45' : 'text-ink/35'}`}>
                              {message.encrypted ? <LockKeyhole size={9} /> : null}
                              {!message.mine && (
                                reported[message.id] ? (
                                  <span className="text-coral-soft-fg" title={`Dispute ${reported[message.id]}`}>Reported · {reported[message.id]}</span>
                                ) : (
                                  <button type="button" onClick={() => void reportMessage(message)} className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-ink/35 transition hover:bg-ink/[0.05] hover:text-danger-fg" aria-label="Report this message to Vouch" title="Report this message to Vouch">
                                    <Flag size={10} /> Report
                                  </button>
                                )
                              )}
                              {flags.message_translation !== false && text.trim() && (
                                <button type="button" onClick={() => void translateMessage(message)} disabled={translating === message.id} className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition hover:bg-ink/[0.06]" aria-label="Translate this message" title="Translate this message with the configured service">
                                  <Languages size={10} /> {translating === message.id ? '…' : 'Translate'}
                                </button>
                              )}
                              <button type="button" onClick={() => void togglePin(message.id)} className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition hover:bg-ink/[0.06]" aria-label={message.pinned ? 'Unpin this message' : 'Pin this message'} title={message.pinned ? 'Unpin this message' : 'Pin this message'}>
                                <Pin size={10} /> {message.pinned ? 'Unpin' : 'Pin'}
                              </button>
                              <span title={new Date(message.createdAt).toLocaleString()}>{timeAgo(message.createdAt)}</span>
                              {message.mine ? (
                                <span className="inline-flex items-center gap-1" title={message.readByOther ? `Read ${message.readByOtherAt ? timeAgo(message.readByOtherAt) : 'by the other side'}` : 'Sent'}>
                                  {message.readByOther ? 'Read' : 'Sent'} <CheckCheck size={11} />
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Composer */}
                  <div className="shrink-0 border-t border-ink/[0.07] bg-cream px-4 py-3.5 sm:px-5">
                    {!chat.canSend ? (
                      <p className="flex items-center gap-2 rounded-[8px] border border-ink/[0.08] bg-white/70 px-3.5 py-3 text-[11.5px] font-semibold text-ink/50">
                        <LockKeyhole size={13} className="shrink-0" /> {chat.readOnlyReason || 'Chat is read-only for now.'}
                      </p>
                    ) : e2ee.identityError ? (
                      <p className="rounded-[8px] border border-danger-border bg-danger-bg px-3.5 py-3 text-[11.5px] font-bold text-danger-fg">
                        {e2ee.identityError}
                      </p>
                    ) : !e2ee.sendReady ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-warn-border bg-warn-bg px-3.5 py-3 text-[11.5px] font-semibold text-warn-fg">
                        <span className="flex items-start gap-2">
                          <LockKeyhole size={13} className="mt-0.5 shrink-0" />
                          {e2ee.keysError
                            ? e2ee.keysError
                            : e2ee.peerDevices.length === 0 && e2ee.keysLoaded
                              ? `Waiting for ${peerName} to open Messages and create encryption keys. Sending unlocks when they join.`
                              : 'Setting up encryption keys for this chat…'}
                        </span>
                        <button type="button" onClick={e2ee.refreshKeys} className="inline-flex items-center gap-1 font-extrabold underline">
                          <RefreshCw size={11} /> Check again
                        </button>
                      </div>
                    ) : (
                      <form onSubmit={(event) => void sendMessage(event)}>
                        {chat.typing && chat.typing.length > 0 && (
                          <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-ink/45" aria-live="polite">
                            <span className="flex gap-0.5"><span className="h-1 w-1 animate-bounce rounded-full bg-ink/40" /><span className="h-1 w-1 animate-bounce rounded-full bg-ink/40 [animation-delay:120ms]" /><span className="h-1 w-1 animate-bounce rounded-full bg-ink/40 [animation-delay:240ms]" /></span>
                            {chat.typing.map((item) => item.name).join(', ')} {chat.typing.length === 1 ? 'is' : 'are'} typing…
                          </p>
                        )}
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <input
                            id="messages-files"
                            ref={fileRef}
                            type="file"
                            className="hidden"
                            multiple
                            accept={ATTACH_ACCEPT}
                            onChange={(event) => addFiles(event.target.files)}
                          />
                          <label
                            htmlFor="messages-files"
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-ink/10 bg-white px-2.5 py-1 text-[10.5px] font-extrabold text-ink/60 transition hover:border-ink/25 hover:text-ink"
                            title="Attach up to 3 PDF or image files, 4 MB in total. Files are encrypted on your device before upload."
                          >
                            <Paperclip size={12} /> Attach files
                          </label>
                          <VoiceRecorderButton onRecorded={addRecordedFile} onError={(message) => setSendError(message)} disabled={!e2ee.sendReady || files.length >= MAX_ATTACH_FILES} />
                          {files.map((file, index) => (
                            <span key={`${file.name}-${index}`} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-ink/10 bg-white px-2.5 py-1 text-[10.5px] font-bold text-ink/65">
                              <Paperclip size={10} className="shrink-0 text-ink/40" />
                              <span className="max-w-[150px] truncate">{file.name}</span>
                              <span className="shrink-0 text-ink/40">{formatBytes(file.size)}</span>
                              <button
                                type="button"
                                onClick={() => removeFile(index)}
                                className="rounded-full p-0.5 text-ink/45 transition hover:bg-ink/5 hover:text-ink"
                                aria-label={`Remove ${file.name}`}
                                title={`Remove ${file.name}`}
                              >
                                <X size={11} />
                              </button>
                            </span>
                          ))}
                        </div>
                        {role === 'borrower' && (chat.attachableDocuments?.length || 0) > 0 ? (
                          <div className="mb-2 flex flex-wrap items-center gap-2">
                            <label htmlFor="messages-doc" className="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink/40">
                              <FileText size={12} /> Share request proof
                            </label>
                            <select
                              id="messages-doc"
                              value={attachDocId}
                              onChange={(event) => setAttachDocId(event.target.value)}
                              className="max-w-full rounded-full border border-ink/10 bg-white px-3 py-1.5 text-[11px] font-bold text-ink/70"
                            >
                              <option value="">No document</option>
                              {chat.attachableDocuments!.map((doc) => (
                                <option key={doc.id} value={doc.id}>{doc.title}</option>
                              ))}
                            </select>
                          </div>
                        ) : null}
                        <label htmlFor="messages-input" className="sr-only">Encrypted message to {peerName}</label>
                        <div className="flex items-end gap-2">
                          <textarea
                            id="messages-input"
                            value={draft}
                            onChange={(event) => { setDraft(event.target.value); if (event.target.value.trim()) notifyTyping(); if (sendError) setSendError(''); }}
                            onKeyDown={onDraftKeyDown}
                            rows={1}
                            maxLength={1500}
                            placeholder={`Write an encrypted message to ${peerName}…`}
                            className="input max-h-[140px] min-h-[46px] flex-1 resize-y py-3 text-[13px]"
                          />
                          <button
                            type="submit"
                            disabled={sending || (draft.trim().length === 0 && !attachDocId && files.length === 0)}
                            className="btn btn-primary btn-sm h-[46px] shrink-0 px-4"
                          >
                            <Send size={14} /> {sending ? 'Locking…' : 'Send'}
                          </button>
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <p className="flex items-start gap-1.5 text-[10.5px] font-medium leading-relaxed text-ink/45">
                            <ShieldCheck size={12} className="mt-0.5 shrink-0" /> Messages and files are locked on your device with AES-256-GCM. Vouch cannot read them.
                          </p>
                          <span className="num shrink-0 text-[10px] font-bold text-ink/30">{draft.length}/1500</span>
                        </div>
                        {(sendError || translateError) ? <p className="mt-2 text-[11.5px] font-bold text-danger-fg" role="alert">{sendError || translateError}</p> : null}
                      </form>
                    )}
                  </div>

                  {showSecurity ? <SecurityPanel peerName={peerName} e2ee={e2ee} onClose={() => setShowSecurity(false)} /> : null}
                </>
              ) : null
            ) : selectedSupportId ? (
              <>
                <div className="shrink-0 border-b border-ink/[0.07] px-4 py-3.5 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h2 className="truncate text-[15.5px] font-extrabold tracking-[-0.025em]">
                        {supportDetail?.conversation.subject || support.find((item) => item.id === selectedSupportId)?.subject || 'Support conversation'}
                      </h2>
                      <p className="mt-0.5 text-[11px] font-bold text-ink/40">
                        {supportDetail?.conversation.ref || ''} · {supportDetail?.conversation.categoryLabel || ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {supportDetail ? (
                        <span className={`rounded-full px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.07em] ${STATUS_STYLE[supportDetail.conversation.status] || STATUS_STYLE.open}`}>
                          {SUPPORT_STATUS_LABEL[supportDetail.conversation.status] || supportDetail.conversation.status}
                        </span>
                      ) : null}
                      <button type="button" onClick={openSupportBubble} className="btn btn-primary btn-sm">
                        <MessageSquare size={13} /> Reply in support chat
                      </button>
                    </div>
                  </div>
                  <p className="mt-2.5 flex items-start gap-1.5 rounded-[8px] border border-ink/[0.08] bg-paper px-3 py-2 text-[10.5px] font-medium leading-relaxed text-ink/50">
                    <LockKeyhole size={12} className="mt-0.5 shrink-0" />
                    <span>Support chat is end-to-end encrypted. Only you and Vouch Support agents can read it. Replies and attachments open in the support bubble.</span>
                  </p>
                </div>
                <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto bg-paper px-4 py-4 sm:px-5">
                  {!supportDetail ? (
                    <p className="py-10 text-center text-[12px] font-medium text-ink/40">Loading conversation…</p>
                  ) : supportDetail.messages.length === 0 ? (
                    <p className="py-10 text-center text-[12px] font-medium text-ink/40">No messages yet.</p>
                  ) : supportDetail.messages.map((message) => {
                    if (message.senderRole === 'system') {
                      return (
                        <p key={message.id} className="mx-auto w-fit rounded-full bg-ink/[0.05] px-3 py-1 text-center text-[10.5px] font-bold text-ink/45">{message.body}</p>
                      );
                    }
                    const mine = message.senderRole === 'user';
                    const encrypted = Boolean(message.encrypted);
                    const decoded = supportE2ee.decrypted[message.id];
                    const text = encrypted ? (decoded?.status === 'ok' ? decoded.text || '' : '') : message.body;
                    return (
                      <div key={message.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                        <div className={`max-w-[86%] rounded-[12px] px-3.5 py-2.5 ${mine ? 'rounded-br-[4px] bg-night text-cream' : 'rounded-bl-[4px] border border-ink/[0.08] bg-white text-ink'}`}>
                          {!mine ? <p className="mb-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40">Vouch Support</p> : null}
                          {encrypted ? (
                            decoded?.status === 'ok' ? (
                              text ? <p className="whitespace-pre-wrap break-words text-[12.5px] font-medium leading-relaxed">{text}</p> : null
                            ) : decoded?.status === 'error' ? (
                              <p className={`flex items-start gap-1.5 text-[11.5px] font-bold ${mine ? 'text-cream/80' : 'text-danger-fg'}`}>
                                <ShieldAlert size={13} className="mt-0.5 shrink-0" /> {decoded.error}
                              </p>
                            ) : (
                              <p className={`flex items-center gap-1.5 text-[11.5px] font-bold ${mine ? 'text-cream/60' : 'text-ink/45'}`}>
                                <LockKeyhole size={12} /> Decrypting on your device…
                              </p>
                            )
                          ) : text ? (
                            <p className="whitespace-pre-wrap break-words text-[12.5px] font-medium leading-relaxed">{text}</p>
                          ) : null}
                          {!encrypted && text ? (
                            <p className={`mt-1 text-[9px] font-semibold ${mine ? 'text-cream/40' : 'text-ink/35'}`}>Sent before encryption was turned on for support chat.</p>
                          ) : null}
                          {message.attachments?.length ? (
                            <div className="mt-1.5 space-y-1.5">
                              {message.attachments.map((att) => att.isImage ? (
                                <a key={att.id} href={att.url} target="_blank" rel="noopener noreferrer" className={`block overflow-hidden rounded-[8px] border ${mine ? 'border-cream/15' : 'border-ink/10'}`} title={`Open ${att.name}`}>
                                  <img src={att.url} alt={att.name} loading="lazy" className="max-h-[200px] w-full object-cover" />
                                  <span className={`block truncate px-2 py-1.5 text-[10px] font-bold ${mine ? 'text-cream/65' : 'text-ink/50'}`}>{att.name} · {formatBytes(att.sizeBytes)}</span>
                                </a>
                              ) : (
                                <a key={att.id} href={`${att.url}?download=1`} target="_blank" rel="noopener noreferrer" className={`flex items-center gap-2 rounded-[8px] px-2.5 py-2 text-[11px] font-bold ${mine ? 'bg-cream/10 text-cream' : 'border border-ink/10 bg-cream/60 text-ink'}`}>
                                  <FileText size={13} className="shrink-0" />
                                  <span className="min-w-0 flex-1 truncate">{att.name}</span>
                                  <span className="shrink-0 text-[9.5px] opacity-60">{formatBytes(att.sizeBytes)}</span>
                                </a>
                              ))}
                            </div>
                          ) : null}
                          <p className={`mt-1 flex items-center gap-1 text-[9.5px] font-bold ${mine ? 'text-cream/45' : 'text-ink/35'}`}>
                            {encrypted ? <LockKeyhole size={9} /> : null}
                            <Clock size={9} /> {timeAgo(message.createdAt)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="shrink-0 border-t border-ink/[0.07] bg-cream px-4 py-3.5 text-center sm:px-5">
                  <button type="button" onClick={openSupportBubble} className="btn btn-primary btn-sm">
                    <MessageSquare size={13} /> Open support chat to reply
                  </button>
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-[12px] bg-night text-lime"><Inbox size={20} /></span>
                <p className="mt-3 text-[13.5px] font-extrabold">Choose a conversation</p>
                <p className="mt-1 max-w-sm text-[12px] font-medium leading-relaxed text-ink/45">
                  Pick a deal chat or support conversation on the left. Both use end-to-end encryption.
                </p>
              </div>
            )}
          </section>
        </div>
      )}

      {listError && (threads.length > 0 || support.length > 0) ? (
        <p className="mt-3 text-[11.5px] font-bold text-danger-fg">{listError}</p>
      ) : null}
    </div>
  );
}
