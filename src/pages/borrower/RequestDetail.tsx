import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUpRight, BadgeCheck, Banknote, CircleAlert, CircleCheck, CircleX, Clock3, Eye,
  FileCheck2, FileText, Gavel, Hourglass, Info, Landmark, LockKeyhole, MessageSquare, PartyPopper, RefreshCw, ShieldCheck, Timer, Trophy, Zap,
} from 'lucide-react';
import { Badge, Button, InitialsAvatar, Modal, PageLoader, SegmentedControl } from '../../components/ui';
import { Countdown } from '../../components/Countdown';
import { ClosingChecklist } from '../../components/ClosingChecklist';
import { NegotiationPanel } from '../../components/Negotiation';
import { EarlyPayoffCalculator, OfferComparison } from '../../components/OfferTools';
import { ChatPanel } from '../../components/ChatPanel';
import { openDocument } from '../../lib/docs';
import { useToast } from '../../context/ToastContext';
import { api, errorMessage } from '../../lib/api';
import { dateShort, dateTime, formatBytes, kindLabel, money, pct, requestStatusLabel, timeAgo } from '../../lib/format';
import type { BorrowerRequestDetail, DocumentKind, EventItem, Offer } from '../../lib/types';

type SortMode = 'recommended' | 'monthly' | 'total';
type ViewMode = 'cards' | 'table';
type TabValue = 'proposals' | 'negotiation' | 'chat' | 'proof' | 'timeline';

const TAB_DEFS: Array<{ value: TabValue; label: string; icon: typeof FileText }> = [
  { value: 'proposals', label: 'The table', icon: Gavel },
  { value: 'negotiation', label: 'Negotiation', icon: ArrowLeftRight },
  { value: 'chat', label: 'Live chat', icon: MessageSquare },
  { value: 'proof', label: 'Proof file', icon: ShieldCheck },
  { value: 'timeline', label: 'Timeline', icon: Clock3 },
];

function TabIntro({ icon: Icon, eyebrow, title, description, right }: {
  icon: typeof FileText;
  eyebrow: string;
  title: string;
  description?: string;
  right?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Icon size={13} /> {eyebrow}</p>
        <h2 className="mt-1.5 text-[25px] font-extrabold leading-tight tracking-[-0.04em]">{title}</h2>
        {description ? <p className="mt-2 max-w-2xl text-[12.5px] font-medium leading-relaxed text-ink/45">{description}</p> : null}
      </div>
      {right ? <div className="shrink-0">{right}</div> : null}
    </div>
  );
}

const DOC_STYLE: Record<DocumentKind, { bg: string; icon: typeof FileText }> = {
  payslip: { bg: 'bg-lime text-ink', icon: Banknote },
  contract: { bg: 'bg-sky text-ink', icon: FileText },
  deal: { bg: 'bg-peach text-ink', icon: FileCheck2 },
  bank_statement: { bg: 'bg-lavender text-ink', icon: FileText },
  other: { bg: 'bg-ink/[0.07] text-ink/60', icon: FileText },
};

function eventStyle(type: string): { icon: typeof FileText; bg: string } {
  switch (type) {
    case 'published': return { icon: FileText, bg: 'bg-night text-lime' };
    case 'first_look': return { icon: Timer, bg: 'bg-sky text-ink' };
    case 'first_look_ended': return { icon: Gavel, bg: 'bg-ink/[0.08] text-ink/60' };
    case 'offer': return { icon: Banknote, bg: 'bg-lime text-ink' };
    case 'offer_updated': return { icon: RefreshCw, bg: 'bg-lime text-ink' };
    case 'offer_withdrawn': return { icon: CircleX, bg: 'bg-ink/[0.08] text-ink/55' };
    case 'accepted': return { icon: Trophy, bg: 'bg-lime text-ink' };
    case 'withdrawn': return { icon: CircleX, bg: 'bg-coral-soft text-coral-soft-fg' };
    case 'expired': return { icon: Hourglass, bg: 'bg-ink/[0.08] text-ink/55' };
    default: return { icon: Info, bg: 'bg-ink/[0.08] text-ink/55' };
  }
}

function OfferCard({
  offer,
  requestedAmountCents,
  isBestApr,
  isBestMonthly,
  isBestTotal,
  onAccept,
}: {
  offer: Offer;
  requestedAmountCents: number;
  isBestApr: boolean;
  isBestMonthly: boolean;
  isBestTotal: boolean;
  onAccept: (offer: Offer) => void;
}) {
  const shortfall = Math.max(0, requestedAmountCents - offer.amountCents);
  return (
    <article className={`relative rounded-[10px] border bg-cream p-5 transition duration-300 hover:shadow-soft sm:p-6 ${isBestApr ? 'border-ink shadow-soft' : 'border-ink/[0.08]'}`}>
      <div className="absolute -top-3 left-5 flex flex-wrap gap-1.5">
        {isBestApr && <span className="rounded-full bg-lime px-3 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink shadow-sm">Best APR</span>}
        {isBestMonthly && <span className="rounded-full bg-sky px-3 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink shadow-sm">Lowest monthly</span>}
        {isBestTotal && !isBestApr && <span className="rounded-full bg-ink px-3 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-cream shadow-sm">Lowest total cost</span>}
      </div>

      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <InitialsAvatar name={offer.lender.name} accent={offer.lender.accent} size="lg" rounded="2xl" />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-extrabold tracking-[-0.025em]">{offer.lender.name}</p>
            <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-ink/45">
              <BadgeCheck size={13} className="text-moss" /> {offer.lender.type} · Registered
            </p>
            <p className="mt-1 text-[10.5px] font-semibold text-ink/35">Proposed {timeAgo(offer.updatedAt || offer.createdAt)}</p>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-ink/35">APR incl. fees</p>
          <p className="num mt-1 text-[30px] font-extrabold leading-none tracking-[-0.05em]">{pct(offer.aprBps)}</p>
          <p className="mt-1.5 text-[10.5px] font-bold text-ink/40">{pct(offer.rateBps)} rate · {pct(offer.feeBps, 1)} fee</p>
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-[6px] border border-ink/[0.07] bg-ink/[0.07] sm:grid-cols-4">
        <div className="bg-white px-4 py-3.5">
          <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Monthly payment</p>
          <p className="num mt-1.5 text-[19px] font-extrabold tracking-[-0.035em]">{money(offer.monthlyPaymentCents)}</p>
        </div>
        <div className="bg-white px-4 py-3.5">
          <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Loan amount</p>
          <p className="num mt-1.5 text-[19px] font-extrabold tracking-[-0.035em]">{money(offer.amountCents)}</p>
        </div>
        <div className="bg-white px-4 py-3.5">
          <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Term</p>
          <p className="num mt-1.5 text-[19px] font-extrabold tracking-[-0.035em]">{offer.termMonths} <span className="text-[11px] font-bold text-ink/40">mo</span></p>
        </div>
        <div className="bg-white px-4 py-3.5">
          <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Total paid</p>
          <p className="num mt-1.5 text-[19px] font-extrabold tracking-[-0.035em]">{money(offer.totalCostCents)}</p>
        </div>
      </div>

      {shortfall > 0 && (
        <p className="mt-3.5 flex items-start gap-2 rounded-[6px] bg-warn-bg px-3.5 py-2.5 text-[11.5px] font-bold leading-relaxed text-warn-fg">
          <Info size={14} className="mt-0.5 shrink-0" /> This offer funds {money(offer.amountCents)} — {money(shortfall)} less than your requested {money(requestedAmountCents)}.
        </p>
      )}

      {offer.note && (
        <p className="mt-4 border-l-2 border-ink/10 pl-3.5 text-[12.5px] font-medium italic leading-relaxed text-ink/55">“{offer.note}”</p>
      )}

      <div className="mt-5 flex flex-col gap-4 border-t border-ink/[0.07] pt-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="text-[11px] font-semibold leading-relaxed text-ink/45">
          <p><span className="font-extrabold text-ink/65">{money(offer.totalInterestCents)}</span> interest over {offer.termMonths} months · {pct(offer.feeBps, 1)} origination fee included in APR</p>
          <p className="mt-1 flex items-center gap-1.5"><Clock3 size={12} /> Expires in <Countdown to={offer.validUntil} mode="long" className="font-extrabold text-ink/65" /></p>
        </div>
        <Button onClick={() => onAccept(offer)} className="shrink-0">
          Accept this offer <ArrowRight size={16} />
        </Button>
      </div>
    </article>
  );
}

function PastOfferRow({ offer }: { offer: Offer }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-[6px] border border-ink/[0.07] bg-white/55 px-4 py-3.5">
      <InitialsAvatar name={offer.lender.name} accent={offer.lender.accent} size="sm" rounded="2xl" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-extrabold tracking-[-0.015em]">{offer.lender.name}</p>
        <p className="mt-0.5 text-[10.5px] font-semibold text-ink/40">{money(offer.amountCents)} · {offer.termMonths} months · {money(offer.monthlyPaymentCents)}/mo</p>
      </div>
      <p className="num text-[15px] font-extrabold tracking-[-0.03em] text-ink/60">{pct(offer.aprBps)} <span className="text-[9.5px] font-bold uppercase tracking-[0.08em] text-ink/35">APR</span></p>
      <Badge tone={offer.status === 'accepted' ? 'green' : offer.status === 'active' ? 'lime' : 'neutral'}>
        {offer.status === 'accepted' ? 'Accepted' : offer.status === 'declined' ? 'Not chosen' : offer.status === 'expired' ? 'Expired' : offer.status === 'withdrawn' ? 'Withdrawn' : 'Live'}
      </Badge>
    </div>
  );
}

export default function BorrowerRequestDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabDeckRef = useRef<HTMLDivElement | null>(null);
  const tabButtonRefs = useRef<Record<TabValue, HTMLButtonElement | null>>({
    proposals: null, negotiation: null, chat: null, proof: null, timeline: null,
  });
  const [tab, setTab] = useState<TabValue>(() => {
    const fromUrl = searchParams.get('tab');
    if (fromUrl && TAB_DEFS.some((item) => item.value === fromUrl)) return fromUrl as TabValue;
    return searchParams.has('chat') ? 'chat' : 'proposals';
  });

  const [data, setData] = useState<BorrowerRequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [sort, setSort] = useState<SortMode>('recommended');
  const [view, setView] = useState<ViewMode>('cards');
  const [counterOfferId, setCounterOfferId] = useState<number | null>(null);

  const [accepting, setAccepting] = useState<Offer | null>(null);
  const acceptKeyRef = useRef('');
  const [acceptBusy, setAcceptBusy] = useState(false);
  const [acceptError, setAcceptError] = useState('');
  const [fundedOffer, setFundedOffer] = useState<Offer | null>(null);

  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [withdrawError, setWithdrawError] = useState('');

  const load = useCallback(async () => {
    try {
      const result = await api<BorrowerRequestDetail>(`/api/requests/${id}`);
      if (result.role !== 'borrower') {
        setError('This request belongs to another workspace.');
        return;
      }
      setData(result);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    setLoading(true);
    setData(null);
    void load();
    const timer = window.setInterval(() => void load(), 8000);
    return () => window.clearInterval(timer);
  }, [load]);

  const activeOffers = useMemo(() => {
    if (!data || data.role !== 'borrower') return [];
    return data.offers.filter((offer) => offer.status === 'active');
  }, [data]);

  const sortedActive = useMemo(() => {
    const list = [...activeOffers];
    if (sort === 'monthly') list.sort((a, b) => a.monthlyPaymentCents - b.monthlyPaymentCents || a.aprBps - b.aprBps);
    else if (sort === 'total') list.sort((a, b) => a.totalCostCents - b.totalCostCents || a.aprBps - b.aprBps);
    else list.sort((a, b) => a.aprBps - b.aprBps || a.totalCostCents - b.totalCostCents);
    return list;
  }, [activeOffers, sort]);

  const bestAprId = useMemo(() => {
    if (!activeOffers.length) return null;
    return [...activeOffers].sort((a, b) => a.aprBps - b.aprBps || a.totalCostCents - b.totalCostCents)[0].id;
  }, [activeOffers]);
  const bestMonthlyId = useMemo(() => {
    if (!activeOffers.length) return null;
    return [...activeOffers].sort((a, b) => a.monthlyPaymentCents - b.monthlyPaymentCents || a.aprBps - b.aprBps)[0].id;
  }, [activeOffers]);
  const bestTotalId = useMemo(() => {
    if (!activeOffers.length) return null;
    return [...activeOffers].sort((a, b) => a.totalCostCents - b.totalCostCents || a.aprBps - b.aprBps)[0].id;
  }, [activeOffers]);
  const bestAprOffer = activeOffers.find((offer) => offer.id === bestAprId) || null;
  const bestMonthlyOffer = activeOffers.find((offer) => offer.id === bestMonthlyId) || null;
  const bestTotalOffer = activeOffers.find((offer) => offer.id === bestTotalId) || null;

  useEffect(() => {
    const fromUrl = searchParams.get('tab');
    const next: TabValue = fromUrl && TAB_DEFS.some((item) => item.value === fromUrl)
      ? (fromUrl as TabValue)
      : searchParams.has('chat') ? 'chat' : 'proposals';
    setTab((current) => (current === next ? current : next));
  }, [searchParams]);

  function selectTab(next: TabValue, moveFocus = false) {
    setTab(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'proposals') params.delete('tab');
    else params.set('tab', next);
    if (next !== 'chat') params.delete('chat');
    setSearchParams(params, { replace: true });
    if (moveFocus) tabButtonRefs.current[next]?.focus();
    window.requestAnimationFrame(() => {
      const deck = tabDeckRef.current;
      if (deck && deck.getBoundingClientRect().top < 12) deck.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function onTabKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>, index: number) {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    let nextIndex = index;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TAB_DEFS.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TAB_DEFS.length) % TAB_DEFS.length;
    else if (event.key === 'Home') nextIndex = 0;
    else nextIndex = TAB_DEFS.length - 1;
    selectTab(TAB_DEFS[nextIndex].value, true);
  }

  if (loading && !data) return <PageLoader label="Opening your request" />;

  if (!data) {
    return (
      <div className="card flex flex-col items-center px-6 py-14 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-coral-soft text-coral-soft-fg"><CircleAlert size={22} /></span>
        <h2 className="mt-4 text-[20px] font-extrabold tracking-[-0.03em]">We couldn’t open this request</h2>
        <p className="mt-2 max-w-md text-[13px] font-medium text-ink/50">{error || 'This request may no longer exist.'}</p>
        <Link to="/app" className="btn btn-primary mt-5"><ArrowLeft size={15} /> Back to overview</Link>
      </div>
    );
  }

  const { request, offers, events, documents, acceptedOfferId } = data;
  const acceptedOffer = offers.find((offer) => offer.id === acceptedOfferId) || offers.find((offer) => offer.status === 'accepted') || null;
  const isOpen = request.status === 'open';
  const isFunded = request.status === 'funded';
  const otherOffers = offers.filter((offer) => offer.id !== acceptedOffer?.id && offer.status !== 'active');
  const firstLook = request.firstLook;

  function openAccept(offer: Offer) {
    setAcceptError('');
    // One key per acceptance attempt, reused on retries so a network hiccup cannot double-close.
    acceptKeyRef.current = `web-${offer.id}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    setAccepting(offer);
  }

  async function confirmAccept() {
    if (!accepting) return;
    setAcceptBusy(true);
    setAcceptError('');
    try {
      const accepted = accepting;
      await api(`/api/offers/${accepted.id}/accept`, { method: 'POST', headers: { 'Idempotency-Key': acceptKeyRef.current } });
      setAccepting(null);
      setFundedOffer(accepted);
      await load();
      toast('Offer accepted. Your request is now funded. Complete the closing checklist.', 'success');
    } catch (err) {
      setAcceptError(errorMessage(err));
      void load();
    } finally {
      setAcceptBusy(false);
    }
  }

  async function confirmWithdraw() {
    setWithdrawBusy(true);
    setWithdrawError('');
    try {
      await api(`/api/requests/${request.id}/withdraw`, { method: 'POST' });
      setWithdrawOpen(false);
      await load();
      toast('Request withdrawn. Lenders with live proposals were notified.', 'info');
    } catch (err) {
      setWithdrawError(errorMessage(err));
    } finally {
      setWithdrawBusy(false);
    }
  }

  return (
    <div>
      <Link to="/app" className="inline-flex items-center gap-1.5 text-[12px] font-bold text-ink/45 transition hover:text-ink">
        <ArrowLeft size={14} /> Back to overview
      </Link>

      {/* Request header */}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Badge tone={isFunded ? 'green' : isOpen ? 'lime' : 'neutral'} dot>{requestStatusLabel(request.status)}</Badge>
        <Badge tone="outline">{request.purposeCategory}</Badge>
        <span className="font-mono text-[10.5px] tracking-[0.08em] text-ink/35">{request.ref}</span>
      </div>

      <div className="mt-4 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-3xl">
          <h1 className="display text-[clamp(2.6rem,5vw,4.7rem)] leading-[0.94]">{request.title}.</h1>
          {request.note && <p className="mt-4 max-w-2xl text-[14px] font-medium leading-[1.75] text-ink/50">{request.note}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-start gap-3 sm:flex-row sm:items-end lg:flex-col lg:items-end">
          <div className="sm:text-right">
            <p className="num text-[32px] font-extrabold leading-none tracking-[-0.05em]">{money(request.amountCents)}</p>
            <p className="mt-1.5 text-[11.5px] font-bold text-ink/40">{request.termMonths} months · requested · ZMW</p>
          </div>
          {isOpen && (
            <button
              type="button"
              onClick={() => { setWithdrawError(''); setWithdrawOpen(true); }}
              className="btn btn-outline btn-sm"
            >
              Withdraw request
            </button>
          )}
        </div>
      </div>

      {/* First-look / bidding status */}
      {isOpen && firstLook.state === 'active' && (
        <div className="mt-7 flex flex-col gap-4 rounded-[10px] border border-info-border bg-info-bg p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><Timer size={21} strokeWidth={2.2} /></span>
            <div>
              <p className="text-[14.5px] font-extrabold tracking-[-0.02em]">{firstLook.claimedByName} is in their first-look window.</p>
              <p className="mt-1 max-w-xl text-[12.5px] font-medium leading-relaxed text-ink/55">
                They claimed the first look first. Bidding opens to every registered lender when the clock hits zero.
              </p>
            </div>
          </div>
          <div className="theme-night flex shrink-0 items-center gap-3 rounded-[6px] bg-ink px-4 py-3 text-cream">
            <span className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/40">Opens in</span>
            <Countdown to={firstLook.expiresAt} mode="clock" onEnd={() => void load()} className="text-[25px] font-extrabold tracking-[-0.04em] text-lime" />
          </div>
        </div>
      )}

      {isOpen && firstLook.state === 'unclaimed' && (
        <div className="mt-7 flex flex-col gap-4 rounded-[10px] border border-ink/[0.09] bg-cream p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><Zap size={21} strokeWidth={2.2} /></span>
            <div>
              <p className="text-[14.5px] font-extrabold tracking-[-0.02em]">The first look is up for grabs.</p>
              <p className="mt-1 max-w-xl text-[12.5px] font-medium leading-relaxed text-ink/50">
                The first registered lender to claim gets 15 minutes alone with your file. Bidding opens to everyone right after.
              </p>
            </div>
          </div>
          <span className="inline-flex shrink-0 items-center gap-2 self-start rounded-full border border-ink/10 bg-white px-3.5 py-2 text-[10px] font-extrabold uppercase tracking-[0.1em] text-ink/50 sm:self-center">
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-coral" /> Waiting for first claim
          </span>
        </div>
      )}

      {isOpen && firstLook.state === 'expired' && (
        <div className="mt-6 flex flex-col gap-3 rounded-[10px] border border-ink/[0.08] bg-cream px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2.5 text-[12.5px] font-bold text-ink/60">
            <span className="pulse-dot h-2 w-2 rounded-full bg-online" /> Open bidding · every registered lender can submit a proposal.
          </p>
          <p className="flex items-center gap-1.5 text-[11.5px] font-bold text-ink/40">
            <Clock3 size={14} /> Closes in <Countdown to={request.expiresAt} mode="long" onEnd={() => void load()} className="text-ink/70" />
          </p>
        </div>
      )}

      {(!isOpen || isFunded) && (
        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[10px] border border-ink/[0.08] bg-cream px-5 py-4 text-[11.5px] font-bold text-ink/45">
          <span>Published {dateShort(request.publishedAt)}</span>
          {request.acceptedAt && <span>Closed {dateTime(request.acceptedAt)}</span>}
          {request.status === 'expired' && <span>Expired {dateTime(request.expiresAt)}</span>}
          {request.status === 'withdrawn' && <span>Withdrawn by you</span>}
        </div>
      )}

      {/* Section tabs */}
      <div ref={tabDeckRef} className="mt-7 scroll-mt-24">
        <div className="mb-2.5 flex flex-wrap items-end justify-between gap-2 px-1">
          <div>
            <p className="eyebrow text-ink/40">Request workspace</p>
            <p className="mt-1 text-[12px] font-semibold text-ink/45">Switch views without losing your place. Every section stays live.</p>
          </div>
          <span className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/35"><span className="pulse-dot h-1.5 w-1.5 rounded-full bg-online" /> Live updates</span>
        </div>
        <div className="rounded-[12px] border border-ink/[0.08] bg-white/70 p-2 shadow-soft backdrop-blur-sm">
          <div role="tablist" aria-label="Request sections" className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {TAB_DEFS.map((item, index) => {
              const active = tab === item.value;
              const Icon = item.icon;
              const count = item.value === 'proposals' ? activeOffers.length : item.value === 'proof' ? documents.length : item.value === 'timeline' ? events.length : 0;
              const showLiveDot = item.value === 'negotiation' && isOpen && activeOffers.length > 0;
              return (
                <button
                  key={item.value}
                  ref={(node) => { tabButtonRefs.current[item.value] = node; }}
                  type="button"
                  role="tab"
                  id={`tab-${item.value}`}
                  aria-selected={active}
                  aria-controls={`panel-${item.value}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => selectTab(item.value)}
                  onKeyDown={(event) => onTabKeyDown(event, index)}
                  className={`group flex min-w-fit flex-1 shrink-0 items-center justify-center gap-2 rounded-[8px] px-3.5 py-2.5 text-[12px] font-extrabold tracking-[-0.01em] transition duration-200 sm:min-w-[128px] sm:px-4 ${active ? 'bg-night text-cream shadow-[0_14px_30px_-18px_rgba(8,18,14,0.75)]' : 'text-ink/50 hover:bg-ink/[0.05] hover:text-ink'}`}
                >
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] transition ${active ? 'bg-lime text-ink' : 'bg-ink/[0.05] text-ink/45 group-hover:bg-white group-hover:text-ink'}`}><Icon size={13} strokeWidth={2.2} /></span>
                  <span className="whitespace-nowrap">{item.label}</span>
                  {item.value === 'chat' && offers.length > 0 ? (
                    <LockKeyhole size={10} className={active ? 'text-lime/80' : 'text-ink/30'} aria-label="End-to-end encrypted" />
                  ) : null}
                  {showLiveDot ? <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-online" aria-label="Live negotiation available" /> : null}
                  {count > 0 ? (
                    <span className={`flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[9.5px] font-extrabold ${active ? 'bg-white/10 text-lime' : 'bg-ink/[0.06] text-ink/45'}`}>{count > 99 ? '99+' : count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="mt-5">
        {/* Panel: The table */}
        <div role="tabpanel" id="panel-proposals" aria-labelledby="tab-proposals" hidden={tab !== 'proposals'} className="min-w-0">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="eyebrow text-ink/40">{isFunded ? 'The result' : 'The table'}</p>
              <h2 className="mt-1.5 text-[25px] font-extrabold tracking-[-0.04em]">
                {isFunded ? 'Your winning offer.' : activeOffers.length > 0 ? `${activeOffers.length} live ${activeOffers.length === 1 ? 'proposal' : 'proposals'}.` : 'Offers will land here.'}
              </h2>
            </div>
            {isOpen && activeOffers.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Sort proposals"
                  value={sort}
                  onChange={(event) => setSort(event.target.value as SortMode)}
                  className="rounded-full border border-ink/10 bg-white px-3.5 py-2 text-[11.5px] font-extrabold text-ink/60 outline-none transition hover:border-ink/25"
                >
                  <option value="recommended">Sort: Best APR</option>
                  <option value="monthly">Sort: Lowest monthly</option>
                  <option value="total">Sort: Lowest total cost</option>
                </select>
                <SegmentedControl<ViewMode>
                  size="sm"
                  value={view}
                  onChange={setView}
                  options={[{ value: 'cards', label: 'Cards' }, { value: 'table', label: 'Compare' }]}
                />
              </div>
            )}
          </div>

          {isOpen && activeOffers.length > 0 && bestAprOffer && bestMonthlyOffer && bestTotalOffer && (
            <div className="mt-5 grid gap-2.5 sm:grid-cols-3">
              <div className="grain relative overflow-hidden rounded-[10px] bg-night p-4 text-cream shadow-soft sm:p-5">
                <div className="absolute -right-8 -top-10 h-28 w-28 rounded-full bg-lime/15 blur-2xl" aria-hidden="true" />
                <div className="relative">
                  <p className="flex items-center gap-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/40"><Trophy size={12} className="text-lime" /> Best APR</p>
                  <p className="num mt-2 text-[26px] font-extrabold leading-none tracking-[-0.045em] text-lime">{pct(bestAprOffer.aprBps)}</p>
                  <p className="mt-2 truncate text-[11px] font-bold text-cream/55">{bestAprOffer.lender.name} · {money(bestAprOffer.monthlyPaymentCents)}/mo · {bestAprOffer.termMonths} mo</p>
                </div>
              </div>
              <div className="rounded-[10px] border border-ink/[0.08] bg-cream p-4 sm:p-5">
                <p className="flex items-center gap-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-ink/40"><Banknote size={12} className="text-moss" /> Lowest monthly</p>
                <p className="num mt-2 text-[26px] font-extrabold leading-none tracking-[-0.045em]">{money(bestMonthlyOffer.monthlyPaymentCents)}<span className="text-[11px] font-bold text-ink/40">/mo</span></p>
                <p className="mt-2 truncate text-[11px] font-bold text-ink/45">{bestMonthlyOffer.lender.name} · {pct(bestMonthlyOffer.aprBps)} APR</p>
              </div>
              <div className="rounded-[10px] border border-ink/[0.08] bg-cream p-4 sm:p-5">
                <p className="flex items-center gap-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-ink/40"><CircleCheck size={12} className="text-moss" /> Lowest total cost</p>
                <p className="num mt-2 text-[26px] font-extrabold leading-none tracking-[-0.045em]">{money(bestTotalOffer.totalCostCents)}</p>
                <p className="mt-2 truncate text-[11px] font-bold text-ink/45">{bestTotalOffer.lender.name} · {bestTotalOffer.termMonths} mo · {pct(bestTotalOffer.aprBps)} APR</p>
              </div>
            </div>
          )}

          {isOpen && activeOffers.length > 1 && (
            <OfferComparison
              offers={activeOffers}
              currency={request.currencyCode || 'ZMW'}
              bestAprId={bestAprId}
              bestMonthlyId={bestMonthlyId}
              bestTotalId={bestTotalId}
              onCounter={(offerId) => { setCounterOfferId(offerId); selectTab('negotiation'); }}
            />
          )}
          {isOpen && activeOffers.length > 0 && (
            <div className="mt-4">
              <EarlyPayoffCalculator offers={activeOffers} currency={request.currencyCode || 'ZMW'} />
            </div>
          )}

          {/* Funded result */}
          {isFunded && acceptedOffer && (
            <div className="mt-5">
              <div className="grain relative overflow-hidden theme-night rounded-[10px] bg-ink p-6 text-cream shadow-lift sm:p-8">
                <div className="bg-grid-dark absolute inset-0 opacity-40" aria-hidden="true" />
                <div className="absolute -right-20 -top-24 h-64 w-64 rounded-full bg-lime/[0.16] blur-[90px]" aria-hidden="true" />
                <div className="relative">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="inline-flex items-center gap-2 rounded-full bg-lime px-3 py-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-ink"><Trophy size={13} /> Accepted offer</span>
                    <span className="flex items-center gap-1.5 text-[10.5px] font-bold text-cream/40"><CircleCheck size={14} className="text-lime" /> Accepted {dateTime(request.acceptedAt)}</span>
                  </div>

                  <div className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex items-center gap-3.5">
                      <InitialsAvatar name={acceptedOffer.lender.name} accent={acceptedOffer.lender.accent} size="lg" rounded="2xl" />
                      <div>
                        <p className="text-[19px] font-extrabold tracking-[-0.03em]">{acceptedOffer.lender.name}</p>
                        <p className="mt-1 flex items-center gap-1.5 text-[11.5px] font-bold text-cream/45"><BadgeCheck size={14} className="text-lime" /> {acceptedOffer.lender.type} · Registered lender</p>
                      </div>
                    </div>
                    <div className="sm:text-right">
                      <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Your APR incl. fees</p>
                      <p className="num mt-1 text-[38px] font-extrabold leading-none tracking-[-0.055em] text-lime">{pct(acceptedOffer.aprBps)}</p>
                    </div>
                  </div>

                  <div className="mt-7 grid grid-cols-2 gap-3 border-t border-white/10 pt-5 sm:grid-cols-4">
                    <div>
                      <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Monthly payment</p>
                      <p className="num mt-1.5 text-[23px] font-extrabold tracking-[-0.04em]">{money(acceptedOffer.monthlyPaymentCents)}</p>
                    </div>
                    <div>
                      <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Loan amount</p>
                      <p className="num mt-1.5 text-[23px] font-extrabold tracking-[-0.04em]">{money(acceptedOffer.amountCents)}</p>
                    </div>
                    <div>
                      <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Term</p>
                      <p className="num mt-1.5 text-[23px] font-extrabold tracking-[-0.04em]">{acceptedOffer.termMonths} <span className="text-[12px] font-bold text-cream/40">mo</span></p>
                    </div>
                    <div>
                      <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Total paid</p>
                      <p className="num mt-1.5 text-[23px] font-extrabold tracking-[-0.04em]">{money(acceptedOffer.totalCostCents)}</p>
                    </div>
                  </div>

                  {acceptedOffer.note && <p className="mt-5 border-l-2 border-lime/50 pl-3.5 text-[12.5px] font-medium italic leading-relaxed text-cream/55">“{acceptedOffer.note}”</p>}

                  <div className="mt-6 flex flex-col gap-3 rounded-[6px] border border-white/[0.08] bg-white/[0.045] p-4 sm:flex-row sm:items-center sm:justify-between">
                    <p className="flex items-start gap-2.5 text-[12px] font-semibold leading-relaxed text-cream/55">
                      <PartyPopper size={16} className="mt-0.5 shrink-0 text-lime" />
                      {request.closingCompletedAt
                        ? `${acceptedOffer.lender.name} signed the closing record and uploaded the funding proof. This deal is closed and funded.`
                        : `${acceptedOffer.lender.name} has your proof file and will contact you at your account email to complete signing and funding.`}
                    </p>
                  </div>
                </div>
              </div>

              {request.acceptedOfferId && (
                <div className="mt-5">
                  <ClosingChecklist requestId={request.id} onCompleted={() => void load()} />
                </div>
              )}

              {otherOffers.length > 0 && (
                <div className="mt-7">
                  <p className="eyebrow mb-3 text-ink/40">Other proposals · closed automatically</p>
                  <div className="space-y-2">
                    {otherOffers.map((offer) => <PastOfferRow key={offer.id} offer={offer} />)}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Open with live offers */}
          {isOpen && activeOffers.length > 0 && view === 'cards' && (
            <div className="mt-6 space-y-5">
              {sortedActive.map((offer) => (
                <OfferCard
                  key={offer.id}
                  offer={offer}
                  requestedAmountCents={request.amountCents}
                  isBestApr={offer.id === bestAprId}
                  isBestMonthly={offer.id === bestMonthlyId}
                  isBestTotal={offer.id === bestTotalId}
                  onAccept={openAccept}
                />
              ))}
            </div>
          )}

          {isOpen && activeOffers.length > 0 && view === 'table' && (
            <div className="card mt-6 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left">
                  <thead>
                    <tr className="border-b border-ink/[0.08] bg-white/55 text-[9.5px] font-extrabold uppercase tracking-[0.1em] text-ink/40">
                      <th className="py-3.5 pl-5 pr-3">Lender &amp; APR</th>
                      <th className="px-3 py-3.5 text-right">Monthly</th>
                      <th className="px-3 py-3.5 text-right">Amount · term</th>
                      <th className="px-3 py-3.5 text-right">Total paid</th>
                      <th className="py-3.5 pl-3 pr-5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-ink/[0.06]">
                    {sortedActive.map((offer) => (
                      <tr key={offer.id} className={offer.id === bestAprId ? 'bg-lime-soft/25' : 'bg-cream'}>
                        <td className="py-4 pl-5 pr-3">
                          <div className="flex items-center gap-3">
                            <InitialsAvatar name={offer.lender.name} accent={offer.lender.accent} size="sm" rounded="2xl" />
                            <div className="min-w-0">
                              <p className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-extrabold tracking-[-0.015em]">
                                {offer.lender.name}
                                {offer.id === bestAprId && <span className="rounded-full bg-lime px-2 py-0.5 text-[8.5px] font-extrabold uppercase tracking-[0.08em] text-ink">Best APR</span>}
                              </p>
                              <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[10.5px] font-semibold text-ink/40">
                                <span className="num font-extrabold text-ink/65">{pct(offer.aprBps)} APR</span>
                                <span>· {pct(offer.feeBps, 1)} fee</span>
                                <span>· {offer.lender.type}</span>
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="num px-3 py-4 text-right text-[14px] font-extrabold">{money(offer.monthlyPaymentCents)}</td>
                        <td className="num px-3 py-4 text-right">
                          <p className="text-[13px] font-extrabold">{money(offer.amountCents)}</p>
                          <p className="mt-0.5 text-[10px] font-semibold text-ink/40">{offer.termMonths} months</p>
                        </td>
                        <td className="num px-3 py-4 text-right">
                          <p className="text-[13px] font-extrabold">{money(offer.totalCostCents)}</p>
                          <p className="mt-0.5 text-[10px] font-semibold text-ink/40">{money(offer.totalInterestCents)} interest</p>
                        </td>
                        <td className="py-4 pl-3 pr-5 text-right">
                          <Button size="sm" onClick={() => openAccept(offer)}>Accept</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center gap-2 border-t border-ink/[0.07] bg-white/40 px-5 py-3 text-[10.5px] font-semibold text-ink/40">
                <Info size={13} /> APR includes the origination fee. Total paid = all monthly payments + origination fee.
              </div>
            </div>
          )}

          {/* Empty / closed states */}
          {isOpen && activeOffers.length === 0 && (
            <div className="card mt-6 flex flex-col items-center px-6 py-12 text-center">
              <div className="relative flex h-20 w-20 items-center justify-center">
                <span className="absolute inset-0 rounded-full border border-ink/10" />
                <span className="absolute inset-2.5 rounded-full border border-ink/10" />
                <span className="pulse-dot absolute inset-5 rounded-full bg-lime" />
                <Landmark size={18} className="relative text-ink" />
              </div>
              <h3 className="mt-4 text-[21px] font-extrabold tracking-[-0.035em]">Lenders are reading your file.</h3>
              <p className="mt-2 max-w-md text-[13px] font-medium leading-relaxed text-ink/50">
                {firstLook.state === 'unclaimed'
                  ? 'As soon as a registered lender claims the first look, they get 15 minutes to bid before everyone else can join.'
                  : firstLook.state === 'active'
                    ? `${firstLook.claimedByName} is reading now. If they do not bid within 15 minutes, the request opens to every lender anyway.`
                    : 'The table is open to every registered lender. Your first real proposal will appear here the moment it lands.'}
              </p>
              <p className="mt-4 flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.1em] text-ink/35">
                <RefreshCw size={12} /> Checking for new offers automatically
              </p>
            </div>
          )}

          {!isOpen && !isFunded && (
            <div className="card mt-6 flex flex-col items-center px-6 py-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-ink/[0.06] text-ink/45"><Hourglass size={21} /></span>
              <h3 className="mt-4 text-[21px] font-extrabold tracking-[-0.035em]">
                {request.status === 'withdrawn' ? 'You withdrew this request.' : 'This request expired.'}
              </h3>
              <p className="mt-2 max-w-md text-[13px] font-medium leading-relaxed text-ink/50">
                {request.status === 'withdrawn'
                  ? 'Lenders with live proposals were notified and their offers were closed. Your documents stayed in your vault.'
                  : 'The offer window closed before an offer was accepted. You can publish a fresh request with the same proof file in under a minute.'}
              </p>
              <Link to="/app/requests/new" className="btn btn-primary mt-5"><Zap size={15} /> Publish a new request</Link>
            </div>
          )}

          {!isOpen && !isFunded && offers.length > 0 && (
            <div className="mt-7">
              <p className="eyebrow mb-3 text-ink/40">Proposal history</p>
              <div className="space-y-2">
                {offers.map((offer) => <PastOfferRow key={offer.id} offer={offer} />)}
              </div>
            </div>
          )}
          <div className="mt-6 flex items-start gap-2.5 rounded-[10px] border border-ink/[0.07] bg-white/40 px-4 py-3.5 text-[11px] font-medium leading-relaxed text-ink/45">
            <Info size={14} className="mt-0.5 shrink-0" />
            Offers are sorted by the numbers you choose. Vouch never takes a fee from borrowers or moves a lender up the list.
          </div>
        </div>

        {/* Panel: Negotiation */}
        <div role="tabpanel" id="panel-negotiation" aria-labelledby="tab-negotiation" hidden={tab !== 'negotiation'} className="min-w-0">
          <TabIntro
            icon={ArrowLeftRight}
            eyebrow="Negotiation room"
            title="Better terms start with a clear ask."
            description="Counter an offer with a clear amount, rate, term, fee, and note. Accepted terms replace the lender’s live proposal. Declined asks leave the original offer in place."
          />
          {isOpen && activeOffers.length > 0 ? (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
              <NegotiationPanel requestId={request.id} role="borrower" offers={activeOffers} onUpdated={() => void load()} initialOfferId={counterOfferId} />
              <aside className="card p-5">
                <p className="eyebrow text-ink/40">Negotiation playbook</p>
                <h3 className="mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">Three moves to a better deal.</h3>
                <ol className="mt-4 space-y-3.5">
                  <li className="flex gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-lime text-[11px] font-extrabold text-ink">1</span>
                    <div>
                      <p className="text-[12px] font-extrabold">Ask with numbers</p>
                      <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed text-ink/45">Name the amount, rate, term, and fee you want. Add one clear reason.</p>
                    </div>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-sky text-[11px] font-extrabold text-ink">2</span>
                    <div>
                      <p className="text-[12px] font-extrabold">Lender answers</p>
                      <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed text-ink/45">An accepted counter replaces their live proposal at once. A decline keeps the old offer on the table.</p>
                    </div>
                  </li>
                  <li className="flex gap-3">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-lime text-[11px] font-extrabold text-ink">3</span>
                    <div>
                      <p className="text-[12px] font-extrabold">Compare again</p>
                      <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed text-ink/45">Return to The table to check every updated offer ranked by APR, monthly payment, and total cost.</p>
                    </div>
                  </li>
                </ol>
                <div className="mt-4 rounded-[6px] border border-ink/[0.07] bg-paper px-3.5 py-3 text-[11px] font-medium leading-relaxed text-ink/45">
                  Every request and reply stays on the record. Keep it clear and polite so the lender can act fast.
                </div>
                <button type="button" onClick={() => selectTab('proposals')} className="btn btn-outline btn-sm mt-4"><Gavel size={13} /> Back to the table</button>
              </aside>
            </div>
          ) : (
            <div className="card flex flex-col items-center px-6 py-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-night text-lime"><ArrowLeftRight size={20} /></span>
              <h3 className="mt-4 text-[20px] font-extrabold tracking-[-0.03em]">
                {isOpen ? 'Negotiation opens with your first live proposal.' : isFunded ? 'This deal is funded. Terms are locked in.' : 'Negotiation is closed for this request.'}
              </h3>
              <p className="mt-2 max-w-md text-[13px] font-medium leading-relaxed text-ink/50">
                {isOpen
                  ? 'When a lender sends a proposal, you can ask for a lower rate, a longer term, or a different fee here.'
                  : isFunded
                    ? 'You accepted the winning offer. Use Live chat to plan the closing steps with your lender.'
                    : 'This request is no longer open, so there are no live terms to negotiate.'}
              </p>
              {isOpen && (
                <button type="button" onClick={() => selectTab('proposals')} className="btn btn-outline btn-sm mt-5"><Gavel size={13} /> See live proposals</button>
              )}
            </div>
          )}
        </div>

        {/* Panel: Live chat */}
        <div role="tabpanel" id="panel-chat" aria-labelledby="tab-chat" hidden={tab !== 'chat'} className="min-w-0">
          <TabIntro
            icon={MessageSquare}
            eyebrow="Private deal chat"
            title="Talk terms. Keep proof close."
            description="Encrypted deal chat with each lender. Messages lock to your devices, and any proof you attach opens as a watermarked preview."
            right={offers.length > 0 ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-mint-border bg-mint-bg px-3 py-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-mint-fg">
                <ShieldCheck size={12} /> End-to-end encrypted
              </span>
            ) : undefined}
          />
          {offers.length > 0 ? (
            <ChatPanel requestId={request.id} role="borrower" expanded />
          ) : (
            <div className="card flex flex-col items-center px-6 py-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-night text-lime"><MessageSquare size={20} /></span>
              <h3 className="mt-4 text-[20px] font-extrabold tracking-[-0.03em]">Chat opens when a proposal lands.</h3>
              <p className="mt-2 max-w-md text-[13px] font-medium leading-relaxed text-ink/50">
                Each lender gets a separate encrypted thread. Talk terms, ask questions, and share proof without leaving Vouch.
              </p>
              {isOpen && (
                <button type="button" onClick={() => selectTab('proposals')} className="btn btn-outline btn-sm mt-5"><Gavel size={13} /> Back to the table</button>
              )}
            </div>
          )}
        </div>

        {/* Panel: Proof file */}
        <div role="tabpanel" id="panel-proof" aria-labelledby="tab-proof" hidden={tab !== 'proof'} className="min-w-0">
          <TabIntro
            icon={ShieldCheck}
            eyebrow="Your proof file"
            title={`${documents.length} ${documents.length === 1 ? 'document' : 'documents'} attached`}
            description="Your evidence stays in the encrypted vault. Lenders only open watermarked copies under the access rules below."
            right={documents.length > 0 ? (
              <Link to="/app/documents" className="inline-flex h-9 items-center gap-1.5 rounded-full border border-ink/10 bg-white px-4 text-[11.5px] font-extrabold text-ink transition hover:border-ink/25">
                Manage vault <ArrowUpRight size={13} />
              </Link>
            ) : undefined}
          />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
            <section className="card p-5 sm:p-6">
              {documents.length === 0 ? (
                <div className="flex flex-col items-center px-4 py-9 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-night text-lime"><FileText size={20} /></span>
                  <h3 className="mt-4 text-[19px] font-extrabold tracking-[-0.03em]">No proof attached yet.</h3>
                  <p className="mt-2 max-w-md text-[12.5px] font-medium leading-relaxed text-ink/50">Add payslips, a signed contract, or bank statements so lenders can price your file with confidence.</p>
                  <Link to="/app/documents" className="btn btn-primary btn-sm mt-4">Open document vault <ArrowUpRight size={13} /></Link>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {documents.map((doc) => {
                    const style = DOC_STYLE[doc.kind] || DOC_STYLE.other;
                    const Icon = style.icon;
                    return (
                      <div key={doc.id} className="flex flex-col gap-3 rounded-[8px] border border-ink/[0.07] bg-white p-3.5 transition hover:border-ink/20 hover:shadow-soft sm:flex-row sm:items-center">
                        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[7px] ${style.bg}`}><Icon size={18} /></span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-extrabold tracking-[-0.015em]">{doc.title}</p>
                          <p className="mt-1 text-[10.5px] font-semibold text-ink/40">{kindLabel(doc.kind)} · {formatBytes(doc.sizeBytes)}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="hidden items-center gap-1 rounded-full border border-ink/10 bg-paper px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40 sm:inline-flex"><Eye size={11} /> Watermarked</span>
                          <button
                            type="button"
                            onClick={() => void openDocument(doc.id, request.ref).catch((err) => toast(errorMessage(err), 'error'))}
                            className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-ink/10 bg-white px-3.5 text-[11px] font-extrabold text-ink transition hover:bg-night hover:text-lime"
                            aria-label={`Preview ${doc.title} (watermarked, 5-minute link)`}
                          >
                            <Eye size={13} /> Preview
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
            <aside className="space-y-4">
              <section className="card p-5">
                <p className="eyebrow text-ink/40">Access rules</p>
                <h3 className="mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">Protected by default.</h3>
                <ul className="mt-4 space-y-3 text-[11.5px] font-medium leading-relaxed text-ink/55">
                  <li className="flex gap-2.5"><LockKeyhole size={14} className="mt-0.5 shrink-0 text-ink/35" /> Lenders can open these only while holding the first look, once bidding opens, or after you accept their offer.</li>
                  <li className="flex gap-2.5"><Eye size={14} className="mt-0.5 shrink-0 text-ink/35" /> Every preview is watermarked and uses a link that expires after 5 minutes.</li>
                  <li className="flex gap-2.5"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-ink/35" /> Files stay in your encrypted vault even if a request closes.</li>
                </ul>
                <Link to="/app/documents" className="mt-4 inline-flex items-center gap-1 text-[11.5px] font-extrabold text-ink transition hover:gap-2">
                  Manage vault <ArrowUpRight size={13} />
                </Link>
              </section>
              <div className="flex items-start gap-2.5 rounded-[10px] border border-ink/[0.07] bg-white/40 px-4 py-3.5 text-[11px] font-medium leading-relaxed text-ink/45">
                <Info size={14} className="mt-0.5 shrink-0" /> Strong proof helps lenders price your request with confidence and answer faster.
              </div>
            </aside>
          </div>
        </div>

        {/* Panel: Timeline */}
        <div role="tabpanel" id="panel-timeline" aria-labelledby="tab-timeline" hidden={tab !== 'timeline'} className="min-w-0">
          <TabIntro
            icon={Clock3}
            eyebrow="Request timeline"
            title="Every move, on record."
            description="A time-stamped record of everything that happens on this request."
            right={(
              <span className="inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-white px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink/45">
                <Clock3 size={12} /> {events.length} {events.length === 1 ? 'event' : 'events'}
              </span>
            )}
          />
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
            <section className="card p-5 sm:p-6">
              {events.length === 0 ? (
                <div className="flex flex-col items-center px-4 py-9 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-night text-lime"><Clock3 size={20} /></span>
                  <h3 className="mt-4 text-[19px] font-extrabold tracking-[-0.03em]">No events recorded yet.</h3>
                  <p className="mt-2 max-w-md text-[12.5px] font-medium leading-relaxed text-ink/50">New activity on this request will appear here with an exact time stamp.</p>
                </div>
              ) : (
                <div>
                  {[...events].reverse().map((event: EventItem, index, list) => {
                    const style = eventStyle(event.type);
                    const Icon = style.icon;
                    return (
                      <div key={event.id} className="relative flex gap-3.5 pb-6 last:pb-0">
                        {index < list.length - 1 && <span className="absolute left-[17px] top-9 h-[calc(100%-28px)] w-px bg-ink/10" aria-hidden="true" />}
                        <span className={`relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${style.bg}`}><Icon size={15} strokeWidth={2.2} /></span>
                        <div className="min-w-0 flex-1 pt-0.5">
                          <p className="text-[12.5px] font-semibold leading-relaxed text-ink/70">{event.text}</p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink/30">
                            <span title={dateTime(event.createdAt)}>{timeAgo(event.createdAt)}</span>
                            <span aria-hidden="true">·</span>
                            <span className="normal-case tracking-normal">{dateTime(event.createdAt)}</span>
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
            <aside className="space-y-4">
              <section className="card p-5">
                <p className="eyebrow text-ink/40">Request facts</p>
                <h3 className="mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">The file at a glance.</h3>
                <dl className="mt-4 space-y-3 text-[11.5px]">
                  <div className="flex items-center justify-between gap-3 border-b border-ink/[0.06] pb-3">
                    <dt className="font-bold text-ink/40">Status</dt>
                    <dd><Badge tone={isFunded ? 'green' : isOpen ? 'lime' : 'neutral'} dot>{requestStatusLabel(request.status)}</Badge></dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 border-b border-ink/[0.06] pb-3">
                    <dt className="font-bold text-ink/40">Published</dt>
                    <dd className="text-right font-extrabold text-ink/75">{dateTime(request.publishedAt)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 border-b border-ink/[0.06] pb-3">
                    <dt className="font-bold text-ink/40">Offer window closes</dt>
                    <dd className="text-right font-extrabold text-ink/75">{dateTime(request.expiresAt)}</dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 border-b border-ink/[0.06] pb-3">
                    <dt className="font-bold text-ink/40">First look</dt>
                    <dd className="text-right font-extrabold text-ink/75">
                      {firstLook.state === 'active' && firstLook.claimedByName
                        ? `${firstLook.claimedByName} claimed it`
                        : firstLook.state === 'unclaimed'
                          ? 'Waiting for a lender'
                          : firstLook.state === 'expired'
                            ? 'Open bidding'
                            : '—'}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-3 border-b border-ink/[0.06] pb-3">
                    <dt className="font-bold text-ink/40">Proposals received</dt>
                    <dd className="text-right font-extrabold text-ink/75">{offers.length}</dd>
                  </div>
                  {acceptedOffer ? (
                    <div className="flex items-center justify-between gap-3">
                      <dt className="font-bold text-ink/40">Winning lender</dt>
                      <dd className="text-right font-extrabold text-ink/75">{acceptedOffer.lender.name}</dd>
                    </div>
                  ) : null}
                </dl>
              </section>
              <div className="flex items-start gap-2.5 rounded-[10px] border border-ink/[0.07] bg-white/40 px-4 py-3.5 text-[11px] font-medium leading-relaxed text-ink/45">
                <Info size={14} className="mt-0.5 shrink-0" /> Every entry is locked to the request record. Vouch operations can review these events if a dispute opens.
              </div>
            </aside>
          </div>
        </div>
      </div>

      {/* Accept confirmation */}
      <Modal
        open={accepting !== null}
        onClose={() => { if (!acceptBusy) setAccepting(null); }}
        eyebrow="Final step"
        title="Accept this offer?"
        maxWidth="max-w-[520px]"
      >
        {accepting && (
          <>
            <div className="flex items-center gap-3 rounded-[10px] border border-ink/[0.08] bg-white p-4">
              <InitialsAvatar name={accepting.lender.name} accent={accepting.lender.accent} rounded="2xl" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-extrabold tracking-[-0.015em]">{accepting.lender.name}</p>
                <p className="mt-0.5 text-[11px] font-bold text-ink/40">{accepting.lender.type} · {accepting.termMonths} months</p>
              </div>
              <div className="text-right">
                <p className="num text-[22px] font-extrabold leading-none tracking-[-0.04em]">{pct(accepting.aprBps)}</p>
                <p className="mt-1 text-[9.5px] font-bold uppercase tracking-[0.08em] text-ink/35">APR incl. fees</p>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              <div className="rounded-[6px] bg-white px-3.5 py-3">
                <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Monthly</p>
                <p className="num mt-1 text-[16px] font-extrabold tracking-[-0.03em]">{money(accepting.monthlyPaymentCents)}</p>
              </div>
              <div className="rounded-[6px] bg-white px-3.5 py-3">
                <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Loan amount</p>
                <p className="num mt-1 text-[16px] font-extrabold tracking-[-0.03em]">{money(accepting.amountCents)}</p>
              </div>
              <div className="rounded-[6px] bg-white px-3.5 py-3">
                <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Total paid</p>
                <p className="num mt-1 text-[16px] font-extrabold tracking-[-0.03em]">{money(accepting.totalCostCents)}</p>
              </div>
            </div>

            <div className="mt-4 flex items-start gap-2.5 rounded-[6px] border border-warn-border bg-warn-soft-bg px-4 py-3.5 text-[12px] font-semibold leading-relaxed text-warn-fg">
              <Info size={16} className="mt-0.5 shrink-0" />
              <span>Once you accept, the request closes instantly. Every other proposal is declined, and the deal is funded in your name. This cannot be undone.</span>
            </div>

            {acceptError && (
              <div className="mt-4 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert">
                <CircleAlert size={16} className="mt-0.5 shrink-0" /><span>{acceptError}</span>
              </div>
            )}

            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="ghost" onClick={() => setAccepting(null)} disabled={acceptBusy}>Not yet</Button>
              <Button onClick={() => void confirmAccept()} loading={acceptBusy}>
                {acceptBusy ? 'Closing the deal…' : 'Accept and fund the loan'} {!acceptBusy && <ArrowRight size={16} />}
              </Button>
            </div>
          </>
        )}
      </Modal>

      {/* Funded celebration */}
      <Modal
        open={fundedOffer !== null}
        onClose={() => setFundedOffer(null)}
        maxWidth="max-w-[480px]"
      >
        {fundedOffer && (
          <div className="text-center">
            <div className="relative mx-auto flex h-20 w-20 items-center justify-center">
              <span className="absolute inset-0 rounded-full bg-lime/35" />
              <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-night text-lime"><Trophy size={25} /></span>
            </div>
            <p className="eyebrow mt-5 text-ink/40">Deal funded</p>
            <h2 className="display mt-2 text-[42px] leading-none">You chose. They won. <em>You win too.</em></h2>
            <p className="mx-auto mt-4 max-w-sm text-[13px] font-medium leading-relaxed text-ink/50">
              You accepted <span className="font-extrabold text-ink">{fundedOffer.lender.name}</span>’s proposal for <span className="font-extrabold text-ink">{money(fundedOffer.amountCents)}</span> at {pct(fundedOffer.aprBps)} APR. Every other proposal has been closed automatically.
            </p>
            <div className="mt-5 grid grid-cols-3 gap-2 rounded-[10px] border border-ink/[0.08] bg-white p-3.5">
              <div>
                <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Monthly</p>
                <p className="num mt-1 text-[17px] font-extrabold tracking-[-0.035em]">{money(fundedOffer.monthlyPaymentCents)}</p>
              </div>
              <div>
                <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Term</p>
                <p className="num mt-1 text-[17px] font-extrabold tracking-[-0.035em]">{fundedOffer.termMonths} mo</p>
              </div>
              <div>
                <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Total paid</p>
                <p className="num mt-1 text-[17px] font-extrabold tracking-[-0.035em]">{money(fundedOffer.totalCostCents)}</p>
              </div>
            </div>
            <Button className="mt-6 w-full" onClick={() => setFundedOffer(null)}>See the funded request <ArrowRight size={16} /></Button>
            <p className="mt-3 text-[11px] font-semibold text-ink/40">{fundedOffer.lender.name} will contact you at your account email to finish signing and funding.</p>
          </div>
        )}
      </Modal>

      {/* Withdraw confirmation */}
      <Modal
        open={withdrawOpen}
        onClose={() => { if (!withdrawBusy) setWithdrawOpen(false); }}
        eyebrow="Close request"
        title="Withdraw this request?"
        maxWidth="max-w-md"
      >
        <p className="text-[13px] font-medium leading-relaxed text-ink/55">
          Your request will disappear from the deal market. Any lender with a live proposal will be notified and that proposal will close. Your proof documents stay in your vault.
        </p>
        {withdrawError && (
          <div className="mt-4 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert">
            <CircleAlert size={16} className="mt-0.5 shrink-0" /><span>{withdrawError}</span>
          </div>
        )}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => setWithdrawOpen(false)} disabled={withdrawBusy}>Keep it open</Button>
          <Button variant="danger" onClick={() => void confirmWithdraw()} loading={withdrawBusy}>
            {withdrawBusy ? 'Withdrawing…' : 'Withdraw request'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
