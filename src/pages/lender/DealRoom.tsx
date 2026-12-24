import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, ArrowUpRight, BadgeCheck, Banknote, BriefcaseBusiness, Building2, CalendarClock, Check,
  CircleAlert, CircleCheck, CircleX, Clock3, Eye, FileCheck2, FileText, Gavel, Info, Landmark,
  LockKeyhole, MapPin, Send, ShieldCheck, Timer, Trophy, Zap,
} from 'lucide-react';
import { Badge, Button, InitialsAvatar, Modal, PageLoader } from '../../components/ui';
import { Countdown } from '../../components/Countdown';
import { ClosingChecklist } from '../../components/ClosingChecklist';
import { NegotiationPanel } from '../../components/Negotiation';
import { ChatPanel } from '../../components/ChatPanel';
import { DealNotes, OfferTemplatePicker } from '../../components/LenderTools';
import { notifyConsentsChanged } from '../../components/DisclosureNotice';
import { openDocument } from '../../lib/docs';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { can } from '../../lib/rbac';
import { api, errorMessage } from '../../lib/api';
import { offerMath } from '../../lib/finance';
import { dateShort, dateTime, formatBytes, kindLabel, money, pct, requestStatusLabel, timeAgo } from '../../lib/format';
import type { DocumentKind, LenderRequestDetail, Offer, RequestDetail } from '../../lib/types';

const TERMS = [12, 24, 36, 48, 60, 72];
const VALID_OPTIONS = [24, 48, 72];
const FUND_OPTIONS = [
  { label: 'Full ask', percent: 100 },
  { label: '95%', percent: 95 },
  { label: '90%', percent: 90 },
  { label: '75%', percent: 75 },
];
const DOC_STYLE: Record<DocumentKind, { bg: string; icon: typeof FileText }> = {
  payslip: { bg: 'bg-lime text-ink', icon: Banknote },
  contract: { bg: 'bg-sky text-ink', icon: FileText },
  deal: { bg: 'bg-peach text-ink', icon: FileCheck2 },
  bank_statement: { bg: 'bg-lavender text-ink', icon: FileText },
  other: { bg: 'bg-ink/[0.07] text-ink/60', icon: FileText },
};

function offerStatusTone(status: string): 'lime' | 'green' | 'neutral' | 'danger' {
  if (status === 'active') return 'lime';
  if (status === 'accepted') return 'green';
  if (status === 'declined') return 'danger';
  return 'neutral';
}

function offerStatusText(status: string): string {
  if (status === 'active') return 'Live';
  if (status === 'accepted') return 'Accepted';
  if (status === 'declined') return 'Not chosen';
  if (status === 'expired') return 'Expired';
  if (status === 'withdrawn') return 'Withdrawn';
  return status;
}

function PreviousOfferCard({ offer, requestClosed }: { offer: Offer; requestClosed?: boolean }) {
  const label = offer.status === 'declined' && requestClosed ? 'Funded elsewhere' : offerStatusText(offer.status);
  return (
    <section className="card p-6 sm:p-7">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="eyebrow text-ink/40">Your last proposal</p>
          <h3 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">The terms you offered.</h3>
        </div>
        <Badge tone={offerStatusTone(offer.status)}>{label}</Badge>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-[6px] border border-ink/[0.07] bg-ink/[0.07] sm:grid-cols-4">
        <div className="bg-white/80 px-4 py-3.5">
          <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">APR</p>
          <p className="num mt-1.5 text-[18px] font-extrabold tracking-[-0.035em]">{pct(offer.aprBps)}</p>
        </div>
        <div className="bg-white/80 px-4 py-3.5">
          <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Monthly</p>
          <p className="num mt-1.5 text-[18px] font-extrabold tracking-[-0.035em]">{money(offer.monthlyPaymentCents)}</p>
        </div>
        <div className="bg-white/80 px-4 py-3.5">
          <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Amount</p>
          <p className="num mt-1.5 text-[18px] font-extrabold tracking-[-0.035em]">{money(offer.amountCents)}</p>
        </div>
        <div className="bg-white/80 px-4 py-3.5">
          <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Term</p>
          <p className="num mt-1.5 text-[18px] font-extrabold tracking-[-0.035em]">{offer.termMonths} mo</p>
        </div>
      </div>
    </section>
  );
}

export default function LenderDealRoom() {
  const { id } = useParams();
  const { toast } = useToast();
  const { me } = useAuth();

  const [data, setData] = useState<LenderRequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [claimBusy, setClaimBusy] = useState(false);
  const [amountCents, setAmountCents] = useState(0);
  const [rate, setRate] = useState(9.9);
  const [term, setTerm] = useState(36);
  const [fee, setFee] = useState(1.5);
  const [validHours, setValidHours] = useState(24);
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawBusy, setWithdrawBusy] = useState(false);
  const [withdrawError, setWithdrawError] = useState('');

  const formInitialized = useRef(false);
  const hydratedOfferId = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const result = await api<RequestDetail>(`/api/requests/${id}`);
      if (result.role !== 'lender') {
        setError('This request is not available in the lender workspace.');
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
    setError('');
    setFormError('');
    setClaimBusy(false);
    setSubmitting(false);
    setWithdrawOpen(false);
    setAmountCents(0);
    setRate(9.9);
    setTerm(36);
    setFee(1.5);
    setValidHours(24);
    setNote('');
    formInitialized.current = false;
    hydratedOfferId.current = null;
    void load();
    const timer = window.setInterval(() => void load(), 5000);
    return () => window.clearInterval(timer);
  }, [load]);

  // Hydrate the proposal form from the borrower's ask, then from this lender's live proposal.
  useEffect(() => {
    if (!data || data.role !== 'lender') return;
    const request = data.request;
    if (!formInitialized.current) {
      formInitialized.current = true;
      setAmountCents(request.amountCents);
      setRate(9.9);
      setTerm(TERMS.includes(request.termMonths) ? request.termMonths : 36);
    }
    const offer = data.ownOffer;
    if (offer && offer.status === 'active' && hydratedOfferId.current !== offer.id) {
      hydratedOfferId.current = offer.id;
      setAmountCents(offer.amountCents);
      setRate(offer.rateBps / 100);
      setTerm(offer.termMonths);
      setFee(offer.feeBps / 100);
      setValidHours(24);
      setNote(offer.note || '');
      setFormError('');
    }
  }, [data]);

  const rateBps = Math.round(rate * 100);
  const feeBps = Math.round(fee * 100);
  const math = useMemo(() => offerMath(amountCents, rateBps, term, feeBps), [amountCents, rateBps, term, feeBps]);

  if (loading && !data) return <PageLoader label="Opening the deal room" />;

  if (!data) {
    return (
      <div className="card flex flex-col items-center px-6 py-14 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-coral-soft text-coral-soft-fg"><CircleAlert size={22} /></span>
        <h2 className="mt-4 text-[20px] font-extrabold tracking-[-0.03em]">We couldn’t open this deal</h2>
        <p className="mt-2 max-w-md text-[13px] font-medium text-ink/50">{error || 'This request may no longer exist.'}</p>
        <Link to="/lender/market" className="btn btn-primary mt-5"><ArrowLeft size={15} /> Back to deal market</Link>
      </div>
    );
  }

  const { request, documents } = data;
  const allowClaim = can(me?.user.role, 'market.claim');
  const allowBid = can(me?.user.role, 'offer.submit');
  const allowWithdraw = can(me?.user.role, 'offer.withdraw');
  const canClaimNow = data.canClaim && allowClaim;
  const canBidNow = data.canBid && allowBid;
  const fl = request.firstLook;
  const applicant = request.applicant;
  const isOpen = request.status === 'open';
  const isFunded = request.status === 'funded';
  const isWinner = isFunded && documents.access && Boolean(applicant.name);
  const activeOwnOffer = data.ownOffer && data.ownOffer.status === 'active' ? data.ownOffer : null;
  const pastOwnOffer = data.ownOffer && data.ownOffer.status !== 'active' ? data.ownOffer : null;
  const minAmountCents = Math.max(100, Math.ceil((request.amountCents * 0.5) / 100) * 100);
  const amountPercent = request.amountCents ? (amountCents / request.amountCents) * 100 : 100;
  const suffix = applicant.alias.replace('Applicant #', '');
  const firstName = applicant.name?.split(' ')[0] || 'the borrower';

  function centsForPercent(percent: number): number {
    const cents = Math.round((request.amountCents * percent) / 100 / 100) * 100;
    return Math.min(request.amountCents, Math.max(minAmountCents, cents));
  }

  async function handleClaim() {
    if (!can(me?.user.role, 'market.claim')) {
      toast('Your role does not include permission to claim a first look.', 'error');
      return;
    }
    setClaimBusy(true);
    try {
      await api(`/api/requests/${request.id}/claim`, { method: 'POST' });
      toast('First look claimed. You have 15 minutes to bid before every other lender.', 'success');
      await load();
    } catch (err) {
      const message = errorMessage(err);
      if (message.includes('Lender Disclosures')) notifyConsentsChanged();
      toast(message, 'error');
      await load();
    } finally {
      setClaimBusy(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError('');
    if (!data?.canBid || !can(me?.user.role, 'offer.submit')) {
      setFormError(data?.bidBlockReason || 'Bidding is not open for your institution right now.');
      return;
    }
    if (amountCents < minAmountCents || amountCents > request.amountCents) {
      setFormError('Choose an amount between 50% and 100% of the requested amount.');
      return;
    }
    if (rate < 3 || rate > 35) {
      setFormError('Choose an interest rate between 3% and 35%.');
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        amountCents,
        rateBps,
        termMonths: term,
        feeBps,
        note: note.trim(),
        validHours,
      };
      if (activeOwnOffer) {
        await api(`/api/offers/${activeOwnOffer.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast('Proposal updated. The borrower has your new terms.', 'success');
      } else {
        await api(`/api/requests/${request.id}/offers`, { method: 'POST', body: JSON.stringify(payload) });
        toast('Proposal submitted. The borrower has been notified.', 'success');
      }
      hydratedOfferId.current = null;
      await load();
    } catch (err) {
      const message = errorMessage(err);
      if (message.includes('Lender Disclosures')) notifyConsentsChanged();
      setFormError(message);
      await load();
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmWithdraw() {
    if (!activeOwnOffer) return;
    setWithdrawBusy(true);
    setWithdrawError('');
    try {
      await api(`/api/offers/${activeOwnOffer.id}/withdraw`, { method: 'POST' });
      setWithdrawOpen(false);
      hydratedOfferId.current = null;
      await load();
      toast('Proposal withdrawn. You can submit fresh terms while the request stays open.', 'info');
    } catch (err) {
      setWithdrawError(errorMessage(err));
    } finally {
      setWithdrawBusy(false);
    }
  }

  return (
    <div>
      <Link to="/lender/market" className="inline-flex items-center gap-1.5 text-[12px] font-bold text-ink/45 transition hover:text-ink">
        <ArrowLeft size={14} /> Back to deal market
      </Link>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Badge tone={isFunded ? 'green' : isOpen ? 'lime' : 'neutral'} dot>{requestStatusLabel(request.status)}</Badge>
        {isOpen && fl.state === 'unclaimed' && <Badge tone="lime">First look open</Badge>}
        {isOpen && fl.state === 'active' && <Badge tone="coral" dot>{fl.claimedByYou ? 'Your first look' : 'First look in progress'}</Badge>}
        {isOpen && fl.state === 'expired' && <Badge tone="sky" dot>Open bidding</Badge>}
        <Badge tone="outline">{request.purposeCategory}</Badge>
        <span className="font-mono text-[10.5px] tracking-[0.08em] text-ink/35">{request.ref}</span>
      </div>

      <div className="mt-4 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-3xl">
          <h1 className="display text-[clamp(2.6rem,5vw,4.7rem)] leading-[0.94]">{request.title}.</h1>
          <p className="mt-4 text-[12.5px] font-bold text-ink/40">
            {request.purposeCategory} · {request.termMonths} months requested · published {timeAgo(request.publishedAt)}
          </p>
        </div>
        <div className="flex shrink-0 items-end gap-5 sm:gap-7">
          <div>
            <p className="num text-[33px] font-extrabold leading-none tracking-[-0.05em]">{money(request.amountCents)}</p>
            <p className="mt-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/35">Requested amount</p>
          </div>
          <span className="mb-1 h-9 w-px bg-ink/10" />
          <div>
            <p className="num text-[33px] font-extrabold leading-none tracking-[-0.05em]">{request.termMonths}<span className="text-[17px] font-bold text-ink/40"> mo</span></p>
            <p className="mt-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/35">Requested term</p>
          </div>
        </div>
      </div>

      {/* Status banners */}
      {isOpen && canClaimNow && (
        <div className="mt-7 flex flex-col gap-4 rounded-[10px] bg-lime p-5 text-ink shadow-soft sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><Timer size={21} strokeWidth={2.2} /></span>
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink/50">First come, first served</p>
              <p className="mt-1 text-[19px] font-extrabold leading-tight tracking-[-0.03em]">Be first at the table.</p>
              <p className="mt-1.5 max-w-xl text-[12.5px] font-semibold leading-relaxed text-ink/60">
                Claim the 15-minute first look to unlock all {documents.count} {documents.count === 1 ? 'document' : 'documents'} and submit the opening proposal before other lenders can bid.
              </p>
            </div>
          </div>
          <Button onClick={() => void handleClaim()} loading={claimBusy} className="shrink-0">
            {claimBusy ? 'Claiming…' : 'Claim first look'} {!claimBusy && <Timer size={15} />}
          </Button>
        </div>
      )}

      {isOpen && fl.state === 'active' && fl.claimedByYou && (
        <div className="theme-night grain relative mt-7 flex flex-col gap-4 overflow-hidden rounded-[10px] bg-ink p-5 text-cream shadow-lift sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="bg-grid-dark absolute inset-0 opacity-35" aria-hidden="true" />
          <div className="relative flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-lime text-ink"><Timer size={21} strokeWidth={2.2} /></span>
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-lime">Your first look is live</p>
              <p className="mt-1 text-[19px] font-extrabold leading-tight tracking-[-0.03em]">You have the table to yourself.</p>
              <p className="mt-1.5 max-w-xl text-[12.5px] font-medium leading-relaxed text-cream/50">
                The documents are unlocked for your team only. Submit your opening proposal now — other lenders can bid the moment the clock runs out.
              </p>
            </div>
          </div>
          <div className="relative flex shrink-0 items-center gap-3 rounded-[6px] border border-white/10 bg-white/[0.055] px-4 py-3">
            <div className="text-right">
              <p className="text-[9px] font-extrabold uppercase tracking-[0.11em] text-cream/40">Window closes in</p>
              <Countdown to={fl.expiresAt} mode="clock" onEnd={() => void load()} className="text-[27px] font-extrabold leading-tight tracking-[-0.04em] text-lime" />
            </div>
          </div>
        </div>
      )}

      {isOpen && fl.state === 'active' && !fl.claimedByYou && (
        <div className="mt-7 flex flex-col gap-4 rounded-[10px] border border-info-border bg-info-bg p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
          <div className="flex items-start gap-4">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><Timer size={21} strokeWidth={2.2} /></span>
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink/45">Someone got here first</p>
              <p className="mt-1 text-[19px] font-extrabold leading-tight tracking-[-0.03em]">{fl.claimedByName} holds the first look.</p>
              <p className="mt-1.5 max-w-xl text-[12.5px] font-medium leading-relaxed text-ink/55">
                You can read the summary now. The full documents and proposal builder unlock for every registered lender when their 15-minute head start ends.
              </p>
            </div>
          </div>
          <div className="theme-night flex shrink-0 items-center gap-3 rounded-[6px] bg-ink px-4 py-3 text-cream">
            <span className="text-[9px] font-extrabold uppercase tracking-[0.11em] text-cream/40">Opens in</span>
            <Countdown to={fl.expiresAt} mode="clock" onEnd={() => void load()} className="text-[25px] font-extrabold tracking-[-0.04em] text-lime" />
          </div>
        </div>
      )}

      {isOpen && fl.state === 'expired' && (
        <div className="mt-6 flex flex-col gap-3 rounded-[10px] border border-ink/[0.08] bg-cream px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2.5 text-[12.5px] font-bold text-ink/60">
            <span className="pulse-dot h-2 w-2 rounded-full bg-online" /> Open bidding · every registered lender can submit or update a proposal.
          </p>
          <p className="flex items-center gap-1.5 text-[11.5px] font-bold text-ink/40">
            <Clock3 size={14} /> Closes in <Countdown to={request.expiresAt} mode="long" onEnd={() => void load()} className="text-ink/70" />
          </p>
        </div>
      )}

      {isWinner && (
        <div className="theme-night grain relative mt-7 overflow-hidden rounded-[10px] bg-ink p-6 text-cream shadow-lift sm:p-7">
          <div className="bg-grid-dark absolute inset-0 opacity-35" aria-hidden="true" />
          <div className="absolute -right-16 -top-20 h-56 w-56 rounded-full bg-lime/[0.16] blur-[80px]" aria-hidden="true" />
          <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-lime text-ink"><Trophy size={22} /></span>
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-lime">Deal won</p>
                <p className="mt-1 text-[22px] font-extrabold leading-tight tracking-[-0.035em]">You won this deal.</p>
                <p className="mt-1.5 max-w-xl text-[12.5px] font-medium leading-relaxed text-cream/55">
                  {applicant.name} accepted your proposal. The request is funded and every other proposal was declined automatically.
                </p>
              </div>
            </div>
            {pastOwnOffer?.status === 'accepted' && (
              <div className="relative shrink-0 rounded-[6px] border border-white/10 bg-white/[0.055] px-4 py-3 text-right">
                <p className="text-[9px] font-extrabold uppercase tracking-[0.11em] text-cream/40">Accepted at</p>
                <p className="num mt-1 text-[26px] font-extrabold leading-none tracking-[-0.045em] text-lime">{pct(pastOwnOffer.aprBps)}</p>
                <p className="mt-1 text-[10px] font-bold text-cream/40">APR · {money(pastOwnOffer.monthlyPaymentCents)}/mo · accepted {timeAgo(pastOwnOffer.updatedAt)}</p>
              </div>
            )}
          </div>
        </div>
      )}

      {isFunded && !isWinner && (
        <div className="mt-7 flex items-start gap-4 rounded-[10px] border border-ink/[0.09] bg-cream p-5 sm:p-6">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-ink/[0.06] text-ink/50"><LockKeyhole size={21} /></span>
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink/40">Funded elsewhere</p>
            <p className="mt-1 text-[18px] font-extrabold leading-tight tracking-[-0.03em]">This file is off the table.</p>
            <p className="mt-1.5 max-w-2xl text-[12.5px] font-medium leading-relaxed text-ink/50">
              {request.acceptedLenderName ? `${request.acceptedLenderName} won this request.` : 'Another lender won this request.'} The borrower’s identity and documents are now private to the winning lender.
            </p>
          </div>
        </div>
      )}

      {!isOpen && !isFunded && (
        <div className="mt-7 flex items-start gap-4 rounded-[10px] border border-ink/[0.09] bg-cream p-5 sm:p-6">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-ink/[0.06] text-ink/50"><Clock3 size={21} /></span>
          <div>
            <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink/40">Closed request</p>
            <p className="mt-1 text-[18px] font-extrabold leading-tight tracking-[-0.03em]">{request.status === 'withdrawn' ? 'The borrower withdrew this request.' : 'This request expired before an offer was accepted.'}</p>
            <p className="mt-1.5 max-w-2xl text-[12.5px] font-medium leading-relaxed text-ink/50">No further proposals can be submitted. The file is closed and its documents are no longer available.</p>
          </div>
        </div>
      )}

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_390px] xl:grid-cols-[minmax(0,1fr)_410px]">
        {/* Left column */}
        <div className="min-w-0 space-y-4">
          {/* Applicant file */}
          <section className="card overflow-hidden">
            <div className="theme-night grain relative overflow-hidden bg-ink p-6 text-cream sm:p-7">
              <div className="bg-grid-dark absolute inset-0 opacity-40" aria-hidden="true" />
              <div className="absolute -right-20 -top-20 h-56 w-56 rounded-full bg-lime/[0.13] blur-[90px]" aria-hidden="true" />
              <div className="relative">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="eyebrow text-cream/35">Applicant snapshot</p>
                  {applicant.name ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-lime px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink"><BadgeCheck size={12} /> Identity revealed · you won</span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[10px] font-bold text-cream/50"><LockKeyhole size={12} /> Anonymous until accepted</span>
                  )}
                </div>

                <div className="mt-6 flex items-start gap-3.5">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[6px] bg-lime text-[12px] font-extrabold text-ink">{applicant.name ? applicant.name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') : suffix}</span>
                  <div className="min-w-0">
                    <p className="text-[20px] font-extrabold leading-tight tracking-[-0.03em]">{applicant.name || applicant.alias}</p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] font-bold text-cream/45">
                      <span className="flex items-center gap-1"><MapPin size={12} /> {applicant.location}</span>
                      <span className="text-cream/20">·</span>
                      <span>{applicant.occupation}</span>
                      <span className="text-cream/20">·</span>
                      <span className="flex items-center gap-1"><BadgeCheck size={12} className="text-lime" /> Profile complete</span>
                    </p>
                  </div>
                </div>

                <div className="mt-7 flex flex-wrap items-end justify-between gap-5">
                  <div>
                    <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Monthly income after tax</p>
                    <p className="num mt-1.5 text-[44px] font-extrabold leading-none tracking-[-0.06em] text-cream sm:text-[52px]">{money(applicant.monthlyIncomeCents)}</p>
                  </div>
                  <div className="rounded-[6px] border border-white/[0.08] bg-white/[0.05] px-4 py-3">
                    <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Monthly borrowing headroom</p>
                    <p className="num mt-1 text-[22px] font-extrabold tracking-[-0.035em] text-lime">{money(applicant.headroomCents)}</p>
                    <p className="mt-0.5 text-[10px] font-semibold text-cream/35">guide: 40% of income minus commitments</p>
                  </div>
                </div>

                <div className="mt-7 grid grid-cols-2 gap-3 border-t border-white/10 pt-5">
                  <div>
                    <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Commitments</p>
                    <p className="num mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">{money(applicant.monthlyDebtsCents)}<span className="text-[10px] font-bold text-cream/35">/mo</span></p>
                  </div>
                  <div>
                    <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">DTI ratio</p>
                    <div className="mt-1.5 flex items-center gap-2">
                      <p className="num text-[17px] font-extrabold tracking-[-0.03em]">{pct(applicant.dtiBps, 1)}</p>
                      <div className="h-1.5 w-12 overflow-hidden rounded-full bg-white/10">
                        <div className="h-full rounded-full bg-lime" style={{ width: `${Math.min(100, (applicant.dtiBps / 100) * 2)}%` }} />
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-white/10 pt-4 text-[11px] font-bold text-cream/45">
                  <span className="flex items-center gap-1.5"><Building2 size={13} /> {applicant.employer}</span>
                  <span className="flex items-center gap-1.5"><BriefcaseBusiness size={13} /> {applicant.employmentType}</span>
                  <span className="flex items-center gap-1.5"><CalendarClock size={13} /> Closes {dateShort(request.expiresAt)}</span>
                </div>
              </div>
            </div>

            <div className="p-6 sm:p-7">
              <p className="eyebrow text-ink/40">Borrower’s note</p>
              <p className="mt-3 text-[14px] font-medium leading-[1.75] text-ink/65">
                {request.note || 'The borrower did not add a note. Price the file from the income snapshot and the documents.'}
              </p>
              <div className="mt-5 flex flex-wrap gap-2">
                <Badge tone="outline">{request.purposeCategory}</Badge>
                <Badge tone="outline">{request.termMonths} months requested</Badge>
                <Badge tone="outline">{money(request.amountCents)} requested</Badge>
              </div>
            </div>
          </section>

          {/* Documents */}
          <section className="card p-6 sm:p-7">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow text-ink/40">Proof documents</p>
                <h2 className="mt-1.5 text-[22px] font-extrabold tracking-[-0.035em]">
                  {documents.count} {documents.count === 1 ? 'document' : 'documents'} attached.
                </h2>
              </div>
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[6px] ${documents.access ? 'bg-lime text-ink' : 'bg-ink/[0.06] text-ink/40'}`}>
                {documents.access ? <Eye size={19} /> : <LockKeyhole size={19} />}
              </span>
            </div>

            <div className={`mt-5 flex items-start gap-2.5 rounded-[6px] border px-4 py-3.5 text-[12px] font-semibold leading-relaxed ${
              documents.access ? 'border-mint-border bg-mint-bg text-mint-fg' : 'border-ink/[0.08] bg-paper text-ink/55'
            }`}>
              {documents.access ? <ShieldCheck size={16} className="mt-0.5 shrink-0" /> : <LockKeyhole size={16} className="mt-0.5 shrink-0" />}
              <span>{documents.reason}</span>
            </div>

            {documents.access ? (
              <div className="mt-4 space-y-2">
                {documents.items.map((doc) => {
                  const style = DOC_STYLE[doc.kind] || DOC_STYLE.other;
                  const Icon = style.icon;
                  return (
                    <div key={doc.id} className="flex items-center gap-3 rounded-[6px] border border-ink/[0.07] bg-white px-3.5 py-3">
                      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] ${style.bg}`}><Icon size={17} /></span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-extrabold tracking-[-0.01em]">{doc.title}</p>
                        <p className="mt-0.5 truncate text-[10.5px] font-semibold text-ink/40">{kindLabel(doc.kind)} · {doc.originalName} · {formatBytes(doc.sizeBytes)}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void openDocument(doc.id, request.ref).catch((err) => toast(errorMessage(err), 'error'))}
                        className="btn btn-white btn-sm shrink-0"
                        title="Watermarked preview with a 5-minute link"
                      >
                        <Eye size={14} /> View file
                      </button>
                    </div>
                  );
                })}
                {documents.items.length === 0 && (
                  <p className="rounded-[6px] border border-dashed border-ink/15 px-4 py-5 text-center text-[12px] font-semibold text-ink/40">No documents are attached to this request.</p>
                )}
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                {documents.kinds.map((kind, index) => {
                  const style = DOC_STYLE[kind] || DOC_STYLE.other;
                  const Icon = style.icon;
                  return (
                    <div key={`${kind}-${index}`} className="flex items-center gap-3 rounded-[6px] border border-dashed border-ink/12 bg-white/40 px-3.5 py-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-ink/[0.05] text-ink/30"><Icon size={17} /></span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12.5px] font-extrabold tracking-[-0.01em] text-ink/45">{kindLabel(kind)}</p>
                        <p className="mt-0.5 text-[10.5px] font-semibold text-ink/35">File contents locked</p>
                      </div>
                      <LockKeyhole size={15} className="shrink-0 text-ink/25" />
                    </div>
                  );
                })}
                {documents.count === 0 && (
                  <p className="rounded-[6px] border border-dashed border-ink/15 px-4 py-5 text-center text-[12px] font-semibold text-ink/40">No documents are attached to this request.</p>
                )}
                <p className="pt-1.5 text-[10.5px] font-medium leading-relaxed text-ink/40">
                  The borrower’s name, contact details, and file contents stay private until they accept an offer. First-look holders and open-bidding lenders can view the files.
                </p>
              </div>
            )}
          </section>

          {isWinner && <ClosingChecklist requestId={request.id} onCompleted={() => void load()} />}

          {isOpen && data.ownOffer && (
            <NegotiationPanel requestId={request.id} role="lender" ownOffer={data.ownOffer} onUpdated={() => void load()} />
          )}

          {data.ownOffer && <ChatPanel requestId={request.id} role="lender" />}

          {data.ownOffer && <div className="mt-4"><DealNotes requestId={request.id} /></div>}

          {pastOwnOffer && <PreviousOfferCard offer={pastOwnOffer} requestClosed={isFunded || !isOpen} />}
        </div>

        {/* Right column */}
        <aside className="lg:sticky lg:top-24">
          {/* Open + can bid: builder */}
          {isOpen && canBidNow && (
            <form onSubmit={(event) => void handleSubmit(event)} className="card overflow-hidden" noValidate>
              <div className="p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="eyebrow text-ink/40">Your proposal</p>
                    <h2 className="mt-1.5 text-[23px] font-extrabold leading-tight tracking-[-0.04em]">
                      {activeOwnOffer ? 'Your live proposal.' : 'Put your best terms forward.'}
                    </h2>
                    <p className="mt-1.5 text-[12px] font-medium leading-relaxed text-ink/45">
                      {activeOwnOffer
                        ? `Submitted ${timeAgo(activeOwnOffer.updatedAt || activeOwnOffer.createdAt)}. Update it any time while the request stays open.`
                        : 'Borrowers compare APR, monthly payment, and total cost side by side. Lead with your sharpest real terms.'}
                    </p>
                  </div>
                  {activeOwnOffer ? <Badge tone="lime" dot>Live</Badge> : <Badge tone="sky">New</Badge>}
                </div>

                <div className="mt-5 space-y-4">
                  <OfferTemplatePicker
                    current={{ amount: amountCents / 100, rate, term, fee, validHours, note }}
                    onApply={(template) => {
                      if (template.amountCents) setAmountCents(Math.min(request.amountCents, Math.max(Math.ceil(request.amountCents * 0.5), template.amountCents)));
                      setRate(template.rateBps / 100); setTerm(template.termMonths); setFee(template.feeBps / 100);
                      setValidHours(template.validHours); setNote(template.note || '');
                    }}
                  />

                  {/* Amount */}
                  <div className="rounded-[10px] border border-ink/[0.08] bg-white p-4">
                    <div className="flex items-center justify-between gap-3">
                      <span className="label mb-0">Loan amount · ZMW</span>
                      <span className="text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40">{Math.round(amountPercent)}% of ask</span>
                    </div>
                    <div className="mt-2 flex items-end justify-between gap-3">
                      <p className="num text-[30px] font-extrabold leading-none tracking-[-0.05em]">{money(amountCents)}</p>
                      <p className="pb-0.5 text-[10.5px] font-semibold text-ink/40">of {money(request.amountCents)} asked</p>
                    </div>
                    <input
                      aria-label="Amount to fund"
                      type="range"
                      min={50}
                      max={100}
                      step={1}
                      value={Math.min(100, Math.max(50, Math.round(amountPercent)))}
                      onChange={(event) => setAmountCents(centsForPercent(Number(event.target.value)))}
                      className="mt-4 w-full"
                    />
                    <div className="mt-1 flex items-center justify-between text-[9.5px] font-bold text-ink/30">
                      <span>50% minimum</span><span>100% full ask</span>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {FUND_OPTIONS.map((option) => {
                        const target = centsForPercent(option.percent);
                        const active = Math.abs(amountCents - target) < 100;
                        return (
                          <button
                            key={option.percent}
                            type="button"
                            onClick={() => setAmountCents(target)}
                            className={`rounded-full px-2.5 py-1.5 text-[10.5px] font-extrabold transition ${
                              active ? 'bg-ink text-cream' : 'border border-ink/10 bg-paper text-ink/55 hover:border-ink/25 hover:text-ink'
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Rate */}
                  <div className="rounded-[10px] border border-ink/[0.08] bg-white p-4">
                    <div className="flex items-end justify-between gap-3">
                      <div>
                        <span className="label mb-0">Interest rate</span>
                        <p className="mt-1 text-[10.5px] font-semibold text-ink/40">Nominal annual rate</p>
                      </div>
                      <p className="num text-[25px] font-extrabold leading-none tracking-[-0.045em]">{rate.toFixed(2)}%</p>
                    </div>
                    <input
                      aria-label="Interest rate percentage"
                      type="range"
                      min={5}
                      max={24}
                      step={0.05}
                      value={Math.min(24, Math.max(5, rate))}
                      onChange={(event) => setRate(Number(event.target.value))}
                      className="mt-3.5 w-full"
                    />
                    <div className="mt-1 flex items-center justify-between text-[9.5px] font-bold text-ink/30">
                      <span>5.00%</span><span>24.00%</span>
                    </div>
                  </div>

                  {/* Fee */}
                  <div className="rounded-[10px] border border-ink/[0.08] bg-white p-4">
                    <div className="flex items-end justify-between gap-3">
                      <div>
                        <span className="label mb-0">Origination fee</span>
                        <p className="mt-1 text-[10.5px] font-semibold text-ink/40">{money(math.feeCents)} · deducted at closing</p>
                      </div>
                      <p className="num text-[25px] font-extrabold leading-none tracking-[-0.045em]">{fee.toFixed(1)}%</p>
                    </div>
                    <input
                      aria-label="Origination fee percentage"
                      type="range"
                      min={0}
                      max={6}
                      step={0.1}
                      value={Math.min(6, Math.max(0, fee))}
                      onChange={(event) => setFee(Number(event.target.value))}
                      className="mt-3.5 w-full"
                    />
                    <div className="mt-1 flex items-center justify-between text-[9.5px] font-bold text-ink/30">
                      <span>0%</span><span>6%</span>
                    </div>
                  </div>

                  {/* Term */}
                  <div>
                    <span className="label">Term</span>
                    <div className="grid grid-cols-6 gap-1.5">
                      {TERMS.map((months) => {
                        const active = term === months;
                        return (
                          <button
                            key={months}
                            type="button"
                            onClick={() => setTerm(months)}
                            className={`rounded-[6px] border py-2.5 text-center transition ${
                              active ? 'border-ink bg-ink text-cream' : 'border-ink/10 bg-white text-ink hover:border-ink/30'
                            }`}
                          >
                            <span className="num block text-[14px] font-extrabold leading-none tracking-[-0.03em]">{months}</span>
                            <span className={`mt-1 block text-[8px] font-extrabold uppercase tracking-[0.09em] ${active ? 'text-cream/45' : 'text-ink/35'}`}>mo</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Validity */}
                  <div>
                    <span className="label">Keep this proposal valid for</span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {VALID_OPTIONS.map((hours) => {
                        const active = validHours === hours;
                        return (
                          <button
                            key={hours}
                            type="button"
                            onClick={() => setValidHours(hours)}
                            className={`rounded-[6px] border py-2.5 text-[12px] font-extrabold transition ${
                              active ? 'border-ink bg-ink text-cream' : 'border-ink/10 bg-white text-ink/60 hover:border-ink/30 hover:text-ink'
                            }`}
                          >
                            {hours} hours
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Note */}
                  <div>
                    <label htmlFor="proposal-note" className="label">Message to the borrower <span className="normal-case tracking-normal text-ink/30">(optional)</span></label>
                    <textarea
                      id="proposal-note"
                      className="input min-h-[82px] resize-y text-[13px] leading-relaxed"
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                      placeholder="e.g. No early repayment penalty. Funds available within one business day of signing."
                      maxLength={500}
                    />
                    <p className="mt-1 text-right text-[10px] font-semibold text-ink/30">{note.length}/500</p>
                  </div>

                  {/* Borrower view summary */}
                  <div className="theme-night grain relative overflow-hidden rounded-[10px] bg-ink p-4 text-cream">
                    <div className="relative">
                      <div className="flex items-center justify-between gap-3">
                        <p className="eyebrow text-lime">What the borrower sees</p>
                        <span className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-cream/35">APR incl. fees</span>
                      </div>
                      <div className="mt-3 flex items-end justify-between gap-3">
                        <div>
                          <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-cream/35">Monthly payment</p>
                          <p className="num mt-1 text-[33px] font-extrabold leading-none tracking-[-0.05em] text-lime">{money(math.monthlyPaymentCents)}</p>
                        </div>
                        <p className="num text-[26px] font-extrabold leading-none tracking-[-0.045em]">{pct(math.aprBps)}</p>
                      </div>
                      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/10 pt-3">
                        <div>
                          <p className="text-[8.5px] font-extrabold uppercase tracking-[0.09em] text-cream/30">Total interest</p>
                          <p className="num mt-1 text-[11.5px] font-extrabold">{money(math.totalInterestCents)}</p>
                        </div>
                        <div>
                          <p className="text-[8.5px] font-extrabold uppercase tracking-[0.09em] text-cream/30">Total paid</p>
                          <p className="num mt-1 text-[11.5px] font-extrabold">{money(math.totalCostCents)}</p>
                        </div>
                        <div>
                          <p className="text-[8.5px] font-extrabold uppercase tracking-[0.09em] text-cream/30">Fee</p>
                          <p className="num mt-1 text-[11.5px] font-extrabold">{money(math.feeCents)}</p>
                        </div>
                      </div>
                      <p className="mt-3 text-[9.5px] font-semibold leading-relaxed text-cream/35">Total paid = all monthly payments + origination fee. APR is the true annual cost after the fee.</p>
                    </div>
                  </div>

                  {formError && (
                    <div className="flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12px] font-bold text-danger-fg" role="alert">
                      <CircleAlert size={16} className="mt-0.5 shrink-0" /><span>{formError}</span>
                    </div>
                  )}

                  <Button type="submit" size="lg" loading={submitting} className="w-full">
                    {submitting ? 'Sending your terms…' : activeOwnOffer ? 'Update live proposal' : 'Submit proposal'} {!submitting && <Send size={16} />}
                  </Button>
                  <p className="text-center text-[10.5px] font-semibold text-ink/40">
                    {activeOwnOffer ? 'One live proposal per lender · update until the borrower decides.' : `Binding for ${validHours} hours if the borrower accepts · one live proposal per lender.`}
                  </p>

                  {activeOwnOffer && allowWithdraw && (
                    <button
                      type="button"
                      onClick={() => { setWithdrawError(''); setWithdrawOpen(true); }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-full py-1.5 text-[11.5px] font-extrabold text-ink/35 transition hover:text-coral-soft-fg"
                    >
                      <CircleX size={14} /> Withdraw this proposal
                    </button>
                  )}
                </div>
              </div>
            </form>
          )}

          {/* Open + can't bid + can claim */}
          {isOpen && !canBidNow && canClaimNow && (
            <div className="card p-6 sm:p-7">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="eyebrow text-ink/40">Proposal builder</p>
                  <h2 className="mt-1.5 text-[23px] font-extrabold leading-tight tracking-[-0.04em]">Claim the first look to bid first.</h2>
                </div>
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><LockKeyhole size={19} /></span>
              </div>
              <p className="mt-3 text-[12.5px] font-medium leading-relaxed text-ink/50">
                First come, first served. The first lender to claim gets 15 minutes alone at the table; bidding then opens to every registered lender.
              </p>
              <div className="mt-5 space-y-3">
                {[
                  `All ${documents.count} ${documents.count === 1 ? 'document' : 'documents'} unlock for your team only`,
                  'Submit the opening proposal before rivals can see the file',
                  'No obligation to bid — the request simply opens when your window ends',
                ].map((line) => (
                  <div key={line} className="flex items-start gap-2.5 text-[12px] font-semibold leading-relaxed text-ink/60">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-lime text-ink"><Check size={12} strokeWidth={3} /></span>
                    {line}
                  </div>
                ))}
              </div>
              <Button onClick={() => void handleClaim()} loading={claimBusy} size="lg" className="mt-5 w-full">
                {claimBusy ? 'Claiming your seat…' : 'Claim 15-min first look'} {!claimBusy && <Timer size={16} />}
              </Button>
              <p className="mt-3 text-center text-[10.5px] font-semibold text-ink/40">If you claim and do not bid, the request opens to everyone when the clock ends.</p>
            </div>
          )}

          {/* Open + can't bid + someone else holds first look */}
          {isOpen && !canBidNow && !canClaimNow && fl.state === 'active' && !fl.claimedByYou && (
            <div className="card overflow-hidden">
              <div className="border-b border-ink/[0.07] bg-info-bg p-6 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] bg-night text-lime"><Timer size={21} /></span>
                <p className="eyebrow mt-4 text-ink/45">First look in progress</p>
                <p className="num mt-2 text-[46px] font-extrabold leading-none tracking-[-0.055em]">{fl.expiresAt ? <Countdown to={fl.expiresAt} mode="clock" onEnd={() => void load()} /> : '—'}</p>
                <p className="mx-auto mt-3 max-w-xs text-[12px] font-semibold leading-relaxed text-ink/55">
                  {fl.claimedByName} claimed first. The proposal builder and documents unlock for every registered lender when the clock hits zero.
                </p>
              </div>
              <div className="p-6">
                <p className="eyebrow text-ink/40">While you wait</p>
                <div className="mt-3.5 space-y-3">
                  <div className="flex items-start gap-2.5 text-[12px] font-semibold leading-relaxed text-ink/55">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-night text-lime"><Check size={12} strokeWidth={3} /></span>
                    Study the snapshot and prepare your rate, term, and fee.
                  </div>
                  <div className="flex items-start gap-2.5 text-[12px] font-semibold leading-relaxed text-ink/55">
                    <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-night text-lime"><Check size={12} strokeWidth={3} /></span>
                    The page refreshes itself. This card becomes your builder the moment bidding opens.
                  </div>
                </div>
                <Link to="/lender/market" className="btn btn-white mt-5 w-full">Browse other fresh files <ArrowRight size={15} /></Link>
              </div>
            </div>
          )}

          {/* Open + can't bid + unclaimed but not claimable (safety fallback) */}
          {isOpen && !canBidNow && !canClaimNow && fl.state !== 'active' && (
            <div className="card p-6 text-center sm:p-7">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] bg-ink/[0.06] text-ink/40"><Info size={21} /></span>
              <h2 className="mt-4 text-[21px] font-extrabold tracking-[-0.035em]">Bidding is not open for your institution.</h2>
              <p className="mt-2 text-[12.5px] font-medium leading-relaxed text-ink/50">{data.bidBlockReason || 'This request is not accepting proposals from your account right now.'}</p>
              {data.bidBlockReason && /verif/i.test(data.bidBlockReason) && (
                <Link to="/lender/verification" className="btn btn-primary btn-sm mt-4">Verify your institution <ArrowUpRight size={14} /></Link>
              )}
            </div>
          )}

          {/* Funded + winner */}
          {isFunded && isWinner && (
            <div className="theme-night grain relative overflow-hidden rounded-[10px] bg-ink p-6 text-cream shadow-lift">
              <div className="bg-grid-dark absolute inset-0 opacity-40" aria-hidden="true" />
              <div className="absolute -right-16 -top-20 h-52 w-52 rounded-full bg-lime/[0.16] blur-3xl" aria-hidden="true" />
              <div className="relative">
                <div className="flex items-center justify-between gap-3">
                  <p className="eyebrow text-lime">Closing desk</p>
                  <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-lime text-ink"><Trophy size={20} /></span>
                </div>
                <h2 className="display mt-4 text-[36px] leading-[0.96] text-cream">You won this deal.</h2>
                <p className="mt-3 text-[12.5px] font-medium leading-relaxed text-cream/55">
                  {applicant.name} accepted your proposal. Reach out to complete signing and funding. The full file stays available to your team.
                </p>

                {pastOwnOffer && pastOwnOffer.status === 'accepted' && (
                  <div className="mt-5 rounded-[10px] border border-white/10 bg-white/[0.055] p-4">
                    <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Accepted terms</p>
                    <div className="mt-3 flex items-end justify-between gap-3">
                      <div>
                        <p className="num text-[28px] font-extrabold leading-none tracking-[-0.05em] text-lime">{pct(pastOwnOffer.aprBps)}</p>
                        <p className="mt-1.5 text-[10px] font-bold uppercase tracking-[0.08em] text-cream/35">APR incl. fees</p>
                      </div>
                      <div className="text-right">
                        <p className="num text-[17px] font-extrabold tracking-[-0.03em]">{money(pastOwnOffer.monthlyPaymentCents)}/mo</p>
                        <p className="mt-1 text-[10px] font-semibold text-cream/40">{money(pastOwnOffer.amountCents)} · {pastOwnOffer.termMonths} months</p>
                      </div>
                    </div>
                  </div>
                )}

                {applicant.email && (
                  <a href={`mailto:${applicant.email}`} className="btn btn-lime mt-5 w-full">
                    Email {firstName} <ArrowUpRight size={16} />
                  </a>
                )}
                <div className="mt-3 flex items-center justify-center gap-2 text-[10.5px] font-semibold text-cream/40">
                  <CircleCheck size={13} /> Accepted {dateTime(request.acceptedAt)}
                </div>
              </div>
            </div>
          )}

          {/* Funded + not winner */}
          {isFunded && !isWinner && (
            <div className="card p-6 text-center sm:p-7">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] bg-ink/[0.06] text-ink/40"><Landmark size={21} /></span>
              <p className="eyebrow mt-4 text-ink/40">Request funded</p>
              <h2 className="mt-2 text-[23px] font-extrabold leading-tight tracking-[-0.035em]">Another lender won this one.</h2>
              <p className="mt-2 text-[12.5px] font-medium leading-relaxed text-ink/50">
                This request closed {timeAgo(request.acceptedAt)}. Fresh files appear in the deal market all the time — the next first look could be yours.
              </p>
              <Link to="/lender/market" className="btn btn-primary mt-5 w-full">Back to deal market <ArrowRight size={15} /></Link>
            </div>
          )}

          {/* Closed (withdrawn / expired) */}
          {!isOpen && !isFunded && (
            <div className="card p-6 text-center sm:p-7">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-[6px] bg-ink/[0.06] text-ink/40"><Clock3 size={21} /></span>
              <p className="eyebrow mt-4 text-ink/40">Request closed</p>
              <h2 className="mt-2 text-[23px] font-extrabold leading-tight tracking-[-0.035em]">The table has cleared.</h2>
              <p className="mt-2 text-[12.5px] font-medium leading-relaxed text-ink/50">
                No more proposals can be submitted on {request.ref}. Keep your pipeline moving with the next fresh file.
              </p>
              <Link to="/lender/market" className="btn btn-primary mt-5 w-full">Back to deal market <ArrowRight size={15} /></Link>
            </div>
          )}

          {/* Static trust note */}
          <div className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-ink/[0.07] bg-white/40 px-4 py-3.5 text-[11px] font-medium leading-relaxed text-ink/45">
            <ShieldCheck size={14} className="mt-0.5 shrink-0" />
            Your proposal is visible only to the borrower. Competing lenders never see your terms, and the borrower sees every offer ranked by the numbers.
          </div>
        </aside>
      </div>

      {/* Withdraw proposal modal */}
      <Modal
        open={withdrawOpen}
        onClose={() => { if (!withdrawBusy) setWithdrawOpen(false); }}
        eyebrow="Withdraw proposal"
        title="Take your terms off the table?"
        maxWidth="max-w-md"
      >
        {activeOwnOffer && (
          <div className="flex items-center gap-3 rounded-[10px] border border-ink/[0.08] bg-white p-4">
            <InitialsAvatar name={activeOwnOffer.lender.name} accent={activeOwnOffer.lender.accent} rounded="2xl" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-extrabold">{activeOwnOffer.lender.name}</p>
              <p className="mt-0.5 text-[11px] font-semibold text-ink/40">{money(activeOwnOffer.amountCents)} · {activeOwnOffer.termMonths} months · {pct(activeOwnOffer.aprBps)} APR</p>
            </div>
          </div>
        )}
        <p className="mt-4 text-[13px] font-medium leading-relaxed text-ink/55">
          The borrower will no longer be able to accept this proposal. You can submit fresh terms while the request remains open.
        </p>
        {withdrawError && (
          <div className="mt-4 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert">
            <CircleAlert size={16} className="mt-0.5 shrink-0" /><span>{withdrawError}</span>
          </div>
        )}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="ghost" onClick={() => setWithdrawOpen(false)} disabled={withdrawBusy}>Keep it live</Button>
          <Button variant="danger" onClick={() => void confirmWithdraw()} loading={withdrawBusy}>
            {withdrawBusy ? 'Withdrawing…' : 'Withdraw proposal'}
          </Button>
        </div>
      </Modal>
    </div>
  );
}
