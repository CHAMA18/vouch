import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MessageSquare, Plus, Send, ShieldAlert, ArrowLeft, CircleCheck, Clock, MessageCircle } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { dateTime, timeAgo } from '../lib/format';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import type { Dispute, DisputeMessage } from '../lib/types';

const CATEGORIES: { value: string; label: string }[] = [
  { value: 'closing', label: 'Closing or signing problem' },
  { value: 'funding', label: 'Funding not received' },
  { value: 'documents', label: 'Document or privacy issue' },
  { value: 'fees', label: 'Fees or charges' },
  { value: 'lender_conduct', label: 'Lender conduct' },
  { value: 'borrower_conduct', label: 'Borrower conduct' },
  { value: 'account', label: 'Account access' },
  { value: 'other', label: 'Something else' },
];

const STATUS_STYLE: Record<string, string> = {
  open: 'bg-warn-bg text-warn-fg',
  under_review: 'bg-info-bg text-info-border',
  awaiting_user: 'bg-coral-soft text-coral-soft-fg',
  resolved: 'bg-mint-bg text-mint-fg',
  closed: 'bg-ink/[0.06] text-ink/50',
};

export default function Support() {
  const { me } = useAuth();
  const { toast } = useToast();
  const { id } = useParams();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [detail, setDetail] = useState<{ dispute: Dispute; messages: DisputeMessage[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [category, setCategory] = useState('other');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [requestId, setRequestId] = useState(searchParams.get('requestId') || '');
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState('');

  const base = me?.user.role === 'lender' ? '/lender/support' : '/app/support';

  const loadList = useCallback(async () => {
    try {
      const res = await api<{ disputes: Dispute[] }>('/api/disputes');
      setDisputes(res.disputes);
      setError('');
    } catch (err) { setError(errorMessage(err)); } finally { setLoading(false); }
  }, []);

  const loadDetail = useCallback(async (disputeId: string) => {
    try {
      const res = await api<{ dispute: Dispute; messages: DisputeMessage[] }>(`/api/disputes/${disputeId}`);
      setDetail(res);
      setError('');
    } catch (err) { setError(errorMessage(err)); } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (id) void loadDetail(id); else void loadList();
  }, [id, loadList, loadDetail]);

  async function createDispute(event: FormEvent) {
    event.preventDefault();
    setBusy('create');
    try {
      const res = await api<{ dispute: Dispute }>('/api/disputes', {
        method: 'POST',
        body: JSON.stringify({ category, subject: subject.trim(), description: description.trim(), requestId: requestId ? Number(requestId) : undefined }),
      });
      toast(`Dispute ${res.dispute.ref} opened. Vouch operations will review it.`, 'success');
      setSubject(''); setDescription(''); setRequestId(''); setShowForm(false);
      await loadList();
      navigate(`${base}/disputes/${res.dispute.id}`);
    } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(''); }
  }

  async function sendReply(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setBusy('reply');
    try {
      const res = await api<{ message: DisputeMessage; status: string }>(`/api/disputes/${detail.dispute.id}/messages`, {
        method: 'POST', body: JSON.stringify({ body: reply.trim() }),
      });
      setDetail((current) => current ? { dispute: { ...current.dispute, status: res.status }, messages: [...current.messages, res.message] } : current);
      setReply('');
    } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(''); }
  }

  if (id) {
    return (
      <div className="mx-auto grid max-w-[880px] gap-4">
        <Link to={base} className="inline-flex w-fit items-center gap-1.5 text-[12px] font-extrabold text-ink/50 hover:text-ink"><ArrowLeft size={14} /> All support cases</Link>
        {loading && <div className="card h-52 animate-pulse" />}
        {error && <div className="card p-5 text-[12.5px] font-bold text-danger-fg">{error}</div>}
        {detail && (
          <>
            <div className="card p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="eyebrow text-ink/40">Dispute {detail.dispute.ref}</p>
                  <h1 className="mt-1.5 text-[25px] font-extrabold tracking-[-0.035em]">{detail.dispute.subject}</h1>
                  <p className="mt-1.5 text-[12px] font-semibold text-ink/45">{CATEGORIES.find((c) => c.value === detail.dispute.category)?.label || detail.dispute.category}{detail.dispute.requestRef ? ` · Request ${detail.dispute.requestRef}` : ''} · Opened {dateTime(detail.dispute.createdAt)}</p>
                </div>
                <span className={`rounded-[5px] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.08em] ${STATUS_STYLE[detail.dispute.status] || ''}`}>{detail.dispute.status.replace('_', ' ')}</span>
              </div>
              {detail.dispute.resolution && (
                <div className="mt-4 flex items-start gap-2.5 rounded-[6px] border border-mint-border bg-mint-bg p-3.5 text-[12.5px] font-semibold text-mint-fg"><CircleCheck size={16} className="mt-0.5 shrink-0" /><span><strong className="block font-extrabold">Resolution</strong>{detail.dispute.resolution}</span></div>
              )}
            </div>
            <div className="card p-5 sm:p-6">
              <p className="eyebrow flex items-center gap-1.5 text-ink/40"><MessageSquare size={13} /> Conversation</p>
              <ul className="mt-4 space-y-3">
                {detail.messages.map((message) => (
                  <li key={message.id} className={`rounded-[6px] border p-3.5 ${message.mine ? 'border-ink/10 bg-lime-soft/40' : 'border-ink/[0.08] bg-white'}`}>
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[12px] font-extrabold">{message.mine ? 'You' : message.authorName} <span className="ml-1 text-[10px] font-bold uppercase tracking-[0.08em] text-ink/35">{message.authorRole === 'admin' ? 'Vouch operations' : message.authorRole}</span></p>
                      <span className="flex items-center gap-1 text-[10.5px] font-bold text-ink/35"><Clock size={11} /> {timeAgo(message.createdAt)}</span>
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap text-[13px] font-medium leading-relaxed text-ink/75">{message.body}</p>
                  </li>
                ))}
              </ul>
              {detail.dispute.status !== 'closed' ? (
                <form onSubmit={sendReply} className="mt-4 space-y-3 border-t border-ink/[0.07] pt-4">
                  <label htmlFor="dispute-reply" className="label">Add a reply</label>
                  <textarea id="dispute-reply" className="input min-h-[90px] py-3 text-[13px]" value={reply} onChange={(event) => setReply(event.target.value)} placeholder="Add more detail or answer a question from operations." maxLength={2000} required />
                  <button type="submit" disabled={busy === 'reply' || !reply.trim()} className="btn btn-primary btn-sm"><Send size={13} /> {busy === 'reply' ? 'Sending…' : 'Send reply'}</button>
                </form>
              ) : (
                <p className="mt-4 text-[12px] font-medium text-ink/45">This case is closed. Open a new case if you need more help.</p>
              )}
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow text-ink/40">Support</p>
          <h1 className="mt-2 text-[32px] font-extrabold leading-[1.03] tracking-[-0.045em] sm:text-[38px]">Help and disputes.</h1>
          <p className="mt-2 max-w-[580px] text-[13px] font-medium leading-relaxed text-ink/50">Report a closing or funding problem, a document concern, or anything else. Every case is tracked with a reference number.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('vouch-support-open'))} className="btn btn-white btn-sm"><MessageCircle size={14} /> Chat with support</button>
          <button type="button" onClick={() => setShowForm((value) => !value)} className="btn btn-primary btn-sm"><Plus size={15} /> {showForm ? 'Close form' : 'Open a new case'}</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-ink/[0.08] bg-cream px-4 py-3.5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-ink text-lime"><MessageCircle size={16} /></span>
          <div className="min-w-0">
            <p className="text-[12.5px] font-extrabold tracking-[-0.01em]">Need a quick answer? Chat with Vouch Support.</p>
            <p className="text-[11.5px] font-medium text-ink/50">The support bubble sits at the bottom-right of every page. Replies arrive here and by email.</p>
          </div>
        </div>
      </div>

      {showForm && (
        <form onSubmit={createDispute} className="card space-y-4 p-5 sm:p-6">
          <h2 className="flex items-center gap-2 text-[17px] font-extrabold tracking-[-0.025em]"><ShieldAlert size={17} /> Open a support case</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="dispute-category" className="label">What is this about?</label>
              <select id="dispute-category" className="input py-2.5 text-[13px]" value={category} onChange={(event) => setCategory(event.target.value)}>
                {CATEGORIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="dispute-request" className="label">Request ID <span className="normal-case tracking-normal text-ink/30">(if linked)</span></label>
              <input id="dispute-request" type="number" min={1} className="input py-2.5 text-[13px]" value={requestId} onChange={(event) => setRequestId(event.target.value)} placeholder="For example 12" />
            </div>
          </div>
          <div><label htmlFor="dispute-subject" className="label">Subject</label><input id="dispute-subject" className="input py-2.5 text-[13px]" value={subject} onChange={(event) => setSubject(event.target.value)} placeholder="Short summary of the problem" maxLength={120} required /></div>
          <div><label htmlFor="dispute-description" className="label">What happened?</label><textarea id="dispute-description" className="input min-h-[110px] py-3 text-[13px]" value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Include dates, amounts, and what you expected to happen." maxLength={2000} required /></div>
          <p className="text-[11.5px] font-medium text-ink/45">Do not include passwords, full card numbers, or one-time codes. Vouch operations replies here and by email.</p>
          <button type="submit" disabled={busy === 'create'} className="btn btn-primary btn-sm">{busy === 'create' ? 'Opening case…' : 'Submit case'}</button>
        </form>
      )}

      {error && <div className="card p-5 text-[12.5px] font-bold text-danger-fg">{error}</div>}
      {loading && <div className="card h-36 animate-pulse" />}
      {!loading && disputes.length === 0 && !error && (
        <div className="card flex flex-col items-center px-6 py-10 text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[6px] bg-ink/[0.05] text-ink/40"><MessageSquare size={19} /></div>
          <p className="text-[14px] font-extrabold">No support cases yet</p>
          <p className="mt-1 max-w-[360px] text-[12.5px] font-medium text-ink/45">Open a case if a closing step, a document, or a lender needs attention from Vouch operations.</p>
        </div>
      )}
      {disputes.length > 0 && (
        <ul className="grid gap-2.5">
          {disputes.map((item) => (
            <li key={item.id}>
              <Link to={`${base}/disputes/${item.id}`} className="card flex flex-wrap items-start justify-between gap-3 p-4 transition hover:border-ink/20">
                <div className="min-w-0">
                  <p className="text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40">{item.ref} · {CATEGORIES.find((c) => c.value === item.category)?.label || item.category}</p>
                  <p className="mt-1 text-[14px] font-extrabold tracking-[-0.02em]">{item.subject}</p>
                  <p className="mt-1 line-clamp-1 text-[12px] font-medium text-ink/50">{item.description}</p>
                  <p className="mt-1.5 text-[10.5px] font-bold text-ink/35">{timeAgo(item.createdAt)}{item.requestRef ? ` · Request ${item.requestRef}` : ''}</p>
                </div>
                <span className={`rounded-[5px] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.08em] ${STATUS_STYLE[item.status] || ''}`}>{item.status.replace('_', ' ')}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
