import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ShieldCheck, ShieldAlert, Smartphone, KeyRound, Laptop, LogOut, Trash2, Plus, CircleCheck, CircleAlert, Loader2, Copy, Landmark, FileCheck2, MailCheck, RefreshCw,
  Check, ChevronRight, Clock, Download, Eye, EyeOff, Globe, Info, Lock, Mail,
} from 'lucide-react';
import { QrCode } from '../components/QrCode';
import { api, errorMessage } from '../lib/api';
import { dateTime, timeAgo } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';
import type { PayoutMethod, PayoutOption, SecurityData } from '../lib/types';

const CONSENT_LABELS: Record<string, string> = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  lender_disclosures: 'Lender Disclosures',
  document_sharing: 'Document Sharing Consent',
  complaints: 'Complaint Handling',
};

export default function Security() {
  const { toast } = useToast();
  const { refresh } = useAuth();
  const [data, setData] = useState<SecurityData | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState('');
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [disablePassword, setDisablePassword] = useState('');
  const [disableCode, setDisableCode] = useState('');
  const [consentType, setConsentType] = useState('lender_disclosures');
  const [payouts, setPayouts] = useState<PayoutMethod[]>([]);
  const [payoutOptions, setPayoutOptions] = useState<PayoutOption[]>([]);
  const [payoutType, setPayoutType] = useState<'mobile_money' | 'bank'>('mobile_money');
  const [payoutProvider, setPayoutProvider] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [deletions, setDeletions] = useState<{ id: number; ref: string; status: string; reason: string; createdAt: string }[]>([]);
  const [deleteReason, setDeleteReason] = useState('');
  const [devVerifyUrl, setDevVerifyUrl] = useState('');
  const [showSetupSecret, setShowSetupSecret] = useState(false);

  const load = useCallback(async () => {
    try {
      const [sec, pay, del] = await Promise.all([
        api<SecurityData>('/api/account/security'),
        api<{ methods: PayoutMethod[]; options: PayoutOption[] }>('/api/payout-methods?currency=ZMW').catch(() => ({ methods: [], options: [] })),
        api<{ requests: { id: number; ref: string; status: string; reason: string; createdAt: string }[] }>('/api/privacy/deletion-request').catch(() => ({ requests: [] })),
      ]);
      setData(sec);
      setName(sec.user.name);
      setPhone(sec.user.phone || '');
      setPayouts(pay.methods);
      setPayoutOptions(pay.options);
      setPayoutProvider((current) => {
        const preferredType = payoutType;
        const list = pay.options.filter((o) => o.type === preferredType);
        return list.some((o) => o.provider === current) ? current : (list[0]?.provider || pay.options[0]?.provider || '');
      });
      setDeletions(del.requests);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
    // Load once on mount; provider options are refreshed by explicit actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    try { await action(); } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(''); }
  }

  function copyText(value: string, message: string) {
    void navigator.clipboard.writeText(value)
      .then(() => toast(message, 'success'))
      .catch(() => toast('Could not copy. Select the text and copy it manually.', 'error'));
  }

  function downloadRecoveryCodes() {
    const blob = new Blob([`Vouch recovery codes\nKeep this file private. Each code works once.\n\n${recoveryCodes.join('\n')}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'vouch-recovery-codes.txt';
    link.click();
    URL.revokeObjectURL(url);
  }

  function saveContact(event: FormEvent) {
    event.preventDefault();
    void run('contact', async () => {
      await api('/api/account/contact', { method: 'PATCH', body: JSON.stringify({ name, phone }) });
      toast('Contact details saved.', 'success');
      await refresh();
      await load();
    });
  }

  async function resendVerification() {
    await run('verify', async () => {
      const res = await api<{ ok: boolean; alreadyVerified?: boolean; verificationUrl?: string; devVerificationToken?: string }>('/api/auth/resend-verification', { method: 'POST' });
      if (res.alreadyVerified) { toast('Your email is already verified.', 'success'); await load(); return; }
      if (res.verificationUrl) setDevVerifyUrl(res.verificationUrl);
      toast('Verification email sent. Check your inbox.', 'success');
    });
  }

  function start2fa() {
    void run('setup', async () => {
      const res = await api<{ secret: string; otpauthUrl: string }>('/api/account/2fa/setup', { method: 'POST' });
      setSetup(res);
      setTotpCode('');
      setRecoveryCodes([]);
      setShowSetupSecret(false);
    });
  }

  function enable2fa(event: FormEvent) {
    event.preventDefault();
    void run('enable', async () => {
      const res = await api<{ recoveryCodes: string[] }>('/api/account/2fa/enable', { method: 'POST', body: JSON.stringify({ code: totpCode.trim() }) });
      setRecoveryCodes(res.recoveryCodes);
      setSetup(null);
      setTotpCode('');
      setShowSetupSecret(false);
      toast('Two-factor sign-in is on.', 'success');
      await refresh();
      await load();
    });
  }

  function disable2fa(event: FormEvent) {
    event.preventDefault();
    void run('disable', async () => {
      await api('/api/account/2fa/disable', { method: 'POST', body: JSON.stringify({ password: disablePassword, code: disableCode.trim() }) });
      setDisablePassword(''); setDisableCode(''); setRecoveryCodes([]);
      toast('Two-factor sign-in is off.', 'success');
      await refresh();
      await load();
    });
  }

  function addPayout(event: FormEvent) {
    event.preventDefault();
    void run('payout', async () => {
      await api('/api/payout-methods', { method: 'POST', body: JSON.stringify({ type: payoutType, provider: payoutProvider, accountName, accountNumber, currencyCode: 'ZMW' }) });
      setAccountName(''); setAccountNumber('');
      toast('Payout method saved. The account number is encrypted.', 'success');
      await load();
    });
  }

  function requestDeletion(event: FormEvent) {
    event.preventDefault();
    void run('deletion', async () => {
      await api('/api/privacy/deletion-request', { method: 'POST', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeleteReason('');
      toast('Data deletion request received.', 'success');
      await load();
    });
  }

  if (loading) {
    return <div className="grid gap-5"><div className="h-36 animate-pulse rounded-[10px] bg-ink/[0.05]" /><div className="h-64 animate-pulse rounded-[10px] bg-ink/[0.05]" /></div>;
  }
  if (error || !data) {
    return <div className="card flex items-center justify-between gap-3 p-5 text-[12.5px] font-bold text-danger-fg"><span>{error || 'Security settings could not load.'}</span><button type="button" onClick={() => void load()} className="btn btn-white btn-sm"><RefreshCw size={13} /> Retry</button></div>;
  }

  const enabledOptions = payoutOptions.filter((option) => option.type === payoutType);
  const otherSessions = data.sessions.filter((session) => !session.current);
  const contactDirty = name.trim() !== data.user.name || phone.trim() !== (data.user.phone || '').trim();

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow text-ink/40">Account</p>
          <h1 className="mt-2 text-[32px] font-extrabold leading-[1.03] tracking-[-0.045em] sm:text-[38px]">Security and privacy.</h1>
          <p className="mt-2 max-w-[580px] text-[13px] font-medium leading-relaxed text-ink/50">Protect your account, control active sessions, manage payout details, and review your consent records.</p>
        </div>
        <button type="button" onClick={() => void load()} className="btn btn-white btn-sm"><RefreshCw size={13} /> Refresh</button>
      </div>

      {(!data.user.emailVerified || devVerifyUrl) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-warn-border bg-warn-bg px-4 py-3.5 text-[12.5px] font-bold text-warn-fg">
          <span className="flex items-start gap-2"><MailCheck size={17} className="mt-0.5 shrink-0" /> {data.user.emailVerified ? 'Email verified. Development verification link:' : 'Verify your email to secure deal alerts and recovery.'}</span>
          {!data.user.emailVerified && (
            <button type="button" onClick={() => void resendVerification()} disabled={busy === 'verify'} className="btn btn-white btn-sm">{busy === 'verify' ? 'Sending…' : 'Resend verification email'}</button>
          )}
          {devVerifyUrl && <a href={devVerifyUrl} className="btn btn-white btn-sm" target="_blank" rel="noreferrer">Open dev link</a>}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card flex flex-col p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><ShieldCheck size={13} /> Profile and contact</p>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[19px] font-extrabold tracking-[-0.03em]">Account details</h2>
            <span className="inline-flex items-center gap-1 rounded-[5px] bg-ink/[0.05] px-2 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-ink/45"><Lock size={11} /> Private to you</span>
          </div>
          <p className="mt-2 text-[12.5px] font-medium leading-relaxed text-ink/50">This is how Vouch reaches you. Lenders never see these details.</p>
          <form onSubmit={saveContact} className="mt-5 flex flex-1 flex-col space-y-4" noValidate>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label htmlFor="sec-email" className="label mb-0">Email address</label>
                <span className={`inline-flex items-center gap-1 rounded-[5px] px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.08em] ${data.user.emailVerified ? 'bg-mint-bg text-mint-fg' : 'bg-warn-bg text-warn-fg'}`}>
                  {data.user.emailVerified ? <CircleCheck size={11} /> : <CircleAlert size={11} />} {data.user.emailVerified ? 'Verified' : 'Not verified'}
                </span>
              </div>
              <div className="relative">
                <Mail size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink/30" />
                <input id="sec-email" className="input cursor-not-allowed bg-ink/[0.03] pl-10 text-ink/60" value={data.user.email} disabled aria-describedby="sec-email-hint" />
              </div>
              <p id="sec-email-hint" className="mt-1.5 flex items-start gap-1.5 text-[11px] font-medium leading-relaxed text-ink/40"><Lock size={12} className="mt-0.5 shrink-0" /> Used to sign in and receive alerts. Contact support to change it.</p>
            </div>
            <div>
              <label htmlFor="sec-name" className="label">Full name</label>
              <input id="sec-name" className="input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" placeholder="Your full name" required />
            </div>
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label htmlFor="sec-phone" className="label mb-0">Phone number <span className="normal-case tracking-normal text-ink/30">(optional)</span></label>
                {phone.trim() ? <span className="inline-flex items-center gap-1 text-[10px] font-bold text-mint-fg"><CircleCheck size={11} /> Ready for SMS</span> : <span className="text-[10px] font-bold text-ink/35">SMS alerts off</span>}
              </div>
              <input id="sec-phone" type="tel" className="input" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+260971234567" autoComplete="tel" aria-describedby="sec-phone-hint" />
              <p id="sec-phone-hint" className="mt-1.5 text-[11px] font-medium leading-relaxed text-ink/40">Only for time-sensitive deal alerts. Use the international format, for example +260971234567.</p>
            </div>
            <div className="mt-auto flex flex-wrap items-center justify-between gap-3 pt-2">
              <button type="submit" disabled={busy === 'contact' || !contactDirty || !name.trim()} className="btn btn-primary btn-sm">
                {busy === 'contact' ? <><Loader2 size={13} className="animate-spin" /> Saving…</> : 'Save changes'}
              </button>
              <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${contactDirty ? 'text-warn-fg' : 'text-ink/35'}`} aria-live="polite">
                {contactDirty ? <><Info size={12} /> Unsaved changes</> : <><Check size={12} /> Up to date</>}
              </span>
            </div>
          </form>
        </section>

        <section className="card flex flex-col p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><KeyRound size={13} /> Two-factor sign-in</p>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[19px] font-extrabold tracking-[-0.03em]">Authenticator app</h2>
            <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.08em] ${data.twoFactor.enabled ? 'bg-mint-bg text-mint-fg' : 'bg-ink/[0.06] text-ink/50'}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${data.twoFactor.enabled ? 'bg-online' : 'bg-ink/30'}`} /> {data.twoFactor.enabled ? 'On' : 'Off'}
            </span>
          </div>
          {data.twoFactor.enabled ? (
            <>
              <div className="mt-4 rounded-[10px] border border-mint-border bg-mint-bg p-4">
                <div className="flex items-start gap-3">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] bg-white/70 text-mint-fg"><ShieldCheck size={16} /></span>
                  <div>
                    <p className="text-[13px] font-extrabold text-mint-fg">Your account has a second lock.</p>
                    <p className="mt-0.5 text-[12px] font-medium leading-relaxed text-ink/60">Sign-in asks for a 6-digit code from your authenticator app after your password.</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-mint-border/70 pt-3 text-[11px] font-bold text-ink/55">
                  <span className="inline-flex items-center gap-1.5 rounded-[5px] bg-white/65 px-2 py-1"><KeyRound size={12} /> {data.twoFactor.recoveryCodesRemaining} of 10 recovery codes left</span>
                  {data.twoFactor.recoveryCodesRemaining <= 3 && <span className="inline-flex items-center gap-1 text-warn-fg"><ShieldAlert size={12} /> Running low</span>}
                </div>
              </div>
              {recoveryCodes.length > 0 && (
                <div className="mt-3 rounded-[10px] border border-warn-border bg-warn-bg p-4">
                  <div className="flex items-start gap-2.5">
                    <ShieldAlert size={16} className="mt-0.5 shrink-0 text-warn-fg" />
                    <div>
                      <p className="text-[12.5px] font-extrabold text-warn-fg">Save these recovery codes now.</p>
                      <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed text-ink/55">They are shown once. Each code signs you in one time if you lose your device.</p>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-2 gap-1.5 font-mono text-[12px] font-bold text-ink">
                    {recoveryCodes.map((code) => <span key={code} className="rounded-[5px] bg-white/75 px-2 py-1.5 text-center">{code}</span>)}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button type="button" onClick={() => copyText(recoveryCodes.join('\n'), 'Recovery codes copied.')} className="btn btn-white btn-sm"><Copy size={13} /> Copy codes</button>
                    <button type="button" onClick={downloadRecoveryCodes} className="btn btn-white btn-sm"><Download size={13} /> Download .txt</button>
                  </div>
                </div>
              )}
              <details className="group mt-4 border-t border-ink/[0.07] pt-1">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-[12px] font-extrabold text-ink/50 transition hover:text-ink [&::-webkit-details-marker]:hidden">
                  <span className="inline-flex items-center gap-2"><ShieldAlert size={14} /> Turn off two-factor protection</span>
                  <ChevronRight size={15} className="transition group-open:rotate-90" />
                </summary>
                <form onSubmit={disable2fa} className="space-y-3 rounded-[8px] border border-ink/[0.08] bg-white/60 p-4">
                  <p className="text-[11.5px] font-medium leading-relaxed text-ink/50">Confirm with your password and a current 6-digit or recovery code. We will email you after protection is removed.</p>
                  <div><label htmlFor="disable-pass" className="label">Password</label><input id="disable-pass" type="password" className="input py-2.5 text-[13px]" value={disablePassword} onChange={(event) => setDisablePassword(event.target.value)} autoComplete="current-password" required /></div>
                  <div><label htmlFor="disable-code" className="label">Current code or recovery code</label><input id="disable-code" className="input py-2.5 text-[13px]" value={disableCode} onChange={(event) => setDisableCode(event.target.value)} placeholder="123456" autoComplete="one-time-code" required /></div>
                  <button type="submit" disabled={busy === 'disable'} className="btn btn-outline btn-sm">{busy === 'disable' ? 'Checking…' : 'Turn off two-factor'}</button>
                </form>
              </details>
            </>
          ) : setup ? (
            <form onSubmit={enable2fa} className="mt-4 flex flex-1 flex-col">
              <p className="text-[12.5px] font-medium leading-relaxed text-ink/55">Use any authenticator app. Scan the code or enter the setup key. It takes about a minute and works offline.</p>
              <ol className="mt-4 space-y-4">
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-extrabold text-lime">1</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-extrabold">Add Vouch to your app</p>
                    <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed text-ink/45">Open Google Authenticator, Authy, 1Password, or a similar app and choose “Set up account”, then scan this code.</p>
                    <div className="mt-2 rounded-[8px] border border-ink/10 bg-white p-3">
                      <div className="flex flex-col items-center">
                        <QrCode value={setup.otpauthUrl} size={172} label="QR code to add Vouch to your authenticator app" />
                        <p className="mt-2 text-center text-[10.5px] font-semibold text-ink/45">Scan with your authenticator app</p>
                      </div>
                      <div className="my-3 flex items-center gap-2 text-[9px] font-extrabold uppercase tracking-[0.09em] text-ink/30">
                        <span className="h-px flex-1 bg-ink/10" /> or enter setup key <span className="h-px flex-1 bg-ink/10" />
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/40">Setup key</p>
                        <button type="button" onClick={() => setShowSetupSecret((value) => !value)} className="inline-flex items-center gap-1 rounded-[5px] px-1.5 py-1 text-[10px] font-extrabold text-ink/45 transition hover:bg-ink/[0.05] hover:text-ink">{showSetupSecret ? <EyeOff size={12} /> : <Eye size={12} />} {showSetupSecret ? 'Hide' : 'Reveal'}</button>
                      </div>
                      {showSetupSecret ? (
                        <p className="mt-1 break-all font-mono text-[12.5px] font-bold leading-relaxed">{(setup.secret.match(/.{1,4}/g) || [setup.secret]).join(' ')}</p>
                      ) : (
                        <p className="mt-1 font-mono text-[12.5px] font-bold tracking-[0.12em] text-ink/35">•••• •••• •••• ••••</p>
                      )}
                      <div className="mt-2 flex flex-wrap gap-2">
                        <button type="button" onClick={() => copyText(setup.secret, 'Setup key copied.')} className="btn btn-white btn-sm"><Copy size={12} /> Copy key</button>
                        <a href={setup.otpauthUrl} className="btn btn-white btn-sm">Open in app</a>
                      </div>
                    </div>
                  </div>
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-extrabold text-lime">2</span>
                  <div className="min-w-0 flex-1">
                    <label htmlFor="enable-code" className="block text-[12.5px] font-extrabold">Enter the 6-digit code</label>
                    <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed text-ink/45">Type the code your app shows for Vouch.</p>
                    <input id="enable-code" className="input mt-2 text-center font-mono text-[20px] font-extrabold tracking-[0.3em]" value={totpCode} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" inputMode="numeric" autoComplete="one-time-code" maxLength={6} aria-label="6-digit code" required />
                  </div>
                </li>
              </ol>
              <div className="mt-5 flex flex-wrap items-center gap-2">
                <button type="submit" disabled={busy === 'enable' || totpCode.length !== 6} className="btn btn-primary btn-sm">{busy === 'enable' ? 'Checking…' : 'Verify and turn on'}</button>
                <button type="button" onClick={() => { setSetup(null); setShowSetupSecret(false); }} className="btn btn-ghost btn-sm">Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <p className="mt-2 text-[12.5px] font-medium leading-relaxed text-ink/55">Add a second step at sign-in. If someone steals your password, they still cannot enter your account.</p>
              <ul className="mt-4 space-y-2.5">
                {['Blocks sign-ins with a stolen password', 'Works offline in any authenticator app', 'Includes 10 one-time recovery codes'].map((item) => (
                  <li key={item} className="flex items-start gap-2.5 text-[12px] font-semibold text-ink/65">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-lime text-ink"><Check size={10} strokeWidth={3} /></span>
                    {item}
                  </li>
                ))}
              </ul>
              <div className="mt-5 flex flex-wrap items-center gap-3">
                <button type="button" onClick={start2fa} disabled={busy === 'setup'} className="btn btn-primary btn-sm"><Smartphone size={14} /> {busy === 'setup' ? 'Preparing…' : 'Set up two-factor'}</button>
                <span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold text-ink/35"><Lock size={12} /> Takes about a minute</span>
              </div>
            </>
          )}
        </section>
      </div>

      <section className="card p-5 sm:p-6">
        <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Laptop size={13} /> Devices and sessions</p>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-extrabold tracking-[-0.03em]">Signed-in devices</h2>
            <p className="mt-1 text-[12px] font-medium leading-relaxed text-ink/50">Review where your account is open. Sign out anything you do not recognize.</p>
          </div>
          <button type="button" onClick={() => void run('revokeOthers', async () => { const res = await api<{ revoked: number }>('/api/account/sessions/revoke-others', { method: 'POST' }); toast(res.revoked === 1 ? '1 other session signed out.' : `${res.revoked} other sessions signed out.`, 'success'); await load(); })} disabled={busy === 'revokeOthers' || otherSessions.length === 0} className="btn btn-outline btn-sm" title={otherSessions.length === 0 ? 'No other devices are signed in.' : undefined}>
            {busy === 'revokeOthers' ? <Loader2 size={13} className="animate-spin" /> : <LogOut size={13} />} {otherSessions.length > 0 ? `Sign out other devices (${otherSessions.length})` : 'No other devices'}
          </button>
        </div>
        <div className="mt-5 grid gap-6 lg:grid-cols-[1.12fr_0.88fr]">
          <div>
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <p className="text-[10.5px] font-extrabold uppercase tracking-[0.11em] text-ink/40">Active sessions</p>
              <span className="rounded-[5px] bg-ink/[0.05] px-2 py-0.5 text-[10px] font-extrabold text-ink/50">{data.sessions.length} {data.sessions.length === 1 ? 'device' : 'devices'}</span>
            </div>
            <ul className="space-y-2.5">
              {data.sessions.map((session) => (
                <li key={session.id} className={`flex flex-wrap items-start justify-between gap-3 rounded-[8px] border px-3.5 py-3 sm:px-4 ${session.current ? 'border-ink/15 bg-white' : 'border-ink/[0.07] bg-white/45'}`}>
                  <div className="flex min-w-0 items-start gap-3">
                    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] ${session.current ? 'bg-ink text-lime' : 'bg-ink/[0.05] text-ink/45'}`}>
                      {/iphone|ipad|android|mobile|phone/i.test(session.device) ? <Smartphone size={16} /> : <Laptop size={16} />}
                    </span>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-[12.5px] font-extrabold">
                        <span className="truncate">{session.device}</span>
                        {session.current && <span className="rounded-[5px] bg-lime px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.08em] text-ink">This device</span>}
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] font-semibold text-ink/45">
                        <span className="inline-flex items-center gap-1"><Clock size={11} /> Active {timeAgo(session.lastSeenAt)}</span>
                        <span className="inline-flex items-center gap-1"><Globe size={11} /> IP {session.ip || 'unknown'}</span>
                        <span>Expires {dateTime(session.expiresAt)}</span>
                      </div>
                    </div>
                  </div>
                  <button type="button" onClick={() => void run(`revoke:${session.id}`, async () => { await api(`/api/account/sessions/${session.id}/revoke`, { method: 'POST' }); toast(session.current ? 'Signed out.' : 'Session signed out.', 'success'); if (session.current) await refresh(); else await load(); })} disabled={busy === `revoke:${session.id}`} className={`btn btn-sm ${session.current ? 'btn-ghost text-ink/55' : 'btn-outline'}`}>
                    {busy === `revoke:${session.id}` ? 'Signing out…' : 'Sign out'}
                  </button>
                </li>
              ))}
            </ul>
            {otherSessions.length > 0 && (
              <p className="mt-3 flex items-start gap-1.5 text-[11px] font-medium leading-relaxed text-ink/40"><Info size={12} className="mt-0.5 shrink-0" /> Signing out other devices ends their access right away. Your current device stays signed in.</p>
            )}
          </div>

          <div className="border-t border-ink/[0.07] pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
            <p className="text-[10.5px] font-extrabold uppercase tracking-[0.11em] text-ink/40">Recent sign-in activity</p>
            <ul className="mt-2.5 space-y-2">
              {data.loginEvents.length === 0 && <li className="rounded-[8px] border border-dashed border-ink/15 px-3.5 py-4 text-center text-[11.5px] font-medium text-ink/45">No sign-in events recorded yet.</li>}
              {data.loginEvents.map((event) => (
                <li key={event.id} className="flex items-start justify-between gap-3 rounded-[8px] bg-white/45 px-3.5 py-2.5">
                  <div className="flex min-w-0 items-start gap-2.5">
                    {event.status === 'success' ? <CircleCheck size={15} className="mt-0.5 shrink-0 text-online" /> : <CircleAlert size={15} className="mt-0.5 shrink-0 text-danger-fg" />}
                    <div className="min-w-0">
                      <p className="truncate text-[11.5px] font-extrabold text-ink/75">{event.device}</p>
                      <p className="mt-0.5 text-[10.5px] font-medium text-ink/45">IP {event.ip || 'unknown'}{event.reason ? ` · ${event.reason}` : ''}</p>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className={`inline-flex rounded-[5px] px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.07em] ${event.status === 'success' ? 'bg-mint-bg text-mint-fg' : 'bg-danger-bg text-danger-fg'}`}>{event.status === 'success' ? 'Success' : 'Failed'}</span>
                    <p className="mt-1 text-[10px] font-bold text-ink/35">{dateTime(event.createdAt)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><FileCheck2 size={13} /> Legal consents</p>
          <h2 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">Consent records</h2>
          <p className="mt-1.5 text-[12px] font-medium text-ink/50">Read the documents on the <a href="/legal/terms" target="_blank" className="font-extrabold underline decoration-ink/20 underline-offset-2">legal page</a>. You can record acceptance of the current version or withdraw a consent.</p>
          <ul className="mt-3 space-y-2">
            {data.consents.map((consent) => (
              <li key={consent.type} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-ink/[0.08] bg-white px-3 py-2.5">
                <div>
                  <p className="text-[12px] font-extrabold">{CONSENT_LABELS[consent.type] || consent.type}</p>
                  <p className="text-[10.5px] font-semibold text-ink/45">v{consent.version} · {consent.withdrawnAt ? `withdrawn ${dateTime(consent.withdrawnAt)}` : `accepted ${dateTime(consent.grantedAt)}`}</p>
                </div>
                <span className={`rounded-[5px] px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.08em] ${consent.current ? 'bg-mint-bg text-mint-fg' : 'bg-warn-bg text-warn-fg'}`}>{consent.current ? 'Current' : 'Review'}</span>
              </li>
            ))}
            {data.consents.length === 0 && <li className="text-[12px] font-medium text-ink/45">No consents recorded yet.</li>}
          </ul>
          {data.user.role === 'lender' && !data.consents.some((c) => c.type === 'lender_disclosures' && c.current) && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-[6px] border border-warn-border bg-warn-bg p-3 text-[11.5px] font-semibold text-warn-fg">
              <span className="flex-1">Lenders must accept the current Lender Disclosures before bidding or negotiation replies.</span>
              <button type="button" onClick={() => void run('consent', async () => { await api('/api/legal/consents', { method: 'POST', body: JSON.stringify({ type: 'lender_disclosures' }) }); toast('Lender Disclosures accepted.', 'success'); await load(); })} disabled={busy === 'consent'} className="btn btn-primary btn-sm">Accept disclosures</button>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <select className="input w-auto py-2 text-[12px]" value={consentType} onChange={(event) => setConsentType(event.target.value)} aria-label="Consent type">
              {Object.entries(CONSENT_LABELS).filter(([key]) => key !== 'lender_disclosures' || data.user.role === 'lender').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <button type="button" onClick={() => void run('consent', async () => { await api('/api/legal/consents', { method: 'POST', body: JSON.stringify({ type: consentType }) }); toast('Consent recorded.', 'success'); await load(); })} disabled={busy === 'consent'} className="btn btn-outline btn-sm">Record consent</button>
          </div>
        </section>

        <section className="card p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Landmark size={13} /> Payout methods</p>
          <h2 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">Where funds are sent</h2>
          <p className="mt-1.5 text-[12px] font-medium text-ink/50">Saved for closing. The account number is encrypted and shown only by its last 4 digits.</p>
          <ul className="mt-3 space-y-2">
            {payouts.map((method) => (
              <li key={method.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-ink/[0.08] bg-white px-3 py-2.5">
                <div>
                  <p className="text-[12px] font-extrabold">{method.provider} · {method.accountName} {method.isDefault && <span className="ml-1 rounded-[5px] bg-lime px-1.5 py-0.5 text-[9px] font-extrabold uppercase">Default</span>}</p>
                  <p className="text-[11px] font-semibold text-ink/45">{method.accountNumberMask} · {method.currencyCode}</p>
                </div>
                <div className="flex items-center gap-1">
                  {!method.isDefault && <button type="button" onClick={() => void run(`def:${method.id}`, async () => { await api(`/api/payout-methods/${method.id}/default`, { method: 'POST' }); await load(); })} className="btn btn-ghost btn-sm">Make default</button>}
                  <button type="button" onClick={() => void run(`del:${method.id}`, async () => { await api(`/api/payout-methods/${method.id}`, { method: 'DELETE' }); toast('Payout method removed.', 'success'); await load(); })} className="btn btn-ghost btn-sm text-danger-fg" aria-label="Remove payout method"><Trash2 size={14} /></button>
                </div>
              </li>
            ))}
            {payouts.length === 0 && <li className="text-[12px] font-medium text-ink/45">No payout method saved yet.</li>}
          </ul>
          <form onSubmit={addPayout} className="mt-4 space-y-3 border-t border-ink/[0.07] pt-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="pay-type" className="label">Type</label>
                <select id="pay-type" className="input py-2.5 text-[13px]" value={payoutType} onChange={(event) => { const next = event.target.value as 'mobile_money' | 'bank'; setPayoutType(next); const opts = payoutOptions.filter((o) => o.type === next); setPayoutProvider(opts[0]?.provider || ''); }}>
                  <option value="mobile_money">Mobile money</option>
                  <option value="bank">Bank account</option>
                </select>
              </div>
              <div>
                <label htmlFor="pay-provider" className="label">Provider</label>
                <select id="pay-provider" className="input py-2.5 text-[13px]" value={payoutProvider} onChange={(event) => setPayoutProvider(event.target.value)} required>
                  {enabledOptions.map((option) => <option key={option.provider} value={option.provider}>{option.provider}</option>)}
                </select>
              </div>
            </div>
            <div><label htmlFor="pay-name" className="label">Account holder name</label><input id="pay-name" className="input py-2.5 text-[13px]" value={accountName} onChange={(event) => setAccountName(event.target.value)} autoComplete="name" required /></div>
            <div><label htmlFor="pay-number" className="label">{payoutType === 'mobile_money' ? 'Mobile money number' : 'Bank account number'}</label><input id="pay-number" className="input py-2.5 text-[13px]" value={accountNumber} onChange={(event) => setAccountNumber(event.target.value)} placeholder={payoutType === 'mobile_money' ? '+260971234567' : '0123456789'} required /></div>
            <button type="submit" disabled={busy === 'payout'} className="btn btn-primary btn-sm"><Plus size={14} /> {busy === 'payout' ? 'Saving…' : 'Add payout method'}</button>
          </form>
        </section>
      </div>

      <section className="card border-danger-border/60 p-5 sm:p-6">
        <p className="eyebrow flex items-center gap-1.5 text-danger-fg"><Trash2 size={13} /> Privacy</p>
        <h2 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">Request account data deletion</h2>
        <p className="mt-1.5 max-w-[680px] text-[12.5px] font-medium leading-relaxed text-ink/55">Vouch operations reviews every request. Records needed for active loans, disputes, or legal duties may be kept until those duties end. Verified requests are completed within 30 days where possible.</p>
        {deletions.length > 0 && (
          <ul className="mt-3 space-y-2">
            {deletions.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-ink/[0.08] bg-white px-3 py-2.5 text-[12px] font-semibold">
                <span><span className="font-extrabold">{item.ref}</span> · {item.reason || 'No reason given'}</span>
                <span className="rounded-[5px] bg-warn-bg px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.08em] text-warn-fg">{item.status}</span>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={requestDeletion} className="mt-4 space-y-3">
          <div><label htmlFor="del-reason" className="label">Reason <span className="normal-case tracking-normal text-ink/30">(optional)</span></label><input id="del-reason" className="input py-2.5 text-[13px]" value={deleteReason} onChange={(event) => setDeleteReason(event.target.value)} placeholder="Tell operations why you want your data deleted" maxLength={500} /></div>
          <button type="submit" disabled={busy === 'deletion' || deletions.some((d) => d.status === 'pending')} className="btn btn-outline btn-sm">{busy === 'deletion' ? 'Sending…' : deletions.some((d) => d.status === 'pending') ? 'Request pending review' : 'Request data deletion'}</button>
        </form>
      </section>
    </div>
  );
}
