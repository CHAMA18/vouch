import { useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { CalendarDays, CheckCircle2, FileText, Flag, Gavel, Info, Upload } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { dateShort, dateTime, money } from '../lib/format';
import type { ClosingPayload, ClosingResponse } from '../lib/types';
import { useToast } from '../context/ToastContext';

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// Read-only repayment calendar. Vouch never moves money: dates and amounts come from
// the agreed repayment schedule.
export function RepaymentCalendar({ schedule, currency }: { schedule: NonNullable<ClosingPayload['schedule']>; currency: string }) {
  const [month, setMonth] = useState(() => {
    const today = new Date();
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  });
  const today = isoDay(new Date());
  const upcoming = schedule.installments.filter((item) => item.dueDate >= today);
  const next = upcoming[0] || null;
  const monthInstallments = schedule.installments.filter((item) => String(item.dueDate).slice(0, 7) === month);
  const shiftMonth = (delta: number) => {
    const [year, monthNumber] = month.split('-').map(Number);
    const nextDate = new Date(year, monthNumber - 1 + delta, 1);
    setMonth(`${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}`);
  };
  const minMonth = String(schedule.firstDueDate || today).slice(0, 7);
  const lastDue = schedule.installments[schedule.installments.length - 1]?.dueDate || minMonth;
  const maxMonth = String(lastDue).slice(0, 7);
  return (
    <div>
      <p className="eyebrow flex items-center gap-1.5 text-ink/40"><CalendarDays size={13} /> Repayment calendar</p>
      <h3 className="mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">Your agreed schedule at a glance.</h3>
      <p className="mt-1 flex items-start gap-1.5 text-[11.5px] font-medium leading-relaxed text-ink/45">
        <Info size={12} className="mt-0.5 shrink-0" /> Vouch does not collect repayments. Pay your lender through the method in your agreement.
      </p>
      {next && (
        <p className="mt-3 rounded-[8px] border border-ink/[0.07] bg-lime-soft px-3.5 py-2.5 text-[12px] font-bold text-ink/70">
          Next payment: <span className="num">{money(next.paymentCents, { currency })}</span> due {dateShort(next.dueDate)} (payment {next.number} of {schedule.installments.length}).
        </p>
      )}
      <div className="mt-3 flex items-center justify-between gap-2">
        <button type="button" onClick={() => shiftMonth(-1)} disabled={month <= minMonth} className="btn btn-outline btn-sm" aria-label="Previous month">Previous</button>
        <p className="text-[12.5px] font-extrabold">{new Date(`${month}-01T00:00:00`).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</p>
        <button type="button" onClick={() => shiftMonth(1)} disabled={month >= maxMonth} className="btn btn-outline btn-sm" aria-label="Next month">Next</button>
      </div>
      <div className="mt-3 rounded-[8px] border border-ink/[0.08] bg-white p-3">
        {monthInstallments.length === 0 ? (
          <p className="py-3 text-center text-[11.5px] font-medium text-ink/40">No payment is due in this month.</p>
        ) : (
          <ul className="space-y-2">
            {monthInstallments.map((item) => (
              <li key={item.number} className={`flex flex-wrap items-center justify-between gap-2 rounded-[6px] border px-3 py-2 text-[12px] font-semibold ${item.dueDate < today ? 'border-ink/[0.06] bg-paper text-ink/45' : item.number === next?.number ? 'border-lime/60 bg-lime-soft text-ink' : 'border-ink/[0.06] text-ink/70'}`}>
                <span>{dateShort(item.dueDate)} · Payment {item.number}{item.number === next?.number ? ' · Next' : ''}{item.dueDate < today ? ' · Past' : ''}</span>
                <span className="num font-extrabold">{money(item.paymentCents, { currency })}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function ClosingExtras({
  requestId, offerId, role, closing, viewer, onChanged,
}: {
  requestId: number;
  offerId: number;
  role: 'borrower' | 'lender';
  closing: ClosingPayload;
  viewer: { canAddClosingDocuments?: boolean; canConfirmFunds?: boolean };
  onChanged?: () => void;
}) {
  const { toast } = useToast();
  const currency = closing.terms.currencyCode || closing.request.currencyCode || 'ZMW';
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [docTitle, setDocTitle] = useState('');
  const [docKind, setDocKind] = useState('closing_document');
  const [fundsNote, setFundsNote] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');

  const documents = closing.documents || [];
  const funds = closing.fundsReceived || { confirmedAt: null, note: '' };
  const supportPath = role === 'borrower' ? '/app/support' : '/lender/support';

  async function uploadDocument(event: FormEvent) {
    event.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) { setError('Choose a PDF or image to upload.'); return; }
    setBusy('upload'); setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('title', docTitle.trim() || file.name);
      form.append('kind', docKind);
      await api(`/api/requests/${requestId}/closing/documents`, { method: 'POST', body: form });
      setDocTitle('');
      if (fileRef.current) fileRef.current.value = '';
      toast('Closing document added.', 'success');
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally { setBusy(''); }
  }

  async function confirmFunds() {
    setBusy('funds'); setError('');
    try {
      await api(`/api/requests/${requestId}/closing/funds-received`, { method: 'POST', body: JSON.stringify({ note: fundsNote.trim() }) });
      toast('Thanks. The lender is told that funds arrived.', 'success');
      setFundsNote('');
      onChanged?.();
    } catch (err) {
      setError(errorMessage(err));
    } finally { setBusy(''); }
  }

  async function openDispute(event: FormEvent) {
    event.preventDefault();
    setBusy('dispute'); setError('');
    try {
      const res = await api<{ dispute: { ref: string } }>('/api/disputes', {
        method: 'POST',
        body: JSON.stringify({ category: 'closing', requestId, offerId, subject: subject.trim(), description: details.trim() }),
      });
      setDisputeOpen(false); setSubject(''); setDetails('');
      toast(`Dispute ${res.dispute.ref} opened. Vouch support will review it.`, 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally { setBusy(''); }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {closing.schedule ? (
        <div>
          <RepaymentCalendar schedule={closing.schedule} currency={currency} />
        </div>
      ) : null}

      <div className="space-y-5">
        <div>
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><CheckCircle2 size={13} /> Funds received</p>
          {funds.confirmedAt ? (
            <p className="mt-2 rounded-[8px] border border-ink/[0.07] bg-mint-bg px-3.5 py-2.5 text-[12px] font-bold text-mint-fg">
              Borrower confirmed funds arrived on {dateTime(funds.confirmedAt)}.{funds.note ? ` Note: ${funds.note}` : ''}
            </p>
          ) : viewer.canConfirmFunds ? (
            <div className="mt-2 space-y-2">
              <p className="text-[11.5px] font-medium text-ink/50">Once the money reaches your account, tell your lender here so the record is complete.</p>
              <textarea value={fundsNote} onChange={(event) => setFundsNote(event.target.value)} maxLength={500} rows={2} placeholder="Optional note, for example the date or reference you see" className="input min-h-[64px] resize-y text-[12px]" />
              <button type="button" onClick={() => void confirmFunds()} disabled={busy === 'funds'} className="btn btn-primary btn-sm">
                <CheckCircle2 size={13} /> {busy === 'funds' ? 'Saving…' : 'Confirm funds received'}
              </button>
            </div>
          ) : (
            <p className="mt-2 text-[11.5px] font-medium text-ink/45">Waiting for the borrower to confirm that the funds arrived. This is optional and does not block closing.</p>
          )}
        </div>

        <div>
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><FileText size={13} /> Closing documents</p>
          {documents.length === 0 ? (
            <p className="mt-2 text-[11.5px] font-medium text-ink/45">No extra closing files yet. Add signed agreements, receipts, or handover notes for the shared closing record.</p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {documents.map((doc) => (
                <li key={doc.id} className="flex items-center gap-2 rounded-[6px] border border-ink/[0.08] bg-white px-3 py-2 text-[11.5px] font-bold">
                  <FileText size={13} className="shrink-0 text-ink/40" />
                  <a href={`/api/requests/${requestId}/closing/documents/${doc.id}/file`} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 truncate hover:underline" title={`Open ${doc.title}`}>{doc.title}</a>
                  <span className="shrink-0 text-[10px] font-bold uppercase tracking-[0.06em] text-ink/35">{doc.uploadedBy}</span>
                </li>
              ))}
            </ul>
          )}
          {viewer.canAddClosingDocuments && (
            <form onSubmit={(event) => void uploadDocument(event)} className="mt-3 space-y-2 rounded-[8px] border border-dashed border-ink/15 p-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <input value={docTitle} onChange={(event) => setDocTitle(event.target.value)} maxLength={100} placeholder="Document title" className="input text-[12px]" />
                <select value={docKind} onChange={(event) => setDocKind(event.target.value)} className="input text-[12px]">
                  <option value="closing_document">Closing document</option>
                  <option value="signed_agreement">Signed agreement</option>
                  <option value="receipt">Receipt</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input ref={fileRef} type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp" className="min-w-0 flex-1 text-[11px] font-semibold text-ink/60" aria-label="Choose a closing document" />
                <button type="submit" disabled={busy === 'upload'} className="btn btn-outline btn-sm"><Upload size={13} /> {busy === 'upload' ? 'Uploading…' : 'Add file'}</button>
              </div>
            </form>
          )}
        </div>

        <div>
          {disputeOpen ? (
            <form onSubmit={(event) => void openDispute(event)} className="rounded-[8px] border border-ink/[0.08] bg-white p-3.5">
              <p className="flex items-center gap-1.5 text-[12.5px] font-extrabold"><Gavel size={13} /> Open a closing dispute</p>
              <input value={subject} onChange={(event) => setSubject(event.target.value)} required minLength={4} maxLength={120} placeholder="Short subject" className="input mt-2 text-[12px]" />
              <textarea value={details} onChange={(event) => setDetails(event.target.value)} required rows={3} maxLength={1500} placeholder="Explain what went wrong with this closing step." className="input mt-2 min-h-[80px] resize-y text-[12px]" />
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="submit" disabled={busy === 'dispute'} className="btn btn-primary btn-sm">{busy === 'dispute' ? 'Opening…' : 'Open dispute'}</button>
                <button type="button" onClick={() => setDisputeOpen(false)} className="btn btn-ghost btn-sm">Cancel</button>
                <Link to={supportPath} className="btn btn-ghost btn-sm">Go to Help & Disputes</Link>
              </div>
            </form>
          ) : (
            <button type="button" onClick={() => setDisputeOpen(true)} className="inline-flex items-center gap-1.5 text-[11.5px] font-extrabold text-ink/50 underline decoration-ink/20 underline-offset-4 transition hover:text-ink">
              <Flag size={12} /> Open a dispute about this closing
            </button>
          )}
        </div>
        {error && <p className="text-[11.5px] font-bold text-danger-fg" role="alert">{error}</p>}
      </div>
    </div>
  );
}
