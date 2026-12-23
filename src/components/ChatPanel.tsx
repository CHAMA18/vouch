import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { CheckCheck, LockKeyhole, MessageSquare, Send, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { money, pct, timeAgo } from '../lib/format';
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

interface ChatMessage {
  id: number;
  senderRole: 'borrower' | 'lender';
  body: string;
  createdAt: string;
  mine: boolean;
}

interface ChatResponse {
  role: 'borrower' | 'lender';
  threads: ChatThread[];
  activeLenderId: number | null;
  messages: ChatMessage[];
  counterparty: { name: string; anonymous: boolean } | null;
  canSend: boolean;
  readOnlyReason: string | null;
  polledAt: string;
}

const OFFER_STATUS_LABEL: Record<string, string> = {
  active: 'Live proposal',
  accepted: 'Accepted proposal',
  declined: 'Proposal declined',
  withdrawn: 'Proposal withdrawn',
  expired: 'Proposal expired',
};

export function ChatPanel({ requestId, role }: { requestId: number; role: 'borrower' | 'lender' }) {
  const [data, setData] = useState<ChatResponse | null>(null);
  const [selectedLender, setSelectedLender] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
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

  // Live updates: poll while the tab is visible and refresh on focus.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === 'visible') void load(true);
    };
    const timer = window.setInterval(tick, 3000);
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
  }, [load]);

  const messages = data?.messages || [];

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

  function switchThread(lenderId: number) {
    if (!data || lenderId === data.activeLenderId) return;
    stickRef.current = true;
    lastCountRef.current = 0;
    setSelectedLender(lenderId);
    setDraft('');
    setSendError('');
    setData((current) => current ? {
      ...current,
      activeLenderId: lenderId,
      messages: [],
      threads: current.threads.map((thread) => (thread.lenderId === lenderId ? { ...thread, unread: 0 } : thread)),
    } : current);
  }

  async function sendMessage(event?: FormEvent) {
    event?.preventDefault();
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setSendError('');
    try {
      const res = await api<{ message: ChatMessage }>(`/api/requests/${requestId}/chat`, {
        method: 'POST',
        body: JSON.stringify({ body: text, lenderId: role === 'borrower' ? data?.activeLenderId : undefined }),
      });
      setDraft('');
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
    <section className="card overflow-hidden" aria-label="Live chat">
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
          <span className="inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-white px-3 py-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/45">
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-online" /> Live · auto-updates
          </span>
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

      <div
        ref={listRef}
        onScroll={onListScroll}
        className="max-h-[340px] min-h-[190px] space-y-3 overflow-y-auto bg-paper px-5 py-4 sm:px-6"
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
        {messages.map((message) => (
          <div key={message.id} className={`flex ${message.mine ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[86%] rounded-[12px] px-3.5 py-2.5 ${
              message.mine
                ? 'rounded-br-[4px] bg-night text-cream'
                : 'rounded-bl-[4px] border border-ink/[0.08] bg-white text-ink'
            }`}>
              {!message.mine && (
                <p className={`mb-1 text-[9.5px] font-extrabold uppercase tracking-[0.08em] ${message.mine ? 'text-cream/40' : 'text-ink/40'}`}>
                  {message.senderRole === 'lender' ? (activeThread?.lender.name || 'Lender') : (data.counterparty?.name || 'Borrower')}
                </p>
              )}
              <p className="whitespace-pre-wrap break-words text-[12.5px] font-medium leading-relaxed">{message.body}</p>
              <p
                className={`mt-1 flex items-center justify-end gap-1 text-[9.5px] font-bold ${message.mine ? 'text-cream/45' : 'text-ink/35'}`}
                title={new Date(message.createdAt).toLocaleString()}
              >
                {timeAgo(message.createdAt)}
                {message.mine && <CheckCheck size={11} />}
              </p>
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-ink/[0.07] px-5 py-4 sm:px-6">
        {data.canSend ? (
          <form onSubmit={(event) => void sendMessage(event)}>
            <label htmlFor={`chat-input-${requestId}-${role}`} className="sr-only">Message {title}</label>
            <div className="flex items-end gap-2">
              <textarea
                id={`chat-input-${requestId}-${role}`}
                value={draft}
                onChange={(event) => {
                  setDraft(event.target.value);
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
                disabled={sending || draft.trim().length === 0}
                className="btn btn-primary btn-sm h-[46px] shrink-0 px-4"
              >
                <Send size={14} /> {sending ? 'Sending…' : 'Send'}
              </button>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-start gap-1.5 text-[10.5px] font-medium leading-relaxed text-ink/40">
                <ShieldCheck size={12} className="mt-0.5 shrink-0" /> Keep it on Vouch. Never share passwords, pay fees, or move the deal off the platform.
              </p>
              <span className="num shrink-0 text-[10px] font-bold text-ink/30">{draft.length}/1500</span>
            </div>
            {sendError && <p className="mt-2 text-[11.5px] font-bold text-danger-fg" role="alert">{sendError}</p>}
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
