import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft, ArrowRight, Banknote, Building2, Check, CircleAlert, Landmark, LockKeyhole, ShieldCheck, Timer, Users,
} from 'lucide-react';
import { Logo } from '../components/Logo';
import { AuthBackdrop } from '../components/AuthBackdrop';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { errorMessage } from '../lib/api';
import { homePathFor } from '../lib/rbac';
import type { MeResponse, Role } from '../lib/types';

function destinationFor(data: MeResponse): string {
  if (data.user.role === 'lender') return homePathFor('lender');
  return data.profile?.onboarded ? homePathFor('borrower') : '/onboarding';
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export default function Auth() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const { me, loading: authLoading, login, completeTwoFactor, register } = useAuth();
  const { toast } = useToast();

  const [mode, setMode] = useState<'signin' | 'signup'>(searchParams.get('mode') === 'signup' ? 'signup' : 'signin');
  const [role, setRole] = useState<Role>(searchParams.get('role') === 'lender' ? 'lender' : 'borrower');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [institutionName, setInstitutionName] = useState('');
  const [institutionType, setInstitutionType] = useState('Bank');
  const [phone, setPhone] = useState('');
  const [acceptLegal, setAcceptLegal] = useState(false);
  const [twoFactorChallenge, setTwoFactorChallenge] = useState(() => (searchParams.get('google') === '2fa' ? searchParams.get('challenge') || '' : ''));
  const [code, setCode] = useState('');
  const [error, setError] = useState(() => searchParams.get('googleError') || '');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (searchParams.has('google') || searchParams.has('googleError')) {
      navigate('/auth', { replace: true });
    }
  }, [navigate, searchParams]);

  if (!authLoading && me) {
    return <Navigate to={destinationFor(me)} replace />;
  }

  function switchMode(next: 'signin' | 'signup') {
    setMode(next);
    setError('');
  }

  function startGoogle(targetMode: 'signin' | 'signup') {
    setError('');
    if (targetMode === 'signup') {
      if (!acceptLegal) {
        setError('Accept the Terms of Service and Privacy Policy to create an account.');
        return;
      }
      if (role === 'lender' && institutionName.trim().length < 2) {
        setError('Enter your institution name to continue with Google.');
        return;
      }
    }
    const params = new URLSearchParams({ mode: targetMode, role });
    if (targetMode === 'signup') {
      params.set('legal', '1');
      if (role === 'lender') {
        params.set('institutionName', institutionName.trim());
        params.set('institutionType', institutionType);
      }
    }
    window.location.assign(`/api/auth/google/start?${params.toString()}`);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError('');
    if (mode === 'signup' && !acceptLegal) {
      setError('Accept the Terms of Service and Privacy Policy to create an account.');
      return;
    }
    setSubmitting(true);
    try {
      if (mode === 'signin') {
        const result = await login(email, password);
        if ('twoFactorRequired' in result) {
          setTwoFactorChallenge(result.challengeToken);
          setCode('');
          return;
        }
        toast(`Welcome back, ${result.user.name.split(' ')[0]}.`, 'success');
        navigate(destinationFor(result), { replace: true });
      } else {
        const data = await register({
          name,
          email,
          password,
          role,
          phone: phone.trim() || undefined,
          acceptLegal,
          ...(role === 'lender' ? { institutionName, institutionType } : {}),
        });
        toast(role === 'lender' ? 'Lender workspace created.' : 'Account created. Let’s set up your income profile.', 'success');
        navigate(destinationFor(data), { replace: true });
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleTwoFactor(event: FormEvent) {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const data = await completeTwoFactor(twoFactorChallenge, code.trim());
      toast(`Welcome back, ${data.user.name.split(' ')[0]}.`, 'success');
      navigate(destinationFor(data), { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  if (twoFactorChallenge) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-paper px-5 py-10 text-ink">
        <main className="w-full max-w-[430px]">
          <div className="mb-8 flex items-center justify-between">
            <Logo theme="light" />
            <Link to="/" className="flex items-center gap-1.5 text-[12px] font-bold text-ink/50 transition hover:text-ink"><ArrowLeft size={14} /> Home</Link>
          </div>
          <div className="card p-6 sm:p-8">
            <p className="eyebrow text-ink/40">Two-factor sign-in</p>
            <h1 className="mt-2.5 text-[30px] font-extrabold leading-[1.05] tracking-[-0.04em]">Enter your security code.</h1>
            <p className="mt-3 text-[13px] font-medium leading-relaxed text-ink/50">Open your authenticator app and enter the 6-digit code. You can also use one of your recovery codes.</p>
            <form onSubmit={(event) => void handleTwoFactor(event)} className="mt-6 space-y-4" noValidate>
              <div>
                <label htmlFor="auth-2fa-code" className="label">6-digit code or recovery code</label>
                <input id="auth-2fa-code" className="input font-mono tracking-[0.15em]" value={code} onChange={(event) => setCode(event.target.value)} placeholder="123456" autoComplete="one-time-code" inputMode="text" required autoFocus />
              </div>
              {error && (
                <div className="flex items-start gap-2.5 rounded-[6px] border border-[#E7B4AA] bg-[#FFF0EC] px-4 py-3 text-[12.5px] font-bold text-[#8F2A1A]" role="alert">
                  <CircleAlert size={17} className="mt-0.5 shrink-0" /><span>{error}</span>
                </div>
              )}
              <button type="submit" disabled={submitting} className="btn btn-primary btn-lg w-full">
                {submitting ? 'Checking code…' : 'Verify and sign in'} {!submitting && <ArrowRight size={17} />}
              </button>
            </form>
            <button type="button" onClick={() => { setTwoFactorChallenge(''); setCode(''); setError(''); }} className="mt-4 w-full text-center text-[12px] font-bold text-ink/45 hover:text-ink">
              Use a different account
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="auth-screen min-h-screen bg-ink text-cream lg:grid lg:grid-cols-[1.02fr_0.98fr]">
      {/* Brand panel */}
      <aside className="grain relative hidden overflow-hidden bg-ink lg:flex lg:min-h-screen lg:flex-col lg:justify-between lg:p-10 xl:p-14">
        <AuthBackdrop />

        <div className="relative">
          <Logo />
        </div>

        <div className="relative my-10 max-w-[560px]">
          <span className="inline-flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.05] px-3.5 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-cream/80">
            <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-lime" /> Borrowers hold the pen
          </span>
          <h1 className="display mt-7 text-[clamp(2.7rem,4.2vw,4rem)] text-cream">
            Let lenders do
            <br />
            the asking.
            <br />
            <em className="text-lime">You choose.</em>
          </h1>
          <p className="mt-6 max-w-[470px] text-[15px] font-medium leading-[1.75] text-cream/70">
            Sign in to publish a request, compare real proposals, or claim the first look on a fresh file.
          </p>

          <div className="mt-9 space-y-3">
            {[
              'One proof file instead of five applications',
              'Competing proposals with the real math shown',
              'The first accepted offer closes the request',
            ].map((item) => (
              <div key={item} className="flex items-center gap-3 text-[13.5px] font-bold text-cream/90">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-lime text-ink"><Check size={12} strokeWidth={3} /></span>
                {item}
              </div>
            ))}
          </div>

          <div className="mt-10 max-w-[440px] rounded-[10px] border border-white/10 bg-white/[0.045] p-3 backdrop-blur-xl">
            <div className="rounded-[6px] bg-cream p-4 text-ink">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-2 rounded-full bg-lime px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.1em]"><Banknote size={12} /> Best of 3 offers</span>
                <span className="font-mono text-[10px] text-ink/35">VCH-••••••</span>
              </div>
              <div className="mt-3.5 flex items-end justify-between gap-3">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-[0.1em] text-ink/40">Credit union offer · ZMW</p>
                  <p className="mt-1 text-[31px] font-extrabold leading-none tracking-[-0.05em]">9.89% <span className="text-[14px] font-bold text-ink/45">APR</span></p>
                </div>
                <div className="text-right">
                  <p className="text-[19px] font-extrabold leading-none tracking-[-0.035em]">K574<span className="text-[12px] font-bold text-ink/45">/mo</span></p>
                  <p className="mt-1.5 text-[10.5px] font-bold text-ink/40">K18,000 · 36 months</p>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="relative flex items-center justify-between gap-4 text-[10.5px] font-bold uppercase tracking-[0.12em] text-cream/45">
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
                ? 'Pick up where you left off. Sign in with Google, or use your email and password.'
                : role === 'lender'
                  ? 'Create your lender profile and start seeing live requests in the deal market.'
                  : 'Create a borrower account. The next step takes about two minutes.'}
            </p>
          </div>

          <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4" noValidate>
            <div>
              <span className="label">{mode === 'signin' ? 'I am signing in as' : 'I am joining as'}</span>
              <div className="grid grid-cols-2 gap-2">
                {(['borrower', 'lender'] as Role[]).map((option) => {
                  const active = role === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={() => { setRole(option); setError(''); }}
                      aria-pressed={active}
                      className={`flex items-center gap-2.5 rounded-[6px] border px-4 py-3 text-left transition ${
                        active ? 'border-ink bg-ink text-cream shadow-soft' : 'border-ink/12 bg-white text-ink hover:border-ink/30'
                      }`}
                    >
                      <span className={`flex h-8 w-8 items-center justify-center rounded-[6px] ${active ? 'bg-lime text-ink' : 'bg-ink/[0.06] text-ink/60'}`}>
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

            <button type="button" onClick={() => startGoogle(mode)} disabled={submitting} className="btn btn-white btn-lg w-full">
              <GoogleIcon />
              {mode === 'signin' ? 'Google Sign In' : 'Google Sign Up'}
            </button>
            <div className="flex items-center gap-3 text-[10px] font-extrabold uppercase tracking-[0.12em] text-ink/30">
              <span className="h-px flex-1 bg-ink/10" /> or use email <span className="h-px flex-1 bg-ink/10" />
            </div>

            {mode === 'signup' && (
              <div>
                <label htmlFor="auth-name" className="label">Full name</label>
                <input
                  id="auth-name"
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Your full name"
                  autoComplete="name"
                  required
                />
              </div>
            )}

            {mode === 'signup' && (
              <div>
                <label htmlFor="auth-phone" className="label">Phone number <span className="normal-case tracking-normal text-ink/30">(optional, for SMS deal alerts)</span></label>
                <input
                  id="auth-phone"
                  type="tel"
                  className="input"
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                  placeholder="+260971234567"
                  autoComplete="tel"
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
                placeholder="you@email.com"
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
                  className="absolute right-3 top-1/2 -translate-y-1/2 rounded-[6px] px-2.5 py-1 text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40 transition hover:bg-ink/[0.05] hover:text-ink"
                >
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {mode === 'signin' && (
                <div className="mt-2 text-right">
                  <Link to="/forgot-password" className="text-[11.5px] font-bold text-ink/50 underline decoration-ink/20 underline-offset-4 transition hover:text-ink">Forgot your password?</Link>
                </div>
              )}
            </div>

            {mode === 'signup' && role === 'lender' && (
              <div className="grid gap-4 rounded-[10px] border border-ink/10 bg-cream p-4 sm:grid-cols-2">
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
                    placeholder="Your institution name"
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

            {mode === 'signup' && (
              <label className="flex cursor-pointer items-start gap-3 rounded-[6px] border border-ink/10 bg-white p-4 transition hover:border-ink/25">
                <input type="checkbox" checked={acceptLegal} onChange={(event) => { setAcceptLegal(event.target.checked); setError(''); }} className="mt-0.5 h-4 w-4 shrink-0 accent-[#08120E]" required />
                <span className="text-[11.5px] font-medium leading-relaxed text-ink/55">
                  I accept the <Link to="/legal/terms" target="_blank" className="font-extrabold text-ink underline decoration-ink/20 underline-offset-2">Terms of Service</Link> and <Link to="/legal/privacy" target="_blank" className="font-extrabold text-ink underline decoration-ink/20 underline-offset-2">Privacy Policy</Link>, and I confirm I am 18 or older.
                </span>
              </label>
            )}

            {error && (
              <div className="flex items-start gap-2.5 rounded-[6px] border border-[#E7B4AA] bg-[#FFF0EC] px-4 py-3 text-[12.5px] font-bold text-[#8F2A1A]" role="alert">
                <CircleAlert size={17} className="mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" disabled={submitting} className="btn btn-primary btn-lg w-full">
              {submitting ? 'Just a moment…' : mode === 'signin' ? 'Sign in' : role === 'lender' ? 'Create lender workspace' : 'Create borrower account'}
              {!submitting && <ArrowRight size={17} />}
            </button>

            {mode === 'signup' && (
              <p className="flex items-center justify-center gap-1.5 text-center text-[11.5px] font-semibold text-ink/40">
                <LockKeyhole size={13} /> Your password is hashed and your session is secure.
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
            <span className="hidden items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-ink/30 lg:flex"><LockKeyhole size={13} /> Secure sign in</span>
          </div>
        </div>
      </main>
    </div>
  );
}
