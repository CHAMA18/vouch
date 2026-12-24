import { useMemo, useState } from 'react';
import { ArrowLeftRight, Calculator, Clock3, Sparkles } from 'lucide-react';
import { Countdown } from './Countdown';
import { money, pct } from '../lib/format';
import type { Offer } from '../lib/types';

// Side-by-side offer comparison for borrowers. Values come from the same offer rows
// used by the cards and table views, so no figure is recomputed differently.
export function OfferComparison({
  offers, currency, bestAprId, bestMonthlyId, bestTotalId, onCounter,
}: {
  offers: Offer[];
  currency: string;
  bestAprId: number | null;
  bestMonthlyId: number | null;
  bestTotalId: number | null;
  onCounter: (offerId: number) => void;
}) {
  if (offers.length < 2) return null;
  const lowest = (key: 'aprBps' | 'monthlyPaymentCents' | 'totalCostCents') => {
    const values = offers.map((offer) => offer[key]);
    return Math.min(...values);
  };
  const minApr = lowest('aprBps');
  const minMonthly = lowest('monthlyPaymentCents');
  const minTotal = lowest('totalCostCents');
  const rows: { label: string; value: (offer: Offer) => string; best?: (offer: Offer) => boolean }[] = [
    { label: 'Interest rate', value: (offer) => `${pct(offer.rateBps)} fixed`, best: (offer) => offer.rateBps === minApr || offer.rateBps === minApr },
    { label: 'APR incl. fees', value: (offer) => pct(offer.aprBps), best: (offer) => offer.aprBps === minApr },
    { label: 'Monthly payment', value: (offer) => money(offer.monthlyPaymentCents, { currency }), best: (offer) => offer.monthlyPaymentCents === minMonthly },
    { label: 'Total cost', value: (offer) => money(offer.totalCostCents, { currency }), best: (offer) => offer.totalCostCents === minTotal },
    { label: 'Total interest', value: (offer) => money(offer.totalInterestCents, { currency }) },
    { label: 'Origination fee', value: (offer) => pct(offer.feeBps) },
    { label: 'Term', value: (offer) => `${offer.termMonths} months` },
    { label: 'Amount', value: (offer) => money(offer.amountCents, { currency }) },
  ];

  return (
    <section className="card mt-4 overflow-hidden" aria-label="Compare live offers side by side">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/[0.07] px-5 py-4">
        <div>
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Sparkles size={13} /> Side-by-side comparison</p>
          <h3 className="mt-1 text-[17px] font-extrabold tracking-[-0.03em]">Compare every live offer line by line.</h3>
        </div>
        <p className="text-[11px] font-semibold text-ink/40">Green marks the lowest value in each row.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[620px] text-left">
          <caption className="sr-only">Live offer comparison</caption>
          <thead>
            <tr className="border-b border-ink/[0.07] bg-cream/70">
              <th scope="col" className="px-4 py-3 text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40">Term</th>
              {offers.map((offer) => (
                <th key={offer.id} scope="col" className="px-4 py-3">
                  <span className="flex items-center gap-2">
                    <span className="flex h-7 w-7 items-center justify-center rounded-[5px] text-[10px] font-extrabold" style={{ backgroundColor: offer.lender?.accent || '#163C2E', color: '#F4F2EA' }}>
                      {offer.lender?.initials || (offer.lender?.name || 'L').slice(0, 2).toUpperCase()}
                    </span>
                    <span className="text-[12px] font-extrabold text-ink">{offer.lender?.name || 'Lender'}</span>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.label} className="border-b border-ink/[0.05] last:border-b-0">
                <th scope="row" className="px-4 py-2.5 text-[11px] font-extrabold uppercase tracking-[0.05em] text-ink/45">{row.label}</th>
                {offers.map((offer) => {
                  const isBest = row.best?.(offer);
                  return (
                    <td key={offer.id} className={`num px-4 py-2.5 text-[12px] font-extrabold ${isBest ? 'text-moss' : 'text-ink/75'}`}>
                      {row.value(offer)}
                      {isBest && <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-online align-middle" aria-label="Lowest value" />}
                    </td>
                  );
                })}
              </tr>
            ))}
            <tr className="bg-cream/40">
              <th scope="row" className="px-4 py-3 text-[11px] font-extrabold uppercase tracking-[0.05em] text-ink/45">
                <span className="inline-flex items-center gap-1"><Clock3 size={12} /> Offer expires</span>
              </th>
              {offers.map((offer) => (
                <td key={offer.id} className="px-4 py-3 text-[11.5px] font-bold text-ink/65">
                  <Countdown to={offer.validUntil} mode="long" />
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row" className="px-4 py-3 text-[11px] font-extrabold uppercase tracking-[0.05em] text-ink/45">Counter this offer</th>
              {offers.map((offer) => (
                <td key={offer.id} className="px-4 py-3">
                  <button type="button" onClick={() => onCounter(offer.id)} className="btn btn-outline btn-sm">
                    <ArrowLeftRight size={12} /> Counter {offer.lender?.name || 'lender'}
                  </button>
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {bestAprId && bestMonthlyId && bestTotalId && bestAprId !== bestMonthlyId && (
        <p className="border-t border-ink/[0.06] px-5 py-3 text-[11px] font-medium text-ink/45">
          No single offer wins every row. The lowest APR is not always the lowest monthly payment. Choose the row that matters most to your budget.
        </p>
      )}
    </section>
  );
}

function simulatePayoff(amountCents: number, rateBps: number, paymentCents: number, extraCents: number) {
  const monthlyRate = rateBps / 10000 / 12;
  let balance = amountCents;
  let months = 0;
  let interest = 0;
  while (balance > 0 && months < 1200) {
    const monthInterest = Math.round(balance * monthlyRate);
    const principal = paymentCents + extraCents - monthInterest;
    if (principal <= 0) return null;
    interest += monthInterest;
    balance = Math.max(0, balance - principal);
    months += 1;
  }
  return { months, interest };
}

// Estimate how much interest an extra monthly amount saves. Vouch does not collect
// payments: this is a planning tool, and the lender confirms final settlement figures.
export function EarlyPayoffCalculator({ offers, currency }: { offers: Offer[]; currency: string }) {
  const [offerId, setOfferId] = useState<number>(offers[0]?.id || 0);
  const [extra, setExtra] = useState('');
  const offer = offers.find((item) => item.id === offerId) || offers[0];
  const extraCents = useMemo(() => {
    const value = Number(extra);
    if (!Number.isFinite(value) || value <= 0) return 0;
    return Math.round(value * 100);
  }, [extra]);

  const projection = useMemo(() => {
    if (!offer) return null;
    const base = simulatePayoff(offer.amountCents, offer.rateBps, offer.monthlyPaymentCents, 0);
    const boosted = extraCents > 0 ? simulatePayoff(offer.amountCents, offer.rateBps, offer.monthlyPaymentCents, extraCents) : base;
    if (!base || !boosted) return null;
    return {
      monthsSaved: Math.max(0, base.months - boosted.months),
      interestSaved: Math.max(0, base.interest - boosted.interest),
      newMonths: boosted.months,
      newMonthly: offer.monthlyPaymentCents + extraCents,
    };
  }, [offer, extraCents]);

  if (!offer) return null;
  return (
    <section className="card p-5" aria-label="Total cost calculator">
      <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Calculator size={13} /> Total cost calculator</p>
      <h3 className="mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">See what paying a little extra saves.</h3>
      <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/45">
        Vouch does not take payments. This estimate shows how an extra monthly amount toward your lender could reduce interest. Confirm final figures with your lender.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label">Offer</span>
          <select value={offer?.id || 0} onChange={(event) => setOfferId(Number(event.target.value))} className="input mt-1">
            {offers.map((item) => (
              <option key={item.id} value={item.id}>{item.lender?.name || 'Lender'} · {pct(item.aprBps)} APR</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Extra each month ({currency})</span>
          <input
            type="number" min={0} step={50} inputMode="decimal" value={extra}
            onChange={(event) => setExtra(event.target.value)}
            placeholder="e.g. 250"
            className="input mt-1"
          />
        </label>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-[8px] border border-ink/[0.07] bg-paper px-3 py-2.5">
          <dt className="text-[10px] font-extrabold uppercase tracking-[0.07em] text-ink/40">New monthly total</dt>
          <dd className="num mt-1 text-[15px] font-extrabold">{money(projection?.newMonthly || offer.monthlyPaymentCents, { currency })}</dd>
        </div>
        <div className="rounded-[8px] border border-ink/[0.07] bg-paper px-3 py-2.5">
          <dt className="text-[10px] font-extrabold uppercase tracking-[0.07em] text-ink/40">Paid off in</dt>
          <dd className="num mt-1 text-[15px] font-extrabold">{projection?.newMonths ?? offer.termMonths} months</dd>
        </div>
        <div className="rounded-[8px] border border-ink/[0.07] bg-lime-soft px-3 py-2.5">
          <dt className="text-[10px] font-extrabold uppercase tracking-[0.07em] text-ink/45">Months saved</dt>
          <dd className="num mt-1 text-[15px] font-extrabold text-moss">{projection?.monthsSaved ?? 0}</dd>
        </div>
        <div className="rounded-[8px] border border-ink/[0.07] bg-lime-soft px-3 py-2.5">
          <dt className="text-[10px] font-extrabold uppercase tracking-[0.07em] text-ink/45">Interest saved</dt>
          <dd className="num mt-1 text-[15px] font-extrabold text-moss">{money(projection?.interestSaved ?? 0, { currency })}</dd>
        </div>
      </dl>
      <p className="mt-3 text-[10.5px] font-semibold text-ink/35">Estimate only. Your lender applies its own early repayment terms.</p>
    </section>
  );
}
