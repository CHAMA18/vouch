import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  ArrowRight, BadgeCheck, Banknote, BriefcaseBusiness, Building2, CircleAlert, LockKeyhole, MapPin, Percent, Users,
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { errorMessage, postJson } from '../lib/api';
import { monthlyHeadroomCents, dtiBps } from '../lib/finance';
import { CURRENCY, money, pct } from '../lib/format';
import type { MeResponse } from '../lib/types';

const EMPLOYMENT_TYPES = ['Full-time', 'Part-time', 'Self-employed', 'Contract', 'Retired', 'Other'];
const CREDIT_BANDS = ['780–850', '740–779', '700–739', '660–699', '600–659', 'Below 600'];

function parseKwachaToCents(value: string): number {
  const numeric = Number(String(value).replace(/[^0-9.]/g, ''));
  if (!Number.isFinite(numeric) || numeric < 0) return 0;
  return Math.round(numeric * 100);
}

function initMoney(cents: number | undefined): string {
  if (!cents) return '';
  return Math.round(cents / 100).toLocaleString(CURRENCY.locale);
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
  const [creditBand, setCreditBand] = useState(me?.profile?.creditBand || '700–739');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const profile = me?.profile;
    if (!profile) return;
    setLocation(profile.location || '');
    setOccupation(profile.occupation || '');
    setEmployer(profile.employer || '');
    setEmploymentType(profile.employmentType || 'Full-time');
    setIncome(initMoney(profile.monthlyIncomeCents));
    setDebts(initMoney(profile.monthlyDebtsCents));
    setCreditBand(profile.creditBand || '700–739');
  }, [me?.profile]);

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
      await postJson<MeResponse>('/api/profile', {
        location: location.trim(),
        occupation: occupation.trim(),
        employer: employer.trim(),
        employmentType,
        monthlyIncomeCents: incomeCents,
        monthlyDebtsCents: debtsCents,
        creditBand,
      }, 'PATCH');
      await refresh();
      toast(onboarding ? 'Income profile saved. Your borrower workspace is ready.' : 'Income profile updated.', 'success');
      if (onboarding) navigate('/app', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[1.06fr_0.94fr] lg:gap-8">
      <form onSubmit={(event) => void handleSubmit(event)} className="card p-6 sm:p-8" noValidate>
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="eyebrow text-ink/40">{onboarding ? 'Your income profile' : 'Profile details'}</p>
            <h2 className="mt-2 text-[24px] font-extrabold leading-tight tracking-[-0.04em]">The facts lenders price.</h2>
            <p className="mt-2 max-w-md text-[13px] font-medium leading-relaxed text-ink/50">
              Enter your monthly figures after tax and your regular debt payments. You can update this any time.
            </p>
          </div>
          <span className="hidden h-11 w-11 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime sm:flex"><Users size={19} /></span>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="profile-location" className="label">Location</label>
            <div className="relative">
              <MapPin size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink/35" />
              <input id="profile-location" className="input pl-10" value={location} onChange={(event) => setLocation(event.target.value)} placeholder="Austin, TX" autoComplete="address-level2" required />
            </div>
          </div>
          <div>
            <label htmlFor="profile-employment" className="label">Employment type</label>
            <select id="profile-employment" className="input appearance-none" value={employmentType} onChange={(event) => setEmploymentType(event.target.value)}>
              {EMPLOYMENT_TYPES.map((type) => <option key={type}>{type}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="profile-occupation" className="label">Occupation</label>
            <div className="relative">
              <BriefcaseBusiness size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink/35" />
              <input id="profile-occupation" className="input pl-10" value={occupation} onChange={(event) => setOccupation(event.target.value)} placeholder="Product designer" autoComplete="organization-title" required />
            </div>
          </div>
          <div>
            <label htmlFor="profile-employer" className="label">Employer or business</label>
            <div className="relative">
              <Building2 size={16} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-ink/35" />
              <input id="profile-employer" className="input pl-10" value={employer} onChange={(event) => setEmployer(event.target.value)} placeholder="Company name, or Independent" autoComplete="organization" required />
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
                className="input num pl-8 text-[18px] tracking-[-0.02em]"
                value={income}
                onChange={(event) => setIncome(cleanMoney(event.target.value))}
                placeholder="8,450"
                inputMode="decimal"
                required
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
                className="input num pl-8 text-[18px] tracking-[-0.02em]"
                value={debts}
                onChange={(event) => setDebts(cleanMoney(event.target.value))}
                placeholder="0"
                inputMode="decimal"
              />
            </div>
            <p className="mt-1.5 text-[11px] font-medium text-ink/40">Rent, car, cards, and other loan repayments in ZMW.</p>
          </div>
        </div>

        <div className="mt-5">
          <label htmlFor="profile-credit" className="label">Credit score band</label>
          <select id="profile-credit" className="input appearance-none" value={creditBand} onChange={(event) => setCreditBand(event.target.value)}>
            {CREDIT_BANDS.map((band) => <option key={band}>{band}</option>)}
          </select>
          <p className="mt-1.5 text-[11px] font-medium text-ink/40">A band is enough. Vouch does not run a credit check.</p>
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

        <button type="submit" disabled={saving} className="btn btn-primary btn-lg mt-6 w-full">
          {saving ? 'Saving…' : onboarding ? 'Save and enter workspace' : 'Save changes'}
          {!saving && <ArrowRight size={17} />}
        </button>
        {onboarding && (
          <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-ink/40">
            <LockKeyhole size={13} /> You can add payslips and contracts in the next step.
          </p>
        )}
      </form>

      {/* Live lender preview */}
      <aside className="lg:sticky lg:top-24">
        <div className="mb-3 flex items-center justify-between px-1">
          <p className="eyebrow text-ink/40">Lender view · live preview</p>
          <span className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/35"><span className="pulse-dot h-1.5 w-1.5 rounded-full bg-online" /> Updating</span>
        </div>
        <div className="grain relative overflow-hidden theme-night rounded-[10px] bg-ink p-6 text-cream shadow-lift sm:p-7">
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
              <span className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-cream/55">Preview</span>
            </div>

            <div className="mt-7">
              <p className="eyebrow text-cream/35">Monthly income after tax · ZMW</p>
              <p className="num mt-2 text-[44px] font-extrabold leading-none tracking-[-0.055em] text-cream sm:text-[52px]">
                {money(incomeCents)}
              </p>
            </div>

            <div className="mt-7 grid grid-cols-2 gap-2.5">
              <div className="rounded-[6px] border border-white/[0.08] bg-white/[0.045] px-4 py-3.5">
                <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">DTI ratio</p>
                <p className="num mt-1.5 text-[21px] font-extrabold tracking-[-0.035em]">{incomeCents ? pct(dti, 1) : '—'}</p>
              </div>
              <div className="rounded-[6px] border border-white/[0.08] bg-white/[0.045] px-4 py-3.5">
                <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Credit band</p>
                <p className="num mt-1.5 text-[21px] font-extrabold tracking-[-0.035em]">{creditBand}</p>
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

            <div className="mt-5 space-y-2.5 rounded-[10px] border border-white/[0.08] bg-white/[0.035] p-4">
              <div className="flex items-center gap-2.5 text-[12px] font-bold text-cream/70">
                <MapPin size={14} className="text-cream/35" /> {location.trim() || 'Your city'}
              </div>
              <div className="flex items-center gap-2.5 text-[12px] font-bold text-cream/70">
                <BriefcaseBusiness size={14} className="text-cream/35" /> {occupation.trim() || 'Your occupation'}{employer.trim() ? ` · ${employer.trim()}` : ''}
              </div>
              <div className="flex items-center gap-2.5 text-[12px] font-bold text-cream/70">
                <Banknote size={14} className="text-cream/35" /> {employmentType}
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between gap-3 border-t border-white/10 pt-4 text-[10.5px] font-bold text-cream/40">
              <span className="flex items-center gap-1.5"><Percent size={13} /> Borrowing headroom uses 40% of income</span>
            </div>
          </div>
        </div>
        <p className="mt-4 px-1 text-[11.5px] font-medium leading-relaxed text-ink/45">
          Your name and email are hidden from lenders until you accept an offer. Headroom is a guide, not a promise of credit.
        </p>
      </aside>
    </div>
  );
}

export default function Onboarding() {
  const { me } = useAuth();
  const { theme } = useTheme();
  if (me?.profile?.onboarded) return <Navigate to="/app" replace />;

  return (
    <div className="theme-app min-h-screen bg-paper text-ink" data-theme={theme}>
      <header className="border-b border-ink/[0.07] bg-paper/85">
        <div className="mx-auto flex h-[72px] max-w-[1240px] items-center justify-between px-5 sm:px-8">
          <Logo theme="light" />
          <div className="flex items-center gap-3">
            <span className="hidden text-[11px] font-extrabold uppercase tracking-[0.11em] text-ink/40 sm:block">Borrower onboarding</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-night text-[11px] font-extrabold text-lime">
              {me?.user.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || 'V'}
            </span>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1180px] px-5 py-9 sm:px-8 lg:py-14">
        <div className="mb-9 max-w-3xl">
          <p className="eyebrow text-ink/40">One last step, {me?.user.name.split(' ')[0] || 'there'}</p>
          <h1 className="display mt-4 text-[clamp(2.7rem,5.2vw,4.7rem)]">
            Give lenders a clear picture. <em className="text-moss">Keep your name to yourself.</em>
          </h1>
          <p className="mt-5 max-w-xl text-[15px] font-medium leading-[1.75] text-ink/55">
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
          Keep this current so every lender prices the right picture. Changes apply to new requests and update the snapshot on live ones.
        </p>
      </div>
      <ProfileCore />
    </div>
  );
}
