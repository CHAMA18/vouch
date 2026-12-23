import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  ArrowRight, BadgeCheck, Banknote, BriefcaseBusiness, Building2, CircleAlert, Clock3, Eye, LockKeyhole, MapPin, Percent, ShieldCheck, Undo2, Users, X,
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { api, errorMessage, postJson } from '../lib/api';
import { monthlyHeadroomCents, dtiBps } from '../lib/finance';
import { CURRENCY, money, pct } from '../lib/format';
import type { MeResponse } from '../lib/types';

const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Self-employed', 'Contract', 'Retired', 'Other'];

function parseKwachaToCents(value: string): number {
  const numeric = Number(String(value).replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric * 100);
}

function initMoney(cents: number | undefined): string {
  if (!cents) return '';
  return Math.round(cents / 100).toLocaleString(CURRENCY.locale);
}

interface LenderPreviewProps {
  incomeCents: number;
  debtsCents: number;
  dti: number;
  headroom: number;
  location: string;
  occupation: string;
  employer: string;
  employmentType: string;
  wide?: boolean;
}

function LenderPreview({ incomeCents, debtsCents, dti, headroom, location, occupation, employer, employmentType, wide = false }: LenderPreviewProps) {
  const metrics = (
    <div className="grid grid-cols-3 gap-2.5">
      <div className="rounded-[6px] border border-white/[0.08] bg-white/[0.045] px-4 py-3.5">
        <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">DTI ratio</p>
        <p className="num mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">{incomeCents ? pct(dti, 1) : '—'}</p>
      </div>
      <div className="rounded-[6px] border border-white/[0.08] bg-white/[0.045] px-4 py-3.5">
        <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Commitments</p>
        <p className="num mt-1.5 text-[17px] font-extrabold tracking-[-0.03em]">{money(debtsCents)}<span className="text-[10px] font-bold text-cream/35">/mo</span></p>
      </div>
      <div className="rounded-[6px] border border-white/[0.08] bg-white/[0.045] px-4 py-3.5">
        <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Headroom</p>
        <p className="num mt-1.5 text-[17px] font-extrabold tracking-[-0.03em] text-lime">{money(headroom)}<span className="text-[10px] font-bold text-cream/35">/mo</span></p>
      </div>
    </div>
  );
  const details = (
    <div className={`space-y-2.5 rounded-[10px] border border-white/[0.08] bg-white/[0.035] p-4 ${wide ? 'sm:grid sm:grid-cols-3 sm:gap-4 sm:space-y-0' : ''}`}>
      <div className="flex min-w-0 items-center gap-2.5 text-[12px] font-bold text-cream/70">
        <MapPin size={14} className="shrink-0 text-cream/35" /> <span className="truncate">{location.trim() || 'Your city'}</span>
      </div>
      <div className="flex min-w-0 items-center gap-2.5 text-[12px] font-bold text-cream/70">
        <BriefcaseBusiness size={14} className="shrink-0 text-cream/35" /> <span className="truncate">{occupation.trim() || 'Your occupation'}{employer.trim() ? ` · ${employer.trim()}` : ''}</span>
      </div>
      <div className="flex min-w-0 items-center gap-2.5 text-[12px] font-bold text-cream/70">
        <Banknote size={14} className="shrink-0 text-cream/35" /> <span className="truncate">{employmentType}</span>
      </div>
    </div>
  );
  const footer = (
    <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/10 pt-4 text-[10.5px] font-bold text-cream/40">
      <span className="flex items-center gap-1.5"><Percent size={13} /> Borrowing headroom uses 40% of income</span>
    </div>
  );

  return (
    <div className="grain relative w-full overflow-hidden theme-night rounded-[10px] bg-ink text-cream shadow-lift">
      <div className="bg-grid-dark absolute inset-0 opacity-40" aria-hidden="true" />
      <div className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-lime/15 blur-3xl" aria-hidden="true" />
      <div className={wide ? 'relative grid w-full gap-7 p-6 sm:p-8 lg:grid-cols-[1.05fr_0.95fr] lg:items-start lg:gap-12 lg:p-10' : 'relative p-6 sm:p-7'}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-[6px] bg-lime text-[11px] font-extrabold text-ink">YOU</span>
              <div>
                <p className="text-[13px] font-extrabold tracking-[-0.015em]">Applicant #NEW</p>
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-bold text-cream/40"><BadgeCheck size={12} className="text-lime" /> Anonymous to lenders</p>
              </div>
            </div>
            <span className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-cream/55">Preview</span>
          </div>

          <div className="mt-7">
            <p className="eyebrow text-cream/35">Monthly income after tax · ZMW</p>
            <p className={`num mt-2 font-extrabold leading-none tracking-[-0.055em] text-cream ${wide ? 'text-[46px] sm:text-[64px] lg:text-[76px]' : 'text-[44px] sm:text-[52px]'}`}>
              {money(incomeCents)}
            </p>
          </div>

          {wide ? null : (
            <>
              <div className="mt-7">{metrics}</div>
              <div className="mt-5">{details}</div>
              {footer}
            </>
          )}
        </div>

        {wide ? (
          <div className="min-w-0">
            {metrics}
            <div className="mt-5">{details}</div>
            {footer}
          </div>
        ) : null}
      </div>
    </div>
  );
}

interface ProfileSnapshot {
  location: string;
  occupation: string;
  employer: string;
  employmentType: string;
  monthlyIncomeCents: number;
  monthlyDebtsCents: number;
}

interface ProfileChange {
  id: number;
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  current: ProfileSnapshot;
  requested: ProfileSnapshot;
  diff: Array<{ field: string; label: string; before: string | number; after: string | number }>;
  userNote: string;
  adminName: string;
  reviewNote: string;
  createdAt: string;
  reviewedAt: string | null;
  metrics: {
    before: { dtiBps: number; headroomCents: number };
    after: { dtiBps: number; headroomCents: number };
  };
}

function formatChangeValue(field: string, value: string | number): string {
  if (field === 'monthlyIncomeCents' || field === 'monthlyDebtsCents') return money(Number(value) || 0);
  return String(value ?? '—') || '—';
}

function shortDate(iso: string | null): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
}

function ProfileCore() {
  const { me, refresh } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const onboarding = !me?.profile?.onboarded;

  const [location, setLocation] = useState(me?.profile?.location || '');
  const [occupation, setOccupation] = useState(me?.profile?.occupation || '');
  const [employer, setEmployer] = useState(me?.profile?.employer || '');
  const [employmentType, setEmploymentType] = useState(me?.profile?.employmentType || 'Full-time');
  const [income, setIncome] = useState(initMoney(me?.profile?.monthlyIncomeCents));
  const [debts, setDebts] = useState(initMoney(me?.profile?.monthlyDebtsCents));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [pendingChange, setPendingChange] = useState<ProfileChange | null>(null);
  const [latestChange, setLatestChange] = useState<ProfileChange | null>(null);
  const [changeNote, setChangeNote] = useState('');
  const [withdrawing, setWithdrawing] = useState(false);
  const [outcomeDismissed, setOutcomeDismissed] = useState(false);
  const approvedRefreshRef = useRef<number | null>(null);
  const locked = Boolean(pendingChange);

  useEffect(() => {
    if (!previewOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPreviewOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [previewOpen]);

  useEffect(() => {
    const profile = me?.profile;
    if (!profile) return;
    setLocation(profile.location || '');
    setOccupation(profile.occupation || '');
    setEmployer(profile.employer || '');
    setEmploymentType(profile.employmentType || 'Full-time');
    setIncome(initMoney(profile.monthlyIncomeCents));
    setDebts(initMoney(profile.monthlyDebtsCents));
  }, [me?.profile]);

  useEffect(() => {
    if (onboarding || !me?.user?.id) return;
    let active = true;
    const loadChangeState = async () => {
      try {
        const res = await api<{ pending: ProfileChange | null; latest: ProfileChange | null }>('/api/profile/change-request');
        if (!active) return;
        setPendingChange(res.pending);
        setLatestChange(res.latest);
        if (res.latest?.status === 'approved' && approvedRefreshRef.current !== res.latest.id) {
          approvedRefreshRef.current = res.latest.id;
          await refresh();
        }
      } catch { /* keep the last known approval state */ }
    };
    void loadChangeState();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadChangeState();
    }, 20000);
    const onVisible = () => { if (document.visibilityState === 'visible') void loadChangeState(); };
    window.addEventListener('focus', onVisible);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onVisible);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [onboarding, me?.user?.id, refresh]);

  const incomeCents = parseKwachaToCents(income);
  const debtsCents = parseKwachaToCents(debts);
  const dti = dtiBps(incomeCents, debtsCents);
  const dtiPct = dti / 100;
  const headroom = monthlyHeadroomCents(incomeCents, debtsCents);
  const dtiWidth = Math.min(100, dtiPct * 2);
  const dtiColor = dtiPct <= 20 ? 'bg-lime' : dtiPct <= 35 ? 'bg-amber' : 'bg-coral';

  function cleanMoney(value: string) {
    return value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 12);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (locked) {
      setError('Your profile is locked while a change waits for approval.');
      return;
    }
    if (!location.trim() || !occupation.trim() || !employer.trim()) {
      setError('Fill in your location, occupation, and employer.');
      return;
    }
    if (incomeCents < 50000) {
      setError(`Enter at least ${money(50000)} of monthly income.`);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        location: location.trim(),
        occupation: occupation.trim(),
        employer: employer.trim(),
        employmentType,
        monthlyIncomeCents: incomeCents,
        monthlyDebtsCents: debtsCents,
      };
      if (onboarding) {
        await postJson<MeResponse>('/api/profile', payload, 'PATCH');
        await refresh();
        toast('Income profile saved. Your borrower workspace is ready.', 'success');
        navigate('/app', { replace: true });
        return;
      }
      const result = await postJson<MeResponse & { pending?: boolean; unchanged?: boolean; change?: ProfileChange }>(
        '/api/profile',
        { ...payload, note: changeNote.trim() },
        'PATCH'
      );
      if (result.pending && result.change) {
        setPendingChange(result.change);
        setLatestChange(result.change);
        setChangeNote('');
        setOutcomeDismissed(false);
        if (result.profile) {
          setLocation(result.profile.location || '');
          setOccupation(result.profile.occupation || '');
          setEmployer(result.profile.employer || '');
          setEmploymentType(result.profile.employmentType || 'Full-time');
          setIncome(initMoney(result.profile.monthlyIncomeCents));
          setDebts(initMoney(result.profile.monthlyDebtsCents));
        }
        toast('Change sent for approval. Your live profile stays the same until Vouch approves it.', 'success');
      } else {
        await refresh();
        toast('No profile changes to send.', 'info');
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function withdrawChange() {
    if (!pendingChange) return;
    setWithdrawing(true);
    setError('');
    try {
      const result = await postJson<{ ok: boolean; latest: ProfileChange }>('/api/profile/change-request/withdraw', {});
      setPendingChange(null);
      setLatestChange(result.latest || null);
      setChangeNote('');
      toast('Profile change withdrawn. You can edit your profile again.', 'success');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setWithdrawing(false);
    }
  }

  const recentOutcome = !pendingChange && latestChange && !outcomeDismissed
    && (latestChange.status === 'approved' || latestChange.status === 'rejected')
    && latestChange.reviewedAt
    && Date.now() - new Date(latestChange.reviewedAt).getTime() < 7 * 24 * 60 * 60 * 1000
    ? latestChange
    : null;

  return (
    <>
      <div className="grid items-start gap-6 lg:grid-cols-[1.06fr_0.94fr] lg:gap-8">
        <form onSubmit={(event) => void handleSubmit(event)} className="card p-6 sm:p-8" noValidate>
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="eyebrow text-ink/40">{onboarding ? 'Your income profile' : 'Profile details'}</p>
            <h2 className="mt-2 text-[24px] font-extrabold leading-tight tracking-[-0.04em]">The facts lenders price.</h2>
            <p className="mt-2 max-w-md text-[13px] font-medium leading-relaxed text-ink/50">
              {onboarding
                ? 'Enter your monthly figures after tax and your regular debt payments. Your first save sets your starting snapshot.'
                : 'Your approved figures are locked. Send a change request and Vouch will review it before lenders see the new numbers.'}
            </p>
            {!onboarding && (
              <span className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-ink/10 bg-paper px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/50">
                <LockKeyhole size={12} /> Admin approval required
              </span>
            )}
          </div>
          <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime sm:flex"><Users size={19} /></span>
        </div>

        {pendingChange && (
          <div className="mb-6 overflow-hidden rounded-[10px] border border-amber/35 bg-amber/[0.08]">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-amber/25 px-4 py-3.5">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] bg-night text-lime"><Clock3 size={16} /></span>
                <div className="min-w-0">
                  <p className="eyebrow text-ink/45">Pending admin approval</p>
                  <p className="mt-1 text-[13.5px] font-extrabold tracking-[-0.01em]">Your profile is locked while Vouch reviews this change</p>
                  <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/50">
                    Sent {shortDate(pendingChange.createdAt)}. Lenders still see your current approved figures until Vouch approves it.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void withdrawChange()}
                disabled={withdrawing || saving}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-ink/15 bg-white/70 px-3 text-[11px] font-extrabold text-ink/65 transition hover:border-ink/30 hover:text-ink disabled:opacity-50"
              >
                <Undo2 size={13} /> {withdrawing ? 'Withdrawing…' : 'Withdraw request'}
              </button>
            </div>
            <div className="px-4 py-3.5">
              <p className="eyebrow text-ink/35">Requested changes</p>
              <div className="mt-2 divide-y divide-ink/[0.07]">
                {pendingChange.diff.map((item) => (
                  <div key={item.field} className="grid gap-1 py-2 sm:grid-cols-[180px_1fr] sm:items-center sm:gap-3">
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink/40">{item.label}</span>
                    <span className="flex flex-wrap items-center gap-1.5 text-[12px] font-bold text-ink/75">
                      <span className="text-ink/35 line-through">{formatChangeValue(item.field, item.before)}</span>
                      <ArrowRight size={12} className="text-ink/30" />
                      <span className="font-extrabold text-ink">{formatChangeValue(item.field, item.after)}</span>
                    </span>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[10.5px] font-extrabold">
                <span className="rounded-full border border-ink/10 bg-white/65 px-2.5 py-1 text-ink/55">
                  DTI {pct(pendingChange.metrics.before.dtiBps, 1)} → {pct(pendingChange.metrics.after.dtiBps, 1)}
                </span>
                <span className="rounded-full border border-ink/10 bg-white/65 px-2.5 py-1 text-ink/55">
                  Headroom {money(pendingChange.metrics.before.headroomCents)} → {money(pendingChange.metrics.after.headroomCents)}
                </span>
              </div>
              {pendingChange.userNote && (
                <p className="mt-3 rounded-[6px] bg-white/65 px-3 py-2 text-[11.5px] font-medium leading-relaxed text-ink/60">
                  <span className="font-extrabold text-ink/70">Your note to Vouch:</span> {pendingChange.userNote}
                </p>
              )}
            </div>
          </div>
        )}

        {recentOutcome && (
          <div className={`mb-6 rounded-[10px] border px-4 py-3.5 ${recentOutcome.status === 'approved' ? 'border-online/30 bg-lime/10' : 'border-coral/25 bg-coral/[0.07]'}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] ${recentOutcome.status === 'approved' ? 'bg-night text-lime' : 'bg-coral/15 text-coral'}`}>
                  {recentOutcome.status === 'approved' ? <ShieldCheck size={17} /> : <CircleAlert size={17} />}
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-extrabold tracking-[-0.01em]">
                    {recentOutcome.status === 'approved' ? 'Your profile change was approved' : 'Your profile change was not approved'}
                  </p>
                  <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/55">
                    {recentOutcome.status === 'approved'
                      ? `Your lender snapshot now shows the approved figures. Reviewed ${shortDate(recentOutcome.reviewedAt)}.`
                      : `Reason: ${recentOutcome.reviewNote || 'Vouch did not approve this change.'} Reviewed ${shortDate(recentOutcome.reviewedAt)}.`}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setOutcomeDismissed(true)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink/45 transition hover:bg-ink/[0.06] hover:text-ink" aria-label="Dismiss profile change update">
                <X size={15} />
              </button>
            </div>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="profile-location" className="label">Location</label>
            <div className="relative">
              <MapPin size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink/35" />
              <input id="profile-location" className="input pl-10 disabled:cursor-not-allowed disabled:bg-ink/[0.035] disabled:text-ink/60" value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Lusaka" autoComplete="address-level2" required disabled={locked} />
            </div>
          </div>
          <div>
            <label htmlFor="profile-employment" className="label">Employment type</label>
            <select id="profile-employment" className="input appearance-none disabled:cursor-not-allowed disabled:bg-ink/[0.035] disabled:text-ink/60" value={employmentType} onChange={(event) => setEmploymentType(event.target.value)} disabled={locked}>
              {EMPLOYMENT_TYPES.map((type) => <option key={type}>{type}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="profile-occupation" className="label">Occupation</label>
            <div className="relative">
              <BriefcaseBusiness size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink/35" />
              <input id="profile-occupation" className="input pl-10 disabled:cursor-not-allowed disabled:bg-ink/[0.035] disabled:text-ink/60" value={occupation} onChange={(event) => setOccupation(event.target.value)} placeholder="Product designer" autoComplete="organization-title" required disabled={locked} />
            </div>
          </div>
          <div>
            <label htmlFor="profile-employer" className="label">Employer or business</label>
            <div className="relative">
              <Building2 size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink/35" />
              <input id="profile-employer" className="input pl-10 disabled:cursor-not-allowed disabled:bg-ink/[0.035] disabled:text-ink/60" value={employer} onChange={(event) => setEmployer(event.target.value)} placeholder="Company name, or Independent" autoComplete="organization" required disabled={locked} />
            </div>
          </div>
        </div>

        <div className="my-6 h-px bg-ink/[0.07]" />

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="profile-income" className="label">Monthly income after tax</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] font-extrabold text-ink/40">{CURRENCY.symbol}</span>
              <input
                id="profile-income"
                className="input num pl-8 text-[18px] tracking-[-0.02em] disabled:cursor-not-allowed disabled:bg-ink/[0.035] disabled:text-ink/60"
                value={income}
                onChange={(event) => setIncome(cleanMoney(event.target.value))}
                placeholder="8,450"
                inputMode="decimal"
                required
                disabled={locked}
              />
            </div>
            <p className="mt-1.5 text-[11px] font-medium text-ink/40">Take-home pay per month in ZMW.</p>
          </div>
          <div>
            <label htmlFor="profile-debts" className="label">Monthly debt payments</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] font-extrabold text-ink/40">{CURRENCY.symbol}</span>
              <input
                id="profile-debts"
                className="input num pl-8 text-[18px] tracking-[-0.02em] disabled:cursor-not-allowed disabled:bg-ink/[0.035] disabled:text-ink/60"
                value={debts}
                onChange={(event) => setDebts(cleanMoney(event.target.value))}
                placeholder="0"
                inputMode="decimal"
                disabled={locked}
              />
            </div>
            <p className="mt-1.5 text-[11px] font-medium text-ink/40">Rent, car, cards, and other loan repayments in ZMW.</p>
          </div>
        </div>

        <div className="mt-6 rounded-[10px] border border-ink/[0.08] bg-paper p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[12px] font-extrabold tracking-[-0.01em]">Debt-to-income ratio</p>
            <span className="num text-[13px] font-extrabold">{incomeCents ? pct(dti, 1) : '—'}</span>
          </div>
          <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-ink/10">
            <div className={`h-full rounded-full transition-all duration-500 ${dtiColor}`} style={{ width: `${incomeCents ? Math.max(3, dtiWidth) : 0}%` }} />
          </div>
          <p className="mt-2 text-[11px] font-medium text-ink/45">
            {dtiPct <= 20 ? 'Comfortable. Lenders like a ratio below 36%.' : dtiPct <= 35 ? 'Manageable. Keep the new payment inside your headroom.' : 'High. Expect tighter terms or a smaller offer.'}
          </p>
        </div>

        {error && (
          <div className="mt-5 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert">
            <CircleAlert size={17} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {!locked && !onboarding && (
          <div className="mt-5">
            <label htmlFor="profile-change-note" className="label flex items-center justify-between gap-2">
              Note for Vouch review
              <span className="text-[10px] font-bold normal-case tracking-normal text-ink/35">Optional</span>
            </label>
            <textarea
              id="profile-change-note"
              value={changeNote}
              onChange={(event) => setChangeNote(event.target.value)}
              maxLength={500}
              rows={2}
              placeholder="For example: I received a raise. My new payslip is in my vault."
              className="input text-[12.5px]"
            />
            <p className="mt-1.5 text-[11px] font-medium leading-relaxed text-ink/40">
              Every edit is checked by Vouch before lenders see it. Add context to speed up the review.
            </p>
          </div>
        )}

        {locked ? (
          <div className="mt-6 flex items-center justify-center gap-2 rounded-[8px] border border-ink/[0.08] bg-paper px-4 py-3 text-[11.5px] font-bold text-ink/45">
            <LockKeyhole size={14} /> Editing is paused until this request is reviewed.
          </div>
        ) : (
          <button type="submit" disabled={saving || locked} className="btn btn-primary btn-lg mt-6 w-full">
            {saving ? 'Sending…' : onboarding ? 'Save and enter workspace' : 'Send change for approval'}
            {!saving && <ArrowRight size={17} />}
          </button>
        )}
        {onboarding ? (
          <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-ink/40">
            <LockKeyhole size={13} /> You can add payslips and contracts in the next step.
          </p>
        ) : (
          <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-[11px] font-semibold text-ink/40">
            <ShieldCheck size={13} /> After onboarding, every profile edit needs Vouch admin approval.
          </p>
        )}
      </form>

        {/* Live lender preview launcher */}
        <aside className="lg:sticky lg:top-24">
          <div className="mb-3 flex items-center justify-between px-1">
            <p className="eyebrow text-ink/40">Lender view · live preview</p>
            <span className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/35"><span className="pulse-dot h-1.5 w-1.5 rounded-full bg-online" /> Updating</span>
          </div>
          <button
            type="button"
            onClick={() => setPreviewOpen(true)}
            className="group block w-full text-left"
            aria-haspopup="dialog"
            aria-label="Open the lender live preview pop-up"
          >
            <div className="grain relative overflow-hidden theme-night rounded-[10px] bg-ink p-6 text-cream shadow-lift transition duration-200 group-hover:-translate-y-0.5 group-hover:shadow-[0_24px_60px_-24px_rgba(8,18,14,0.65)] sm:p-7">
              <div className="bg-grid-dark absolute inset-0 opacity-40" aria-hidden="true" />
              <div className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-lime/15 blur-3xl" aria-hidden="true" />
              <div className="relative">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-[6px] bg-lime text-[11px] font-extrabold text-ink">YOU</span>
                    <div>
                      <p className="text-[13px] font-extrabold tracking-[-0.015em]">Applicant #NEW</p>
                      <p className="mt-0.5 flex items-center gap-1 text-[10px] font-bold text-cream/40"><BadgeCheck size={12} className="text-lime" /> Anonymous to lenders</p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-cream/55"><Eye size={11} /> Preview</span>
                </div>

                <div className="mt-7">
                  <p className="eyebrow text-cream/35">Monthly income after tax · ZMW</p>
                  <p className="num mt-2 text-[44px] font-extrabold leading-none tracking-[-0.055em] text-cream sm:text-[52px]">
                    {money(incomeCents)}
                  </p>
                </div>

                <div className="mt-6 flex flex-wrap items-center gap-2.5 text-[11px] font-extrabold">
                  <span className="rounded-full border border-lime/25 bg-lime/10 px-3 py-1.5 text-lime">Headroom {money(headroom)}/mo</span>
                  <span className="rounded-full border border-white/10 bg-white/[0.045] px-3 py-1.5 text-cream/65">DTI {incomeCents ? pct(dti, 1) : '—'}</span>
                </div>

                <span className="mt-6 inline-flex items-center gap-2 rounded-full bg-lime px-4 py-2 text-[11.5px] font-extrabold text-ink transition group-hover:brightness-105">
                  <Eye size={14} /> Open full preview pop-up
                </span>
              </div>
            </div>
          </button>
          <p className="mt-4 px-1 text-[11.5px] font-medium leading-relaxed text-ink/45">
            Your name and email are hidden from lenders until you accept an offer. Headroom is a guide, not a promise of credit.
          </p>
        </aside>
      </div>

      {previewOpen ? (
        <div className="fixed inset-0 z-[160] flex w-screen flex-col overflow-y-auto bg-paper text-ink" role="dialog" aria-modal="true" aria-label="Lender view live preview">
          <div className="theme-night sticky top-0 z-10 flex w-full shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-ink px-4 py-3.5 text-cream sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] bg-lime text-ink"><Eye size={16} /></span>
              <div className="min-w-0">
                <p className="eyebrow text-cream/40">Lender view · live preview</p>
                <p className="truncate text-[13px] font-extrabold tracking-[-0.015em]">What lenders see beside your request</p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <span className="hidden items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-cream/45 sm:flex"><span className="pulse-dot h-1.5 w-1.5 rounded-full bg-online" /> Updating live</span>
              <button
                type="button"
                onClick={() => setPreviewOpen(false)}
                className="flex h-9 items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3.5 text-[11.5px] font-extrabold text-cream transition hover:bg-white/10"
                aria-label="Close lender live preview"
              >
                <X size={15} /> Close
              </button>
            </div>
          </div>
          <div className="w-full flex-1 px-3 py-4 sm:px-6 sm:py-6 lg:px-8 lg:py-7">
            <LenderPreview
              incomeCents={incomeCents}
              debtsCents={debtsCents}
              dti={dti}
              headroom={headroom}
              location={location}
              occupation={occupation}
              employer={employer}
              employmentType={employmentType}
              wide
            />
            <p className="mt-4 w-full text-[12px] font-medium leading-relaxed text-ink/45">
              Your name and email are hidden from lenders until you accept an offer. Headroom is a guide, not a promise of credit. Values update as you type.
            </p>
          </div>
        </div>
      ) : null}
    </>
  );
}

export default function Onboarding() {
  const { me } = useAuth();
  const { theme } = useTheme();
  if (me?.profile?.onboarded) return <Navigate to="/app" replace />;

  return (
    <div className="theme-app min-h-screen bg-paper text-ink" data-theme={theme}>
      <header className="border-b border-ink/[0.07] bg-paper/85">
        <div className="flex h-[72px] w-full items-center justify-between px-5 sm:px-8">
          <Logo theme="light" />
          <div className="flex items-center gap-3">
            <span className="hidden text-[11px] font-extrabold uppercase tracking-[0.11em] text-ink/40 sm:block">Borrower onboarding</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-night text-[11px] font-extrabold text-lime">
              {me?.user.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || 'V'}
            </span>
          </div>
        </div>
      </header>

      <main className="w-full px-5 py-9 sm:px-8 lg:py-14">
        <div className="mb-9 w-full">
          <p className="eyebrow text-ink/40">One last step, {me?.user.name.split(' ')[0] || 'there'}</p>
          <h1 className="display mt-4 text-[clamp(2.7rem,5.2vw,4.7rem)]">
            Give lenders a clear picture. <em className="text-moss">Keep your name to yourself.</em>
          </h1>
          <p className="mt-5 w-full text-[15px] font-medium leading-[1.75] text-ink/55">
            This snapshot is what every registered lender sees beside your request. Fill it once, then add your proof documents in your private vault.
          </p>
        </div>
        <ProfileCore />
      </main>
    </div>
  );
}

export function ProfileSettings() {
  return (
    <div>
      <div className="mb-8 max-w-2xl">
        <p className="eyebrow text-ink/40">Income profile</p>
        <h1 className="mt-3 text-[34px] font-extrabold leading-[1.02] tracking-[-0.045em] sm:text-[40px]">The facts lenders price.</h1>
        <p className="mt-3 text-[14px] font-medium leading-relaxed text-ink/50">
          Your approved profile stays live. Changes go to Vouch for admin approval before they update your lender snapshot or live requests.
        </p>
      </div>
      <ProfileCore />
    </div>
  );
}
