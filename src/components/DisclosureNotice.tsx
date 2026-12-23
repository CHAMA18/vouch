import { useCallback, useEffect, useState } from 'react';
import { FileText, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';

const CONSENTS_CHANGED_EVENT = 'vouch:consents-changed';

interface ConsentRow {
  type: string;
  current: boolean;
}

/** Ask the lender disclosure notice to check consent again after a consent-related error or change. */
export function notifyConsentsChanged() {
  window.dispatchEvent(new Event(CONSENTS_CHANGED_EVENT));
}

export function LenderDisclosureNotice() {
  const { me } = useAuth();
  const { toast } = useToast();
  const isLender = me?.user.role === 'lender';
  const [needed, setNeeded] = useState(false);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    if (!isLender) return;
    try {
      const result = await api<{ consents: ConsentRow[] }>('/api/legal/consents');
      setNeeded(!result.consents.some((item) => item.type === 'lender_disclosures' && item.current));
    } catch {
      // The server still enforces consent. Do not block the workspace if this check fails.
    }
  }, [isLender]);

  useEffect(() => {
    void check();
  }, [check]);

  useEffect(() => {
    const onChange = () => void check();
    window.addEventListener(CONSENTS_CHANGED_EVENT, onChange);
    return () => window.removeEventListener(CONSENTS_CHANGED_EVENT, onChange);
  }, [check]);

  if (!isLender || !needed) return null;

  async function accept() {
    if (!checked || busy) return;
    setBusy(true);
    try {
      await api('/api/legal/consents', { method: 'POST', body: JSON.stringify({ type: 'lender_disclosures' }) });
      setNeeded(false);
      setChecked(false);
      toast('Lender Disclosures accepted. You can claim first looks and submit proposals now.', 'success');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Lender Disclosures not accepted"
      className="mb-6 rounded-[10px] border border-warn-border bg-warn-bg p-4 text-warn-fg sm:p-5"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><ShieldCheck size={18} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-extrabold tracking-[-0.01em]">Accept the Lender Disclosures to claim and bid</p>
          <p className="mt-1 max-w-2xl text-[12px] font-semibold leading-relaxed text-warn-fg/80">
            Vouch requires every lending institution to accept the current Lender Disclosures before it claims a first look or submits a proposal.
          </p>
          <a
            href="/legal/lender-disclosures"
            target="_blank"
            rel="noreferrer"
            className="mt-2.5 inline-flex items-center gap-1.5 text-[12px] font-extrabold underline decoration-warn-fg/30 underline-offset-2"
          >
            <FileText size={13} /> Read the Lender Disclosures
          </a>
        </div>
        <div className="flex shrink-0 flex-col items-start gap-2.5 lg:items-end">
          <label className="flex cursor-pointer items-start gap-2 text-[11.5px] font-bold">
            <input
              type="checkbox"
              checked={checked}
              onChange={(event) => setChecked(event.target.checked)}
              className="mt-0.5 h-4 w-4 cursor-pointer accent-ink"
            />
            <span>I accept the current Lender Disclosures</span>
          </label>
          <button
            type="button"
            onClick={() => void accept()}
            disabled={!checked || busy}
            className="btn btn-primary btn-sm disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? 'Accepting…' : 'Accept disclosures'}
          </button>
        </div>
      </div>
    </section>
  );
}
