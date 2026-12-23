import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowRight, ArrowUpRight, BadgeCheck, Banknote, CircleAlert, Clock3, FileText, Gavel, Info, Landmark,
  Plus, ShieldCheck, Timer, TrendingUp, Trophy, Users, X,
} from 'lucide-react';
import { PageLoader, Badge, InitialsAvatar } from '../../components/ui';
import { Countdown } from '../../components/Countdown';
import { useAuth } from '../../context/AuthContext';
import { api, errorMessage } from '../../lib/api';
import { dateShort, greeting, money, pct, timeAgo } from '../../lib/format';
import type { BorrowerDashboardData, RequestCard } from '../../lib/types';

const VOUCH_RULES = [
  { icon: Timer, title: '15-minute first look', copy: 'The first lender to claim gets a head start to read your file and bid first.' },
  { icon: Gavel, title: 'Then everyone bids', copy: 'When the window ends, every registered lender can submit or update a proposal.' },
  { icon: Trophy, title: 'First accepted wins', copy: 'Accept one live offer and the request closes. Every other offer is declined.' },
];

function requestStage(request: RequestCard): { label: string; tone: 'lime' | 'coral' | 'sky' } {
  if (request.firstLook.state === 'unclaimed') return { label: 'Awaiting first look', tone: 'sky' };
  if (request.firstLook.state === 'active') return { label: 'First look live', tone: 'coral' };
  return { label: 'Open bidding', tone: 'lime' };
}

export default function BorrowerOverview() {
  const { me } = useAuth();
  const [data, setData] = useState<BorrowerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [rulesOpen, setRulesOpen] = useState(false);
  const rulesRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!rulesOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setRulesOpen(false);
    };
    const onPointer = (event: MouseEvent | TouchEvent) => {
      if (rulesRef.current && !rulesRef.current.contains(event.target as Node)) setRulesOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
    };
  }, [rulesOpen]);

  const load = useCallback(async () => {
    try {
      const result = await api<BorrowerDashboardData>('/api/borrower/dashboard');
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
    const timer = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  if (loading && !data) return <PageLoader label="Opening your workspace" />;

  if (error && !data) {
    return (
      <div className="card flex flex-col items-center px-6 py-14 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-coral-soft text-coral-soft-fg"><CircleAlert size={22} /></span>
        <h2 className="mt-4 text-[20px] font-extrabold tracking-[-0.03em]">We couldn’t load your workspace</h2>
        <p className="mt-2 max-w-md text-[13px] font-medium text-ink/50">{error}</p>
        <button type="button" onClick={() => { setLoading(true); void load(); }} className="btn btn-primary mt-5">Try again</button>
      </div>
    );
  }

  if (!data) return null;

  const { profile, documents, requests, recentOffers, totalOffers } = data;
  const activeRequests = requests.filter((r) => r.status === 'open');
  const primary = activeRequests[0] || null;
  const pastRequests = requests.filter((r) => r.status !== 'open');
  const liveOffersCount = activeRequests.reduce((sum, r) => sum + r.offersCount, 0);
  const bestAcross = activeRequests
    .flatMap((r) => (r.bestOffer ? [{ ...r.bestOffer, requestId: r.id, ref: r.ref }] : []))
    .sort((a, b) => a.aprBps - b.aprBps)[0];
  const firstName = me?.user.name.split(' ')[0] || 'there';

  const primaryStage = primary ? requestStage(primary) : null;
  const steps = primary ? [
    { label: 'Published', state: 'done' as const },
    { label: 'First look', state: primary.firstLook.state === 'expired' ? 'done' as const : 'active' as const },
    { label: 'Open bidding', state: primary.firstLook.state === 'expired' ? 'active' as const : 'todo' as const },
    { label: 'Decision', state: primary.firstLook.state === 'expired' && primary.offersCount > 0 ? 'active' as const : 'todo' as const },
  ] : [];

  return (
    <div>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-ink/40">{greeting()}, {firstName}</p>
          <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.05em] sm:text-[42px]">
            Your money, <span className="display text-[1.12em] font-normal italic tracking-[-0.02em]">in motion.</span>
          </h1>
          <p className="mt-3 max-w-xl text-[14px] font-medium leading-relaxed text-ink/50">
            {liveOffersCount > 0
              ? `You have ${liveOffersCount} live ${liveOffersCount === 1 ? 'proposal' : 'proposals'} on the table. Compare the real cost, then accept when it feels right.`
              : activeRequests.length > 0
                ? 'Your request is live. Lenders are reviewing the file — new proposals will land here.'
                : 'Build one proof file, publish a request, and let registered lenders compete for your business.'}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Link to="/app/documents" className="btn btn-white">
            <FileText size={16} /> Vault
          </Link>
          <Link to="/app/requests/new" className="btn btn-primary">
            <Plus size={17} strokeWidth={2.5} /> New request
          </Link>
        </div>
      </div>

      {/* Top bento */}
      <div className="mt-7 grid gap-4 lg:grid-cols-12">
        <section className="grain relative overflow-hidden theme-night rounded-[10px] bg-ink p-6 text-cream shadow-lift sm:p-8 lg:col-span-12">
          <div className="bg-grid-dark absolute inset-0 opacity-40" aria-hidden="true" />
          <div className="absolute -right-20 -top-24 h-64 w-64 rounded-full bg-lime/[0.14] blur-[90px]" aria-hidden="true" />
          <div className="relative">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow text-cream/35">Income snapshot</p>
                <p className="mt-1.5 flex items-center gap-1.5 text-[11px] font-bold text-cream/45">
                  <BadgeCheck size={13} className="text-lime" /> Profile complete · included with every request
                </p>
              </div>
              <Link to="/app/profile" className="rounded-full border border-white/15 px-3 py-1.5 text-[11px] font-extrabold text-cream/65 transition hover:border-white/30 hover:text-cream">
                Edit profile
              </Link>
            </div>

            <div className="mt-7 flex flex-wrap items-end justify-between gap-5">
              <div>
                <p className="num text-[46px] font-extrabold leading-none tracking-[-0.06em] text-cream sm:text-[56px]">{money(profile.monthlyIncomeCents)}</p>
                <p className="mt-2 text-[12px] font-bold text-cream/40">per month after tax</p>
              </div>
              <div className="rounded-[6px] border border-white/[0.08] bg-white/[0.045] px-4 py-3">
                <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Monthly headroom</p>
                <p className="num mt-1 text-[22px] font-extrabold tracking-[-0.035em] text-lime">{money(profile.monthlyHeadroomCents)}</p>
                <p className="mt-0.5 text-[10px] font-semibold text-cream/35">guide: 40% of income minus debts</p>
              </div>
            </div>

            <div className="mt-7 grid grid-cols-3 gap-3 border-t border-white/10 pt-5">
              <div>
                <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Commitments</p>
                <p className="num mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">{money(profile.monthlyDebtsCents)}<span className="text-[10px] font-bold text-cream/35">/mo</span></p>
              </div>
              <div>
                <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">DTI ratio</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <p className="num text-[17px] font-extrabold tracking-[-0.03em]">{pct(profile.dtiBps, 1)}</p>
                  <div className="h-1.5 w-12 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full bg-lime" style={{ width: `${Math.min(100, (profile.dtiBps / 100) * 2)}%` }} />
                  </div>
                </div>
              </div>
              <div>
                <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Credit band</p>
                <p className="num mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">{profile.creditBand}</p>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-cream/40">
              <span className="flex items-center gap-2"><Landmark size={13} /> {profile.occupation} · {profile.employer}</span>
              <span className="flex items-center gap-1.5"><span className="pulse-dot h-1.5 w-1.5 rounded-full bg-lime" /> Live snapshot</span>
            </div>
          </div>
        </section>
      </div>

      {/* Live request */}
      <div className="mt-8 flex items-end justify-between gap-4">
        <div>
          <p className="eyebrow text-ink/40">In the market</p>
          <h2 className="mt-1.5 text-[24px] font-extrabold tracking-[-0.04em] sm:text-[28px]">Your live request.</h2>
        </div>
        {activeRequests.length > 1 && <span className="text-[12px] font-bold text-ink/45">{activeRequests.length} open requests</span>}
      </div>

      {primary ? (
        <div className="card mt-4 overflow-hidden">
          <div className="grid lg:grid-cols-[1.18fr_0.82fr]">
            <div className="p-6 sm:p-8">
              <div className="flex flex-wrap items-center gap-2">
                {primaryStage && <Badge tone={primaryStage.tone} dot>{primaryStage.label}</Badge>}
                <Badge tone="outline">{primary.purposeCategory}</Badge>
                <span className="font-mono text-[10.5px] tracking-[0.08em] text-ink/35">{primary.ref}</span>
              </div>

              <h3 className="display mt-5 text-[clamp(2.1rem,3.6vw,3.2rem)] leading-[0.98]">{primary.title}.</h3>

              <div className="mt-5 flex flex-wrap items-end gap-x-5 gap-y-2">
                <p className="num text-[32px] font-extrabold leading-none tracking-[-0.05em]">{money(primary.amountCents)}</p>
                <p className="pb-0.5 text-[12.5px] font-bold text-ink/45">{primary.termMonths} months · requested</p>
              </div>

              {primary.note && <p className="mt-4 max-w-xl text-[13.5px] font-medium leading-[1.7] text-ink/50">{primary.note}</p>}

              <div className="mt-6 grid grid-cols-4 gap-2.5">
                {steps.map((step) => (
                  <div key={step.label}>
                    <div className={`h-1.5 rounded-full ${step.state === 'done' ? 'bg-ink' : step.state === 'active' ? 'bg-coral' : 'bg-ink/10'}`} />
                    <p className={`mt-2 text-[9.5px] font-extrabold uppercase tracking-[0.08em] ${step.state === 'todo' ? 'text-ink/30' : step.state === 'active' ? 'text-ink' : 'text-ink/55'}`}>{step.label}</p>
                  </div>
                ))}
              </div>

              <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-ink/[0.07] pt-4 text-[11.5px] font-bold text-ink/45">
                <span className="flex items-center gap-1.5"><Clock3 size={14} /> Closes in <Countdown to={primary.expiresAt} mode="long" className="text-ink" /></span>
                <span>Published {timeAgo(primary.publishedAt)}</span>
                <span className="flex items-center gap-1.5"><FileText size={14} /> {documents.length} proof docs attached</span>
              </div>
            </div>

            <div className="theme-night relative flex flex-col justify-between overflow-hidden bg-ink p-6 text-cream sm:p-8">
              <div className="bg-grid-dark absolute inset-0 opacity-35" aria-hidden="true" />
              <div className="absolute -right-14 top-[-40px] h-48 w-48 rounded-full bg-lime/[0.13] blur-3xl" aria-hidden="true" />
              <div className="relative">
                <div className="flex items-center justify-between">
                  <p className="eyebrow text-lime">Offer pulse</p>
                  <span className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-cream/35"><span className="pulse-dot h-1.5 w-1.5 rounded-full bg-lime" /> Live</span>
                </div>

                {primary.offersCount > 0 ? (
                  <>
                    <div className="mt-5 flex items-end gap-3">
                      <p className="num text-[58px] font-extrabold leading-[0.85] tracking-[-0.06em] text-cream">{primary.offersCount}</p>
                      <div className="pb-1">
                        <p className="text-[14px] font-extrabold tracking-[-0.02em]">live {primary.offersCount === 1 ? 'proposal' : 'proposals'}</p>
                        <p className="mt-0.5 text-[11px] font-semibold text-cream/40">from registered lenders</p>
                      </div>
                    </div>

                    {primary.bestOffer && (
                      <div className="mt-5 rounded-[10px] border border-white/[0.09] bg-white/[0.055] p-4">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Best APR so far</p>
                          <TrendingUp size={14} className="text-lime" />
                        </div>
                        <div className="mt-3 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-[13px] font-extrabold tracking-[-0.015em]">{primary.bestOffer.lenderName}</p>
                            <p className="mt-1 text-[11px] font-semibold text-cream/40">{money(primary.bestOffer.amountCents)} over {primary.bestOffer.termMonths} months</p>
                          </div>
                          <div className="text-right">
                            <p className="num text-[25px] font-extrabold leading-none tracking-[-0.045em] text-lime">{pct(primary.bestOffer.aprBps)}</p>
                            <p className="mt-1 text-[10px] font-bold uppercase tracking-[0.08em] text-cream/35">{money(primary.bestOffer.monthlyPaymentCents)}/mo · APR</p>
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="mt-5">
                    <div className="flex h-16 w-16 items-center justify-center rounded-full border border-lime/25 bg-lime/10">
                      <span className="pulse-dot flex h-7 w-7 items-center justify-center rounded-full bg-lime/25"><span className="h-2.5 w-2.5 rounded-full bg-lime" /></span>
                    </div>
                    <p className="mt-5 text-[20px] font-extrabold leading-tight tracking-[-0.035em]">The table is open.</p>
                    <p className="mt-2 max-w-xs text-[12.5px] font-medium leading-relaxed text-cream/45">
                      Lenders are reviewing your file. Your first proposal will land here the moment it is submitted.
                    </p>
                  </div>
                )}
              </div>

              <Link to={`/app/requests/${primary.id}`} className="btn btn-lime relative mt-7 w-full">
                {primary.offersCount > 0 ? 'Compare offers' : 'View request'} <ArrowRight size={16} />
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="card mt-4 flex flex-col items-center px-6 py-12 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-[6px] bg-night text-lime"><Banknote size={24} /></div>
          <h3 className="mt-4 text-[22px] font-extrabold tracking-[-0.035em]">No live request yet.</h3>
          <p className="mt-2 max-w-md text-[13.5px] font-medium leading-relaxed text-ink/50">
            Turn your proof into a live request. Registered lenders will see the same snapshot and compete for your business.
          </p>
          <Link to="/app/requests/new" className="btn btn-primary mt-5"><Plus size={16} /> Open your first request</Link>
        </div>
      )}

      {/* Live proposals */}
      <section className="card mt-6">
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 pb-4 pt-6 sm:px-7">
          <div className="min-w-0">
            <p className="eyebrow text-ink/40">Live proposals</p>
            <div ref={rulesRef} className="relative mt-1.5 flex items-center gap-2">
              <h2 className="text-[21px] font-extrabold tracking-[-0.035em]">Offers landing now.</h2>
              <button
                type="button"
                onClick={() => setRulesOpen((open) => !open)}
                aria-label="Show the Vouch rules"
                aria-expanded={rulesOpen}
                aria-controls="vouch-rules-hint"
                title="The Vouch rules"
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition ${
                  rulesOpen ? 'border-ink/30 bg-white text-ink shadow-sm' : 'border-ink/10 bg-white text-ink/45 hover:border-ink/25 hover:text-ink'
                }`}
              >
                <Info size={14} />
              </button>

              <AnimatePresence>
                {rulesOpen && (
                  <motion.div
                    id="vouch-rules-hint"
                    role="note"
                    aria-label="The Vouch rules"
                    initial={{ opacity: 0, y: -6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                    className="absolute left-0 top-full z-30 mt-2.5 w-[min(320px,calc(100vw-3.5rem))] origin-top-left rounded-[10px] border border-ink/[0.08] bg-cream p-4 text-left shadow-lift sm:p-5"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <p className="eyebrow text-ink/40">The Vouch rules</p>
                        <p className="mt-1.5 text-[18px] font-extrabold leading-tight tracking-[-0.035em]">Simple. Public. Fair.</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setRulesOpen(false)}
                        aria-label="Close the Vouch rules"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink/10 bg-white text-ink/50 transition hover:border-ink/25 hover:text-ink"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <div className="mt-4 space-y-3.5">
                      {VOUCH_RULES.map((rule) => {
                        const Icon = rule.icon;
                        return (
                          <div key={rule.title} className="flex gap-3">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><Icon size={15} strokeWidth={2.2} /></span>
                            <div>
                              <p className="text-[12.5px] font-extrabold tracking-[-0.015em]">{rule.title}</p>
                              <p className="mt-0.5 text-[11px] font-medium leading-relaxed text-ink/45">{rule.copy}</p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
          <span className="flex shrink-0 items-center gap-2 rounded-full border border-ink/10 bg-white px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/45">
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-online" /> {totalOffers} total
          </span>
        </div>

        {recentOffers.length === 0 ? (
          <div className="mx-6 mb-6 flex flex-col items-center rounded-[10px] border border-dashed border-ink/15 bg-white/40 px-6 py-9 text-center sm:mx-7">
            <div className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-ink/[0.05] text-ink/40"><Landmark size={19} /></div>
            <p className="mt-3 text-[14px] font-extrabold">No live proposals right now</p>
            <p className="mt-1 max-w-sm text-[12.5px] font-medium text-ink/45">When a lender submits an offer, you will see the rate, APR, and monthly payment here instantly.</p>
          </div>
        ) : (
          <div className="border-t border-ink/[0.07]">
            {recentOffers.map((offer) => (
              <Link key={offer.id} to={`/app/requests/${offer.request.id}`} className="group flex items-center gap-3.5 border-b border-ink/[0.06] px-6 py-4 transition last:rounded-b-[10px] last:border-b-0 hover:bg-white sm:px-7">
                <InitialsAvatar name={offer.lender.name} accent={offer.lender.accent} rounded="2xl" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-[13.5px] font-extrabold tracking-[-0.015em]">{offer.lender.name}</p>
                    <BadgeCheck size={14} className="shrink-0 text-moss" />
                  </div>
                  <p className="mt-0.5 truncate text-[11.5px] font-semibold text-ink/40">
                    {offer.lender.type} · {timeAgo(offer.createdAt)} · {offer.request.ref}
                  </p>
                </div>
                <div className="hidden text-right sm:block">
                  <p className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/35">Monthly</p>
                  <p className="num mt-0.5 text-[13px] font-extrabold">{money(offer.monthlyPaymentCents)}</p>
                </div>
                <div className="w-[86px] text-right">
                  <p className="num text-[19px] font-extrabold leading-none tracking-[-0.04em]">{pct(offer.aprBps)}</p>
                  <p className="mt-1 text-[9.5px] font-bold uppercase tracking-[0.08em] text-ink/35">APR · {offer.termMonths} mo</p>
                </div>
                <ArrowUpRight size={16} className="shrink-0 text-ink/25 transition group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-ink" />
              </Link>
            ))}
          </div>
        )}
      </section>

      {pastRequests.length > 0 && (
        <section className="card mt-4 p-6 sm:p-7">
          <div className="flex items-center justify-between gap-3">
            <p className="eyebrow text-ink/35">Closed requests</p>
            <Link to="/app/requests" className="text-[11px] font-extrabold text-ink/50 underline decoration-ink/15 underline-offset-4 transition hover:text-ink">
              View all requests
            </Link>
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-3">
            {pastRequests.slice(0, 3).map((request) => (
              <Link key={request.id} to={`/app/requests/${request.id}`} className="flex items-center justify-between gap-3 rounded-[6px] border border-ink/[0.07] bg-white/60 px-3.5 py-3 transition hover:border-ink/15 hover:bg-white">
                <div className="min-w-0">
                  <p className="truncate text-[12px] font-extrabold">{request.title}</p>
                  <p className="mt-0.5 text-[10.5px] font-semibold text-ink/40">{request.ref} · {dateShort(request.createdAt)}</p>
                </div>
                <Badge tone={request.status === 'funded' ? 'green' : 'neutral'}>{request.status}</Badge>
              </Link>
            ))}
          </div>
        </section>
      )}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-ink/[0.07] bg-white/40 px-5 py-4 text-[11.5px] font-semibold text-ink/45">
        <span className="flex items-center gap-2"><Users size={14} /> Lenders see an anonymous profile until you accept.</span>
        <span className="flex items-center gap-2"><ShieldCheck size={14} /> Your documents live in a private vault.</span>
      </div>
    </div>
  );
}
