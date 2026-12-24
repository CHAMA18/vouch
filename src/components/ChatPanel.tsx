import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckCheck, Flag, FileText, Languages, LockKeyhole, MessageSquare, Paperclip, Pin, RefreshCw, Search, Send, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { SafeMessageText } from './SafeMessageText';
import { VoiceRecorderButton } from './VoiceRecorderButton';
import { useFlags } from './SystemBanners';
import { api, errorMessage } from '../lib/api';
import { openDocument } from '../lib/docs';
import type { E2eeEnvelope } from '../lib/e2ee';
import { money, pct, timeAgo } from '../lib/format';
import { useE2ee } from '../hooks/useE2ee';
import { useAuth } from '../context/AuthContext';
import { DealChatAttachments } from './DealChatAttachments';
import type { OfferStatus } from '../lib/types';

interface ChatThread {
  lenderId: number;
  lender: { id: number; name: string; accent: string; initials: string };
  offer: {
    id: number; status: OfferStatus; amountCents: number; rateBps: number; termMonths: number;
    feeBps: number; monthlyPaymentCents: number; aprBps: number; currencyCode: string; updatedAt: string;
  };
  unread: number;
  lastMessageAt: string | null;
}

interface ChatDocument {
  id: number;
  title: string;
  kind: string;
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
  document?: ChatDocument | null;
}

interface ChatResponse {
  role: 'borrower' | 'lender';
  threads: ChatThread[];
  activeLenderId: number | null;
  messages: ChatMessage[];
  counterparty: { name: string; anonymous: boolean; userId?: number | null } | null;
  canSend: boolean;
  readOnlyReason: string | null;
  attachableDocuments?: ChatDocument[];
  pinnedMessageIds?: number[];
  typing?: { role: string; name: string }[];
  polledAt: string;
}

const OFFER_STATUS_LABEL: Record<string, string> = {
  active: 'Live proposal',
  accepted: 'Accepted proposal',
  declined: 'Proposal declined',
  withdrawn: 'Proposal withdrawn',
  expired: 'Proposal expired',
};

const QUICK_REPLIES: Record<'borrower' | 'lender', string[]> = {
  borrower: ['Is the rate negotiable?', 'How fast can you fund?', 'Can you explain the fees?'],
  lender: ['Thank you. I will review and reply shortly.', 'Please share the document you mean.', 'The terms are ready. Accept when you are ready.'],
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

export function ChatPanel({ requestId, role, expanded = false }: { requestId: number; role: 'borrower' | 'lender'; expanded?: boolean }) {
  const { me } = useAuth();
  const [searchParams] = useSearchParams();
  const chatParam = Number(searchParams.get('chat'));
  const [data, setData] = useState<ChatResponse | null>(null);
  const [selectedLender, setSelectedLender] = useState<number | null>(
    role === 'borrower' && Number.isInteger(chatParam) && chatParam > 0 ? chatParam : null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [attachDocId, setAttachDocId] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [reported, setReported] = useState<Record<number, string>>({});
  const [live, setLive] = useState(false);
  const flags = useFlags();
  const [search, setSearch] = useState('');
  const [translations, setTranslations] = useState<Record<number, string>>({});
  const [translating, setTranslating] = useState<number | null>(null);
  const [translateError, setTranslateError] = useState('');
  const [targetLang, setTargetLang] = useState(() => {
    try { return localStorage.getItem('vouch-translate-lang') || 'en'; } catch { return 'en'; }
  });
  const typingSentRef = useRef(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const stickRef = useRef(true);
  const lastCountRef = useRef(0);
  const unreadSigRef = useRef('');

  const load = useCallback(async (silent = false) => {
    try {
      const query = role === 'borrower' && selectedLender ? `?lenderId=${selectedLender}` : '';
      const res = await api<ChatResponse>(`/api/requests/${requestId}/chat${query}`);
      setData(res);
      setError('');
      // Let the shell refresh its unread chat badge when read counts change.
      const signature = res.threads.map((thread) => `${thread.lenderId}:${thread.unread}`).join(',') + `:${res.activeLenderId}`;
      if (signature !== unreadSigRef.current) {
        unreadSigRef.current = signature;
        window.dispatchEvent(new Event('vouch-chat-updated'));
      }
      if (role === 'borrower' && selectedLender === null && res.activeLenderId) {
        setSelectedLender(res.activeLenderId);
      }
    } catch (err) {
      if (!silent) setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [requestId, role, selectedLender]);

  useEffect(() => {
    stickRef.current = true;
    lastCountRef.current = 0;
    setLoading(true);
    void load();
  }, [load]);

  // From a notification link (?chat=7): jump straight to this chat on the page.
  useEffect(() => {
    if (!searchParams.get('chat')) return;
    const timer = window.setTimeout(() => {
      document.getElementById('deal-chat')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live updates arrive on the notifications stream: the notifications menu passes each
  // new chat message to this panel through this event.
  useEffect(() => {
    const onLive = (event: Event) => {
      const detail = (event as CustomEvent<{ requestId?: number }>).detail || {};
      if (!detail.requestId || detail.requestId === requestId) {
        if (document.visibilityState === 'visible') void load(true);
      }
    };
    window.addEventListener('vouch-chat-live', onLive);
    return () => window.removeEventListener('vouch-chat-live', onLive);
  }, [load, requestId]);

  // Fallback refresh: when the live stream is down, poll every 3 seconds. While the
  // stream is connected, a slow safety poll and a refresh on focus keep chat in step.
  useEffect(() => {
    const onState = (event: Event) => {
      const next = (event as CustomEvent<{ live?: boolean }>).detail?.live !== false;
      setLive(next);
      if (next && document.visibilityState === 'visible') void load(true);
    };
    window.addEventListener('vouch-live-state', onState);
    return () => window.removeEventListener('vouch-live-state', onState);
  }, [load]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    const timer = window.setInterval(tick, live ? 30000 : 3000);
    const onFocus = () => void load(true);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [load, live]);

  const messages = data?.messages || [];
  const attachable = data?.attachableDocuments || [];
  const e2ee = useE2ee(me?.user.id, data?.counterparty?.userId ?? null, messages);
  const textOf = (message: ChatMessage) => (message.encrypted ? (e2ee.decrypted[message.id]?.text || '') : message.body) || '';
  const filteredMessages = search.trim()
    ? messages.filter((message) => `${textOf(message)} ${message.document?.title || ''}`.toLowerCase().includes(search.trim().toLowerCase()))
    : messages;
  const pinnedMessages = messages.filter((message) => message.pinned || data?.pinnedMessageIds?.includes(message.id));

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (messages.length !== lastCountRef.current) {
      lastCountRef.current = messages.length;
      if (stickRef.current) el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, selectedLender]);

  function onListScroll() {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  }

  function notifyTyping() {
    if (!data?.canSend) return;
    const now = Date.now();
    if (now - typingSentRef.current < 3000) return;
    typingSentRef.current = now;
    void api(`/api/requests/${requestId}/chat/typing`, { method: 'POST', body: JSON.stringify({ lenderId: data.activeLenderId }) }).catch(() => {});
    // A short idle timer makes the other side's "typing" label disappear without another message.
    window.setTimeout(() => { typingSentRef.current = 0; }, 4000);
  }

  async function togglePin(messageId: number) {
    try {
      await api(`/api/requests/${requestId}/chat/pin`, { method: 'POST', body: JSON.stringify({ messageId, lenderId: data?.activeLenderId }) });
      await load(true);
    } catch (err) {
      setSendError(errorMessage(err));
    }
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
    } catch (err) {
      setTranslateError(errorMessage(err));
    } finally { setTranslating(null); }
  }

  function addRecordedFile(file: File) {
    if (!ATTACH_TYPES.includes(file.type) && !file.type.startsWith('audio/')) {
      setSendError('This browser recorded an audio format Vouch cannot show. Try another browser.');
      return;
    }
    if (files.length >= MAX_ATTACH_FILES) { setSendError(`You can attach up to ${MAX_ATTACH_FILES} files to one message.`); return; }
    const total = files.reduce((sum, item) => sum + item.size, 0) + file.size;
    if (total > MAX_ATTACH_TOTAL_BYTES) { setSendError('Attachments for one message must be 4 MB or less in total.'); return; }
    setSendError('');
    setFiles((current) => [...current, file]);
  }

  function switchThread(lenderId: number) {
    if (!data || lenderId === data.activeLenderId) return;
    setTranslations({});
    setTranslateError('');
    setSearch('');
    stickRef.current = true;
    lastCountRef.current = 0;
    setSelectedLender(lenderId);
    setDraft('');
    setAttachDocId('');
    setFiles([]);
    if (fileRef.current) fileRef.current.value = '';
    setSendError('');
    setData((current) => current ? {
      ...current,
      activeLenderId: lenderId,
      messages: [],
      threads: current.threads.map((thread) => (thread.lenderId === lenderId ? { ...thread, unread: 0 } : thread)),
    } : current);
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
    const text = draft.trim();
    const docId = attachDocId ? Number(attachDocId) : 0;
    if ((!text && !docId && files.length === 0) || sending) return;
    if (!e2ee.sendReady) {
      setSendError(e2ee.keysError || e2ee.identityError || 'Waiting for the other side to create encryption keys. Open Messages to check.');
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
        if (role === 'borrower' && data?.activeLenderId) form.append('lenderId', String(data.activeLenderId));
        if (docId) form.append('documentId', String(docId));
        encryptedFiles.forEach((bytes, index) => {
          form.append('files', new Blob([bytes], { type: 'application/octet-stream' }), `encrypted-${index}.bin`);
        });
        res = await api<{ message: ChatMessage }>(`/api/requests/${requestId}/chat`, {
          method: 'POST',
          body: form,
        });
      } else {
        res = await api<{ message: ChatMessage }>(`/api/requests/${requestId}/chat`, {
          method: 'POST',
          body: JSON.stringify({
            e2ee: envelope,
            lenderId: role === 'borrower' ? data?.activeLenderId : undefined,
            documentId: docId || undefined,
          }),
        });
      }
      setDraft('');
      setAttachDocId('');
      setFiles([]);
      if (fileRef.current) fileRef.current.value = '';
      stickRef.current = true;
      setData((current) => current ? {
        ...current,
        messages: current.messages.some((m) => m.id === res.message.id) ? current.messages : [...current.messages, res.message],
      } : current);
      void load(true);
    } catch (err) {
      setSendError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  async function reportMessage(message: ChatMessage) {
    const reason = window.prompt('Tell Vouch what is wrong with this message. This opens a private dispute and Vouch operations will review the chat.');
    if (!reason || reason.trim().length < 5) return;
    try {
      const res = await api<{ disputeRef: string }>(`/api/requests/${requestId}/chat/report`, {
        method: 'POST',
        body: JSON.stringify({ messageId: message.id, reason: reason.trim() }),
      });
      setReported((current) => ({ ...current, [message.id]: res.disputeRef }));
    } catch (err) {
      setSendError(errorMessage(err));
    }
  }

  function onDraftKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  }

  if (loading && !data) {
    return (
      <section className="card p-5 sm:p-6" aria-label="Live chat">
        <div className="h-4 w-24 animate-pulse rounded bg-ink/[0.06]" />
        <div className="mt-3 h-6 w-48 animate-pulse rounded bg-ink/[0.06]" />
        <div className="mt-4 h-36 animate-pulse rounded-[10px] bg-ink/[0.05]" />
      </section>
    );
  }
  if (error && !data) {
    return (
      <section className="card p-5 sm:p-6" aria-label="Live chat">
        <p className="flex items-center gap-1.5 text-[12.5px] font-bold text-danger-fg" role="alert"><LockKeyhole size={14} /> {error}</p>
      </section>
    );
  }
  if (!data || data.threads.length === 0) return null;

  const activeThread = data.threads.find((thread) => thread.lenderId === data.activeLenderId) || null;
  const title = role === 'borrower' ? (activeThread?.lender.name || 'Lender') : (data.counterparty?.name || 'Borrower');
  const initials = activeThread?.lender.initials
    || (title.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase()).join('') || 'V');

  return (
    <section id="deal-chat" className="card scroll-mt-24 overflow-hidden" aria-label="Live chat">
      <div className="border-b border-ink/[0.07] px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow flex items-center gap-1.5 text-ink/40"><MessageSquare size={13} /> Live chat</p>
            <h3 className="mt-1 flex flex-wrap items-center gap-2 text-[18px] font-extrabold leading-tight tracking-[-0.03em]">
              <span className="truncate">Chat with {title}</span>
              {data.counterparty?.anonymous && (
                <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-ink/10 bg-white px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-ink/45">
                  <LockKeyhole size={10} /> Anonymous
                </span>
              )}
            </h3>
            {role === 'borrower' && activeThread && (
              <p className="mt-1 text-[11.5px] font-semibold text-ink/45">
                {OFFER_STATUS_LABEL[activeThread.offer.status] || `Proposal ${activeThread.offer.status}`} · {pct(activeThread.offer.rateBps)} · {activeThread.offer.termMonths} months · {money(activeThread.offer.monthlyPaymentCents, { currency: activeThread.offer.currencyCode })}/month
              </p>
            )}
            {role === 'lender' && activeThread && (
              <p className="mt-1 text-[11.5px] font-semibold text-ink/45">
                {OFFER_STATUS_LABEL[activeThread.offer.status] || `Proposal ${activeThread.offer.status}`} · messages arrive here instantly.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.09em] ${
                e2ee.peerTrust === 'changed' || e2ee.keysError
                  ? 'border-danger-border bg-danger-bg text-danger-fg'
                  : e2ee.peerDevices.length === 0 || !e2ee.keysLoaded
                    ? 'border-warn-border bg-warn-bg text-warn-fg'
                    : 'border-mint-border bg-mint-bg text-mint-fg'
              }`}
              title="Messages are encrypted on your device. Only you and the other party can read them."
            >
              {e2ee.peerTrust === 'changed' || e2ee.keysError ? <ShieldAlert size={11} /> : <ShieldCheck size={11} />}
              {e2ee.peerTrust === 'changed'
                ? 'Security code changed'
                : e2ee.keysError
                  ? 'Key check failed'
                  : e2ee.peerDevices.length === 0
                    ? 'Encrypted · waiting for keys'
                    : e2ee.peerTrust === 'verified'
                      ? 'Verified · encrypted'
                      : 'End-to-end encrypted'}
            </span>
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-white px-3 py-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/45"
              title={live ? 'Connected to the live stream' : 'Live stream is offline. Chat refreshes every 3 seconds until it reconnects.'}
            >
              <span className={`pulse-dot h-1.5 w-1.5 rounded-full ${live ? 'bg-online' : 'bg-amber'}`} />
              {live ? 'Live · instant updates' : 'Fallback refresh · every 3 s'}
            </span>
          </div>
        </div>

        {role === 'borrower' && (
          <div className="mt-3.5 flex flex-wrap gap-2">
            {data.threads.map((thread) => {
              const active = thread.lenderId === data.activeLenderId;
              return (
                <button
                  key={thread.lenderId}
                  type="button"
                  onClick={() => switchThread(thread.lenderId)}
                  aria-pressed={active}
                  className={`flex items-center gap-2 rounded-full border px-3 py-1.5 text-[11.5px] font-extrabold transition ${
                    active ? 'border-ink bg-ink text-cream shadow-soft' : 'border-ink/10 bg-white text-ink/65 hover:border-ink/25 hover:text-ink'
                  }`}
                >
                  <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] text-[8px] font-extrabold ${active ? 'bg-lime text-ink' : 'bg-ink/[0.07] text-ink/60'}`}>
                    {thread.lender.initials || thread.lender.name.slice(0, 2).toUpperCase()}
                  </span>
                  <span>{thread.lender.name}</span>
                  {thread.unread > 0 && !active && (
                    <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-coral px-1 text-[9px] font-extrabold text-ink">{thread.unread > 9 ? '9+' : thread.unread}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-ink/[0.06] bg-paper px-5 py-2.5 sm:px-6">
        <label className="relative flex min-w-[160px] flex-1 items-center">
          <Search size={13} className="pointer-events-none absolute left-2.5 text-ink/35" />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search messages on this device"
            aria-label="Search messages in this chat"
            className="w-full rounded-full border border-ink/10 bg-white py-1.5 pl-8 pr-3 text-[11.5px] font-semibold text-ink/70 outline-none focus:border-ink/30"
          />
        </label>
        {flags.message_translation !== false && (
          <label className="flex items-center gap-1.5 text-[10.5px] font-bold text-ink/45">
            <Languages size={13} /> Translate to
            <select value={targetLang} onChange={(event) => setTargetLang(event.target.value)} aria-label="Translation language" className="rounded-full border border-ink/10 bg-white px-2 py-1 text-[10.5px] font-bold text-ink/65">
              <option value="en">English</option>
              <option value="bem">Bemba</option>
              <option value="nya">Nyanja</option>
              <option value="toi">Tonga</option>
              <option value="loz">Lozi</option>
              <option value="sw">Swahili</option>
              <option value="fr">French</option>
              <option value="pt">Portuguese</option>
              <option value="es">Spanish</option>
            </select>
          </label>
        )}
      </div>

      {pinnedMessages.length > 0 && (
        <div className="border-b border-ink/[0.06] bg-lime-soft/60 px-5 py-2 sm:px-6" aria-label="Pinned messages">
          <p className="flex items-center gap-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/45"><Pin size={11} /> Pinned</p>
          <ul className="mt-1 space-y-1">
            {pinnedMessages.slice(0, 3).map((message) => (
              <li key={message.id} className="flex items-center justify-between gap-2 text-[11px] font-bold text-ink/65">
                <span className="min-w-0 flex-1 truncate">{message.senderRole === role ? 'You' : (data?.counterparty?.name || 'Other side')}: {textOf(message) || 'Encrypted attachment'}</span>
                <button type="button" onClick={() => void togglePin(message.id)} className="shrink-0 text-[10px] font-extrabold text-ink/40 underline underline-offset-2 hover:text-ink">Unpin</button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div
        ref={listRef}
        onScroll={onListScroll}
        className={`${expanded ? 'max-h-[56vh] min-h-[340px]' : 'max-h-[340px] min-h-[190px]'} space-y-3 overflow-y-auto bg-paper px-5 py-4 sm:px-6`}
        aria-live="polite"
        aria-label="Messages"
      >
        {messages.length === 0 && (
          <div className="flex flex-col items-center justify-center px-4 py-9 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-night text-lime"><MessageSquare size={19} /></span>
            <p className="mt-3 text-[13.5px] font-extrabold tracking-[-0.015em]">No messages yet</p>
            <p className="mt-1 max-w-sm text-[12px] font-medium leading-relaxed text-ink/45">
              {role === 'borrower'
                ? `Say hello or ask ${title} a question about their proposal.`
                : 'Introduce yourself and answer questions about your proposal. The borrower sees your message right away.'}
            </p>
          </div>
        )}
        {search.trim() && filteredMessages.length === 0 && (
          <p className="px-3 py-6 text-center text-[11.5px] font-semibold text-ink/40">No messages in this chat match “{search.trim()}”. Only messages loaded on this device can be searched.</p>
        )}
        {filteredMessages.map((message) => (
          <div key={message.id} className={`flex ${message.mine ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[86%] rounded-[12px] px-3.5 py-2.5 ${
              message.mine
                ? 'rounded-br-[4px] bg-night text-cream'
                : 'rounded-bl-[4px] border border-ink/[0.08] bg-white text-ink'
            }`}>
              {!message.mine && (
                <p className="mb-1 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40">
                  {message.senderRole === 'lender' ? (activeThread?.lender.name || 'Lender') : (data.counterparty?.name || 'Borrower')}
                </p>
              )}
              {message.document && (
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
              )}
              {message.encrypted ? (() => {
                const decoded = e2ee.decrypted[message.id];
                if (decoded?.status === 'ok') {
                  return decoded.text ? <SafeMessageText text={decoded.text} mine={message.mine} /> : null;
                }
                if (decoded?.status === 'error') {
                  return (
                    <p className={`flex items-start gap-1.5 text-[11px] font-bold ${message.mine ? 'text-cream/70' : 'text-danger-fg'}`}>
                      <ShieldAlert size={13} className="mt-0.5 shrink-0" /> {decoded.error}
                    </p>
                  );
                }
                return (
                  <p className={`flex items-center gap-1.5 text-[11px] font-bold ${message.mine ? 'text-cream/55' : 'text-ink/45'}`}>
                    <LockKeyhole size={12} /> Decrypting on your device…
                  </p>
                );
              })() : message.body ? (
                <SafeMessageText text={message.body} mine={message.mine} />
              ) : null}
              {translations[message.id] && (
                <div className={`mt-1.5 rounded-[6px] border px-2.5 py-1.5 ${message.mine ? 'border-white/15 bg-white/10' : 'border-ink/10 bg-cream'}`}>
                  <p className={`text-[9px] font-extrabold uppercase tracking-[0.08em] ${message.mine ? 'text-cream/45' : 'text-ink/35'}`}>Translated</p>
                  <p className={`mt-0.5 whitespace-pre-wrap break-words text-[12px] font-medium leading-relaxed ${message.mine ? 'text-cream' : 'text-ink'}`}>{translations[message.id]}</p>
                </div>
              )}
              {message.attachments?.length ? (
                message.encrypted && e2ee.decrypted[message.id]?.status === 'error' ? null : (
                  <div className="mt-2">
                    <DealChatAttachments
                      attachments={message.attachments}
                      meta={e2ee.decrypted[message.id]?.attachments || []}
                      mine={message.mine}
                    />
                  </div>
                )
              ) : null}
              <div className={`mt-1 flex items-center justify-end gap-1.5 text-[9.5px] font-bold ${message.mine ? 'text-cream/45' : 'text-ink/35'}`}>
                {!message.mine && (
                  reported[message.id] ? (
                    <span className="text-coral-soft-fg" title={`Dispute ${reported[message.id]}`}>Reported · {reported[message.id]}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void reportMessage(message)}
                      className="inline-flex items-center gap-1 rounded px-1 py-0.5 text-ink/35 transition hover:bg-ink/[0.05] hover:text-danger-fg"
                      aria-label="Report this message to Vouch"
                      title="Report this message to Vouch"
                    >
                      <Flag size={10} /> Report
                    </button>
                  )
                )}
                {flags.message_translation !== false && textOf(message).trim() && (
                  <button
                    type="button"
                    onClick={() => void translateMessage(message)}
                    disabled={translating === message.id}
                    className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition hover:bg-ink/[0.06]"
                    aria-label="Translate this message"
                    title="Translate this message with the configured service"
                  >
                    <Languages size={10} /> {translating === message.id ? '…' : 'Translate'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void togglePin(message.id)}
                  className="inline-flex items-center gap-1 rounded px-1 py-0.5 transition hover:bg-ink/[0.06]"
                  aria-label={message.pinned ? 'Unpin this message' : 'Pin this message'}
                  title={message.pinned ? 'Unpin this message' : 'Pin this message'}
                >
                  <Pin size={10} /> {message.pinned ? 'Unpin' : 'Pin'}
                </button>
                <span title={new Date(message.createdAt).toLocaleString()}>{timeAgo(message.createdAt)}</span>
                {message.mine && (
                  <span className="inline-flex items-center gap-1" title={message.readByOther ? `Read ${message.readByOtherAt ? timeAgo(message.readByOtherAt) : 'by the other side'}` : 'Sent' }>
                    {message.readByOther ? 'Read' : 'Sent'} <CheckCheck size={11} />
                  </span>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-ink/[0.07] px-5 py-4 sm:px-6">
        {data.typing && data.typing.length > 0 && (
          <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold text-ink/45" aria-live="polite">
            <span className="flex gap-0.5"><span className="h-1 w-1 animate-bounce rounded-full bg-ink/40" /><span className="h-1 w-1 animate-bounce rounded-full bg-ink/40 [animation-delay:120ms]" /><span className="h-1 w-1 animate-bounce rounded-full bg-ink/40 [animation-delay:240ms]" /></span>
            {data.typing.map((item) => item.name).join(', ')} {data.typing.length === 1 ? 'is' : 'are'} typing…
          </p>
        )}
        {data.canSend && !e2ee.sendReady ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-warn-border bg-warn-bg px-3.5 py-3 text-[11.5px] font-semibold text-warn-fg">
            <span className="flex items-start gap-2">
              <LockKeyhole size={13} className="mt-0.5 shrink-0" />
              {e2ee.identityError
                ? e2ee.identityError
                : e2ee.keysError
                  ? e2ee.keysError
                  : e2ee.peerDevices.length === 0 && e2ee.keysLoaded
                    ? `Waiting for ${title} to open Messages and create encryption keys. Sending unlocks when they join.`
                    : 'Setting up encryption keys for this chat…'}
            </span>
            <button type="button" onClick={e2ee.refreshKeys} className="inline-flex items-center gap-1 font-extrabold underline">
              <RefreshCw size={11} /> Check again
            </button>
          </div>
        ) : data.canSend ? (
          <form onSubmit={(event) => void sendMessage(event)}>
            <div className="mb-2.5 flex flex-wrap gap-1.5" aria-label="Quick replies">
              {QUICK_REPLIES[role].map((reply) => (
                <button
                  key={reply}
                  type="button"
                  onClick={() => setDraft(reply)}
                  className="rounded-full border border-ink/10 bg-white px-2.5 py-1 text-[10.5px] font-bold text-ink/55 transition hover:border-ink/25 hover:text-ink"
                >
                  {reply}
                </button>
              ))}
            </div>
            <div className="mb-2.5 flex flex-wrap items-center gap-2">
              <input
                id={`chat-files-${requestId}-${role}`}
                ref={fileRef}
                type="file"
                className="hidden"
                multiple
                accept={ATTACH_ACCEPT}
                onChange={(event) => addFiles(event.target.files)}
              />
              <label
                htmlFor={`chat-files-${requestId}-${role}`}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-ink/10 bg-white px-2.5 py-1 text-[10.5px] font-extrabold text-ink/60 transition hover:border-ink/25 hover:text-ink"
                title="Attach up to 3 files, 4 MB in total. Files are encrypted on your device before upload."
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
            {role === 'borrower' && attachable.length > 0 && (
              <div className="mb-2.5 flex flex-wrap items-center gap-2">
                <label htmlFor={`chat-doc-${requestId}`} className="inline-flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40">
                  <Paperclip size={12} /> Attach request proof
                </label>
                <select
                  id={`chat-doc-${requestId}`}
                  value={attachDocId}
                  onChange={(event) => setAttachDocId(event.target.value)}
                  className="max-w-full rounded-full border border-ink/10 bg-white px-3 py-1.5 text-[11.5px] font-bold text-ink/70"
                >
                  <option value="">No document</option>
                  {attachable.map((doc) => (
                    <option key={doc.id} value={doc.id}>{doc.title}</option>
                  ))}
                </select>
              </div>
            )}
            <label htmlFor={`chat-input-${requestId}-${role}`} className="sr-only">Message {title}</label>
            <div className="flex items-end gap-2">
              <textarea
                id={`chat-input-${requestId}-${role}`}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
                  if (event.target.value.trim()) notifyTyping();
                  if (sendError) setSendError('');
                }}
                onKeyDown={onDraftKeyDown}
                rows={1}
                maxLength={1500}
                placeholder={role === 'borrower' ? `Ask ${title} a question about their proposal…` : 'Write a clear reply to the borrower…'}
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
              <p className="flex items-start gap-1.5 text-[10.5px] font-medium leading-relaxed text-ink/40">
                <ShieldCheck size={12} className="mt-0.5 shrink-0" /> Messages and files are end-to-end encrypted on your device before upload. Keep it on Vouch. Never share passwords, pay fees, or move the deal off the platform.
              </p>
              <span className="num shrink-0 text-[10px] font-bold text-ink/30">{draft.length}/1500</span>
            </div>
            {(sendError || translateError) && <p className="mt-2 text-[11.5px] font-bold text-danger-fg" role="alert">{sendError || translateError}</p>}
          </form>
        ) : (
          <p className="flex items-center gap-2 rounded-[6px] border border-ink/[0.08] bg-paper px-3.5 py-3 text-[11.5px] font-semibold text-ink/50">
            <LockKeyhole size={13} className="shrink-0" /> {data.readOnlyReason || 'Chat is read-only for now.'}
          </p>
        )}
      </div>
    </section>
  );
}
