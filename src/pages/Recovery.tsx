import { useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CircleAlert, CircleCheck, ShieldCheck } from 'lucide-react';
import { Logo } from '../components/Logo';
import { api, errorMessage, postJson } from '../lib/api';

function Frame({ eyebrow, title, children }: { eyebrow: string; title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-paper px-5 py-10 text-ink">
      <main className="w-full max-w-[470px]">
        <div className="mb-8 flex items-center justify-between">
          <Logo theme="light" />
          <Link to="/" className="flex items-center gap-1.5 text-[12px] font-bold text-ink/50 transition hover:text-ink"><ArrowLeft size={14} /> Home</Link>
        </div>
        <div className="card p-6 sm:p-8">
          <p className="eyebrow text-ink/40">{eyebrow}</p>
          <h1 className="mt-2.5 text-[30px] font-extrabold leading-[1.05] tracking-[-0.04em]">{title}</h1>
          {children}
        </div>
      </main>
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await postJson<{ message: string }>('/api/auth/forgot-password', { email });
      setMessage(result.message);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <Frame eyebrow="Account recovery" title="Reset your password.">
      <p className="mt-3 text-[13px] font-medium leading-relaxed text-ink/50">Enter the email on your Vouch account. If it exists, we will send a link that works for 30 minutes.</p>
      <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4" noValidate>
        <div>
          <label htmlFor="forgot-email" className="label">Email address</label>
          <input id="forgot-email" type="email" className="input" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" placeholder="you@email.com" required />
        </div>
        {message && <div className="flex items-start gap-2.5 rounded-[6px] border border-mint-border bg-mint-bg px-4 py-3 text-[12.5px] font-bold text-mint-fg" role="status"><CircleCheck size={17} className="mt-0.5 shrink-0" /><span>{message}</span></div>}
        {error && <div className="flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert"><CircleAlert size={17} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
        <button type="submit" disabled={busy} className="btn btn-primary btn-lg w-full">{busy ? 'Sending…' : 'Send reset link'} {!busy && <ArrowRight size={17} />}</button>
      </form>
      <p className="mt-5 text-center text-[12.5px] font-semibold text-ink/50"><Link to="/auth" className="font-extrabold text-ink underline decoration-ink/20 underline-offset-4">Back to sign in</Link></p>
    </Frame>
  );
}

export function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(''); setMessage('');
    if (password.length < 8) { setError('Use at least 8 characters for your new password.'); return; }
    if (password !== confirm) { setError('The two passwords do not match.'); return; }
    setBusy(true);
    try {
      const result = await postJson<{ message: string }>('/api/auth/reset-password', { token, newPassword: password });
      setMessage(result.message);
    } catch (err) { setError(errorMessage(err)); } finally { setBusy(false); }
  }
  return (
    <Frame eyebrow="Account recovery" title="Choose a new password.">
      {!token ? (
        <div className="mt-5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert">This reset link is missing its token. Request a new one.</div>
      ) : message ? (
        <div className="mt-6 space-y-4">
          <div className="flex items-start gap-2.5 rounded-[6px] border border-mint-border bg-mint-bg px-4 py-3 text-[12.5px] font-bold text-mint-fg" role="status"><CircleCheck size={17} className="mt-0.5 shrink-0" /><span>{message}</span></div>
          <Link to="/auth" className="btn btn-primary btn-lg w-full">Sign in <ArrowRight size={17} /></Link>
        </div>
      ) : (
        <>
          <p className="mt-3 text-[13px] font-medium leading-relaxed text-ink/50">All existing sessions will be signed out. Use at least 8 characters.</p>
          <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="reset-password" className="label">New password</label>
              <input id="reset-password" type="password" className="input" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required />
            </div>
            <div>
              <label htmlFor="reset-confirm" className="label">Confirm new password</label>
              <input id="reset-confirm" type="password" className="input" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="new-password" required />
            </div>
            {error && <div className="flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert"><CircleAlert size={17} className="mt-0.5 shrink-0" /><span>{error}</span></div>}
            <button type="submit" disabled={busy} className="btn btn-primary btn-lg w-full">{busy ? 'Saving…' : 'Save new password'} {!busy && <ArrowRight size={17} />}</button>
          </form>
        </>
      )}
      <p className="mt-5 text-center text-[12.5px] font-semibold text-ink/50"><Link to="/forgot-password" className="font-extrabold text-ink underline decoration-ink/20 underline-offset-4">Request another link</Link></p>
    </Frame>
  );
}

export function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [state, setState] = useState<'working' | 'done' | 'error'>(token ? 'working' : 'error');
  const [message, setMessage] = useState(token ? '' : 'This verification link is missing its token.');
  useEffect(() => {
    if (!token) return;
    let active = true;
    (async () => {
      try {
        const result = await postJson<{ email: string }>('/api/auth/verify-email', { token });
        if (active) { setState('done'); setMessage(`${result.email} is verified. You can now sign in.`); }
      } catch (err) {
        if (active) { setState('error'); setMessage(errorMessage(err)); }
      }
    })();
    return () => { active = false; };
  }, [token]);
  return (
    <Frame eyebrow="Email verification" title="Verify your email.">
      <div className={`mt-6 flex items-start gap-2.5 rounded-[6px] border px-4 py-3.5 text-[12.5px] font-bold ${state === 'error' ? 'border-danger-border bg-danger-bg text-danger-fg' : state === 'done' ? 'border-mint-border bg-mint-bg text-mint-fg' : 'border-ink/10 bg-white text-ink/60'}`} role="status">
        {state === 'error' ? <CircleAlert size={17} className="mt-0.5 shrink-0" /> : state === 'done' ? <CircleCheck size={17} className="mt-0.5 shrink-0" /> : <ShieldCheck size={17} className="mt-0.5 shrink-0" />}
        <span>{state === 'working' ? 'Checking your verification link…' : message}</span>
      </div>
      <Link to="/auth" className="btn btn-primary btn-lg mt-5 w-full">Go to sign in <ArrowRight size={17} /></Link>
      <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] font-semibold text-ink/40"><ShieldCheck size={13} /> Verification keeps deal alerts and recovery secure.</p>
    </Frame>
  );
}

export async function resendVerification(): Promise<{ ok: boolean; alreadyVerified?: boolean; devVerificationToken?: string; verificationUrl?: string }> {
  return api('/api/auth/resend-verification', { method: 'POST' });
}
