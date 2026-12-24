import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, KeyRound, RefreshCw, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { errorMessage } from '../lib/api';
import { dateShort } from '../lib/format';
import {
  RECOVERY_WORD_COUNT,
  createKeyBackup,
  getRecoveryStatus,
  restoreKeyBackup,
  type RecoveryBackupMeta,
} from '../lib/keyBackup';

export function KeyBackupCard() {
  const { me } = useAuth();
  const user = me?.user;
  const { toast } = useToast();
  const [status, setStatus] = useState<RecoveryBackupMeta | null | undefined>(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [phrase, setPhrase] = useState('');
  const [savedPhrase, setSavedPhrase] = useState(false);
  const [copied, setCopied] = useState(false);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreText, setRestoreText] = useState('');

  const load = useCallback(async () => {
    try { setStatus(await getRecoveryStatus()); setError(''); }
    catch (err) { setError(errorMessage(err)); setStatus(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function createBackup() {
    if (busy) return;
    if (status) {
      const ok = window.confirm('Create a new recovery phrase? The old phrase stops working right away.');
      if (!ok) return;
    }
    setBusy('create'); setError(''); setCopied(false); setSavedPhrase(false);
    try {
      const res = await createKeyBackup();
      setPhrase(res.phrase);
      await load();
      toast('Recovery phrase created. Write it down now.', 'success');
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(''); }
  }

  async function copyPhrase() {
    try { await navigator.clipboard.writeText(phrase); setCopied(true); window.setTimeout(() => setCopied(false), 2500); }
    catch { setError('Could not copy. Select the words and copy them by hand.'); }
  }

  async function restore(event: FormEvent) {
    event.preventDefault();
    if (!user || busy) return;
    setBusy('restore'); setError('');
    try {
      await restoreKeyBackup(user.id, restoreText);
      toast('Recovery phrase accepted. Reloading your chat keys.', 'success');
      window.setTimeout(() => window.location.reload(), 800);
    } catch (err) { setError(errorMessage(err)); setBusy(''); }
  }

  return (
    <section className="card p-5 sm:p-6" aria-label="Chat key backup">
      <p className="eyebrow flex items-center gap-1.5 text-ink/40"><KeyRound size={13} /> Chat key backup</p>
      <h2 className="mt-2 text-[18px] font-extrabold tracking-[-0.03em] text-ink">Recovery phrase</h2>
      {status === undefined ? (
        <div className="mt-4 h-20 animate-pulse rounded-[8px] bg-ink/[0.05]" />
      ) : (
        <>
          <p className="mt-1.5 text-[12px] font-medium leading-relaxed text-ink/55">
            Deal chat is end-to-end encrypted. A recovery phrase lets you open chat on a new browser after you lose this device. Vouch never sees the phrase or your private key.
          </p>
          {status ? (
            <div className="mt-3 flex items-start gap-2 rounded-[8px] border border-mint-fg/15 bg-mint-bg px-3 py-2.5 text-[11.5px] font-bold text-mint-fg">
              <ShieldCheck size={14} className="mt-0.5 shrink-0" />
              <span>Backup is on. Saved {dateShort(status.createdAt)}. It unlocks messages sent after that date.</span>
            </div>
          ) : (
            <p className="mt-3 text-[11.5px] font-semibold text-ink/45">No recovery phrase saved yet.</p>
          )}

          {phrase ? (
            <div className="mt-4 rounded-[10px] border border-ink/10 bg-cream p-4">
              <p className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-ink/40">Write these {RECOVERY_WORD_COUNT} words in order. They show once.</p>
              <ol className="mt-2.5 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-4">
                {phrase.split(' ').map((word, index) => (
                  <li key={`${word}-${index}`} className="font-mono text-[12px] font-bold text-ink"><span className="mr-1.5 select-none text-ink/30">{index + 1}.</span>{word}</li>
                ))}
              </ol>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => void copyPhrase()} className="btn btn-outline btn-sm"><Copy size={12} /> {copied ? 'Copied' : 'Copy phrase'}</button>
                <button type="button" onClick={() => setPhrase('')} className="btn btn-ghost btn-sm">Hide phrase</button>
              </div>
              <label className="mt-3 flex items-start gap-2 text-[11.5px] font-bold text-ink/65">
                <input type="checkbox" checked={savedPhrase} onChange={(event) => setSavedPhrase(event.target.checked)} className="mt-0.5" />
                I wrote down these words and stored them somewhere safe.
              </label>
              <button type="button" disabled={!savedPhrase} onClick={() => { setPhrase(''); toast('Recovery phrase saved.', 'success'); }} className="btn btn-primary btn-sm mt-3 disabled:opacity-40"><Check size={12} /> Finish</button>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={() => void createBackup()} disabled={busy === 'create'} className="btn btn-primary btn-sm">
                <KeyRound size={12} /> {busy === 'create' ? 'Creating…' : status ? 'Create new phrase' : 'Create recovery phrase'}
              </button>
              <button type="button" onClick={() => { setRestoreOpen((value) => !value); setError(''); }} className="btn btn-outline btn-sm">
                <RefreshCw size={12} /> {restoreOpen ? 'Close restore' : 'Restore from phrase'}
              </button>
            </div>
          )}

          {restoreOpen && !phrase ? (
            <form onSubmit={(event) => void restore(event)} className="mt-4 rounded-[10px] border border-ink/10 bg-paper p-3.5">
              <label htmlFor="recovery-phrase" className="label">Enter your {RECOVERY_WORD_COUNT}-word recovery phrase</label>
              <textarea id="recovery-phrase" value={restoreText} onChange={(event) => setRestoreText(event.target.value)} rows={3} autoComplete="off" spellCheck={false} placeholder="word one word two …" className="input mt-1.5 font-mono text-[12px]" required />
              <p className="mt-2 text-[10.5px] font-semibold leading-relaxed text-ink/45">
                Restoring replaces the chat key in this browser with your recovery key. Messages sent after you made the backup can then be read here. In a browser where chat already works, create or use the recovery phrase there instead.
              </p>
              <button type="submit" disabled={busy === 'restore'} className="btn btn-primary btn-sm mt-3"><ShieldCheck size={12} /> {busy === 'restore' ? 'Unlocking…' : 'Restore chat keys'}</button>
            </form>
          ) : null}
        </>
      )}
      {error ? <p className="mt-3 text-[11.5px] font-bold text-danger-fg" role="alert">{error}</p> : null}
    </section>
  );
}
