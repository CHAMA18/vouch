import { useCallback, useEffect, useState } from 'react';
import { Award, Check, Copy, Download, Gift, Share2, Users } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useToast } from '../context/ToastContext';

interface ReferralData {
  code: string; link: string; invitedCount: number; invited: { name: string; role: string; joinedAt: string }[];
  badge: string;
}

export function ReferralCard() {
  const { toast } = useToast();
  const [data, setData] = useState<ReferralData | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try { setData(await api<ReferralData>('/api/account/referrals')); setError(''); }
    catch (err) { setError(errorMessage(err)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (error) return null;
  if (!data) return <div className="card h-28 animate-pulse" aria-label="Loading referrals" />;
  const shareLink = `${window.location.origin}/auth?mode=signup&ref=${data.code}`;
  const shareText = `Join me on Vouch to compare loan offers from registered lenders. Use my link:`;

  function copy() {
    void navigator.clipboard.writeText(shareLink).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast('Referral link copied.', 'success');
    }).catch(() => toast('Could not copy the link. Select it and copy manually.', 'error'));
  }

  async function share() {
    if (navigator.share) {
      try { await navigator.share({ title: 'Join Vouch', text: shareText, url: shareLink }); return; } catch { /* user cancelled */ }
    }
    copy();
  }

  return (
    <section className="card p-5" aria-label="Referrals">
      <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Gift size={13} /> Referrals</p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-[17px] font-extrabold tracking-[-0.025em]">Invite people you trust to Vouch.</h3>
          <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/45">Share your link. New accounts that sign up with it are linked to you. Vouch never pays cash rewards for referrals.</p>
        </div>
        {data.badge && (
          <span className="inline-flex items-center gap-1 rounded-full bg-lime-soft px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.06em] text-moss">
            <Award size={12} /> {data.badge}
          </span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-[6px] border border-ink/10 bg-paper px-3 py-2 font-mono text-[10.5px] font-semibold text-ink/60" aria-label="Your referral link">{shareLink}</code>
        <button type="button" onClick={copy} className="btn btn-outline btn-sm">{copied ? <Check size={13} /> : <Copy size={13} />} {copied ? 'Copied' : 'Copy link'}</button>
        <button type="button" onClick={() => void share()} className="btn btn-primary btn-sm"><Share2 size={13} /> Share</button>
      </div>
      <div className="mt-3 flex items-center gap-2 text-[11.5px] font-bold text-ink/55">
        <Users size={13} /> {data.invitedCount === 0 ? 'No one has joined with your link yet.' : `${data.invitedCount} ${data.invitedCount === 1 ? 'account has' : 'accounts have'} joined with your link.`}
        <span className="ml-auto font-mono text-[10px] uppercase tracking-[0.06em] text-ink/35">Code {data.code}</span>
      </div>
      {data.invited.length > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5">
          {data.invited.slice(0, 8).map((item, index) => (
            <li key={`${item.name}-${index}`} className="rounded-full bg-ink/[0.05] px-2.5 py-1 text-[10.5px] font-bold text-ink/55">
              {item.name} · {item.role}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function DataExportCard() {
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const response = await fetch('/api/account/export', { credentials: 'same-origin' });
      if (!response.ok) {
        let message = 'Could not create your data export.';
        try { message = (await response.json())?.error || message; } catch { /* ignore */ }
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `vouch-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast('Your data export downloaded.', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally { setBusy(false); }
  }

  return (
    <section className="card p-5" aria-label="Download your data">
      <p className="eyebrow text-ink/40">Your data</p>
      <h3 className="mt-1 text-[17px] font-extrabold tracking-[-0.025em]">Download a copy of your Vouch data.</h3>
      <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/45">
        Get a JSON file with your profile, requests or proposals, document details, consents, and closing records. Encrypted chat messages and files are not included because they only exist decrypted on your devices.
      </p>
      <button type="button" onClick={() => void download()} disabled={busy} className="btn btn-outline btn-sm mt-3">
        <Download size={13} /> {busy ? 'Preparing…' : 'Download my data'}
      </button>
    </section>
  );
}
