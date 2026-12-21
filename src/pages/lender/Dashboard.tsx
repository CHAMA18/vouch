import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ArrowUpRight, BadgeCheck, Banknote, CircleAlert, CircleDollarSign, Clock3, Gavel, ReceiptText,
  Timer, TrendingUp, Trophy,
} from 'lucide-react';
import { Badge, InitialsAvatar, PageLoader, SectionEmpty } from '../../components/ui';
import { MarketCard } from '../../components/MarketCard';
import { Countdown } from '../../components/Countdown';
import { useAuth } from '../../context/AuthContext';
import { api, errorMessage } from '../../lib/api';
import { compactMoney, greeting, money, pct, timeAgo } from '../../lib/format';
import type { LenderDashboardData } from '../../lib/types';

export default function LenderDashboard() {
  const { me } = useAuth();
  const [data, setData] = useState<LenderDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await api<LenderDashboardData>('/api/lender/dashboard');
      setData(result);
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

  if (loading && !data) return <PageLoader label="Opening your desk" />;

  if (error && !data) {
    return (
      <div className="card flex flex-col items-center px-6 py-14 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-coral-soft text-coral-soft-fg"><CircleAlert size={22} /></span>
        <h2 className="mt-4 text-[20px] font-extrabold tracking-[-0.03em]">We couldn’t load your desk</h2>
        <p className="mt-2 max-w-md text-[13px] font-medium text-ink/50">{error}</p>
        <button type="button" onClick={() => { setLoading(true); void load(); }} className="btn btn-primary mt-5">Try again</button>
      </div>
    );
  }

  if (!data) return null;
  const { institution, stats, freshRequests, proposals, firstLookHeld } = data;
  const firstName = me?.user.name.split(' ')[0] || 'there';

  return (
    <div>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow flex flex-wrap items-center gap-2 text-ink/40">
            {institution.name} <span className="h-1 w-1 rounded-full bg-ink/25" /> {institution.type}
            <span className="inline-flex items-center gap-1 text-moss"><BadgeCheck size={13} /> Registered</span>
          </p>
          <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.05em] sm:text-[42px]">
            {greeting()}, {firstName}. <span className="display text-[1.1em] font-normal italic tracking-[-0.02em]">Fresh files await.</span>
          </h1>
          <p className="mt-3 max-w-xl text-[14px] font-medium leading-relaxed text-ink/50">
            {stats.claimable > 0
              ? `${stats.claimable} fresh ${stats.claimable === 1 ? 'request is' : 'requests are'} waiting for a first look. Claim one, read the file, and make the opening move.`
              : 'The market is quiet for a moment. Fresh borrower requests will land here the second they go live.'}
          </p>
        </div>
        <Link to="/lender/market" className="btn btn-primary shrink-0 self-start sm:self-auto">
          Open deal market <ArrowUpRight size={17} />
        </Link>
      </div>

      {/* Stats */}
      <div className="mt-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <div className="grain relative overflow-hidden theme-night rounded-[26px] bg-ink p-5 text-cream shadow-lift sm:p-6">
          <div className="absolute -right-10 -top-12 h-36 w-36 rounded-full bg-lime/[0.14] blur-3xl" aria-hidden="true" />
          <div className="relative flex items-start justify-between">
            <p className="eyebrow text-cream/35">Live deal market</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-lime text-ink"><Gavel size={16} /></span>
          </div>
          <p className="num relative mt-5 text-[40px] font-extrabold leading-none tracking-[-0.055em]">{stats.liveRequests}</p>
          <p className="relative mt-2.5 text-[11.5px] font-bold text-cream/45">
            {stats.claimable > 0 ? <><span className="text-lime">{stats.claimable} waiting</span> for a first look</> : 'No unclaimed first looks right now'}
          </p>
        </div>

        <div className="card p-5 sm:p-6">
          <div className="flex items-start justify-between">
            <p className="eyebrow text-ink/40">Your live proposals</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky text-ink"><ReceiptText size={16} /></span>
          </div>
          <p className="num mt-5 text-[40px] font-extrabold leading-none tracking-[-0.055em]">{stats.liveProposals}</p>
          <p className="mt-2.5 text-[11.5px] font-bold text-ink/40">{stats.totalProposals} submitted in total</p>
        </div>

        <div className="card p-5 sm:p-6">
          <div className="flex items-start justify-between">
            <p className="eyebrow text-ink/40">Funded volume</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-lime text-ink"><CircleDollarSign size={16} /></span>
          </div>
          <p className="num mt-5 text-[40px] font-extrabold leading-none tracking-[-0.055em]">{compactMoney(stats.fundedVolumeCents)}</p>
          <p className="mt-2.5 text-[11.5px] font-bold text-ink/40">{stats.acceptedProposals} {stats.acceptedProposals === 1 ? 'deal' : 'deals'} won on Vouch</p>
        </div>

        <div className="card p-5 sm:p-6">
          <div className="flex items-start justify-between">
            <p className="eyebrow text-ink/40">Win rate</p>
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-peach text-ink"><Trophy size={16} /></span>
          </div>
          <p className="num mt-5 text-[40px] font-extrabold leading-none tracking-[-0.055em]">{stats.totalProposals ? pct(stats.winRateBps, 0) : '—'}</p>
          <p className="mt-2.5 text-[11.5px] font-bold text-ink/40">accepted ÷ all submitted proposals</p>
        </div>
      </div>

      {/* Active first looks */}
      {firstLookHeld.length > 0 && (
        <div className="mt-4 space-y-3">
          {firstLookHeld.map((item) => (
            <div key={item.id} className="flex flex-col gap-4 rounded-[26px] bg-lime p-5 text-ink shadow-soft sm:flex-row sm:items-center sm:justify-between sm:p-6">
              <div className="flex items-start gap-4">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-night text-lime"><Timer size={21} strokeWidth={2.2} /></span>
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink/50">Your first look is live · {item.applicant.alias}</p>
                  <p className="mt-1.5 text-[18px] font-extrabold leading-tight tracking-[-0.03em]">{item.title} · {money(item.amountCents)}</p>
                  <p className="mt-1 text-[12px] font-semibold text-ink/55">Documents are unlocked for your team only. Submit the opening proposal before the clock runs out.</p>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-3">
                <div className="theme-night rounded-[16px] bg-ink px-4 py-2.5 text-center text-cream">
                  <Countdown to={item.firstLook.expiresAt} mode="clock" onEnd={() => void load()} className="text-[22px] font-extrabold tracking-[-0.035em] text-lime" />
                  <p className="mt-0.5 text-[8.5px] font-extrabold uppercase tracking-[0.11em] text-cream/40">left</p>
                </div>
                <Link to={`/lender/requests/${item.id}`} className="btn btn-primary">
                  Resume <ArrowRight size={15} />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-12">
        {/* Fresh requests */}
        <section className="lg:col-span-7">
          <div className="mb-4 flex items-end justify-between gap-4">
            <div>
              <p className="eyebrow text-ink/40">Fresh in the market</p>
              <h2 className="mt-1.5 text-[25px] font-extrabold tracking-[-0.04em]">New files, first come first served.</h2>
            </div>
            <Link to="/lender/market" className="hidden shrink-0 items-center gap-1 text-[12px] font-extrabold text-ink transition hover:gap-2 sm:flex">
              View all <ArrowUpRight size={14} />
            </Link>
          </div>

          {freshRequests.length === 0 ? (
            <SectionEmpty
              icon={<Gavel size={22} />}
              title="No live requests right now."
              body="When a borrower publishes a request, it lands here instantly. The first lender to claim gets a 15-minute head start."
            />
          ) : (
            <div className="grid gap-4">
              {freshRequests.slice(0, 2).map((item) => (
                <MarketCard key={item.id} item={item} onChanged={() => void load()} />
              ))}
            </div>
          )}

          <div className="mt-4 flex items-center justify-between gap-3 rounded-[20px] border border-ink/[0.07] bg-white/40 px-4 py-3.5 text-[11.5px] font-semibold text-ink/45">
            <span className="flex items-center gap-2"><Clock3 size={14} /> Market refreshes automatically every 12 seconds.</span>
            <Link to="/lender/market" className="font-extrabold text-ink sm:hidden">View all →</Link>
          </div>
        </section>

        {/* Right column */}
        <aside className="space-y-4 lg:col-span-5">
          <section className="card overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 pb-3.5 pt-5 sm:px-6 sm:pt-6">
              <div>
                <p className="eyebrow text-ink/40">On the table</p>
                <h2 className="mt-1.5 text-[21px] font-extrabold tracking-[-0.035em]">Your live proposals.</h2>
              </div>
              <Link to="/lender/proposals" className="flex items-center gap-1 text-[11.5px] font-extrabold text-ink/55 transition hover:gap-1.5 hover:text-ink">
                All <ArrowUpRight size={13} />
              </Link>
            </div>

            {proposals.length === 0 ? (
              <div className="mx-5 mb-5 rounded-[20px] border border-dashed border-ink/15 bg-white/40 px-5 py-7 text-center sm:mx-6 sm:mb-6">
                <span className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-ink/[0.05] text-ink/40"><Banknote size={18} /></span>
                <p className="mt-3 text-[13px] font-extrabold">No live proposals yet</p>
                <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/45">Open a fresh file, claim the first look, and put your sharpest terms on the table.</p>
                <Link to="/lender/market" className="btn btn-primary btn-sm mt-4">Browse the market <ArrowRight size={14} /></Link>
              </div>
            ) : (
              <div className="border-t border-ink/[0.07]">
                {proposals.map((proposal) => {
                  const request = proposal.request;
                  if (!request) return null;
                  return (
                    <Link key={proposal.id} to={`/lender/requests/${request.id}`} className="group flex items-center gap-3 border-b border-ink/[0.06] px-5 py-4 transition last:border-b-0 hover:bg-white sm:px-6">
                      <InitialsAvatar name={proposal.lender.name} accent={proposal.lender.accent} size="sm" rounded="2xl" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-extrabold tracking-[-0.015em]">{request.title}</p>
                        <p className="mt-0.5 truncate text-[10.5px] font-semibold text-ink/40">{request.applicantAlias} · {request.ref} · {timeAgo(proposal.updatedAt || proposal.createdAt)}</p>
                      </div>
                      <div className="hidden text-right sm:block">
                        <p className="num text-[13px] font-extrabold tracking-[-0.02em]">{pct(proposal.aprBps)}</p>
                        <p className="num mt-0.5 text-[10px] font-bold text-ink/35">{money(proposal.monthlyPaymentCents)}/mo · APR</p>
                      </div>
                      <Badge tone="lime">Live</Badge>
                    </Link>
                  );
                })}
              </div>
            )}
          </section>

          <section className="card p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <div>
                <p className="eyebrow text-ink/40">Lender playbook</p>
                <h2 className="mt-1.5 text-[21px] font-extrabold tracking-[-0.035em]">How to win the room.</h2>
              </div>
              <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-night text-lime"><TrendingUp size={18} /></span>
            </div>
            <div className="mt-5 space-y-4">
              {[
                { n: '01', title: 'Claim fast, read carefully', copy: 'The first look is first come, first served. Claim it, then price the real file — not a summary.' },
                { n: '02', title: 'Fund the full ask when you can', copy: 'Borrowers see whether you fund 100% of the request. Partial offers are flagged clearly.' },
                { n: '03', title: 'Lead with your sharpest real terms', copy: 'Borrowers compare APR, monthly payment, and total cost side by side. No teaser rates.' },
              ].map((tip) => (
                <div key={tip.n} className="flex gap-3.5">
                  <span className="font-mono text-[10px] font-medium text-ink/30">{tip.n}</span>
                  <div>
                    <p className="text-[12.5px] font-extrabold tracking-[-0.01em]">{tip.title}</p>
                    <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/45">{tip.copy}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
