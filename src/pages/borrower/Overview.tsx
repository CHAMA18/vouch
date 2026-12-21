import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ArrowUpRight, BadgeCheck, Banknote, CircleAlert, Clock3, FileCheck2, FileText, Gavel, Landmark,
  Plus, ShieldCheck, Timer, TrendingUp, Trophy, Users,
} from 'lucide-react';
import { PageLoader, Badge, InitialsAvatar } from '../../components/ui';
import { Countdown } from '../../components/Countdown';
import { useAuth } from '../../context/AuthContext';
import { api, errorMessage } from '../../lib/api';
import { dateShort, greeting, kindLabel, money, pct, timeAgo, formatBytes } from '../../lib/format';
import type { BorrowerDashboardData, RequestCard } from '../../lib/types';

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
  const docsTotalBytes = documents.reduce((sum, doc) => sum + doc.sizeBytes, 0);
  const proofKinds = new Set(documents.map((d) => d.kind)).size;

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
        <section className="grain relative overflow-hidden theme-night rounded-[10px] bg-ink p-6 text-cream shadow-lift sm:p-8 lg:col-span-7">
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

        <section className="card flex h-full flex-col p-6 sm:p-7 lg:col-span-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="eyebrow text-ink/40">Private vault</p>
              <h2 className="mt-2 text-[22px] font-extrabold leading-tight tracking-[-0.035em]">Your proof pack.</h2>
            </div>
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><ShieldCheck size={19} /></span>
          </div>

          {documents.length === 0 ? (
            <div className="mt-5 flex flex-1 flex-col items-start justify-center rounded-[10px] border border-dashed border-ink/15 bg-white/40 p-5">
              <p className="text-[13.5px] font-extrabold">No documents yet</p>
              <p className="mt-1 text-[12px] font-medium leading-relaxed text-ink/45">Add a payslip, contract, or signed deal to unlock your first request.</p>
              <Link to="/app/documents?upload=1" className="btn btn-primary btn-sm mt-4"><Plus size={14} /> Upload a document</Link>
            </div>
          ) : (
            <>
              <div className="mt-5 space-y-2">
                {documents.slice(0, 3).map((doc) => (
                  <div key={doc.id} className="flex items-center gap-3 rounded-[6px] border border-ink/[0.06] bg-white px-3.5 py-3">
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] ${
                      doc.kind === 'payslip' ? 'bg-lime text-ink' : doc.kind === 'contract' ? 'bg-sky text-ink' : doc.kind === 'deal' ? 'bg-peach text-ink' : 'bg-ink/[0.07] text-ink/60'
                    }`}>
                      {doc.kind === 'payslip' ? <Banknote size={16} /> : doc.kind === 'deal' ? <FileCheck2 size={16} /> : <FileText size={16} />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-extrabold tracking-[-0.015em]">{doc.title}</p>
                      <p className="mt-0.5 text-[10.5px] font-semibold text-ink/40">{kindLabel(doc.kind)} · {formatBytes(doc.sizeBytes)}</p>
                    </div>
                    <Badge tone="green" className="hidden sm:inline-flex">On file</Badge>
                  </div>
                ))}
              </div>
              <div className="mt-auto flex items-center justify-between gap-3 border-t border-ink/[0.07] pt-4" style={{ marginTop: '1.25rem' }}>
                <div className="text-[11px] font-semibold text-ink/45">
                  <span className="font-extrabold text-ink">{documents.length} {documents.length === 1 ? 'document' : 'documents'}</span> · {proofKinds} {proofKinds === 1 ? 'type' : 'types'} · {formatBytes(docsTotalBytes)}
                </div>
                <Link to="/app/documents" className="flex items-center gap-1 text-[12px] font-extrabold text-ink transition hover:gap-2">Manage <ArrowUpRight size={14} /></Link>
              </div>
            </>
          )}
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

      {/* Lower grid */}
      <div className="mt-6 grid gap-4 lg:grid-cols-12">
        <section className="card overflow-hidden lg:col-span-8">
          <div className="flex items-center justify-between gap-4 px-6 pb-4 pt-6 sm:px-7">
            <div>
              <p className="eyebrow text-ink/40">Live proposals</p>
              <h2 className="mt-1.5 text-[21px] font-extrabold tracking-[-0.035em]">Offers landing now.</h2>
            </div>
            <span className="flex items-center gap-2 rounded-full border border-ink/10 bg-white px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/45">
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
                <Link key={offer.id} to={`/app/requests/${offer.request.id}`} className="group flex items-center gap-3.5 border-b border-ink/[0.06] px-6 py-4 transition last:border-b-0 hover:bg-white sm:px-7">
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

        <section className="relative overflow-hidden rounded-[10px] bg-cream p-6 border border-ink/[0.08] sm:p-7 lg:col-span-4">
          <p className="eyebrow text-ink/40">The Vouch rules</p>
          <h2 className="mt-1.5 text-[21px] font-extrabold tracking-[-0.035em]">Simple. Public. Fair.</h2>
          <div className="mt-5 space-y-4">
            {[
              { icon: Timer, title: '15-minute first look', copy: 'The first lender to claim gets a head start to read your file and bid first.' },
              { icon: Gavel, title: 'Then everyone bids', copy: 'When the window ends, every registered lender can submit or update a proposal.' },
              { icon: Trophy, title: 'First accepted wins', copy: 'Accept one live offer and the request closes. Every other offer is declined.' },
            ].map((rule) => {
              const Icon = rule.icon;
              return (
                <div key={rule.title} className="flex gap-3.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><Icon size={16} strokeWidth={2.2} /></span>
                  <div>
                    <p className="text-[13px] font-extrabold tracking-[-0.015em]">{rule.title}</p>
                    <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed text-ink/45">{rule.copy}</p>
                  </div>
                </div>
              );
            })}
          </div>

          {pastRequests.length > 0 && (
            <div className="mt-6 border-t border-ink/10 pt-4">
              <p className="eyebrow mb-2.5 text-ink/35">Closed requests</p>
              <div className="space-y-2">
                {pastRequests.slice(0, 3).map((request) => (
                  <Link key={request.id} to={`/app/requests/${request.id}`} className="flex items-center justify-between gap-3 rounded-[6px] bg-white/60 px-3 py-2.5 transition hover:bg-white">
                    <div className="min-w-0">
                      <p className="truncate text-[12px] font-extrabold">{request.title}</p>
                      <p className="mt-0.5 text-[10.5px] font-semibold text-ink/40">{request.ref} · {dateShort(request.createdAt)}</p>
                    </div>
                    <Badge tone={request.status === 'funded' ? 'green' : 'neutral'}>{request.status}</Badge>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </section>
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-ink/[0.07] bg-white/40 px-5 py-4 text-[11.5px] font-semibold text-ink/45">
        <span className="flex items-center gap-2"><Users size={14} /> Lenders see an anonymous profile until you accept.</span>
        <span className="flex items-center gap-2"><ShieldCheck size={14} /> Your documents live in a private vault.</span>
      </div>
    </div>
  );
}
