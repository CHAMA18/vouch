import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ShieldCheck, Smartphone, KeyRound, Laptop, LogOut, Trash2, Plus, CircleCheck, CircleAlert, Loader2, Copy, Landmark, FileCheck2, MailCheck, RefreshCw,
} from 'lucide-react';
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
    });
  }

  function enable2fa(event: FormEvent) {
    event.preventDefault();
    void run('enable', async () => {
      const res = await api<{ recoveryCodes: string[] }>('/api/account/2fa/enable', { method: 'POST', body: JSON.stringify({ code: totpCode.trim() }) });
      setRecoveryCodes(res.recoveryCodes);
      setSetup(null);
      setTotpCode('');
      toast('Two-factor sign-in is on.', 'success');
      await refresh();
      await load();
    });
  }

  function disable2fa(event: FormEvent) {
    event.preventDefault();
    void run('disable', async () => {
      await api('/api/account/2fa/disable', { method: 'POST', body: JSON.stringify({ password: disablePassword, code: disableCode.trim() }) });
      setDisablePassword(''); setDisableCode('');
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
        <section className="card p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><ShieldCheck size={13} /> Profile and contact</p>
          <h2 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">Account details</h2>
          <form onSubmit={saveContact} className="mt-4 space-y-3.5">
            <div><label htmlFor="sec-email" className="label">Email</label><input id="sec-email" className="input" value={data.user.email} disabled /></div>
            <div><label htmlFor="sec-name" className="label">Full name</label><input id="sec-name" className="input" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required /></div>
            <div><label htmlFor="sec-phone" className="label">Phone number <span className="normal-case tracking-normal text-ink/30">(for SMS deal alerts)</span></label><input id="sec-phone" type="tel" className="input" value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+260971234567" autoComplete="tel" /></div>
            <button type="submit" disabled={busy === 'contact'} className="btn btn-primary btn-sm">{busy === 'contact' ? 'Saving…' : 'Save contact details'}</button>
          </form>
        </section>

        <section className="card p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><KeyRound size={13} /> Two-factor sign-in</p>
          <div className="mt-1.5 flex items-center justify-between gap-3">
            <h2 className="text-[19px] font-extrabold tracking-[-0.03em]">Authenticator app</h2>
            <span className={`rounded-[5px] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-[0.08em] ${data.twoFactor.enabled ? 'bg-mint-bg text-mint-fg' : 'bg-ink/[0.06] text-ink/50'}`}>{data.twoFactor.enabled ? 'On' : 'Off'}</span>
          </div>
          {data.twoFactor.enabled ? (
            <>
              <p className="mt-2 text-[12.5px] font-medium leading-relaxed text-ink/55">Sign-in asks for a 6-digit code. {data.twoFactor.recoveryCodesRemaining} recovery codes remain.</p>
              {recoveryCodes.length > 0 && (
                <div className="mt-3 rounded-[6px] border border-mint-border bg-mint-bg p-3.5">
                  <p className="text-[12px] font-extrabold text-mint-fg">Save these recovery codes now. Each code works once.</p>
                  <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[12px] font-bold text-ink">
                    {recoveryCodes.map((code) => <span key={code} className="rounded-[5px] bg-white/70 px-2 py-1 text-center">{code}</span>)}
                  </div>
                  <button type="button" onClick={() => { void navigator.clipboard.writeText(recoveryCodes.join('\n')).then(() => toast('Recovery codes copied.', 'success')).catch(() => toast('Could not copy. Write them down.', 'error')); }} className="btn btn-white btn-sm mt-3"><Copy size={13} /> Copy codes</button>
                </div>
              )}
              <form onSubmit={disable2fa} className="mt-4 space-y-3 border-t border-ink/[0.07] pt-4">
                <p className="text-[12px] font-extrabold uppercase tracking-[0.08em] text-ink/40">Turn off two-factor</p>
                <div><label htmlFor="disable-pass" className="label">Password</label><input id="disable-pass" type="password" className="input py-2.5 text-[13px]" value={disablePassword} onChange={(event) => setDisablePassword(event.target.value)} autoComplete="current-password" required /></div>
                <div><label htmlFor="disable-code" className="label">Current code or recovery code</label><input id="disable-code" className="input py-2.5 text-[13px]" value={disableCode} onChange={(event) => setDisableCode(event.target.value)} placeholder="123456" required /></div>
                <button type="submit" disabled={busy === 'disable'} className="btn btn-outline btn-sm">{busy === 'disable' ? 'Checking…' : 'Turn off two-factor'}</button>
              </form>
            </>
          ) : setup ? (
            <form onSubmit={enable2fa} className="mt-3 space-y-3">
              <p className="text-[12.5px] font-medium leading-relaxed text-ink/55">Add this secret to your authenticator app (Google Authenticator, Authy, 1Password, or similar), then enter the 6-digit code it shows.</p>
              <div className="rounded-[6px] border border-ink/10 bg-white p-3">
                <p className="text-[10.5px] font-extrabold uppercase tracking-[0.08em] text-ink/40">Setup key</p>
                <p className="mt-1 break-all font-mono text-[13px] font-bold">{setup.secret}</p>
                <a href={setup.otpauthUrl} className="mt-2 inline-block text-[11.5px] font-extrabold underline decoration-ink/20 underline-offset-4">Open in authenticator app</a>
              </div>
              <div><label htmlFor="enable-code" className="label">6-digit code</label><input id="enable-code" className="input py-2.5 text-[13px]" value={totpCode} onChange={(event) => setTotpCode(event.target.value)} placeholder="123456" inputMode="numeric" autoComplete="one-time-code" required /></div>
              <div className="flex gap-2">
                <button type="submit" disabled={busy === 'enable'} className="btn btn-primary btn-sm">{busy === 'enable' ? 'Checking…' : 'Turn on two-factor'}</button>
                <button type="button" onClick={() => setSetup(null)} className="btn btn-ghost btn-sm">Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <p className="mt-2 text-[12.5px] font-medium leading-relaxed text-ink/55">Add a second step at sign-in. If someone steals your password, they still cannot enter your account.</p>
              {recoveryCodes.length > 0 && (
                <div className="mt-3 rounded-[6px] border border-mint-border bg-mint-bg p-3.5">
                  <p className="text-[12px] font-extrabold text-mint-fg">Recovery codes (shown once)</p>
                  <div className="mt-2 grid grid-cols-2 gap-1.5 font-mono text-[12px] font-bold text-ink">{recoveryCodes.map((code) => <span key={code} className="rounded-[5px] bg-white/70 px-2 py-1 text-center">{code}</span>)}</div>
                </div>
              )}
              <button type="button" onClick={start2fa} disabled={busy === 'setup'} className="btn btn-primary btn-sm mt-3"><Smartphone size={14} /> {busy === 'setup' ? 'Preparing…' : 'Set up two-factor'}</button>
            </>
          )}
        </section>
      </div>

      <section className="card p-5 sm:p-6">
        <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Laptop size={13} /> Devices and sessions</p>
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[19px] font-extrabold tracking-[-0.03em]">Signed-in devices</h2>
          <button type="button" onClick={() => void run('revokeOthers', async () => { const res = await api<{ revoked: number }>('/api/account/sessions/revoke-others', { method: 'POST' }); toast(`${res.revoked} other session(s) signed out.`, 'success'); await load(); })} disabled={busy === 'revokeOthers' || data.sessions.length <= 1} className="btn btn-outline btn-sm"><LogOut size={13} /> Sign out other devices</button>
        </div>
        <ul className="mt-4 divide-y divide-ink/[0.06]">
          {data.sessions.map((session) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-[12.5px] font-extrabold">{session.device} {session.current && <span className="rounded-[5px] bg-lime px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.08em]">This device</span>}</p>
                <p className="mt-0.5 text-[11px] font-medium text-ink/45">IP {session.ip || 'unknown'} · last seen {timeAgo(session.lastSeenAt)} · expires {dateTime(session.expiresAt)}</p>
              </div>
              <button type="button" onClick={() => void run(`revoke:${session.id}`, async () => { await api(`/api/account/sessions/${session.id}/revoke`, { method: 'POST' }); toast(session.current ? 'Signed out.' : 'Session revoked.', 'success'); if (session.current) await refresh(); else await load(); })} disabled={busy === `revoke:${session.id}`} className="btn btn-ghost btn-sm">{session.current ? 'Sign out' : 'Revoke'}</button>
            </li>
          ))}
        </ul>

        <p className="eyebrow mt-5 text-ink/40">Recent sign-in activity</p>
        <ul className="mt-2 divide-y divide-ink/[0.06]">
          {data.loginEvents.length === 0 && <li className="py-2 text-[12px] font-medium text-ink/45">No sign-in events recorded yet.</li>}
          {data.loginEvents.map((event) => (
            <li key={event.id} className="flex items-center justify-between gap-3 py-2.5 text-[11.5px]">
              <span className="flex min-w-0 items-center gap-2 font-semibold text-ink/65">
                {event.status === 'success' ? <CircleCheck size={14} className="shrink-0 text-online" /> : <CircleAlert size={14} className="shrink-0 text-danger-fg" />}
                <span className="truncate">{event.device} · IP {event.ip || 'unknown'}{event.reason ? ` · ${event.reason}` : ''}</span>
              </span>
              <span className="shrink-0 font-bold text-ink/35">{dateTime(event.createdAt)}</span>
            </li>
          ))}
        </ul>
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
