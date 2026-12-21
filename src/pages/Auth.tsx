import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, BadgeCheck, Banknote, Building2, Check, CircleAlert, Landmark, LockKeyhole, ShieldCheck, Timer, Users,
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { errorMessage } from '../lib/api';
import type { MeResponse, Role } from '../lib/types';

function destinationFor(data: MeResponse): string {
  if (data.user.role === 'lender') return '/lender';
  return data.profile?.onboarded ? '/app' : '/onboarding';
}

export default function Auth() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { me, loading: authLoading, login, register, demoLogin } = useAuth();
  const { toast } = useToast();

  const [mode, setMode] = useState<'signin' | 'signup'>(searchParams.get('mode') === 'signup' ? 'signup' : 'signin');
  const [role, setRole] = useState<Role>(searchParams.get('role') === 'lender' ? 'lender' : 'borrower');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [institutionName, setInstitutionName] = useState('');
  const [institutionType, setInstitutionType] = useState('Bank');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [demoLoading, setDemoLoading] = useState<Role | null>(null);

  if (!authLoading && me) {
    return <Navigate to={destinationFor(me)} replace />;
  }

  function switchMode(next: 'signin' | 'signup') {
    setMode(next);
    setError('');
  }

  async function handleDemo(target: Role) {
    setError('');
    setDemoLoading(target);
    try {
      const data = await demoLogin(target);
      toast(target === 'borrower' ? 'Signed in as Maya Chen — borrower demo.' : 'Signed in as Jordan Ellis — Northstar Bank.', 'success');
      navigate(destinationFor(data), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setDemoLoading(null);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      let data: MeResponse;
      if (mode === 'signin') {
        data = await login(email, password);
        toast(`Welcome back, ${data.user.name.split(' ')[0]}.`, 'success');
      } else {
        data = await register({
          name,
          email,
          password,
          role,
          ...(role === 'lender' ? { institutionName, institutionType } : {}),
        });
        toast(role === 'lender' ? 'Lender workspace created.' : 'Account created. Let’s set up your income profile.', 'success');
      }
      navigate(destinationFor(data), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-ink text-cream lg:grid lg:grid-cols-[1.02fr_0.98fr]">
      {/* Brand panel */}
      <aside className="grain relative hidden overflow-hidden bg-ink lg:flex lg:min-h-screen lg:flex-col lg:justify-between lg:p-10 xl:p-14">
        <div className="bg-grid-dark absolute inset-0 opacity-60" aria-hidden="true" />
        <div className="absolute -right-32 top-1/4 h-[440px] w-[440px] rounded-full bg-lime/[0.14] blur-[120px]" aria-hidden="true" />
        <div className="absolute -bottom-32 left-0 h-[360px] w-[360px] rounded-full bg-[#2F6BFF]/[0.14] blur-[120px]" aria-hidden="true" />

        <div className="relative">
          <Logo />
        </div>

        <div className="relative my-10 max-w-[560px]">
          <span className="inline-flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.05] px-3.5 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-cream/70">
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-lime" /> Borrowers hold the pen
          </span>
          <h1 className="display mt-7 text-[clamp(2.7rem,4.2vw,4rem)] text-cream">
            Let lenders do
            <br />
            the asking.
            <br />
            <em className="text-lime">You choose.</em>
          </h1>
          <p className="mt-6 max-w-[470px] text-[15px] font-medium leading-[1.75] text-cream/55">
            Sign in to publish a request, compare real proposals, or claim the first look on a fresh file. This demo is wired end to end with live data.
          </p>

          <div className="mt-9 space-y-3">
            {[
              'One proof file instead of five applications',
              'Competing proposals with the real math shown',
              'The first accepted offer wins — instantly',
            ].map((item) => (
              <div key={item} className="flex items-center gap-3 text-[13.5px] font-bold text-cream/80">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-lime text-ink"><Check size={12} strokeWidth={3} /></span>
                {item}
              </div>
            ))}
          </div>

          <div className="mt-10 max-w-[440px] rounded-[26px] border border-white/10 bg-white/[0.045] p-3 backdrop-blur-xl">
            <div className="rounded-[19px] bg-cream p-4 text-ink">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 rounded-full bg-lime px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em]"><Banknote size={12} /> Best of 3 live offers</span>
                <span className="font-mono text-[10px] text-ink/35">VCH-8K2M4Q</span>
              </div>
              <div className="mt-3.5 flex items-end justify-between gap-3">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-ink/40">Meridian Credit Union</p>
                  <p className="mt-1 text-[31px] font-extrabold leading-none tracking-[-0.05em]">9.89% <span className="text-[14px] font-bold text-ink/45">APR</span></p>
                </div>
                <div className="text-right">
                  <p className="text-[19px] font-extrabold leading-none tracking-[-0.035em]">$574<span className="text-[12px] font-bold text-ink/45">/mo</span></p>
                  <p className="mt-1.5 text-[10.5px] font-bold text-ink/40">$18,000 · 36 months</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="relative flex items-center justify-between gap-4 text-[10.5px] font-bold uppercase tracking-[0.12em] text-cream/30">
          <span className="flex items-center gap-2"><ShieldCheck size={14} /> Private document vault</span>
          <span className="flex items-center gap-2"><Timer size={14} /> 15-minute first look</span>
        </div>
      </aside>

      {/* Form panel */}
      <main className="relative flex min-h-screen items-center justify-center bg-paper px-5 py-8 text-ink sm:px-8 lg:px-12">
        <div className="w-full max-w-[470px]">
          <div className="mb-9 flex items-center justify-between lg:hidden">
            <Logo theme="light" />
            <Link to="/" className="flex items-center gap-1.5 text-[12px] font-bold text-ink/50 transition hover:text-ink"><ArrowLeft size={14} /> Home</Link>
          </div>

          <div className="mb-7">
            <p className="eyebrow text-ink/40">{mode === 'signin' ? 'Welcome back' : 'Create your workspace'}</p>
            <h2 className="mt-3 text-[34px] font-extrabold leading-[1.04] tracking-[-0.045em]">
              {mode === 'signin' ? 'Sign in to Vouch.' : role === 'lender' ? 'Put your term sheet in the race.' : 'Put your proof to work.'}
            </h2>
            <p className="mt-3 text-[13.5px] font-medium leading-relaxed text-ink/50">
              {mode === 'signin'
                ? 'Pick up where you left off. Use a demo account below or sign in with your email.'
                : role === 'lender'
                  ? 'Create a verified lender profile and start seeing live requests in the deal market.'
                  : 'Create a borrower account. The next step takes about two minutes.'}
            </p>
          </div>

          {mode === 'signin' && (
            <div className="mb-6">
              <div className="rounded-[24px] border border-ink/10 bg-cream p-3">
                <div className="flex items-center justify-between px-1.5 pb-2.5">
                  <p className="eyebrow text-ink/40">One-click demo</p>
                  <span className="text-[10px] font-bold text-ink/35">Seeded live data</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleDemo('borrower')}
                    disabled={demoLoading !== null || submitting}
                    className="group rounded-[18px] border border-ink/[0.08] bg-white p-3.5 text-left transition hover:-translate-y-0.5 hover:border-ink/25 hover:shadow-soft disabled:opacity-50"
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink text-lime"><Users size={17} /></span>
                      <ArrowRight size={15} className="text-ink/25 transition group-hover:translate-x-0.5 group-hover:text-ink" />
                    </div>
                    <p className="mt-3 text-[12.5px] font-extrabold tracking-[-0.015em]">{demoLoading === 'borrower' ? 'Signing in…' : 'Borrower demo'}</p>
                    <p className="mt-0.5 text-[10.5px] font-semibold text-ink/40">Maya · 3 live offers</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDemo('lender')}
                    disabled={demoLoading !== null || submitting}
                    className="group rounded-[18px] border border-ink/[0.08] bg-white p-3.5 text-left transition hover:-translate-y-0.5 hover:border-ink/25 hover:shadow-soft disabled:opacity-50"
                  >
                    <div className="flex items-center justify-between">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#163C2E] text-white"><Landmark size={17} /></span>
                      <ArrowRight size={15} className="text-ink/25 transition group-hover:translate-x-0.5 group-hover:text-ink" />
                    </div>
                    <p className="mt-3 text-[12.5px] font-extrabold tracking-[-0.015em]">{demoLoading === 'lender' ? 'Signing in…' : 'Lender demo'}</p>
                    <p className="mt-0.5 text-[10.5px] font-semibold text-ink/40">Northstar Bank</p>
                  </button>
                </div>
              </div>

              <div className="my-6 flex items-center gap-3">
                <span className="h-px flex-1 bg-ink/10" />
                <span className="text-[10px] font-extrabold uppercase tracking-[0.13em] text-ink/35">or use email</span>
                <span className="h-px flex-1 bg-ink/10" />
              </div>
            </div>
          )}

          <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
            {mode === 'signup' && (
              <div>
                <span className="label">I am joining as</span>
                <div className="grid grid-cols-2 gap-2">
                  {(['borrower', 'lender'] as Role[]).map((option) => {
                    const active = role === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => { setRole(option); setError(''); }}
                        className={`flex items-center gap-2.5 rounded-2xl border px-4 py-3 text-left transition ${
                          active ? 'border-ink bg-ink text-cream shadow-soft' : 'border-ink/12 bg-white text-ink hover:border-ink/30'
                        }`}
                      >
                        <span className={`flex h-8 w-8 items-center justify-center rounded-xl ${active ? 'bg-lime text-ink' : 'bg-ink/[0.06] text-ink/60'}`}>
                          {option === 'borrower' ? <Users size={16} /> : <Landmark size={16} />}
                        </span>
                        <span>
                          <span className="block text-[12.5px] font-extrabold capitalize">{option}</span>
                          <span className={`block text-[10.5px] font-semibold ${active ? 'text-cream/45' : 'text-ink/40'}`}>{option === 'borrower' ? 'Find better offers' : 'Win better deals'}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {mode === 'signup' && (
              <div>
                <label htmlFor="auth-name" className="label">Full name</label>
                <input
                  id="auth-name"
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={role === 'lender' ? 'e.g. Alex Morgan' : 'e.g. Maya Chen'}
                  autoComplete="name"
                  required
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="label">Email address</label>
              <input
                id="auth-email"
                type="email"
                className="input"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                autoComplete="email"
                required
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="label">Password</label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  className="input pr-16"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder={mode === 'signup' ? 'At least 8 characters' : 'Your password'}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((value) => !value)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40 transition hover:bg-ink/[0.05] hover:text-ink"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>

            {mode === 'signup' && role === 'lender' && (
              <div className="grid gap-4 rounded-[22px] border border-ink/10 bg-cream p-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <p className="flex items-center gap-2 text-[12.5px] font-extrabold tracking-[-0.01em]"><Building2 size={15} /> Your institution</p>
                  <p className="mt-1 text-[11.5px] font-medium text-ink/45">This is how borrowers will see your proposals.</p>
                </div>
                <div>
                  <label htmlFor="auth-inst-name" className="label">Institution name</label>
                  <input
                    id="auth-inst-name"
                    className="input"
                    value={institutionName}
                    onChange={(event) => setInstitutionName(event.target.value)}
                    placeholder="e.g. Harbor Bank"
                    required
                  />
                </div>
                <div>
                  <label htmlFor="auth-inst-type" className="label">Institution type</label>
                  <select id="auth-inst-type" className="input appearance-none" value={institutionType} onChange={(event) => setInstitutionType(event.target.value)}>
                    <option>Bank</option>
                    <option>Credit union</option>
                    <option>Digital lender</option>
                    <option>Specialist lender</option>
                    <option>Other</option>
                  </select>
                </div>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2.5 rounded-2xl border border-[#E7B4AA] bg-[#FFF0EC] px-4 py-3 text-[12.5px] font-bold text-[#8F2A1A]" role="alert">
                <CircleAlert size={17} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" disabled={submitting || demoLoading !== null} className="btn btn-primary btn-lg w-full">
              {submitting ? 'Just a moment…' : mode === 'signin' ? 'Sign in' : role === 'lender' ? 'Create lender workspace' : 'Create borrower account'}
              {!submitting && <ArrowRight size={17} />}
            </button>

            {mode === 'signup' && (
              <p className="flex items-center justify-center gap-1.5 text-center text-[11.5px] font-semibold text-ink/40">
                <LockKeyhole size={13} /> Demo environment. You can explore freely with sample data.
              </p>
            )}
          </form>

          <div className="mt-7 border-t border-ink/10 pt-5 text-center">
            <p className="text-[13px] font-semibold text-ink/50">
              {mode === 'signin' ? 'New to Vouch?' : 'Already have an account?'}{' '}
              <button
                type="button"
                onClick={() => switchMode(mode === 'signin' ? 'signup' : 'signin')}
                className="link-underline font-extrabold text-ink"
              >
                {mode === 'signin' ? 'Create an account' : 'Sign in instead'}
              </button>
            </p>
          </div>

          <div className="mt-8 flex items-center justify-between">
            <Link to="/" className="inline-flex items-center gap-1.5 text-[12px] font-bold text-ink/45 transition hover:text-ink"><ArrowLeft size={14} /> Back to home</Link>
            <span className="hidden items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink/30 lg:flex"><BadgeCheck size={13} /> Vouch demo</span>
          </div>
        </div>
      </main>
    </div>
  );
}
