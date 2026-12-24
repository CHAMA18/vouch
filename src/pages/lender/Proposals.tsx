import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ArrowUpRight, Banknote, CircleAlert, ReceiptText, RefreshCw, Search, Send, TrendingUp, Trophy,
} from 'lucide-react';
import { Badge, PageLoader, SectionEmpty } from '../../components/ui';
import { Countdown } from '../../components/Countdown';
import { ProposalsExportButton } from '../../components/LenderTools';
import { api, errorMessage } from '../../lib/api';
import { compactMoney, dateShort, dateTime, money, pct, timeAgo } from '../../lib/format';
import type { ProposalItem } from '../../lib/types';

type Filter = 'all' | 'active' | 'accepted' | 'declined' | 'expired' | 'withdrawn';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Live' },
  { value: 'accepted', label: 'Won' },
  { value: 'declined', label: 'Not chosen' },
  { value: 'expired', label: 'Expired' },
  { value: 'withdrawn', label: 'Withdrawn' },
];

function statusFor(proposal: ProposalItem): { label: string; tone: 'lime' | 'green' | 'neutral' | 'sky'; note: string } {
  if (proposal.status === 'active') {
    return { label: 'Live', tone: 'lime', note: 'Waiting on the borrower’s decision' };
  }
  if (proposal.status === 'accepted') {
    return { label: 'Won · accepted', tone: 'green', note: `Funded ${dateShort(proposal.updatedAt || proposal.createdAt)}` };
  }
  if (proposal.status === 'declined') {
    return { label: 'Not chosen', tone: 'neutral', note: 'The borrower accepted another offer' };
  }
  if (proposal.status === 'expired') {
    return { label: 'Expired', tone: 'neutral', note: proposal.request?.status === 'expired' ? 'The request window closed' : 'Validity window ended' };
  }
  if (proposal.status === 'withdrawn') {
    return {
      label: proposal.request?.status === 'withdrawn' ? 'Request withdrawn' : 'Withdrawn',
      tone: 'neutral',
      note: proposal.request?.status === 'withdrawn' ? 'The borrower closed the request' : 'You took these terms off the table',
    };
  }
  return { label: proposal.status, tone: 'neutral', note: '' };
}

export default function LenderProposals() {
  const [proposals, setProposals] = useState<ProposalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    try {
      const result = await api<{ proposals: ProposalItem[] }>('/api/lender/proposals');
      setProposals(result.proposals);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 12000);
    return () => window.clearInterval(timer);
  }, [load]);

  const stats = useMemo(() => {
    const total = proposals.length;
    const accepted = proposals.filter((p) => p.status === 'accepted');
    return {
      total,
      active: proposals.filter((p) => p.status === 'active').length,
      accepted: accepted.length,
      declined: proposals.filter((p) => p.status === 'declined').length,
      expired: proposals.filter((p) => p.status === 'expired').length,
      withdrawn: proposals.filter((p) => p.status === 'withdrawn').length,
      fundedVolumeCents: accepted.reduce((sum, p) => sum + p.amountCents, 0),
      winRateBps: total ? Math.round((accepted.length / total) * 10000) : 0,
      totalInterestCents: accepted.reduce((sum, p) => sum + p.totalInterestCents, 0),
    };
  }, [proposals]);

  const visible = useMemo(() => {
    if (filter === 'all') return proposals;
    return proposals.filter((p) => p.status === filter);
  }, [proposals, filter]);

  function countFor(value: Filter): number {
    if (value === 'all') return stats.total;
    return stats[value];
  }

  if (loading) return <PageLoader label="Gathering your proposals" />;

  return (
    <div>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-ink/40">Your proposals</p>
          <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.05em] sm:text-[42px]">
            Every term you’ve <span className="display text-[1.1em] font-normal italic tracking-[-0.02em]">put on the table.</span>
          </h1>
          <p className="mt-3 max-w-2xl text-[14px] font-medium leading-relaxed text-ink/50">
            Track every live, won, and closed proposal in one place. Statuses update automatically as borrowers decide.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 self-start sm:self-auto">
          <ProposalsExportButton />
          <Link to="/lender/market" className="btn btn-primary">
            Find a fresh file <ArrowUpRight size={16} />
          </Link>
        </div>
      </div>

      {error && (
        <div className="mt-5 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg">
          <CircleAlert size={17} className="mt-0.5 shrink-0" /><span className="flex-1">{error}</span>
          <button type="button" onClick={() => void load()} className="underline underline-offset-2">Try again</button>
        </div>
      )}

      <div className="mt-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="grain relative overflow-hidden theme-night rounded-[10px] bg-ink p-5 text-cream shadow-lift sm:p-6">
          <div className="absolute -right-10 -top-12 h-36 w-36 rounded-full bg-lime/[0.14] blur-3xl" aria-hidden="true" />
          <div className="relative flex items-start justify-between">
            <p className="eyebrow text-cream/35">Live proposals</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-[6px] bg-lime text-ink"><Send size={16} /></span>
          </div>
          <p className="num relative mt-5 text-[40px] font-extrabold leading-none tracking-[-0.055em]">{stats.active}</p>
          <p className="relative mt-2.5 text-[11.5px] font-bold text-cream/45">{stats.total} submitted in total</p>
        </div>
        <div className="card p-5 sm:p-6">
          <div className="flex items-start justify-between">
            <p className="eyebrow text-ink/40">Deals won</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-[6px] bg-green-soft text-green-soft-fg"><Trophy size={16} /></span>
          </div>
          <p className="num mt-5 text-[40px] font-extrabold leading-none tracking-[-0.055em]">{stats.accepted}</p>
          <p className="mt-2.5 text-[11.5px] font-bold text-ink/40">accepted by borrowers</p>
        </div>
        <div className="card p-5 sm:p-6">
          <div className="flex items-start justify-between">
            <p className="eyebrow text-ink/40">Win rate</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-[6px] bg-sky text-ink"><TrendingUp size={16} /></span>
          </div>
          <p className="num mt-5 text-[40px] font-extrabold leading-none tracking-[-0.055em]">{stats.total ? pct(stats.winRateBps, 0) : '—'}</p>
          <p className="mt-2.5 text-[11.5px] font-bold text-ink/40">accepted ÷ all submitted proposals</p>
        </div>
        <div className="card p-5 sm:p-6">
          <div className="flex items-start justify-between">
            <p className="eyebrow text-ink/40">Funded volume</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-[6px] bg-lime text-ink"><Banknote size={16} /></span>
          </div>
          <p className="num mt-5 text-[40px] font-extrabold leading-none tracking-[-0.055em]">{compactMoney(stats.fundedVolumeCents)}</p>
          <p className="mt-2.5 text-[11.5px] font-bold text-ink/40">{money(stats.totalInterestCents)} in accepted interest</p>
        </div>
      </div>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {FILTERS.map((item) => {
            const active = filter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => setFilter(item.value)}
                className={`flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-[12px] font-extrabold transition ${
                  active ? 'bg-ink text-cream shadow-sm' : 'border border-ink/10 bg-white/60 text-ink/55 hover:border-ink/25 hover:text-ink'
                }`}
              >
                {item.label}
                <span className={`num rounded-full px-1.5 py-0.5 text-[9.5px] ${active ? 'bg-white/15 text-cream' : 'bg-ink/[0.06] text-ink/45'}`}>{countFor(item.value)}</span>
              </button>
            );
          })}
        </div>
        <p className="flex shrink-0 items-center gap-1.5 px-1 text-[10.5px] font-bold uppercase tracking-[0.09em] text-ink/30">
          <RefreshCw size={12} /> Auto-refresh · 12s
        </p>
      </div>

      {proposals.length === 0 ? (
        <div className="mt-4">
          <SectionEmpty
            icon={<ReceiptText size={22} />}
            title="No proposals on the table yet."
            body="Open the deal market, claim a first look, and put your sharpest terms in front of a borrower. Your proposals will show up here with live statuses."
            action={<Link to="/lender/market" className="btn btn-primary btn-sm">Browse the deal market <ArrowRight size={14} /></Link>}
          />
        </div>
      ) : visible.length === 0 ? (
        <div className="mt-4">
          <SectionEmpty
            icon={<Search size={21} />}
            title={`No ${FILTERS.find((item) => item.value === filter)?.label.toLowerCase()} proposals.`}
            body="Try another status filter to see the rest of your pipeline."
            action={<button type="button" onClick={() => setFilter('all')} className="btn btn-primary btn-sm">Show all proposals</button>}
          />
        </div>
      ) : (
        <div className="card mt-4 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-left">
              <thead>
                <tr className="border-b border-ink/[0.08] bg-white/55 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/40">
                  <th className="px-5 py-4 sm:px-6">Deal</th>
                  <th className="px-4 py-4">Your terms</th>
                  <th className="px-4 py-4">Status</th>
                  <th className="px-4 py-4">Timing</th>
                  <th className="px-5 py-4 text-right sm:px-6">Open</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/[0.06]">
                {visible.map((proposal) => {
                  const request = proposal.request;
                  const status = statusFor(proposal);
                  return (
                    <tr key={proposal.id} className={`align-top transition hover:bg-white ${proposal.status === 'accepted' ? 'bg-lime-soft/25' : 'bg-cream'}`}>
                      <td className="px-5 py-5 sm:px-6">
                        {request ? (
                          <>
                            <p className="text-[13.5px] font-extrabold leading-snug tracking-[-0.02em]">{request.title}</p>
                            <p className="mt-1.5 text-[11px] font-bold text-ink/40">{request.ref} · {request.applicantAlias}</p>
                            <p className="mt-1 text-[10.5px] font-semibold text-ink/35">{request.purposeCategory} · {money(request.amountCents)} asked</p>
                          </>
                        ) : (
                          <p className="text-[13px] font-extrabold">Request #{proposal.requestId}</p>
                        )}
                      </td>
                      <td className="px-4 py-5">
                        <p className="num text-[21px] font-extrabold leading-none tracking-[-0.045em]">{pct(proposal.aprBps)} <span className="text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-ink/35">APR</span></p>
                        <p className="mt-1.5 text-[10.5px] font-bold text-ink/40">{pct(proposal.rateBps)} rate · {pct(proposal.feeBps, 1)} fee</p>
                        <p className="num mt-2.5 text-[12.5px] font-extrabold">{money(proposal.monthlyPaymentCents)}<span className="font-bold text-ink/40">/mo</span></p>
                        <p className="num mt-0.5 text-[10.5px] font-semibold text-ink/40">{money(proposal.amountCents)} · {proposal.termMonths} months</p>
                      </td>
                      <td className="px-4 py-5">
                        <Badge tone={status.tone} dot={proposal.status === 'active'}>{status.label}</Badge>
                        <p className="mt-2 max-w-[190px] text-[11px] font-semibold leading-relaxed text-ink/40">{status.note}</p>
                      </td>
                      <td className="px-4 py-5">
                        {proposal.status === 'active' ? (
                          <>
                            <p className="flex items-center gap-1.5 text-[11.5px] font-extrabold text-ink/70">
                              Expires in <Countdown to={proposal.validUntil} mode="long" onEnd={() => void load()} />
                            </p>
                            <p className="mt-1.5 text-[10.5px] font-semibold text-ink/35">Submitted {timeAgo(proposal.createdAt)}</p>
                          </>
                        ) : proposal.status === 'accepted' ? (
                          <>
                            <p className="text-[11.5px] font-extrabold text-ink/70">Accepted {dateTime(proposal.updatedAt)}</p>
                            <p className="mt-1.5 text-[10.5px] font-semibold text-ink/35">Submitted {dateShort(proposal.createdAt)}</p>
                          </>
                        ) : proposal.status === 'expired' ? (
                          <>
                            <p className="text-[11.5px] font-extrabold text-ink/60">Ended {dateShort(proposal.validUntil)}</p>
                            <p className="mt-1.5 text-[10.5px] font-semibold text-ink/35">Submitted {dateShort(proposal.createdAt)}</p>
                          </>
                        ) : (
                          <>
                            <p className="text-[11.5px] font-extrabold text-ink/60">Closed {timeAgo(proposal.updatedAt)}</p>
                            <p className="mt-1.5 text-[10.5px] font-semibold text-ink/35">Submitted {dateShort(proposal.createdAt)}</p>
                          </>
                        )}
                      </td>
                      <td className="px-5 py-5 text-right sm:px-6">
                        {request ? (
                          <Link to={`/lender/requests/${request.id}`} className="btn btn-white btn-sm">
                            View <ArrowUpRight size={14} />
                          </Link>
                        ) : (
                          <span className="text-[11px] font-semibold text-ink/35">Unavailable</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-2 border-t border-ink/[0.07] bg-white/40 px-5 py-3.5 text-[10.5px] font-semibold text-ink/40 sm:flex-row sm:items-center sm:justify-between sm:px-6">
            <span>APR includes the origination fee. Monthly payment is calculated on the amount you fund.</span>
            <span className="shrink-0 font-extrabold uppercase tracking-[0.08em] text-ink/30">{visible.length} of {proposals.length} shown</span>
          </div>
        </div>
      )}

      <div className="mt-6 flex items-start gap-2.5 rounded-[10px] border border-ink/[0.07] bg-white/40 px-4 py-3.5 text-[11.5px] font-medium leading-relaxed text-ink/45">
        <Trophy size={15} className="mt-0.5 shrink-0 text-moss" />
        A live proposal stays open until the borrower accepts it, you withdraw it, or its validity window ends. The borrower can accept only one offer — the first one they accept wins.
      </div>
    </div>
  );
}
