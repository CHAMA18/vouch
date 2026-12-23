import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft, CheckCircle2, ChevronDown, Clock, CreditCard, Download, FileText, HandCoins,
  History, Landmark, LifeBuoy, LockKeyhole, MessageCircle, Paperclip, Plus, Send, ShieldAlert, ShieldCheck, Star, X,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import type { E2eeSupportEnvelope } from '../lib/e2ee';
import { useSupportE2ee } from '../hooks/useSupportE2ee';
import { timeAgo } from '../lib/format';
import { useAuth } from '../context/AuthContext';

interface SupportAttachment {
  id: number;
  name: string;
  mimeType: string;
  sizeBytes: number;
  isImage: boolean;
  url: string;
}

interface SupportMessage {
  id: number;
  conversationId: number;
  senderRole: 'user' | 'admin' | 'system';
  senderName: string;
  body: string;
  encrypted?: boolean;
  envelope?: E2eeSupportEnvelope | null;
  mine: boolean;
  internal: boolean;
  createdAt: string;
  attachments?: SupportAttachment[];
}

const ATTACH_ACCEPT = '.pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp';
const ATTACH_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
const MAX_ATTACH_FILES = 3;
const MAX_ATTACH_TOTAL_BYTES = 4 * 1024 * 1024;

function formatBytes(bytes: number): string {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

interface SupportConversation {
  id: number;
  ref: string;
  subject: string;
  category: string;
  categoryLabel: string;
  status: 'open' | 'awaiting_user' | 'resolved' | 'closed';
  priority: string;
  contextPage: string;
  rating: number | null;
  ratingComment: string;
  lastMessageAt: string | null;
  lastMessagePreview: string;
  lastMessageEncrypted?: boolean;
  lastMessageRole: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  unread: number;
}

interface SupportBootstrap {
  unreadCount: number;
  conversation: SupportConversation | null;
  messages: SupportMessage[];
  history: SupportConversation[];
  categories: { value: string; label: string }[];
}

const TOPICS: { value: string; label: string; hint: string; icon: typeof FileText }[] = [
  { value: 'request', label: 'My request', hint: 'Publishing, first look, or status', icon: FileText },
  { value: 'offers', label: 'Offers & proposals', hint: 'Compare, accept, or update terms', icon: HandCoins },
  { value: 'closing', label: 'Closing & funding', hint: 'Signing, funding proof, completion', icon: Landmark },
  { value: 'documents', label: 'Documents & proof', hint: 'Uploads, sharing, access', icon: ShieldCheck },
  { value: 'payments', label: 'Fees & payments', hint: 'Charges, fees, repayments', icon: CreditCard },
  { value: 'other', label: 'Something else', hint: 'Tell us what you need help with', icon: LifeBuoy },
];

const FAQS: { q: string; a: string }[] = [
  {
    q: 'How do I publish a loan request?',
    a: 'Open New Request in the sidebar, enter the amount, term, and purpose, then pick up to six proof documents from your vault. Publishing is free for borrowers and does not run a credit check.',
  },
  {
    q: 'Who can see my documents?',
    a: 'Lenders cannot open your files until one claims the 15-minute first look, or bidding opens to every registered lender. After you accept an offer, only the winning lender keeps access for closing.',
  },
  {
    q: 'How do I accept an offer?',
    a: 'Open My Requests, choose the request, and compare every proposal on APR, monthly payment, and total cost. Accept the one that fits. Every other live proposal is declined at once.',
  },
  {
    q: 'Why can I not send a chat message?',
    a: 'Deal chat opens on a request when a lender submits a proposal. It becomes read-only when the request is funded by another lender, closed, or expired.',
  },
  {
    q: 'How do I close a funded request?',
    a: 'Open the funded request and follow the closing checklist. The borrower confirms identity before signing. The winning lender signs and uploads proof of funding. Closing is complete when both sides finish.',
  },
  {
    q: 'How do I delete my account or data?',
    a: 'Open Security & Privacy and send a data deletion request. Vouch operations checks the request against legal retention duties, then completes it and emails you the outcome.',
  },
];

const STATUS_STYLE: Record<string, string> = {
  open: 'bg-warn-bg text-warn-fg',
  awaiting_user: 'bg-info-bg text-info-border',
  resolved: 'bg-mint-bg text-mint-fg',
  closed: 'bg-ink/[0.06] text-ink/50',
};

const STATUS_LABEL: Record<string, string> = {
  open: 'Open',
  awaiting_user: 'Support replied',
  resolved: 'Resolved',
  closed: 'Closed',
};

function firstName(name: string) {
  return String(name || '').trim().split(/\s+/)[0] || 'there';
}

export function SupportWidget() {
  const { me } = useAuth();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [booting, setBooting] = useState(true);
  const [unread, setUnread] = useState(0);
  const [conversation, setConversation] = useState<SupportConversation | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [history, setHistory] = useState<SupportConversation[]>([]);
  const [view, setView] = useState<'home' | 'compose' | 'thread' | 'history'>('home');
  const [topic, setTopic] = useState('other');
  const [subject, setSubject] = useState('');
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [openFaq, setOpenFaq] = useState<number | null>(null);
  const [ratingBusy, setRatingBusy] = useState(false);
  const [ratingComment, setRatingComment] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const supportE2ee = useSupportE2ee({ myUserId: me?.user?.id, mode: 'user', messages });

  const loadBootstrap = useCallback(async () => {
    try {
      const res = await api<SupportBootstrap>('/api/support-chat');
      setUnread(res.unreadCount);
      setConversation(res.conversation);
      setMessages(res.messages);
      setHistory(res.history);
      setError('');
    } catch { /* bubble stays usable; errors show when a message is sent */ } finally {
      setBooting(false);
    }
  }, []);

  const refreshUnread = useCallback(async () => {
    try {
      const res = await api<{ unreadCount: number }>('/api/support-chat/unread');
      setUnread(Math.max(0, Number(res.unreadCount) || 0));
    } catch { /* keep last known count */ }
  }, []);

  const refreshConversation = useCallback(async (id: number) => {
    try {
      const res = await api<{ conversation: SupportConversation; messages: SupportMessage[]; unreadCount: number }>(
        `/api/support-chat/conversations/${id}`
      );
      setConversation(res.conversation);
      setMessages(res.messages);
      setUnread(Math.max(0, Number(res.unreadCount) || 0));
      setError('');
    } catch { /* keep the open thread on screen */ }
  }, []);

  useEffect(() => {
    if (me?.user.role === 'borrower' || me?.user.role === 'lender') void loadBootstrap();
  }, [me?.user.role, loadBootstrap]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Live updates arrive on the shared notifications stream; polls cover reconnects.
  useEffect(() => {
    const onSupportLive = (event: Event) => {
      const detail = (event as CustomEvent<{ conversationId?: number; unreadCount?: number }>).detail || {};
      if (typeof detail.unreadCount === 'number') setUnread(Math.max(0, detail.unreadCount));
      if (detail.conversationId) {
        setHistory((rows) => rows.map((row) => (row.id === detail.conversationId ? { ...row, updatedAt: new Date().toISOString() } : row)));
        if (open && conversation?.id === detail.conversationId && view === 'thread') void refreshConversation(conversation.id);
        if (open && view === 'history') void loadBootstrap();
      }
    };
    const onSupportUnread = (event: Event) => {
      const count = Number((event as CustomEvent<{ count?: number }>).detail?.count);
      if (Number.isFinite(count)) setUnread(Math.max(0, count));
    };
    const onOpenRequest = () => {
      setOpen(true);
      if (conversation && conversation.status !== 'closed') {
        setView('thread');
        void refreshConversation(conversation.id);
      } else {
        setView('home');
      }
    };
    window.addEventListener('vouch-support-live', onSupportLive);
    window.addEventListener('vouch-support-unread', onSupportUnread);
    window.addEventListener('vouch-support-open', onOpenRequest);
    return () => {
      window.removeEventListener('vouch-support-live', onSupportLive);
      window.removeEventListener('vouch-support-unread', onSupportUnread);
      window.removeEventListener('vouch-support-open', onOpenRequest);
    };
  }, [open, conversation?.id, conversation?.status, view, refreshConversation, loadBootstrap]);

  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState !== 'visible') return;
      void refreshUnread();
      if (open && conversation?.id && view === 'thread') void refreshConversation(conversation.id);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [open, conversation?.id, view, refreshConversation, refreshUnread]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (conversation?.id && view === 'thread') void refreshConversation(conversation.id);
      else void refreshUnread();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [open, conversation?.id, view, refreshConversation, refreshUnread]);

  useEffect(() => {
    if (!open) return;
    if (view === 'thread') {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [open, view, messages.length]);

  useEffect(() => {
    if (view === 'thread' || view === 'compose') {
      window.setTimeout(() => inputRef.current?.focus(), 120);
    }
  }, [view]);

  const topicLabel = useMemo(
    () => TOPICS.find((item) => item.value === topic)?.label || 'Support request',
    [topic]
  );

  function openWidget() {
    setOpen(true);
    setError('');
    if (conversation) {
      setView('thread');
      void refreshConversation(conversation.id);
    } else {
      setView('home');
    }
  }

  function pickTopic(value: string) {
    setTopic(value);
    setSubject('');
    setDraft('');
    setFiles([]);
    setError('');
    setView('compose');
  }

  function newConversation() {
    setSubject('');
    setDraft('');
    setFiles([]);
    setError('');
    setTopic('other');
    setView('home');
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
      if (!ATTACH_TYPES.includes(file.type)) {
        problem = 'Attach a PDF, PNG, JPG or WebP file.';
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
    setError(problem);
    if (fileRef.current) fileRef.current.value = '';
  }

  function removeFile(index: number) {
    setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  function openHistory() {
    setView('history');
    void loadBootstrap();
  }

  function openConversation(id: number) {
    setError('');
    setView('thread');
    void refreshConversation(id);
  }

  async function sendMessage(event?: FormEvent) {
    event?.preventDefault();
    const body = draft.trim();
    if ((!body && files.length === 0) || sending) return;
    if (!supportE2ee.ready) {
      setError(supportE2ee.blockedReason || 'End-to-end encryption is still setting up. Wait a moment and try again.');
      return;
    }
    setSending(true);
    setError('');
    try {
      const envelope = await supportE2ee.encrypt(body);
      const startingNew = view === 'compose' || !conversation || conversation.status === 'closed';
      const fields: Record<string, string | number | boolean | undefined> = startingNew
        ? {
            body: '',
            e2ee: JSON.stringify(envelope),
            category: view === 'compose' ? topic : 'other',
            subject: view === 'compose' ? subject.trim() : '',
            conversationId: view === 'compose' ? undefined : (conversation && conversation.status !== 'closed' ? conversation.id : undefined),
            newConversation: view === 'compose' ? true : !conversation,
            pageUrl: `${location.pathname}${location.search}`,
          }
        : {
            body: '',
            e2ee: JSON.stringify(envelope),
            conversationId: conversation.id,
            pageUrl: `${location.pathname}${location.search}`,
          };
      let requestBody: BodyInit;
      if (files.length) {
        const form = new FormData();
        for (const [key, value] of Object.entries(fields)) {
          if (value === true) form.append(key, 'true');
          else if (value !== undefined && value !== null && value !== '') form.append(key, String(value));
        }
        for (const file of files) form.append('files', file);
        requestBody = form;
      } else {
        requestBody = JSON.stringify(fields);
      }
      const res = await api<{ conversation: SupportConversation; message: SupportMessage; unreadCount: number }>(
        '/api/support-chat/messages',
        { method: 'POST', body: requestBody }
      );
      if (startingNew) {
        setConversation(res.conversation);
        setMessages([res.message]);
        setRatingComment('');
      } else {
        setConversation(res.conversation);
        setMessages((current) => (current.some((item) => item.id === res.message.id) ? current : [...current, res.message]));
      }
      setUnread(res.unreadCount);
      setDraft('');
      setSubject('');
      setFiles([]);
      setView('thread');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSending(false);
    }
  }

  async function closeConversation() {
    if (!conversation) return;
    try {
      const res = await api<{ conversation: SupportConversation }>(`/api/support-chat/conversations/${conversation.id}/close`, { method: 'POST' });
      setConversation(res.conversation);
      await refreshConversation(conversation.id);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function submitRating(value: number) {
    if (!conversation || ratingBusy) return;
    setRatingBusy(true);
    try {
      await api(`/api/support-chat/conversations/${conversation.id}/rating`, {
        method: 'POST',
        body: JSON.stringify({ rating: value, comment: ratingComment.trim() }),
      });
      setConversation({ ...conversation, rating: value, ratingComment: ratingComment.trim() });
      setHistory((rows) => rows.map((row) => (row.id === conversation.id ? { ...row, rating: value } : row)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setRatingBusy(false);
    }
  }

  if (!me || (me.user.role !== 'borrower' && me.user.role !== 'lender')) return null;

  const canReply = conversation && conversation.status !== 'closed';
  const unreadLabel = unread > 9 ? '9+' : String(unread);
  const draftFilesBar = files.length > 0 ? (
    <div className="mb-2 flex flex-wrap gap-1.5">
      {files.map((file, index) => (
        <span key={`${file.name}-${index}`} className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-ink/10 bg-white px-2.5 py-1 text-[10.5px] font-bold text-ink/70">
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
  ) : null;

  return (
    <div className="pointer-events-none fixed inset-0 z-[75]" aria-live="off">
      <AnimatePresence>
        {open ? (
          <motion.section
            key="support-panel"
            role="dialog"
            aria-label="Vouch Support chat"
            initial={{ opacity: 0, y: 18, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-auto absolute bottom-[5.35rem] right-4 flex h-[min(640px,calc(100dvh-7.25rem))] w-[min(400px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[16px] border border-ink/10 bg-cream text-ink shadow-[0_32px_80px_-24px_rgba(8,18,14,0.55)] sm:right-5"
          >
            {/* Header */}
            <div className="theme-night relative shrink-0 overflow-hidden bg-ink px-4 pb-4 pt-3.5 text-cream">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px] bg-lime">
                    <svg viewBox="0 0 24 24" className="h-[21px] w-[21px]" fill="none" aria-hidden="true">
                      <path d="M5 6.2 12 18.2 19 6.2" stroke="#08120E" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
                      <circle cx="12" cy="18.1" r="1.6" fill="#08120E" />
                    </svg>
                    <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-ink bg-[#5EE6A0]" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-extrabold tracking-[-0.02em]">Vouch Support</p>
                    <p className="truncate text-[11px] font-semibold text-cream/60">Borrower & lender help · replies by email and here</p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {view === 'thread' ? (
                    <button
                      type="button"
                      onClick={newConversation}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-cream/65 transition hover:bg-white/10 hover:text-cream"
                      aria-label="Start a new conversation"
                      title="Start a new conversation"
                    >
                      <Plus size={16} />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="flex h-8 w-8 items-center justify-center rounded-full text-cream/65 transition hover:bg-white/10 hover:text-cream"
                    aria-label="Close support chat"
                    title="Close"
                  >
                    <X size={17} />
                  </button>
                </div>
              </div>

              {view === 'thread' && conversation ? (
                <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[10px] font-extrabold">
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-cream/75">{conversation.ref}</span>
                  <span className={`rounded-full px-2 py-0.5 ${STATUS_STYLE[conversation.status] || STATUS_STYLE.open}`}>{STATUS_LABEL[conversation.status] || conversation.status}</span>
                  <span className="truncate text-cream/50">{conversation.subject}</span>
                </div>
              ) : null}
            </div>

            {/* Body */}
            {booting ? (
              <div className="flex flex-1 items-center justify-center">
                <div className="h-6 w-6 animate-spin rounded-full border-2 border-ink/15 border-t-ink" aria-label="Loading support chat" />
              </div>
            ) : view === 'home' ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                <p className="text-[19px] font-extrabold leading-tight tracking-[-0.035em]">
                  Hi {firstName(me.user.name)} 👋
                </p>
                <p className="mt-1 text-[12.5px] font-medium leading-relaxed text-ink/55">
                  What can we help you with? Pick a topic and send us a message. Vouch Support replies in this chat and by email.
                </p>

                {conversation && conversation.status !== 'closed' ? (
                  <button
                    type="button"
                    onClick={() => openConversation(conversation.id)}
                    className="mt-3.5 flex w-full items-center gap-3 rounded-[10px] border border-ink/10 bg-white/70 px-3.5 py-3 text-left transition hover:border-ink/25"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-lime-soft text-ink">
                      <MessageCircle size={16} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] font-extrabold">{conversation.subject}</span>
                        {conversation.unread > 0 ? (
                          <span className="flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-coral px-1 text-[9.5px] font-extrabold text-ink">{conversation.unread}</span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1 truncate text-[11.5px] font-medium text-ink/50">
                        {conversation.lastMessageEncrypted ? <LockKeyhole size={10} className="shrink-0" /> : null}
                        <span className="truncate">{conversation.lastMessagePreview || 'Open your conversation'}</span>
                      </span>
                    </span>
                  </button>
                ) : null}

                <div className="mt-4 grid grid-cols-2 gap-2">
                  {TOPICS.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => pickTopic(item.value)}
                        className="group rounded-[10px] border border-ink/10 bg-white/65 p-3 text-left transition hover:-translate-y-0.5 hover:border-ink/25 hover:bg-white hover:shadow-soft"
                      >
                        <span className="flex h-8 w-8 items-center justify-center rounded-[7px] bg-ink/[0.05] text-ink/70 transition group-hover:bg-lime group-hover:text-ink">
                          <Icon size={15} strokeWidth={2.2} />
                        </span>
                        <span className="mt-2 block text-[12px] font-extrabold leading-tight tracking-[-0.01em]">{item.label}</span>
                        <span className="mt-0.5 block text-[10.5px] font-medium leading-snug text-ink/45">{item.hint}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-5">
                  <p className="eyebrow text-ink/40">Quick answers</p>
                  <div className="mt-2 overflow-hidden rounded-[10px] border border-ink/[0.08] bg-white/55">
                    {FAQS.map((item, index) => {
                      const isOpen = openFaq === index;
                      return (
                        <div key={item.q} className="border-b border-ink/[0.06] last:border-b-0">
                          <button
                            type="button"
                            onClick={() => setOpenFaq(isOpen ? null : index)}
                            className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left text-[12px] font-extrabold tracking-[-0.01em] transition hover:bg-white"
                            aria-expanded={isOpen}
                          >
                            <span>{item.q}</span>
                            <ChevronDown size={14} className={`shrink-0 text-ink/40 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
                          </button>
                          {isOpen ? (
                            <p className="px-3.5 pb-3 text-[11.5px] font-medium leading-relaxed text-ink/60">{item.a}</p>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pb-1">
                  <button
                    type="button"
                    onClick={openHistory}
                    className="inline-flex items-center gap-1.5 text-[11.5px] font-extrabold text-ink/55 transition hover:text-ink"
                  >
                    <History size={13} /> Past conversations
                  </button>
                  <button
                    type="button"
                    onClick={() => pickTopic('other')}
                    className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 bg-white px-3 py-1.5 text-[11px] font-extrabold transition hover:bg-lime"
                  >
                    <MessageCircle size={12} /> Send a message
                  </button>
                </div>
              </div>
            ) : view === 'history' ? (
              <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                <button type="button" onClick={() => setView('home')} className="inline-flex items-center gap-1.5 text-[11.5px] font-extrabold text-ink/55 transition hover:text-ink">
                  <ArrowLeft size={13} /> Back
                </button>
                <h3 className="mt-3 text-[16px] font-extrabold tracking-[-0.03em]">Past conversations</h3>
                {history.length === 0 ? (
                  <p className="mt-4 rounded-[10px] border border-ink/10 bg-white/60 p-4 text-[12px] font-medium text-ink/50">
                    You have no support conversations yet. Pick a topic on the home screen to start one.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {history.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() => openConversation(item.id)}
                          className="flex w-full items-start justify-between gap-3 rounded-[10px] border border-ink/[0.08] bg-white/65 px-3.5 py-3 text-left transition hover:border-ink/25 hover:bg-white"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-[12.5px] font-extrabold">{item.subject}</span>
                              {item.unread > 0 ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-coral" /> : null}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1 truncate text-[11px] font-medium text-ink/50">
                              {item.lastMessageEncrypted ? <LockKeyhole size={10} className="shrink-0" /> : null}
                              <span className="truncate">{item.lastMessagePreview || item.categoryLabel}</span>
                            </span>
                            <span className="mt-1 block text-[10px] font-extrabold uppercase tracking-[0.07em] text-ink/35">
                              {item.ref} · {timeAgo(item.updatedAt)}
                            </span>
                          </span>
                          <span className={`shrink-0 rounded-[5px] px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.06em] ${STATUS_STYLE[item.status] || ''}`}>
                            {STATUS_LABEL[item.status] || item.status}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : view === 'compose' ? (
              <form onSubmit={(event) => void sendMessage(event)} className="flex min-h-0 flex-1 flex-col">
                <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                  <button type="button" onClick={() => setView('home')} className="inline-flex items-center gap-1.5 text-[11.5px] font-extrabold text-ink/55 transition hover:text-ink">
                    <ArrowLeft size={13} /> All topics
                  </button>
                  <div className="mt-3 rounded-[10px] border border-ink/[0.08] bg-white/65 p-3.5">
                    <p className="eyebrow text-ink/40">New conversation</p>
                    <p className="mt-1 text-[14px] font-extrabold tracking-[-0.02em]">{topicLabel}</p>
                    <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/50">
                      Tell us what happened. Include dates, amounts, and what you expected. A support agent replies here and by email.
                    </p>
                  </div>
                  <label htmlFor="support-subject" className="label mt-4">Subject <span className="normal-case tracking-normal text-ink/35">(optional)</span></label>
                  <input
                    id="support-subject"
                    className="input py-2.5 text-[13px]"
                    value={subject}
                    onChange={(event) => setSubject(event.target.value)}
                    placeholder={`Short summary, for example: ${topicLabel}`}
                    maxLength={120}
                  />
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <label htmlFor="support-compose-message" className="label !mb-0">Message</label>
                    <input
                      id="support-compose-files"
                      ref={fileRef}
                      type="file"
                      className="hidden"
                      multiple
                      accept={ATTACH_ACCEPT}
                      onChange={(event) => addFiles(event.target.files)}
                    />
                    <label
                      htmlFor="support-compose-files"
                      className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-ink/15 bg-white px-2.5 py-1 text-[10.5px] font-extrabold text-ink/60 transition hover:border-ink/30 hover:text-ink"
                      title="Attach up to 3 PDF or image files, 4 MB in total"
                    >
                      <Paperclip size={12} /> Attach files
                    </label>
                  </div>
                  <textarea
                    id="support-compose-message"
                    ref={inputRef}
                    className="input mt-2 min-h-[120px] py-3 text-[13px]"
                    value={draft}
                    onChange={(event) => setDraft(event.target.value)}
                    placeholder="Write your message… (optional if you attach files)"
                    maxLength={2000}
                  />
                  <p className="mt-2 text-[10.5px] font-medium text-ink/40">
                    Messages are end-to-end encrypted. Vouch Support agents read them with their own keys. You can attach up to 3 PDF or image files, 4 MB in total. Do not include passwords, full card numbers, or one-time codes.
                  </p>
                </div>
                <div className="shrink-0 border-t border-ink/[0.07] bg-cream px-4 py-3">
                  {draftFilesBar}
                  {!supportE2ee.ready ? <p className="mb-2 rounded-[8px] border border-warn-border bg-warn-bg px-2.5 py-2 text-[11px] font-bold text-warn-fg">{supportE2ee.blockedReason}</p> : null}
                  {error ? <p className="mb-2 text-[11.5px] font-bold text-danger-fg">{error}</p> : null}
                  <button type="submit" disabled={sending || !supportE2ee.ready || (!draft.trim() && files.length === 0)} className="btn btn-primary btn-sm w-full">
                    <Send size={13} /> {sending ? 'Sending…' : 'Send message'}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
                  {conversation?.status === 'closed' ? (
                    <div className="rounded-[10px] border border-ink/10 bg-white/70 p-3.5 text-center">
                      <p className="text-[12.5px] font-extrabold">This conversation is closed.</p>
                      <p className="mt-1 text-[11.5px] font-medium text-ink/50">Start a new conversation if you need more help.</p>
                      <button type="button" onClick={newConversation} className="btn btn-primary btn-xs mt-3">
                        <Plus size={12} /> Start a new conversation
                      </button>
                    </div>
                  ) : conversation?.status === 'resolved' ? (
                    <div className="rounded-[10px] border border-mint-border bg-mint-bg px-3.5 py-3 text-mint-fg">
                      <p className="flex items-center gap-1.5 text-[12px] font-extrabold"><CheckCircle2 size={14} /> Marked as resolved</p>
                      <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed">If you still need help, reply below and the conversation reopens.</p>
                    </div>
                  ) : null}

                  {messages.map((message) => {
                    if (message.senderRole === 'system') {
                      return (
                        <p key={message.id} className="mx-auto w-fit rounded-full bg-ink/[0.05] px-3 py-1 text-center text-[10.5px] font-bold text-ink/45">
                          {message.body}
                        </p>
                      );
                    }
                    const mine = message.senderRole === 'user';
                    const encrypted = Boolean(message.encrypted);
                    const decoded = supportE2ee.decrypted[message.id];
                    const text = encrypted ? (decoded?.status === 'ok' ? decoded.text || '' : '') : message.body;
                    return (
                      <div key={message.id} className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
                        {!mine ? (
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-extrabold text-lime" aria-hidden="true">V</span>
                        ) : null}
                        <div className={`max-w-[86%] rounded-[12px] px-3.5 py-2.5 ${mine ? 'rounded-br-[4px] bg-ink text-cream' : 'rounded-bl-[4px] border border-ink/[0.08] bg-white text-ink'}`}>
                          {!mine ? <p className="text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40">Vouch Support</p> : null}
                          {encrypted ? (
                            decoded?.status === 'ok' ? (
                              text ? <p className="mt-0.5 whitespace-pre-wrap break-words text-[12.5px] font-medium leading-relaxed">{text}</p> : null
                            ) : decoded?.status === 'error' ? (
                              <p className={`mt-0.5 flex items-start gap-1.5 text-[11.5px] font-bold ${mine ? 'text-cream/80' : 'text-danger-fg'}`}>
                                <ShieldAlert size={13} className="mt-0.5 shrink-0" /> {decoded.error}
                              </p>
                            ) : (
                              <p className={`mt-0.5 flex items-center gap-1.5 text-[11.5px] font-bold ${mine ? 'text-cream/60' : 'text-ink/45'}`}>
                                <LockKeyhole size={12} /> Decrypting on your device…
                              </p>
                            )
                          ) : text ? (
                            <p className="mt-0.5 whitespace-pre-wrap break-words text-[12.5px] font-medium leading-relaxed">{text}</p>
                          ) : null}
                          {!encrypted && text ? (
                            <p className={`mt-1 text-[9px] font-semibold ${mine ? 'text-cream/40' : 'text-ink/35'}`}>Sent before encryption was turned on for support chat.</p>
                          ) : null}
                          {message.attachments?.length ? (
                            <div className={`space-y-1.5 ${text || encrypted ? 'mt-2' : 'mt-0.5'}`}>
                              {message.attachments.map((att) => att.isImage ? (
                                <a
                                  key={att.id}
                                  href={att.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`block overflow-hidden rounded-[8px] border ${mine ? 'border-cream/15 bg-cream/5' : 'border-ink/10 bg-cream/50'}`}
                                  title={`Open ${att.name}`}
                                >
                                  <img src={att.url} alt={att.name} loading="lazy" className="max-h-[220px] w-full object-cover" />
                                  <span className={`flex items-center gap-1.5 px-2 py-1.5 text-[10px] font-bold ${mine ? 'text-cream/65' : 'text-ink/50'}`}>
                                    <FileText size={11} className="shrink-0" />
                                    <span className="min-w-0 flex-1 truncate">{att.name}</span>
                                    <span className="shrink-0 opacity-70">{formatBytes(att.sizeBytes)}</span>
                                  </span>
                                </a>
                              ) : (
                                <a
                                  key={att.id}
                                  href={`${att.url}?download=1`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`flex items-center gap-2 rounded-[8px] px-2.5 py-2 transition ${mine ? 'bg-cream/10 hover:bg-cream/15' : 'border border-ink/10 bg-cream/60 hover:border-ink/25'}`}
                                  title={`Download ${att.name}`}
                                >
                                  <FileText size={14} className="shrink-0" />
                                  <span className="min-w-0 flex-1 truncate text-[11px] font-bold">{att.name}</span>
                                  <span className="shrink-0 text-[9.5px] font-bold opacity-60">{formatBytes(att.sizeBytes)}</span>
                                  <Download size={12} className="shrink-0 opacity-60" />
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

                  {conversation && (conversation.status === 'resolved' || conversation.status === 'closed') ? (
                    <div className="rounded-[10px] border border-ink/[0.08] bg-white/70 p-3.5">
                      {conversation.rating ? (
                        <p className="flex items-center justify-center gap-1.5 text-[12px] font-extrabold text-ink/65">
                          <Star size={13} className="fill-lime text-ink" /> Thanks for your rating
                        </p>
                      ) : (
                        <>
                          <p className="text-center text-[12px] font-extrabold">How did we do?</p>
                          <p className="mt-0.5 text-center text-[11px] font-medium text-ink/45">Rate this conversation to help us improve support.</p>
                          <div className="mt-2 flex justify-center gap-1.5">
                            {[1, 2, 3, 4, 5].map((value) => (
                              <button
                                key={value}
                                type="button"
                                disabled={ratingBusy}
                                onClick={() => void submitRating(value)}
                                className="flex h-8 w-8 items-center justify-center rounded-full text-ink/30 transition hover:bg-lime-soft hover:text-ink"
                                aria-label={`${value} star${value === 1 ? '' : 's'}`}
                                title={`${value} star${value === 1 ? '' : 's'}`}
                              >
                                <Star size={17} />
                              </button>
                            ))}
                          </div>
                          <input
                            className="input mt-2.5 py-2 text-[12px]"
                            value={ratingComment}
                            onChange={(event) => setRatingComment(event.target.value)}
                            placeholder="Add a note (optional), then tap a star."
                            maxLength={500}
                          />
                        </>
                      )}
                    </div>
                  ) : null}
                </div>

                <div className="shrink-0 border-t border-ink/[0.07] bg-cream px-3 pb-3 pt-2.5">
                  {draftFilesBar}
                  {!supportE2ee.ready ? <p className="mb-2 rounded-[8px] border border-warn-border bg-warn-bg px-2.5 py-2 text-[11px] font-bold text-warn-fg">{supportE2ee.blockedReason}</p> : null}
                  {error ? <p className="mb-2 px-1 text-[11.5px] font-bold text-danger-fg">{error}</p> : null}
                  {canReply ? (
                    <>
                      <input
                        id="support-thread-files"
                        ref={fileRef}
                        type="file"
                        className="hidden"
                        multiple
                        accept={ATTACH_ACCEPT}
                        onChange={(event) => addFiles(event.target.files)}
                      />
                      <form onSubmit={(event) => void sendMessage(event)} className="flex items-end gap-2">
                        <label
                          htmlFor="support-thread-files"
                          className="flex h-[42px] w-[42px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-ink/10 bg-white text-ink/55 transition hover:border-ink/25 hover:text-ink"
                          aria-label="Attach files"
                          title="Attach files (PDF, PNG, JPG or WebP, up to 3 files, 4 MB total)"
                        >
                          <Paperclip size={16} />
                        </label>
                        <label htmlFor="support-thread-message" className="sr-only">Message Vouch Support</label>
                        <textarea
                          id="support-thread-message"
                          ref={inputRef}
                          rows={1}
                          className="input max-h-[110px] min-h-[42px] flex-1 resize-none py-2.5 text-[12.5px]"
                          value={draft}
                          onChange={(event) => setDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter' && !event.shiftKey) {
                              event.preventDefault();
                              void sendMessage();
                            }
                          }}
                          placeholder="Write a reply…"
                          maxLength={2000}
                        />
                        <button
                          type="submit"
                          disabled={sending || !supportE2ee.ready || (!draft.trim() && files.length === 0)}
                          className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full bg-ink text-lime transition hover:opacity-85 disabled:opacity-40"
                          aria-label="Send message"
                          title="Send (Enter)"
                        >
                          <Send size={16} />
                        </button>
                      </form>
                      <div className="mt-1.5 flex items-center justify-between gap-2 px-1">
                        <span className="text-[10px] font-medium text-ink/35">Enter sends · up to 3 files, 4 MB total</span>
                        {conversation?.status !== 'resolved' ? (
                          <button type="button" onClick={() => void closeConversation()} className="text-[10.5px] font-extrabold text-ink/40 transition hover:text-ink">
                            Close conversation
                          </button>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <p className="py-1 text-center text-[11px] font-medium text-ink/45">
                      Replies are off for this conversation.
                    </p>
                  )}
                </div>
              </>
            )}
          </motion.section>
        ) : null}
      </AnimatePresence>

      <button
        type="button"
        onClick={() => (open ? setOpen(false) : openWidget())}
        className="theme-night pointer-events-auto absolute bottom-5 right-4 flex h-14 w-14 items-center justify-center rounded-full border border-white/10 bg-ink text-lime shadow-[0_18px_44px_-14px_rgba(8,18,14,0.65)] transition duration-200 hover:scale-105 hover:text-lime active:scale-95 sm:right-5"
        aria-label={open ? 'Close support chat' : `Open support chat${unread > 0 ? `, ${unread} unread` : ''}`}
        aria-expanded={open}
        title={open ? 'Close support chat' : 'Chat with Vouch Support'}
      >
        {open ? <X size={22} /> : <MessageCircle size={24} strokeWidth={2.2} />}
        {!open && unread > 0 ? (
          <span className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full border-2 border-paper bg-coral px-1 text-[10px] font-extrabold text-ink">
            {unreadLabel}
          </span>
        ) : null}
      </button>
    </div>
  );
}
