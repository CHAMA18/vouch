import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ClosingExtras } from './ClosingExtras';
import {
  CheckCircle2, Circle, PenLine, Upload, FileText, ShieldCheck, ExternalLink, Banknote, CalendarCheck, Clock, RefreshCw,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { dateShort, dateTime, money, pct, formatBytes } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { can } from '../lib/rbac';
import type { ClosingPayload, ClosingResponse } from '../lib/types';

function StatusDot({ done }: { done: boolean }) {
  return done
    ? <CheckCircle2 size={17} className="shrink-0 text-online" />
    : <Circle size={17} className="shrink-0 text-ink/25" />;
}

export function ClosingChecklist({ requestId, onCompleted }: { requestId: number; onCompleted?: () => void }) {
  const { toast } = useToast();
  const { me } = useAuth();
  const [data, setData] = useState<ClosingResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [signName, setSignName] = useState('');
  const [signConsent, setSignConsent] = useState(false);
  const [busy, setBusy] = useState('');
  const [ackChecked, setAckChecked] = useState(false);
  const [proofTitle, setProofTitle] = useState('');
  const [idForm, setIdForm] = useState({ legalName: '', dateOfBirth: '', idType: 'nrc', idNumber: '', phone: '' });
  const fileRef = useRef<HTMLInputElement>(null);
  const completedNotified = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await api<ClosingResponse>(`/api/requests/${requestId}/closing`);
      setData(res);
      setError('');
      if (res.closing.completed && !completedNotified.current) {
        completedNotified.current = true;
        onCompleted?.();
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [requestId, onCompleted]);

  useEffect(() => { void load(); }, [load]);

  function applyResult(res: Partial<ClosingResponse>) {
    if (res.closing) {
      setData((current) => (current ? { closing: res.closing as ClosingPayload, viewer: res.viewer || current.viewer } : current));
      if (res.closing.completed && !completedNotified.current) {
        completedNotified.current = true;
        onCompleted?.();
      }
    }
  }

  async function sign(event: FormEvent) {
    event.preventDefault();
    if (!signConsent) { toast('Tick the box to sign electronically.', 'error'); return; }
    if (signName.trim().length < 2) { toast('Type your full name as your electronic signature.', 'error'); return; }
    setBusy('sign');
    try {
      const res = await api<ClosingResponse & { ok: boolean; alreadySigned?: boolean }>(`/api/requests/${requestId}/closing/sign`, {
        method: 'POST', body: JSON.stringify({ signatureName: signName.trim(), consent: true }),
      });
      applyResult(res);
      setSignConsent(false);
      toast(res.alreadySigned ? 'Your signature was already recorded.' : 'Electronic signature recorded.', 'success');
    } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(''); }
  }

  async function submitIdentity(event: FormEvent) {
    event.preventDefault();
    setBusy('identity');
    try {
      await api('/api/identity', { method: 'POST', body: JSON.stringify(idForm) });
      await load();
      setIdForm({ legalName: '', dateOfBirth: '', idType: 'nrc', idNumber: '', phone: '' });
      toast('Identity details submitted. Vouch will review them before you sign.', 'success');
    } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(''); }
  }

  async function uploadProof(event: FormEvent) {
    event.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) { toast('Choose a proof of funding file.', 'error'); return; }
    const form = new FormData();
    form.append('file', file);
    if (proofTitle.trim()) form.append('title', proofTitle.trim());
    setBusy('proof');
    try {
      const res = await api<ClosingResponse & { ok: boolean }>(`/api/requests/${requestId}/closing/funding-proof`, { method: 'POST', body: form });
      applyResult(res);
      if (fileRef.current) fileRef.current.value = '';
      setProofTitle('');
      toast('Proof of funding uploaded securely.', 'success');
    } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(''); }
  }

  async function acknowledge() {
    if (!ackChecked) { toast('Confirm that you have read and accept the repayment schedule.', 'error'); return; }
    setBusy('ack');
    try {
      const res = await api<ClosingResponse & { ok: boolean }>(`/api/requests/${requestId}/closing/schedule-ack`, {
        method: 'POST', body: JSON.stringify({ accepted: true }),
      });
      applyResult(res);
      toast('Repayment schedule acknowledged.', 'success');
    } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(''); }
  }

  if (loading) {
    return <div className="card animate-pulse p-6"><div className="h-5 w-40 rounded bg-ink/[0.06]" /><div className="mt-4 h-24 rounded-[6px] bg-ink/[0.04]" /></div>;
  }
  if (error || !data) {
    return <div className="card flex items-center justify-between gap-3 p-5 text-[12.5px] font-bold text-danger-fg"><span>{error || 'Closing could not load.'}</span><button type="button" onClick={() => void load()} className="btn btn-white btn-sm"><RefreshCw size={13} /> Retry</button></div>;
  }

  const { closing, viewer } = data;
  const currency = closing.terms.currencyCode || closing.request.currencyCode || 'ZMW';
  const borrowerSig = closing.signatures.find((s) => s.signerRole === 'borrower');
  const lenderSig = closing.signatures.find((s) => s.signerRole === 'lender');

  return (
    <section className="card overflow-hidden" aria-label="Closing checklist">
      <div className="border-b border-ink/[0.07] bg-gradient-to-br from-lime-soft/60 to-transparent p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="eyebrow flex items-center gap-1.5 text-ink/45"><ShieldCheck size={13} /> Closing checklist</p>
            <h2 className="mt-1.5 text-[22px] font-extrabold tracking-[-0.035em]">
              {closing.completed ? 'Deal closed and funded.' : 'Complete these steps to close.'}
            </h2>
            <p className="mt-1.5 text-[12.5px] font-medium text-ink/55">{closing.request.ref} · {closing.request.title}</p>
          </div>
          <div className="text-right">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-ink/40">Progress</p>
            <p className="num text-[22px] font-extrabold tracking-[-0.03em]">{closing.progress.done}/{closing.progress.total}</p>
          </div>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-ink/[0.08]" role="progressbar" aria-valuenow={closing.progress.done} aria-valuemin={0} aria-valuemax={closing.progress.total} aria-label="Closing progress">
          <div className="h-full rounded-full bg-online transition-all duration-500" style={{ width: `${closing.progress.total ? (closing.progress.done / closing.progress.total) * 100 : 0}%` }} />
        </div>
        <p className="mt-3 flex items-start gap-2 text-[12.5px] font-bold text-ink/70"><Clock size={15} className="mt-0.5 shrink-0" /> {closing.completed ? `Closed ${dateTime(closing.completedAt)}.` : closing.nextStep}</p>
      </div>

      <div className="grid gap-5 p-5 sm:p-6">
        <div className="grid gap-2 sm:grid-cols-2">
          {closing.checklist.map((item) => (
            <div key={item.key} className={`flex items-start gap-2.5 rounded-[6px] border px-3.5 py-3 ${item.done ? 'border-mint-border bg-mint-bg' : 'border-ink/10 bg-white'}`}>
              <StatusDot done={item.done} />
              <div className="min-w-0">
                <p className={`text-[12.5px] font-extrabold ${item.done ? 'text-mint-fg' : 'text-ink'}`}>{item.label}</p>
                {item.detail && <p className="mt-0.5 text-[11.5px] font-medium leading-snug text-ink/50">{item.detail}</p>}
              </div>
            </div>
          ))}
        </div>

        <div className="rounded-[10px] border border-ink/[0.08] bg-white p-4">
          <p className="eyebrow text-ink/40">Agreed terms</p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div><p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/40">Amount</p><p className="num mt-0.5 text-[15px] font-extrabold">{money(closing.terms.amountCents, { currency })}</p></div>
            <div><p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/40">Rate</p><p className="num mt-0.5 text-[15px] font-extrabold">{pct(closing.terms.rateBps)}</p></div>
            <div><p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/40">Term</p><p className="num mt-0.5 text-[15px] font-extrabold">{closing.terms.termMonths} months</p></div>
            <div><p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/40">Monthly</p><p className="num mt-0.5 text-[15px] font-extrabold">{money(closing.terms.monthlyPaymentCents, { currency })}</p></div>
            <div><p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/40">APR</p><p className="num mt-0.5 text-[15px] font-extrabold">{pct(closing.terms.aprBps)}</p></div>
            <div><p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/40">Total cost</p><p className="num mt-0.5 text-[15px] font-extrabold">{money(closing.terms.totalCostCents, { currency })}</p></div>
            <div><p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/40">Lender</p><p className="mt-0.5 text-[13px] font-extrabold">{closing.parties.lender.name}</p></div>
            <div><p className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/40">Payout</p><p className="mt-0.5 text-[13px] font-extrabold">{closing.parties.payoutMethod ? `${closing.parties.payoutMethod.provider} ${closing.parties.payoutMethod.accountNumberMask}` : 'Not added'}</p></div>
          </div>
        </div>

        {viewer.role === 'borrower' && !closing.identity.verified && (
          <div className="rounded-[10px] border border-warn-border bg-warn-bg p-4">
            <p className="eyebrow flex items-center gap-1.5 text-warn-fg"><ShieldCheck size={13} /> Identity check before closing</p>
            {closing.identity.status === 'pending' ? (
              <p className="mt-2 text-[12.5px] font-semibold leading-relaxed text-warn-fg">
                Vouch is reviewing your ID details. You can sign as borrower as soon as the check is verified.
              </p>
            ) : (
              <>
                <p className="mt-2 text-[12.5px] font-semibold leading-relaxed text-warn-fg">
                  {closing.identity.status === 'rejected'
                    ? `Vouch could not verify your last submission. ${closing.identity.note || 'Check the details and submit again.'}`
                    : 'Vouch must confirm who you are before you sign the closing record. Your ID number is encrypted and seen only by Vouch operations.'}
                </p>
                <form onSubmit={(event) => void submitIdentity(event)} className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div>
                    <label htmlFor="id-legal-name" className="label">Full legal name</label>
                    <input id="id-legal-name" className="input" value={idForm.legalName} onChange={(event) => setIdForm({ ...idForm, legalName: event.target.value })} placeholder="As shown on your ID" autoComplete="name" required />
                  </div>
                  <div>
                    <label htmlFor="id-dob" className="label">Date of birth</label>
                    <input id="id-dob" type="date" className="input" value={idForm.dateOfBirth} onChange={(event) => setIdForm({ ...idForm, dateOfBirth: event.target.value })} required />
                  </div>
                  <div>
                    <label htmlFor="id-type" className="label">ID type</label>
                    <select id="id-type" className="input" value={idForm.idType} onChange={(event) => setIdForm({ ...idForm, idType: event.target.value })}>
                      <option value="nrc">NRC</option>
                      <option value="passport">Passport</option>
                      <option value="drivers_licence">Driver’s licence</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="id-number" className="label">ID number</label>
                    <input id="id-number" className="input" value={idForm.idNumber} onChange={(event) => setIdForm({ ...idForm, idNumber: event.target.value })} placeholder="123456/78/9" required />
                  </div>
                  <div>
                    <label htmlFor="id-phone" className="label">Phone (optional)</label>
                    <input id="id-phone" className="input" value={idForm.phone} onChange={(event) => setIdForm({ ...idForm, phone: event.target.value })} placeholder="+260…" autoComplete="tel" />
                  </div>
                  <div className="flex items-end">
                    <button type="submit" disabled={busy === 'identity'} className="btn btn-primary btn-sm">
                      <ShieldCheck size={14} /> {busy === 'identity' ? 'Submitting…' : 'Submit identity for verification'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        )}

        {!closing.completed && (viewer.canSignBorrower || viewer.canSignLender) && (
          <form onSubmit={(event) => void sign(event)} className="rounded-[10px] border border-ink/[0.08] bg-white p-4">
            <p className="eyebrow flex items-center gap-1.5 text-ink/40"><PenLine size={13} /> Electronic signature</p>
            <p className="mt-2 text-[12.5px] font-medium leading-relaxed text-ink/55">Type your full name. Vouch records a SHA-256 fingerprint of the signed terms, your account and the time.</p>
            <div className="mt-3 space-y-3">
              <div>
                <label htmlFor="closing-sign-name" className="label">Full legal name</label>
                <input id="closing-sign-name" className="input" value={signName} onChange={(event) => setSignName(event.target.value)} placeholder="Type your full name" autoComplete="name" required />
              </div>
              <label className="flex cursor-pointer items-start gap-2.5 text-[12px] font-semibold leading-relaxed text-ink/65">
                <input type="checkbox" checked={signConsent} onChange={(event) => setSignConsent(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#08120E]" required />
                <span>I agree to sign this closing record electronically and confirm the terms above.</span>
              </label>
              <button type="submit" disabled={busy === 'sign'} className="btn btn-primary btn-sm w-full sm:w-auto">
                <PenLine size={14} /> {busy === 'sign' ? 'Signing…' : viewer.canSignBorrower ? 'Sign as borrower' : 'Sign as lender'}
              </button>
            </div>
          </form>
        )}

        <div className="rounded-[10px] border border-ink/[0.08] bg-white p-4">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><FileText size={13} /> Signatures</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {[['Borrower', borrowerSig, closing.parties.borrower.name], ['Lender', lenderSig, closing.parties.lender.userName || closing.parties.lender.name]].map(([label, sig, fallback]) => {
              const s = sig as ClosingPayload['signatures'][number] | undefined;
              return (
                <div key={label as string} className={`rounded-[6px] border px-3.5 py-3 ${s ? 'border-mint-border bg-mint-bg' : 'border-ink/10 bg-cream/60'}`}>
                  <p className="text-[10.5px] font-extrabold uppercase tracking-[0.1em] text-ink/40">{label as string}</p>
                  {s ? (
                    <>
                      <p className="mt-1 text-[13px] font-extrabold text-mint-fg">{s.signerName}</p>
                      <p className="mt-0.5 text-[11px] font-medium text-ink/50">Signed {dateTime(s.createdAt)} · {s.documentVersion} · <span className="font-mono text-[10px]" title={s.signatureHash}>{s.signatureHash.slice(0, 12)}…</span></p>
                    </>
                  ) : (
                    <p className="mt-1 text-[12.5px] font-bold text-ink/45">Waiting for {String(fallback || label)}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-[10px] border border-ink/[0.08] bg-white p-4">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Banknote size={13} /> Proof of funding</p>
          {closing.fundingProof ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-mint-border bg-mint-bg px-3.5 py-3">
              <div className="min-w-0">
                <p className="truncate text-[13px] font-extrabold text-mint-fg">{closing.fundingProof.title || closing.fundingProof.originalName}</p>
                <p className="mt-0.5 text-[11px] font-medium text-ink/50">{formatBytes(closing.fundingProof.sizeBytes)} · {closing.fundingProof.mimeType} · scanned {closing.fundingProof.scanStatus} · uploaded {dateShort(closing.fundingProof.createdAt)}</p>
              </div>
              <a href={`/api/requests/${requestId}/closing/funding-proof`} target="_blank" rel="noreferrer" className="btn btn-white btn-sm"><ExternalLink size={13} /> View proof</a>
            </div>
          ) : viewer.canUploadFunding && can(me?.user.role, 'closing.fund') ? (
            <form onSubmit={(event) => void uploadProof(event)} className="mt-3 space-y-3">
              <p className="text-[12px] font-medium text-ink/55">Upload the bank transfer or mobile money proof that shows the funds were sent to the borrower. The file is scanned and encrypted.</p>
              <div>
                <label htmlFor="closing-proof-title" className="label">Title <span className="normal-case tracking-normal text-ink/30">(optional)</span></label>
                <input id="closing-proof-title" className="input" value={proofTitle} onChange={(event) => setProofTitle(event.target.value)} placeholder="Bank transfer confirmation" maxLength={100} />
              </div>
              <div>
                <label htmlFor="closing-proof-file" className="label">Proof file (PDF, image, DOCX, max 4 MB)</label>
                <input id="closing-proof-file" ref={fileRef} type="file" className="input py-2.5 text-[13px]" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx" />
              </div>
              <button type="submit" disabled={busy === 'proof'} className="btn btn-primary btn-sm"><Upload size={14} /> {busy === 'proof' ? 'Uploading…' : 'Upload proof of funding'}</button>
            </form>
          ) : (
            <p className="mt-2 text-[12.5px] font-medium text-ink/50">{viewer.role === 'borrower' ? 'The winning lender uploads proof of funding after signing.' : 'Waiting for the lender to upload proof.'}</p>
          )}
        </div>

        <div className="rounded-[10px] border border-ink/[0.08] bg-white p-4">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><CalendarCheck size={13} /> Repayment schedule</p>
          {closing.schedule ? (
            <>
              <div className="mt-3 overflow-x-auto rounded-[6px] border border-ink/[0.08]">
                <table className="w-full min-w-[460px] text-left">
                  <caption className="sr-only">Repayment schedule</caption>
                  <thead>
                    <tr className="border-b border-ink/[0.07] bg-cream/70 text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-ink/45">
                      <th className="px-3 py-2.5" scope="col">#</th>
                      <th className="px-3 py-2.5" scope="col">Due</th>
                      <th className="px-3 py-2.5 text-right" scope="col">Payment</th>
                      <th className="px-3 py-2.5 text-right" scope="col">Principal</th>
                      <th className="px-3 py-2.5 text-right" scope="col">Interest</th>
                      <th className="px-3 py-2.5 text-right" scope="col">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {closing.schedule.installments.map((inst) => (
                      <tr key={inst.number} className="border-b border-ink/[0.05] text-[12px] font-semibold last:border-b-0">
                        <td className="px-3 py-2.5 text-ink/50">{inst.number}</td>
                        <td className="px-3 py-2.5">{dateShort(inst.dueDate)}</td>
                        <td className="num px-3 py-2.5 text-right font-extrabold">{money(inst.paymentCents, { currency })}</td>
                        <td className="num px-3 py-2.5 text-right">{money(inst.principalCents, { currency })}</td>
                        <td className="num px-3 py-2.5 text-right">{money(inst.interestCents, { currency })}</td>
                        <td className="num px-3 py-2.5 text-right text-ink/50">{money(inst.balanceCents, { currency })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2.5 text-[11px] font-medium text-ink/45">First payment due {dateShort(closing.schedule.firstDueDate)}. Total repayable {money(closing.schedule.monthlyPaymentCents * closing.schedule.termMonths, { currency })}.</p>
              {closing.schedule.acknowledgedAt ? (
                <p className="mt-3 flex items-center gap-1.5 text-[12px] font-extrabold text-mint-fg"><CheckCircle2 size={15} /> Acknowledged by the borrower on {dateTime(closing.schedule.acknowledgedAt)}</p>
              ) : viewer.canAcknowledgeSchedule ? (
                <div className="mt-3 space-y-2.5">
                  <label className="flex cursor-pointer items-start gap-2.5 text-[12px] font-semibold leading-relaxed text-ink/65">
                    <input type="checkbox" checked={ackChecked} onChange={(event) => setAckChecked(event.target.checked)} className="mt-0.5 h-4 w-4 shrink-0 accent-[#08120E]" />
                    <span>I have read and accept this repayment schedule.</span>
                  </label>
                  <button type="button" onClick={() => void acknowledge()} disabled={busy === 'ack'} className="btn btn-primary btn-sm">
                    <CheckCircle2 size={14} /> {busy === 'ack' ? 'Saving…' : 'Acknowledge schedule'}
                  </button>
                </div>
              ) : (
                <p className="mt-3 text-[12px] font-medium text-ink/50">Waiting for the borrower to acknowledge the repayment schedule.</p>
              )}
            </>
          ) : (
            <p className="mt-2 text-[12.5px] font-medium text-ink/50">The repayment schedule appears once closing starts.</p>
          )}
        </div>

        {viewer.role !== 'admin' && (
          <div className="border-t border-ink/[0.07] pt-5">
            <ClosingExtras
              requestId={requestId}
              offerId={closing.offerId}
              role={viewer.role}
              closing={closing}
              viewer={viewer}
              onChanged={() => void load()}
            />
          </div>
        )}

        {closing.audit.length > 0 && (
          <div>
            <p className="eyebrow text-ink/40">Closing audit trail</p>
            <ol className="mt-3 space-y-2.5">
              {closing.audit.map((entry) => (
                <li key={entry.id} className="flex items-start gap-3 text-[12px]">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink/25" />
                  <div className="min-w-0">
                    <p className="font-bold leading-snug text-ink/75">{entry.summary}</p>
                    <p className="mt-0.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-ink/35">{entry.actorRole} · {dateTime(entry.createdAt)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}
