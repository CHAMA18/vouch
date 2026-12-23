import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleAlert, Gavel, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import { MarketCard } from '../../components/MarketCard';
import { PageLoader, SectionEmpty } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import type { MarketItem } from '../../lib/types';

type Filter = 'all' | 'open' | 'live' | 'bidding';
type Sort = 'newest' | 'amount' | 'closing';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All requests' },
  { value: 'open', label: 'First look open' },
  { value: 'live', label: 'First look live' },
  { value: 'bidding', label: 'Open bidding' },
];

export default function LenderMarket() {
  const [requests, setRequests] = useState<MarketItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('newest');

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const result = await api<{ requests: MarketItem[] }>('/api/lender/market');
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
    const timer = window.setInterval(() => void load(), 8000);
    const refreshNow = () => {
      if (document.visibilityState === 'visible') void load();
    };
    window.addEventListener('focus', refreshNow);
    document.addEventListener('visibilitychange', refreshNow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshNow);
      document.removeEventListener('visibilitychange', refreshNow);
    };
  }, [load]);

  const counts = useMemo(() => ({
    all: requests.length,
    open: requests.filter((r) => r.firstLook.state === 'unclaimed').length,
    live: requests.filter((r) => r.firstLook.state === 'active').length,
    bidding: requests.filter((r) => r.firstLook.state === 'expired').length,
  }), [requests]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    let list = requests.filter((item) => {
      if (filter === 'open' && item.firstLook.state !== 'unclaimed') return false;
      if (filter === 'live' && item.firstLook.state !== 'active') return false;
      if (filter === 'bidding' && item.firstLook.state !== 'expired') return false;
      if (!query) return true;
      const haystack = [
        item.ref, item.title, item.purposeCategory, item.applicant.alias, item.applicant.location,
        item.applicant.occupation, item.applicant.employer,
      ].join(' ').toLowerCase();
      return haystack.includes(query);
    });
    list = [...list];
    if (sort === 'amount') list.sort((a, b) => b.amountCents - a.amountCents);
    else if (sort === 'closing') list.sort((a, b) => new Date(a.expiresAt).getTime() - new Date(b.expiresAt).getTime());
    else list.sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime());
    return list;
  }, [requests, search, filter, sort]);

  if (loading) return <PageLoader label="Opening the deal market" />;

  return (
    <div>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-ink/40">Deal market</p>
          <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.05em] sm:text-[42px]">
            Fresh files. <span className="display text-[1.1em] font-normal italic tracking-[-0.02em]">First come, first served.</span>
          </h1>
          <p className="mt-3 max-w-2xl text-[14px] font-medium leading-relaxed text-ink/50">
            Every open borrower request in one place. Claim the first look to unlock the documents and bid first — or join the open round when the clock ends.
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2.5 self-start sm:self-auto">
          <span className="hidden items-center gap-2 rounded-full border border-ink/10 bg-white/60 px-3.5 py-2 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/45 md:inline-flex">
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-online" /> Auto-refresh · 8s
          </span>
          <button type="button" onClick={() => void load(true)} disabled={refreshing} className="btn btn-white btn-sm">
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="mt-5 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg">
          <CircleAlert size={17} className="mt-0.5 shrink-0" />
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => void load(true)} className="underline underline-offset-2">Try again</button>
        </div>
      )}

      <div className="card mt-7 p-3 sm:p-4">
        <div className="flex flex-col gap-2.5 lg:flex-row">
          <div className="relative flex-1">
            <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink/35" />
            <input
              aria-label="Search requests"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="input pl-11"
              placeholder="Search by ref, title, occupation, or city…"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1.5 pl-2 text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink/35 sm:flex"><SlidersHorizontal size={14} /> Sort</span>
            <select
              aria-label="Sort requests"
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
              className="input min-w-[180px] appearance-none py-2.5 text-[12.5px] font-extrabold"
            >
              <option value="newest">Newest first</option>
              <option value="amount">Largest amount</option>
              <option value="closing">Closing soonest</option>
            </select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-ink/[0.07] px-1 pt-3">
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            {FILTERS.map((item) => {
              const active = filter === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setFilter(item.value)}
                  className={`flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-[12px] font-extrabold transition ${
                    active ? 'bg-ink text-cream' : 'border border-ink/10 bg-white/60 text-ink/55 hover:border-ink/25 hover:text-ink'
                  }`}
                >
                  {item.label}
                  <span className={`num rounded-full px-1.5 py-0.5 text-[9.5px] ${active ? 'bg-white/15 text-cream' : 'bg-ink/[0.06] text-ink/45'}`}>{counts[item.value]}</span>
                </button>
              );
            })}
          </div>
          <p className="px-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/30">
            {lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}` : 'Live'}
          </p>
        </div>
      </div>

      <div className="mt-5 flex items-center justify-between gap-4">
        <p className="text-[12px] font-bold text-ink/45">
          Showing <span className="font-extrabold text-ink">{visible.length}</span> of {requests.length} live {requests.length === 1 ? 'request' : 'requests'}
        </p>
        {requests.length > 0 && counts.open > 0 && (
          <p className="hidden items-center gap-2 text-[11.5px] font-bold text-ink/40 sm:flex">
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-coral" /> {counts.open} {counts.open === 1 ? 'first look' : 'first looks'} still unclaimed
          </p>
        )}
      </div>

      {visible.length === 0 ? (
        <div className="mt-4">
          {requests.length === 0 ? (
            <SectionEmpty
              icon={<Gavel size={22} />}
              title="The market is quiet right now."
              body="Fresh borrower requests appear here the second they go live. Keep this page open — it refreshes itself every 8 seconds."
            />
          ) : (
            <SectionEmpty
              icon={<Search size={21} />}
              title="No requests match those filters."
              body="Try a different search, switch the filter back to all requests, or widen the sort."
              action={
                <button type="button" onClick={() => { setSearch(''); setFilter('all'); setSort('newest'); }} className="btn btn-primary btn-sm">
                  Clear filters
                </button>
              }
            />
          )}
        </div>
      ) : (
        <div className="mt-4 grid gap-4 xl:grid-cols-2">
          {visible.map((item) => (
            <MarketCard key={item.id} item={item} onChanged={() => void load()} />
          ))}
        </div>
      )}

      <div className="mt-6 flex flex-col gap-2 rounded-[10px] border border-ink/[0.07] bg-white/40 px-5 py-4 text-[11.5px] font-semibold text-ink/45 sm:flex-row sm:items-center sm:justify-between">
        <span>First-look claim is instant and exclusive for 15 minutes. If you do not bid, the request opens to every lender anyway.</span>
        <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink/30">Borrower names stay anonymous until acceptance</span>
      </div>
    </div>
  );
}
