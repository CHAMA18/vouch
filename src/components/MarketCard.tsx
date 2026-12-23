import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowUpRight, BadgeCheck, Eye, LockKeyhole, MapPin, Timer } from 'lucide-react';
import { Badge, Button } from './ui';
import { Countdown } from './Countdown';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import { can } from '../lib/rbac';
import { api, errorMessage } from '../lib/api';
import { notifyConsentsChanged } from './DisclosureNotice';
import { money, pct, requestStatusLabel, timeAgo } from '../lib/format';
import type { MarketItem } from '../lib/types';

export function MarketCard({ item, onChanged }: { item: MarketItem; onChanged?: () => void }) {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { me } = useAuth();
  const [claiming, setClaiming] = useState(false);
  const allowClaim = can(me?.user.role, 'market.claim');
  const claimable = item.canClaim && allowClaim;
  const fl = item.firstLook;
  const isOpen = item.status === 'open';
  const claimBlocked = isOpen && fl.state === 'unclaimed' && !claimable ? item.claimBlockReason : null;
  const bidBlocked = isOpen && fl.state === 'expired' && !item.canBid ? item.bidBlockReason : null;
  const blockNote = claimBlocked || bidBlocked;
  const suffix = item.applicant.alias.replace('Applicant #', '');
  const docsLabel = `${item.docsCount} ${item.docsCount === 1 ? 'document' : 'documents'}`;

  async function handleClaim() {
    if (!allowClaim) {
      toast('Your role does not include permission to claim a first look.', 'error');
      return;
    }
    setClaiming(true);
    try {
      await api(`/api/requests/${item.id}/claim`, { method: 'POST' });
      toast('First look claimed. You have 15 minutes to bid before everyone else.', 'success');
      navigate(`/lender/requests/${item.id}`);
    } catch (error) {
      const message = errorMessage(error);
      if (message.includes('Lender Disclosures')) notifyConsentsChanged();
      toast(message, 'error');
      setClaiming(false);
      onChanged?.();
    }
  }

  return (
    <article className="card flex h-full flex-col p-5 transition duration-300 hover:-translate-y-0.5 hover:shadow-soft sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-night font-mono text-[10px] font-medium text-lime">{suffix}</span>
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[12.5px] font-extrabold tracking-[-0.015em]">
              {item.applicant.alias} <BadgeCheck size={13} className="text-moss" />
            </p>
            <p className="mt-0.5 flex items-center gap-1 truncate text-[10.5px] font-semibold text-ink/40">
              <MapPin size={11} /> {item.applicant.location} · {item.applicant.occupation}
            </p>
          </div>
        </div>
        {!isOpen ? (
          <Badge tone="neutral">{requestStatusLabel(item.status)}</Badge>
        ) : fl.state === 'unclaimed' ? (
          <Badge tone="lime" dot>First look open</Badge>
        ) : fl.state === 'active' && fl.claimedByYou ? (
          <Badge tone="coral" dot>Your first look</Badge>
        ) : fl.state === 'active' ? (
          <Badge tone="coral" dot>First look live</Badge>
        ) : (
          <Badge tone="sky" dot>Open bidding</Badge>
        )}
      </div>

      <div className="mt-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h3 className="text-[20px] font-extrabold leading-[1.12] tracking-[-0.035em]">{item.title}</h3>
          <p className="mt-1.5 text-[11.5px] font-bold text-ink/40">{item.purposeCategory} · {item.termMonths} months · {item.ref}</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="num text-[26px] font-extrabold leading-none tracking-[-0.05em]">{money(item.amountCents)}</p>
          <p className="mt-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/35">Requested</p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-px overflow-hidden rounded-[6px] border border-ink/[0.07] bg-ink/[0.07]">
        <div className="bg-white/80 px-3 py-2.5">
          <p className="text-[8.5px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Income / mo</p>
          <p className="num mt-1 text-[13.5px] font-extrabold tracking-[-0.025em]">{money(item.applicant.monthlyIncomeCents)}</p>
        </div>
        <div className="bg-white/80 px-3 py-2.5">
          <p className="text-[8.5px] font-extrabold uppercase tracking-[0.1em] text-ink/35">DTI</p>
          <p className="num mt-1 text-[13.5px] font-extrabold tracking-[-0.025em]">{pct(item.applicant.dtiBps, 1)}</p>
        </div>
        <div className="bg-white/80 px-3 py-2.5">
          <p className="text-[8.5px] font-extrabold uppercase tracking-[0.1em] text-ink/35">Proof</p>
          <p className="mt-1 flex items-center gap-1.5 text-[12px] font-extrabold tracking-[-0.01em]">
            {item.docsUnlocked ? <Eye size={13} className="text-moss" /> : <LockKeyhole size={13} className="text-ink/35" />}
            {item.docsCount} {item.docsUnlocked ? 'open' : 'locked'}
          </p>
        </div>
      </div>

      {fl.state === 'active' && !fl.claimedByYou && fl.expiresAt && (
        <div className="mt-3 flex items-center gap-2 rounded-[6px] bg-peach-soft px-3.5 py-2.5 text-[11.5px] font-bold text-peach-fg">
          <Timer size={14} className="shrink-0" />
          <span className="min-w-0 flex-1">{fl.claimedByName} is at the table first. Everyone can bid in</span>
          <Countdown to={fl.expiresAt} mode="clock" onEnd={() => onChanged?.()} className="shrink-0 font-extrabold" />
        </div>
      )}

      {claimable && (
        <div className="mt-3 flex items-center gap-2 rounded-[6px] bg-lime-soft/60 px-3.5 py-2.5 text-[11.5px] font-bold text-ink/65">
          <Timer size={14} className="shrink-0 text-moss" />
          Claim first to unlock {docsLabel} and bid for 15 minutes before anyone else.
        </div>
      )}

      {blockNote && (
        <div className="mt-3 flex items-start gap-2 rounded-[6px] bg-warn-bg px-3.5 py-2.5 text-[11.5px] font-bold text-warn-fg">
          <LockKeyhole size={14} className="mt-0.5 shrink-0" />
          <span className="min-w-0 flex-1">
            {blockNote}
            {/verif/i.test(String(blockNote)) && (
              <> <Link to="/lender/verification" className="underline decoration-warn-fg/30 underline-offset-2">Verify your institution</Link></>
            )}
          </span>
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-ink/[0.07] pt-4" style={{ marginTop: '1rem' }}>
        <p className="text-[10.5px] font-bold text-ink/35">Published {timeAgo(item.publishedAt)}</p>

        {claimable ? (
          <Button size="sm" onClick={() => void handleClaim()} loading={claiming}>
            {claiming ? 'Claiming…' : 'Claim 15-min first look'} {!claiming && <Timer size={14} />}
          </Button>
        ) : fl.state === 'active' && fl.claimedByYou ? (
          <Link to={`/lender/requests/${item.id}`} className="btn btn-primary btn-sm">
            Resume first look <ArrowUpRight size={14} />
          </Link>
        ) : fl.state === 'active' ? (
          <Link to={`/lender/requests/${item.id}`} className="btn btn-white btn-sm">
            View summary <ArrowUpRight size={14} />
          </Link>
        ) : item.canBid ? (
          <Link to={`/lender/requests/${item.id}`} className="btn btn-primary btn-sm">
            {item.hasActiveOffer ? 'View your proposal' : 'Open deal room'} <ArrowUpRight size={14} />
          </Link>
        ) : (
          <Link to={`/lender/requests/${item.id}`} className="btn btn-white btn-sm">
            View request <ArrowUpRight size={14} />
          </Link>
        )}
      </div>
    </article>
  );
}
