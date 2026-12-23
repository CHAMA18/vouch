import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight, Banknote, CircleAlert, CircleX, Clock3, FileText, Hourglass, Plus, RefreshCw, Search, Trophy,
} from 'lucide-react';
import { Badge, Button, PageLoader, SectionEmpty } from '../../components/ui';
import { Countdown } from '../../components/Countdown';
import { api, errorMessage } from '../../lib/api';
import { dateShort, money, pct, timeAgo } from '../../lib/format';
import type { RequestCard, RequestStatus } from '../../lib/types';

type StatusFilter = 'all' | RequestStatus;
type SortMode = 'newest' | 'amount' | 'closing';

const STATUS_FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: 'All Requests' },
  { value: 'open', label: 'Open' },
  { value: 'funded', label: 'Funded' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { value: 'expired', label: 'Expired' },
];

const SORTS: { value: SortMode; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'amount', label: 'Largest amount' },
  { value: 'closing', label: 'Closing soonest' },
];

const STATUS_STYLE: Record<RequestStatus, { tone: 'lime' | 'green' | 'neutral'; bar: string; icon: typeof FileText }> = {
  open: { tone: 'lime', bar: 'bg-lime', icon: Clock3 },
  funded: { tone: 'green', bar: 'bg-online', icon: Trophy },
  withdrawn: { tone: 'neutral', bar: 'bg-ink/15', icon: CircleX },
  expired: { tone: 'neutral', bar: 'bg-ink/15', icon: Hourglass },
};

function statusLabel(status: RequestStatus) {
  if (status === 'open') return 'Open';
  if (status === 'funded') return 'Funded';
  if (status === 'withdrawn') return 'Withdrawn';
  return 'Expired';
}

function closingNote(request: RequestCard) {
  if (request.status !== 'funded') return '';
  if (request.closingStatus === 'completed') return ' · Closing complete';
  if (request.closingStatus === 'in_progress') return ' · Closing in progress';
  return '';
}

export default function BorrowerRequests() {
  const [requests, setRequests] = useState<RequestCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StatusFilter>('all');
  const [sort, setSort] = useState<SortMode>('newest');

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const result = await api<{ requests: RequestCard[] }>('/api/borrower/requests');
      setRequests(result.requests);
      setLastUpdated(new Date());
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    return () => window.clearInterval(timer);
  }, [load]);

  const stats = useMemo(() => ({
    total: requests.length,
    open: requests.filter((r) => r.status === 'open').length,
    funded: requests.filter((r) => r.status === 'funded').length,
    fundedVolumeCents: requests.reduce((sum, r) => sum + (r.acceptedOffer?.amountCents || 0), 0),
    totalOffers: requests.reduce((sum, r) => sum + r.totalOffers, 0),
  }), [requests]);

  const counts = useMemo(() => {
    const map: Record<StatusFilter, number> = { all: requests.length, open: 0, funded: 0, withdrawn: 0, expired: 0 };
    for (const request of requests) map[request.status] += 1;
    return map;
  }, [requests]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    let list = requests.filter((request) => {
      if (filter !== 'all' && request.status !== filter) return false;
      if (!query) return true;
      const haystack = [request.ref, request.title, request.purposeCategory, request.note].join(' ').toLowerCase();
      return haystack.includes(query);
    });
    list = [...list];
    if (sort === 'amount') list.sort((a, b) => b.amountCents - a.amountCents);
    else if (sort === 'closing') {
      list.sort((a, b) => {
        const aOpen = a.status === 'open' ? 0 : 1;
        const bOpen = b.status === 'open' ? 0 : 1;
        if (aOpen !== bOpen) return aOpen - bOpen;
        return new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime();
      });
    } else list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return list;
  }, [requests, filter, search, sort]);

  const filtersActive = filter !== 'all' || search.trim().length > 0;

  if (loading) return <PageLoader label="Opening your requests" />;

  return (
    <div>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-ink/40">Request history</p>
          <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.05em] sm:text-[42px]">
            Every request, <span className="display text-[1.12em] font-normal italic tracking-[-0.02em]">in one place.</span>
          </h1>
          <p className="mt-3 max-w-2xl text-[14px] font-medium leading-relaxed text-ink/50">
            All the requests you have published on Vouch. See what is open, what closed, and what you accepted. Open any request to compare offers or check the closing steps.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2 self-start sm:self-auto">
          <button type="button" onClick={() => void load(true)} disabled={refreshing} className="btn btn-white btn-sm">
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> Refresh
          </button>
          <Link to="/app/requests/new" className="btn btn-primary btn-sm"><Plus size={15} /> New Request</Link>
        </div>
      </div>

      {error && (
        <div className="mt-5 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert">
          <CircleAlert size={17} className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => void load(true)} className="shrink-0 underline underline-offset-2">Try again</button>
        </div>
      )}

      <div className="mt-7 grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <div className="card flex flex-col items-start gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
          <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-night text-lime"><FileText size={19} /></span>
          <div>
            <p className="num text-[24px] font-extrabold leading-none tracking-[-0.04em]">{stats.total}</p>
            <p className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.07em] text-ink/40 sm:text-[11px] sm:tracking-[0.08em]">{stats.total === 1 ? 'Request' : 'Requests'} made</p>
          </div>
        </div>
        <div className="card flex flex-col items-start gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
          <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-lime text-ink"><Clock3 size={19} /></span>
          <div>
            <p className="num text-[24px] font-extrabold leading-none tracking-[-0.04em]">{stats.open}</p>
            <p className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.07em] text-ink/40 sm:text-[11px] sm:tracking-[0.08em]">Open now</p>
          </div>
        </div>
        <div className="card flex flex-col items-start gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
          <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-sky text-ink"><Trophy size={19} /></span>
          <div className="min-w-0">
            <p className="num text-[24px] font-extrabold leading-none tracking-[-0.04em]">{stats.funded}</p>
            <p className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.07em] text-ink/40 sm:text-[11px] sm:tracking-[0.08em]">
              Funded{stats.fundedVolumeCents > 0 ? ` · ${money(stats.fundedVolumeCents)}` : ''}
            </p>
          </div>
        </div>
        <div className="card flex flex-col items-start gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
          <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-peach text-ink"><Banknote size={19} /></span>
          <div>
            <p className="num text-[24px] font-extrabold leading-none tracking-[-0.04em]">{stats.totalOffers}</p>
            <p className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.07em] text-ink/40 sm:text-[11px] sm:tracking-[0.08em]">{stats.totalOffers === 1 ? 'Offer' : 'Offers'} received</p>
          </div>
        </div>
      </div>

      <div className="card mt-4 p-3 sm:p-4">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
          <div className="relative flex-1">
            <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink/35" />
            <input
              aria-label="Search requests"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="input pl-11"
              placeholder="Search by ref, title, purpose or note…"
            />
          </div>
          <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1">
            {STATUS_FILTERS.map((item) => {
              const active = filter === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setFilter(item.value)}
                  aria-pressed={active}
                  className={`flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-[12px] font-extrabold transition ${
                    active ? 'bg-ink text-cream shadow-sm' : 'border border-ink/10 bg-white/60 text-ink/55 hover:border-ink/25 hover:text-ink'
                  }`}
                >
                  {item.label}
                  <span className={`num rounded-full px-1.5 py-0.5 text-[9.5px] ${active ? 'bg-white/15 text-cream' : 'bg-ink/[0.06] text-ink/45'}`}>{counts[item.value]}</span>
                </button>
              );
            })}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <label htmlFor="requests-sort" className="sr-only">Sort requests</label>
            <select
              id="requests-sort"
              value={sort}
              onChange={(event) => setSort(event.target.value as SortMode)}
              className="input w-auto py-2 text-[12px] font-bold"
            >
              {SORTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </div>
        </div>
        <p className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-[10.5px] font-semibold text-ink/35">
          <span className="flex items-center gap-1.5"><span className="pulse-dot h-1.5 w-1.5 rounded-full bg-online" /> Updates every 15 seconds</span>
          {lastUpdated && <span>Last updated {lastUpdated.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
        </p>
      </div>

      {requests.length === 0 && !error ? (
        <div className="mt-5">
          <SectionEmpty
            icon={<FileText size={22} />}
            title="No requests yet."
            body="Publish your first request with your proof documents. Verified lenders will compete with written offers and you accept the best one."
            action={<Link to="/app/requests/new" className="btn btn-primary"><Plus size={16} /> Publish your first request</Link>}
          />
        </div>
      ) : visible.length === 0 ? (
        <div className="mt-5">
          <SectionEmpty
            icon={<Search size={21} />}
            title="No requests match."
            body="Try another status or clear the search to see every request again."
            action={<Button onClick={() => { setFilter('all'); setSearch(''); }}>Clear filters</Button>}
          />
        </div>
      ) : (
        <>
          <div className="mt-5 flex items-center justify-between gap-3 px-1">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.09em] text-ink/35">
              Showing {visible.length} of {requests.length} {requests.length === 1 ? 'request' : 'requests'}
            </p>
            {filtersActive && (
              <button type="button" onClick={() => { setFilter('all'); setSearch(''); }} className="text-[11px] font-extrabold text-ink/50 underline underline-offset-2 hover:text-ink">
                Clear filters
              </button>
            )}
          </div>
          <div className="mt-3 grid gap-4 xl:grid-cols-2">
            {visible.map((request) => {
              const style = STATUS_STYLE[request.status] || STATUS_STYLE.expired;
              const StatusIcon = style.icon;
              return (
                <article key={request.id} className="card group flex flex-col overflow-hidden transition duration-300 hover:-translate-y-0.5 hover:shadow-soft">
                  <div className={`h-1 w-full ${style.bar}`} aria-hidden="true" />
                  <div className="flex flex-1 flex-col p-5 sm:p-6">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone={style.tone} dot>{statusLabel(request.status)}</Badge>
                        <Badge tone="outline">{request.purposeCategory}</Badge>
                        <span className="font-mono text-[10.5px] tracking-[0.08em] text-ink/35">{request.ref}</span>
                      </div>
                      <span className="shrink-0 text-[10.5px] font-bold text-ink/35" title={dateShort(request.createdAt)}>{timeAgo(request.createdAt)}</span>
                    </div>

                    <h2 className="mt-3.5 text-[20px] font-extrabold leading-snug tracking-[-0.03em]">{request.title}</h2>
                    {request.note && <p className="mt-1.5 text-[12.5px] font-medium leading-relaxed text-ink/50">{request.note}</p>}

                    <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                      <div>
                        <p className="text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Requested</p>
                        <p className="num mt-1 text-[27px] font-extrabold leading-none tracking-[-0.045em]">{money(request.amountCents, { currency: request.currencyCode })}</p>
                        <p className="mt-1.5 text-[11px] font-bold text-ink/40">{request.termMonths} months · {request.purposeCategory}</p>
                      </div>
                      <div className="text-right">
                        {request.status === 'open' ? (
                          <>
                            <p className="text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Closes in</p>
                            <p className="mt-1 flex items-center justify-end gap-1.5 text-[15px] font-extrabold text-coral-soft-fg">
                              <Clock3 size={14} /> <Countdown to={request.expiresAt} mode="long" />
                            </p>
                            <p className="mt-0.5 text-[10.5px] font-semibold text-ink/40">{request.firstLook.state === 'unclaimed' ? 'Awaiting first look' : request.firstLook.state === 'active' ? 'First look live' : 'Open bidding'}</p>
                          </>
                        ) : request.acceptedOffer ? (
                          <>
                            <p className="text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Accepted offer</p>
                            <p className="num mt-1 text-[16px] font-extrabold tracking-[-0.02em]">{pct(request.acceptedOffer.aprBps)} APR</p>
                            <p className="mt-0.5 text-[10.5px] font-semibold text-ink/40">{request.acceptedOffer.lender.name} · {money(request.acceptedOffer.monthlyPaymentCents)}/mo</p>
                          </>
                        ) : (
                          <>
                            <p className="text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Closed</p>
                            <p className="mt-1 flex items-center justify-end gap-1.5 text-[12px] font-bold text-ink/45">
                              <StatusIcon size={14} /> {request.status === 'withdrawn' ? 'Withdrawn by you' : 'Offer window ended'}
                            </p>
                            <p className="mt-0.5 text-[10.5px] font-semibold text-ink/40">Ended {dateShort(request.expiresAt)}</p>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="mt-5 grid grid-cols-3 gap-px overflow-hidden rounded-[6px] border border-ink/[0.07] bg-ink/[0.07]">
                      <div className="bg-white px-3.5 py-3">
                        <p className="text-[9px] font-extrabold uppercase tracking-[0.09em] text-ink/35">Live offers</p>
                        <p className="num mt-1 text-[16px] font-extrabold tracking-[-0.03em]">{request.offersCount}</p>
                      </div>
                      <div className="bg-white px-3.5 py-3">
                        <p className="text-[9px] font-extrabold uppercase tracking-[0.09em] text-ink/35">Best APR</p>
                        <p className="num mt-1 text-[16px] font-extrabold tracking-[-0.03em]">{request.bestOffer ? pct(request.bestOffer.aprBps) : '—'}</p>
                      </div>
                      <div className="bg-white px-3.5 py-3">
                        <p className="text-[9px] font-extrabold uppercase tracking-[0.09em] text-ink/35">Best monthly</p>
                        <p className="num mt-1 text-[16px] font-extrabold tracking-[-0.03em]">{request.bestOffer ? money(request.bestOffer.monthlyPaymentCents) : '—'}</p>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-ink/[0.07] pt-4">
                      <span className="text-[11px] font-semibold text-ink/40">
                        Published {dateShort(request.publishedAt)} · {request.totalOffers} {request.totalOffers === 1 ? 'offer' : 'offers'} total{closingNote(request)}
                      </span>
                      <Link to={`/app/requests/${request.id}`} className="btn btn-primary btn-sm">
                        {request.status === 'open' ? (request.offersCount > 0 ? 'Compare offers' : 'View request') : 'Open request'} <ArrowUpRight size={14} />
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
