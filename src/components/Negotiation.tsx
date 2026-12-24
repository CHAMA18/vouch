import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeftRight, Check, X, MessageSquare, Send, RefreshCw } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { money, pct, timeAgo } from '../lib/format';
import { useToast } from '../context/ToastContext';
import type { Negotiation, Offer } from '../lib/types';

const STATUS_STYLE: Record<string, string> = {
  open: 'bg-warn-bg text-warn-fg',
  accepted: 'bg-mint-bg text-mint-fg',
  declined: 'bg-coral-soft text-coral-soft-fg',
};

export function NegotiationPanel({
  requestId,
  role,
  offers = [],
  ownOffer,
  onUpdated,
  initialOfferId = null,
}: {
  requestId: number;
  role: 'borrower' | 'lender';
  offers?: Offer[];
  ownOffer?: Offer | null;
  onUpdated?: () => void;
  initialOfferId?: number | null;
}) {
  const { toast } = useToast();
  const [items, setItems] = useState<Negotiation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedOffer, setSelectedOffer] = useState<Offer | null>(null);
  const [amount, setAmount] = useState('');
  const [rate, setRate] = useState('');
  const [term, setTerm] = useState('');
  const [fee, setFee] = useState('');
  const [message, setMessage] = useState('');
  const [responseFor, setResponseFor] = useState<number | null>(null);
  const [responseText, setResponseText] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api<{ negotiations: Negotiation[] }>(`/api/requests/${requestId}/negotiations`);
      setItems(res.negotiations);
      setError('');
    } catch (err) {
      if (role === 'borrower') setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [requestId, role]);

  useEffect(() => { void load(); }, [load]);

  // A "Counter offer" click on the comparison table preselects that lender's offer here.
  useEffect(() => {
    if (!initialOfferId) return;
    const offer = offers.find((item) => item.id === initialOfferId);
    if (offer) startNegotiation(offer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOfferId]);

  function startNegotiation(offer: Offer) {
    setSelectedOffer(offer);
    setAmount(((offer.amountCents || 0) / 100).toFixed(0));
    setRate((offer.rateBps / 100).toFixed(2));
    setTerm(String(offer.termMonths));
    setFee((offer.feeBps / 100).toFixed(2));
    setMessage('');
  }

  async function submitNegotiation(event: FormEvent) {
    event.preventDefault();
    if (!selectedOffer) return;
    setBusy('request');
    try {
      const res = await api<{ negotiation: Negotiation }>(`/api/offers/${selectedOffer.id}/negotiation`, {
        method: 'POST',
        body: JSON.stringify({
          amountCents: Math.round(Number(amount) * 100),
          rateBps: Math.round(Number(rate) * 100),
          termMonths: Number(term),
          feeBps: Math.round(Number(fee) * 100),
          message: message.trim(),
        }),
      });
      setItems((current) => [res.negotiation, ...current]);
      setSelectedOffer(null);
      toast('Negotiation request sent to the lender.', 'success');
      onUpdated?.();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy('');
    }
  }

  async function respond(neg: Negotiation, action: 'accept' | 'decline') {
    setBusy(`${neg.id}:${action}`);
    try {
      const res = await api<{ ok: boolean; negotiation: Negotiation; offer: Offer }>(`/api/offers/${neg.offerId}/negotiation/${neg.id}/response`, {
        method: 'POST', body: JSON.stringify({ action, responseMessage: responseText.trim() }),
      });
      setItems((current) => current.map((item) => (item.id === neg.id ? res.negotiation : item)));
      setResponseFor(null);
      setResponseText('');
      toast(action === 'accept' ? 'Terms updated on your proposal.' : 'Requested terms declined.', 'success');
      onUpdated?.();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setBusy('');
    }
  }

  const currency = ownOffer?.currencyCode || offers[0]?.currencyCode || 'ZMW';
  const canRequest = role === 'borrower';
  const activeOffers = role === 'borrower' ? offers.filter((o) => o.status === 'active') : [];
  const hasOpenForOffer = (offerId: number) => items.some((item) => item.offerId === offerId && item.status === 'open');

  if (!loading && !error && items.length === 0 && activeOffers.length === 0 && role === 'borrower') return null;
  if (loading && !canRequest) return null;

  return (
    <section className="card p-5" aria-label="Structured negotiation">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><ArrowLeftRight size={13} /> Negotiation</p>
          <h3 className="mt-1 text-[16px] font-extrabold tracking-[-0.025em]">Ask for different terms</h3>
        </div>
        {role === 'lender' && (
          <button type="button" onClick={() => void load()} className="btn btn-ghost btn-sm" aria-label="Refresh negotiations"><RefreshCw size={13} /></button>
        )}
      </div>

      {loading && canRequest && <div className="mt-3 h-14 animate-pulse rounded-[6px] bg-ink/[0.05]" />}
      {error && <p className="mt-3 text-[12px] font-bold text-danger-fg">{error}</p>}

      {items.length > 0 && (
        <ul className="mt-3 space-y-2.5">
          {items.map((neg) => (
            <li key={neg.id} className="rounded-[6px] border border-ink/[0.08] bg-white p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="text-[12.5px] font-extrabold">{neg.lender.name}</p>
                  <p className="mt-0.5 text-[11.5px] font-semibold text-ink/55">
                    Proposed {money(neg.proposed.amountCents, { currency })} · {pct(neg.proposed.rateBps)} · {neg.proposed.termMonths} months · {pct(neg.proposed.feeBps)} fee
                  </p>
                </div>
                <span className={`rounded-[5px] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.08em] ${STATUS_STYLE[neg.status] || ''}`}>{neg.status}</span>
              </div>
              <p className="mt-2 flex items-start gap-1.5 text-[12px] font-medium leading-relaxed text-ink/65"><MessageSquare size={13} className="mt-0.5 shrink-0 text-ink/35" /> {neg.message}</p>
              {neg.responseMessage && <p className="mt-1.5 rounded-[6px] bg-cream px-2.5 py-2 text-[11.5px] font-medium text-ink/55">Lender reply: {neg.responseMessage}</p>}
              <p className="mt-1.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-ink/35">{timeAgo(neg.createdAt)}</p>

              {role === 'lender' && neg.status === 'open' && neg.currentOffer.status === 'active' && (
                responseFor === neg.id ? (
                  <div className="mt-3 space-y-2">
                    <label htmlFor={`neg-response-${neg.id}`} className="label">Reply <span className="normal-case tracking-normal text-ink/30">(optional)</span></label>
                    <input id={`neg-response-${neg.id}`} className="input py-2.5 text-[13px]" value={responseText} onChange={(event) => setResponseText(event.target.value)} placeholder="Add a note for the borrower" maxLength={500} />
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void respond(neg, 'accept')} disabled={busy !== ''} className="btn btn-primary btn-sm"><Check size={14} /> {busy === `${neg.id}:accept` ? 'Saving…' : 'Accept terms'}</button>
                      <button type="button" onClick={() => void respond(neg, 'decline')} disabled={busy !== ''} className="btn btn-outline btn-sm"><X size={14} /> Decline</button>
                      <button type="button" onClick={() => setResponseFor(null)} className="btn btn-ghost btn-sm">Cancel</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => { setResponseFor(neg.id); setResponseText(''); }} className="btn btn-primary btn-sm mt-2.5"><ArrowLeftRight size={13} /> Review requested terms</button>
                )
              )}
            </li>
          ))}
        </ul>
      )}

      {canRequest && activeOffers.length > 0 && (
        <div className="mt-4 space-y-2.5">
          {selectedOffer ? (
            <form onSubmit={(event) => void submitNegotiation(event)} className="rounded-[6px] border border-ink/[0.1] bg-white p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[12.5px] font-extrabold">Request new terms from {selectedOffer.lender.name}</p>
                <button type="button" onClick={() => setSelectedOffer(null)} className="text-ink/40 hover:text-ink" aria-label="Close negotiation form"><X size={16} /></button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3">
                <div><label htmlFor="neg-amount" className="label">Amount ({currency})</label><input id="neg-amount" type="number" min={1} step="1" className="input py-2.5 text-[13px]" value={amount} onChange={(event) => setAmount(event.target.value)} required /></div>
                <div><label htmlFor="neg-rate" className="label">Rate % per month</label><input id="neg-rate" type="number" min={0.01} step="0.01" className="input py-2.5 text-[13px]" value={rate} onChange={(event) => setRate(event.target.value)} required /></div>
                <div><label htmlFor="neg-term" className="label">Term (months)</label><input id="neg-term" type="number" min={1} max={60} className="input py-2.5 text-[13px]" value={term} onChange={(event) => setTerm(event.target.value)} required /></div>
                <div><label htmlFor="neg-fee" className="label">Fee %</label><input id="neg-fee" type="number" min={0} step="0.01" className="input py-2.5 text-[13px]" value={fee} onChange={(event) => setFee(event.target.value)} required /></div>
              </div>
              <div className="mt-3">
                <label htmlFor="neg-message" className="label">Message to lender</label>
                <textarea id="neg-message" className="input min-h-[74px] py-2.5 text-[13px]" value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Ask for a lower rate or a longer term. Be clear and polite." maxLength={500} required />
              </div>
              <p className="mt-2 text-[11px] font-medium text-ink/45">All lenders see the same public rules. A lender can accept or decline your request; accepted terms replace their live proposal.</p>
              <button type="submit" disabled={busy === 'request'} className="btn btn-primary btn-sm mt-3"><Send size={13} /> {busy === 'request' ? 'Sending…' : 'Send request'}</button>
            </form>
          ) : (
            activeOffers.map((offer) => (
              <div key={offer.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-ink/[0.08] bg-white/70 px-3.5 py-2.5">
                <p className="text-[12px] font-semibold text-ink/60">{offer.lender.name} · {pct(offer.rateBps)} · {offer.termMonths} months · {money(offer.monthlyPaymentCents, { currency })}/month</p>
                {hasOpenForOffer(offer.id) ? (
                  <span className="text-[11px] font-bold text-warn-fg">Waiting for lender reply</span>
                ) : (
                  <button type="button" onClick={() => startNegotiation(offer)} className="btn btn-outline btn-sm"><ArrowLeftRight size={13} /> Request better terms</button>
                )}
              </div>
            ))
          )}
        </div>
      )}
      {canRequest && activeOffers.length === 0 && items.length > 0 && (
        <p className="mt-3 text-[11.5px] font-medium text-ink/45">Negotiation is available while a proposal is live.</p>
      )}
    </section>
  );
}
