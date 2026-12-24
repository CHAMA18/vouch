import { useCallback, useEffect, useState } from 'react';
import { BookmarkPlus, CheckCircle2, CircleAlert, FileText, ListChecks, Save, Trash2 } from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { useToast } from '../context/ToastContext';
import type { DocumentMeta } from '../lib/types';

interface RequestTemplate {
  id: number; name: string; title: string; purposeCategory: string; note: string;
  amountCents: number; termMonths: number; currencyCode: string;
}

const INCOME_KINDS = ['payslip', 'contract', 'deal', 'bank_statement'];

export function RequestTemplatePicker({
  current, onApply,
}: {
  current: { title: string; purpose: string; note: string; amount: number; term: number; currencyCode: string };
  onApply: (template: { title: string; purpose: string; note: string; amount: number; term: number; currencyCode: string }) => void;
}) {
  const { toast } = useToast();
  const [templates, setTemplates] = useState<RequestTemplate[]>([]);
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    try { setTemplates((await api<{ templates: RequestTemplate[] }>('/api/borrower/request-templates')).templates); }
    catch { /* templates are optional */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (!name.trim()) { toast('Name this template first.', 'error'); return; }
    setBusy('save');
    try {
      await api('/api/borrower/request-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(), title: current.title, purposeCategory: current.purpose, note: current.note,
          amountCents: Math.round(current.amount * 100) || 0, termMonths: current.term, currencyCode: current.currencyCode,
        }),
      });
      setName('');
      toast('Request template saved.', 'success');
      await load();
    } catch (err) { toast(errorMessage(err), 'error'); }
    finally { setBusy(''); }
  }

  async function remove(id: number) {
    try {
      await api(`/api/borrower/request-templates/${id}`, { method: 'DELETE' });
      if (String(id) === selected) setSelected('');
      await load();
    } catch (err) { toast(errorMessage(err), 'error'); }
  }

  return (
    <section className="card mb-5 p-4" aria-label="Request templates">
      <p className="eyebrow flex items-center gap-1.5 text-ink/40"><BookmarkPlus size={13} /> Request templates</p>
      {templates.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select value={selected} onChange={(event) => setSelected(event.target.value)} className="input max-w-[240px] text-[12px]" aria-label="Choose a saved request template">
            <option value="">Choose a template</option>
            {templates.map((item) => (
              <option key={item.id} value={item.id}>{item.name}</option>
            ))}
          </select>
          <button
            type="button"
            disabled={!selected}
            onClick={() => {
              const found = templates.find((item) => String(item.id) === selected);
              if (!found) return;
              onApply({
                title: found.title, purpose: found.purposeCategory || current.purpose, note: found.note,
                amount: found.amountCents / 100, term: found.termMonths, currencyCode: found.currencyCode,
              });
              toast(`Applied template "${found.name}".`, 'success');
            }}
            className="btn btn-outline btn-sm"
          >
            Apply template
          </button>
          {selected && <button type="button" onClick={() => void remove(Number(selected))} className="btn btn-ghost btn-sm text-danger-fg" aria-label="Delete template"><Trash2 size={12} /></button>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} placeholder="Save this request as a template" className="input min-w-[180px] flex-1 text-[12px]" aria-label="Template name" />
        <button type="button" onClick={() => void save()} disabled={busy === 'save'} className="btn btn-outline btn-sm"><Save size={12} /> {busy === 'save' ? 'Saving…' : 'Save template'}</button>
      </div>
      <p className="mt-1.5 text-[10.5px] font-medium text-ink/40">Templates fill in the amount, term, purpose, title, and note. You still choose which documents to attach.</p>
    </section>
  );
}

// Shows the borrower how complete their proof file is before they publish.
export function ProofChecklist({ docs, selected }: { docs: DocumentMeta[]; selected: number[] }) {
  const chosen = docs.filter((doc) => selected.includes(doc.id));
  const chosenKinds = new Set(chosen.map((doc) => doc.kind));
  const owned = docs.filter((doc) => !doc.deletedAt);
  const checks = [
    { key: 'income', label: 'At least one proof of income', done: chosen.some((doc) => INCOME_KINDS.includes(doc.kind)), hint: 'A payslip, employment contract, signed deal, or bank statement.' },
    { key: 'payslip', label: 'A recent payslip', done: chosenKinds.has('payslip'), hint: owned.some((doc) => doc.kind === 'payslip') ? 'You have a payslip in your vault. Select it above.' : 'Upload a payslip from the last 3 months in your document vault.' },
    { key: 'second', label: 'A second supporting file', done: chosen.length >= 2, hint: 'A contract, client deal, or bank statement strengthens your file. You can attach up to 6 files.' },
    { key: 'clean', label: 'All chosen files scanned and ready', done: chosen.length > 0 && chosen.every((doc) => doc.scanStatus !== 'blocked' && doc.scanStatus !== 'pending'), hint: 'Vouch scans every file before lenders can open it.' },
  ];
  const doneCount = checks.filter((item) => item.done).length;
  return (
    <section className="card p-4" aria-label="Document checklist">
      <div className="flex items-center justify-between gap-2">
        <p className="eyebrow flex items-center gap-1.5 text-ink/40"><ListChecks size={13} /> Proof checklist</p>
        <span className="text-[10.5px] font-extrabold text-ink/50">{doneCount}/{checks.length} ready</span>
      </div>
      <ul className="mt-2.5 space-y-2">
        {checks.map((item) => (
          <li key={item.key} className="flex items-start gap-2">
            {item.done
              ? <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-moss" />
              : <CircleAlert size={15} className="mt-0.5 shrink-0 text-ink/25" />}
            <div>
              <p className={`text-[12px] font-extrabold ${item.done ? 'text-ink/75' : 'text-ink/55'}`}>{item.label}</p>
              {!item.done && <p className="mt-0.5 text-[10.5px] font-medium leading-relaxed text-ink/40">{item.hint}</p>}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-2.5 flex items-center gap-1.5 text-[10.5px] font-medium text-ink/35"><FileText size={11} /> Lenders see only the files you attach to this request.</p>
    </section>
  );
}
