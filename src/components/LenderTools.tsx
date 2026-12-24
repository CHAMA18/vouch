import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight, Banknote, Bookmark, Download, NotebookPen, Plus, ReceiptText, RefreshCw, Save, Settings2, ShieldCheck, Trash2, Users,
} from 'lucide-react';
import { api, errorMessage } from '../lib/api';
import { dateShort, money, pct, timeAgo } from '../lib/format';
import { useToast } from '../context/ToastContext';
import { useAuth } from '../context/AuthContext';

// ---------------------------------------------------------------------------
// Portfolio (used on the lender dashboard)
// ---------------------------------------------------------------------------

interface PortfolioDeal {
  id: number; requestId: number; requestRef: string; requestTitle: string; borrowerName: string;
  amountCents: number; aprBps: number; termMonths: number; monthlyPaymentCents: number; currencyCode: string;
  status: 'in_progress' | 'completed'; acceptedAt: string; completedAt: string | null;
  nextDue: { number: number; dueDate: string; paymentCents: number } | null;
}
interface PortfolioData {
  summary: { deals: number; activeDeals: number; completedDeals: number; fundedVolumeCents: number; expectedMonthlyCents: number; expectedInterestCents: number };
  deals: PortfolioDeal[];
  note: string;
}

export function LenderPortfolio() {
  const [data, setData] = useState<PortfolioData | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setData(await api<PortfolioData>('/api/lender/portfolio')); setError(''); }
    catch (err) { setError(errorMessage(err)); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (error) return <section className="card mt-4 p-5 text-[12px] font-bold text-danger-fg">{error}</section>;
  if (!data) return <section className="card mt-4 h-36 animate-pulse" aria-label="Loading portfolio" />;
  if (!data.deals.length) return null;
  const currency = data.deals[0]?.currencyCode || 'ZMW';
  return (
    <section className="card mt-4 overflow-hidden" aria-label="Portfolio dashboard">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/[0.07] px-5 py-4">
        <div>
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Banknote size={13} /> Portfolio</p>
          <h2 className="mt-1 text-[18px] font-extrabold tracking-[-0.03em]">Funded deals and expected repayments.</h2>
        </div>
        <button type="button" onClick={() => void load()} className="btn btn-ghost btn-sm" aria-label="Refresh portfolio"><RefreshCw size={13} /></button>
      </div>
      <dl className="grid grid-cols-2 gap-3 border-b border-ink/[0.06] px-5 py-4 sm:grid-cols-4">
        {[
          ['Deals funded', String(data.summary.deals)],
          ['In closing', String(data.summary.activeDeals)],
          ['Expected monthly', money(data.summary.expectedMonthlyCents, { currency })],
          ['Expected interest', money(data.summary.expectedInterestCents, { currency })],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-[10px] font-extrabold uppercase tracking-[0.08em] text-ink/40">{label}</dt>
            <dd className="num mt-1 text-[16px] font-extrabold">{value}</dd>
          </div>
        ))}
      </dl>
      <ul className="divide-y divide-ink/[0.05]">
        {data.deals.slice(0, 8).map((deal) => (
          <li key={deal.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
            <div className="min-w-0">
              <Link to={`/lender/requests/${deal.requestId}`} className="flex items-center gap-1 text-[12.5px] font-extrabold hover:underline">
                {deal.requestRef} · {deal.requestTitle} <ArrowUpRight size={12} />
              </Link>
              <p className="mt-0.5 text-[11px] font-semibold text-ink/45">
                {deal.borrowerName} · {money(deal.amountCents, { currency })} at {pct(deal.aprBps)} APR · {deal.termMonths} months · {deal.status === 'completed' ? 'Closing complete' : 'In closing'}
              </p>
            </div>
            <div className="text-right">
              <p className="num text-[12.5px] font-extrabold">{money(deal.monthlyPaymentCents, { currency })}/mo</p>
              <p className="text-[10.5px] font-bold text-ink/40">{deal.nextDue ? `Next due ${dateShort(deal.nextDue.dueDate)}` : 'No upcoming payment'}</p>
            </div>
          </li>
        ))}
      </ul>
      <p className="border-t border-ink/[0.06] px-5 py-3 text-[10.5px] font-medium text-ink/40">{data.note}</p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Proposal CSV export button
// ---------------------------------------------------------------------------

export function ProposalsExportButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/lender/proposals/export', { credentials: 'same-origin' });
      if (!response.ok) throw new Error('Could not export your proposals.');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'vouch-proposals.csv';
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(false); }
  }
  return (
    <div className="flex flex-col items-end gap-1">
      <button type="button" onClick={() => void download()} disabled={busy} className="btn btn-outline btn-sm">
        <Download size={13} /> {busy ? 'Exporting…' : 'Export CSV'}
      </button>
      {error && <p className="text-[10.5px] font-bold text-danger-fg">{error}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Saved offer templates picker (used in the deal room proposal form)
// ---------------------------------------------------------------------------

export interface OfferTemplate {
  id: number; name: string; amountCents: number | null; rateBps: number; termMonths: number;
  feeBps: number; note: string; validHours: number;
}

export function OfferTemplatePicker({
  current, onApply, onSaved,
}: {
  current: { amount: number; rate: number; term: number; fee: number; validHours: number; note: string };
  onApply: (template: OfferTemplate) => void;
  onSaved?: () => void;
}) {
  const { toast } = useToast();
  const [templates, setTemplates] = useState<OfferTemplate[]>([]);
  const [selected, setSelected] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    try {
      const res = await api<{ templates: OfferTemplate[] }>('/api/lender/offer-templates');
      setTemplates(res.templates);
    } catch { /* templates are optional */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function saveTemplate() {
    if (!name.trim()) { toast('Name this template first.', 'error'); return; }
    setBusy('save');
    try {
      await api('/api/lender/offer-templates', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(), amountCents: Math.round(current.amount * 100) || null, rateBps: Math.round(current.rate * 100),
          termMonths: Number(current.term), feeBps: Math.round(current.fee * 100), note: current.note || '', validHours: Number(current.validHours),
        }),
      });
      setName('');
      toast('Offer template saved.', 'success');
      await load();
      onSaved?.();
    } catch (err) { toast(errorMessage(err), 'error'); }
    finally { setBusy(''); }
  }

  async function removeTemplate(id: number) {
    try {
      await api(`/api/lender/offer-templates/${id}`, { method: 'DELETE' });
      if (String(id) === selected) setSelected('');
      await load();
    } catch (err) { toast(errorMessage(err), 'error'); }
  }

  return (
    <div className="rounded-[8px] border border-ink/[0.08] bg-paper p-3">
      <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Bookmark size={12} /> Saved offer templates</p>
      {templates.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select value={selected} onChange={(event) => setSelected(event.target.value)} className="input max-w-[220px] text-[12px]" aria-label="Choose a saved offer template">
            <option value="">Choose a template</option>
            {templates.map((item) => (
              <option key={item.id} value={item.id}>{item.name} · {pct(item.rateBps)} · {item.termMonths} mo</option>
            ))}
          </select>
          <button type="button" disabled={!selected} onClick={() => { const found = templates.find((item) => String(item.id) === selected); if (found) { onApply(found); toast(`Applied template "${found.name}".`, 'success'); } }} className="btn btn-outline btn-sm">Apply</button>
          {selected && <button type="button" onClick={() => void removeTemplate(Number(selected))} className="btn btn-ghost btn-sm text-danger-fg" aria-label="Delete template"><Trash2 size={12} /></button>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} placeholder="Save current terms as a template" className="input min-w-[160px] flex-1 text-[12px]" aria-label="Template name" />
        <button type="button" onClick={() => void saveTemplate()} disabled={busy === 'save'} className="btn btn-outline btn-sm"><Save size={12} /> {busy === 'save' ? 'Saving…' : 'Save template'}</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Private deal notes (used in the deal room)
// ---------------------------------------------------------------------------

interface DealNote { id: number; authorName: string; body: string; createdAt: string; updatedAt: string }

export function DealNotes({ requestId }: { requestId: number }) {
  const { toast } = useToast();
  const [notes, setNotes] = useState<DealNote[]>([]);
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [editBody, setEditBody] = useState('');
  const [busy, setBusy] = useState('');
  const load = useCallback(async () => {
    try {
      const res = await api<{ notes: DealNote[] }>(`/api/lender/requests/${requestId}/notes`);
      setNotes(res.notes);
    } catch { /* notes are optional */ }
  }, [requestId]);
  useEffect(() => { void load(); }, [load]);

  async function addNote(event: FormEvent) {
    event.preventDefault();
    if (body.trim().length < 2) return;
    setBusy('add');
    try {
      await api(`/api/lender/requests/${requestId}/notes`, { method: 'POST', body: JSON.stringify({ body: body.trim() }) });
      setBody('');
      await load();
    } catch (err) { toast(errorMessage(err), 'error'); }
    finally { setBusy(''); }
  }
  async function saveEdit(id: number) {
    setBusy(`edit:${id}`);
    try {
      await api(`/api/lender/requests/${requestId}/notes/${id}`, { method: 'PATCH', body: JSON.stringify({ body: editBody.trim() }) });
      setEditing(null);
      await load();
    } catch (err) { toast(errorMessage(err), 'error'); }
    finally { setBusy(''); }
  }
  async function remove(id: number) {
    setBusy(`del:${id}`);
    try {
      await api(`/api/lender/requests/${requestId}/notes/${id}`, { method: 'DELETE' });
      await load();
    } catch (err) { toast(errorMessage(err), 'error'); }
    finally { setBusy(''); }
  }

  return (
    <section className="card p-5" aria-label="Private deal notes">
      <p className="eyebrow flex items-center gap-1.5 text-ink/40"><NotebookPen size={13} /> Private deal notes</p>
      <h3 className="mt-1 text-[16px] font-extrabold tracking-[-0.025em]">Notes for your team only.</h3>
      <p className="mt-1 text-[11px] font-medium text-ink/45">The borrower never sees these notes. They stay with your institution.</p>
      <form onSubmit={(event) => void addNote(event)} className="mt-3 space-y-2">
        <textarea value={body} onChange={(event) => setBody(event.target.value)} rows={2} maxLength={2000} placeholder="Add a credit note, call summary, or follow-up reminder…" className="input min-h-[64px] resize-y text-[12px]" />
        <button type="submit" disabled={busy === 'add' || body.trim().length < 2} className="btn btn-outline btn-sm"><Plus size={12} /> {busy === 'add' ? 'Saving…' : 'Add note'}</button>
      </form>
      {notes.length > 0 && (
        <ul className="mt-3 space-y-2">
          {notes.map((note) => (
            <li key={note.id} className="rounded-[6px] border border-ink/[0.07] bg-white px-3 py-2.5 text-[12px]">
              {editing === note.id ? (
                <div>
                  <textarea value={editBody} onChange={(event) => setEditBody(event.target.value)} rows={3} maxLength={2000} className="input min-h-[70px] resize-y text-[12px]" />
                  <div className="mt-1.5 flex gap-2">
                    <button type="button" onClick={() => void saveEdit(note.id)} disabled={busy === `edit:${note.id}`} className="btn btn-primary btn-sm">Save</button>
                    <button type="button" onClick={() => setEditing(null)} className="btn btn-ghost btn-sm">Cancel</button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="whitespace-pre-wrap break-words font-semibold leading-relaxed text-ink/75">{note.body}</p>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] font-bold text-ink/35">
                    <span>{note.authorName} · {timeAgo(note.createdAt)}{note.updatedAt !== note.createdAt ? ' · edited' : ''}</span>
                    <span className="flex gap-1">
                      <button type="button" onClick={() => { setEditing(note.id); setEditBody(note.body); }} className="rounded px-1 hover:bg-ink/5">Edit</button>
                      <button type="button" onClick={() => void remove(note.id)} disabled={busy === `del:${note.id}`} className="rounded px-1 text-danger-fg hover:bg-ink/5">Delete</button>
                    </span>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Team members and auto-decline rules page
// ---------------------------------------------------------------------------

interface TeamMember { userId: number; name: string; email: string; role: string; isYou: boolean; joinedAt: string }
const ROLE_HELP: Record<string, string> = {
  owner: 'Full control, including team and rules.',
  manager: 'Manage team, rules, and deal work.',
  analyst: 'Submit offers, update proposals, notes, and templates.',
  viewer: 'Read-only access. Cannot submit or change offers.',
};

export function LenderTeamAndRules() {
  const { me } = useAuth();
  const { toast } = useToast();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [myRole, setMyRole] = useState('owner');
  const [canManage, setCanManage] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('analyst');
  const [rules, setRules] = useState({ enabled: false, minAmountCents: '', maxAmountCents: '', minTermMonths: '', maxTermMonths: '', excludedCategories: '' });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [team, rulesRes] = await Promise.all([
        api<{ members: TeamMember[]; myRole: string; canManage: boolean }>('/api/lender/team'),
        api<{ rules: { enabled: boolean; minAmountCents: number | null; maxAmountCents: number | null; minTermMonths: number | null; maxTermMonths: number | null; excludedCategories: string[] } }>('/api/lender/rules'),
      ]);
      setMembers(team.members); setMyRole(team.myRole); setCanManage(team.canManage);
      setRules({
        enabled: rulesRes.rules.enabled,
        minAmountCents: rulesRes.rules.minAmountCents !== null ? String(rulesRes.rules.minAmountCents / 100) : '',
        maxAmountCents: rulesRes.rules.maxAmountCents !== null ? String(rulesRes.rules.maxAmountCents / 100) : '',
        minTermMonths: rulesRes.rules.minTermMonths !== null ? String(rulesRes.rules.minTermMonths) : '',
        maxTermMonths: rulesRes.rules.maxTermMonths !== null ? String(rulesRes.rules.maxTermMonths) : '',
        excludedCategories: (rulesRes.rules.excludedCategories || []).join(', '),
      });
      setError('');
    } catch (err) { setError(errorMessage(err)); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function addMember(event: FormEvent) {
    event.preventDefault();
    setBusy('add'); setError('');
    try {
      await api('/api/lender/team', { method: 'POST', body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole }) });
      setInviteEmail('');
      toast('Team member added.', 'success');
      await load();
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(''); }
  }
  async function updateRole(userId: number, role: string) {
    setBusy(`role:${userId}`); setError('');
    try {
      await api(`/api/lender/team/${userId}`, { method: 'PATCH', body: JSON.stringify({ role }) });
      await load();
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(''); }
  }
  async function removeMember(userId: number) {
    setBusy(`remove:${userId}`); setError('');
    try {
      await api(`/api/lender/team/${userId}`, { method: 'DELETE' });
      toast('Team member removed.', 'info');
      await load();
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(''); }
  }
  async function saveRules(event: FormEvent) {
    event.preventDefault();
    setBusy('rules'); setError('');
    const toCents = (value: string) => (value.trim() === '' ? null : Math.round(Number(value) * 100));
    const toInt = (value: string) => (value.trim() === '' ? null : Number(value));
    try {
      await api('/api/lender/rules', {
        method: 'PUT',
        body: JSON.stringify({
          enabled: rules.enabled,
          minAmountCents: toCents(rules.minAmountCents), maxAmountCents: toCents(rules.maxAmountCents),
          minTermMonths: toInt(rules.minTermMonths), maxTermMonths: toInt(rules.maxTermMonths),
          excludedCategories: rules.excludedCategories.split(',').map((item) => item.trim()).filter(Boolean),
        }),
      });
      toast('Lending rules saved. The Deal Market marks requests outside them.', 'success');
      await load();
    } catch (err) { setError(errorMessage(err)); }
    finally { setBusy(''); }
  }

  return (
    <div>
      <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Users size={13} /> Lender workspace</p>
      <h1 className="mt-2 text-[32px] font-extrabold leading-tight tracking-[-0.045em]">Team and lending rules</h1>
      <p className="mt-2 max-w-2xl text-[13px] font-medium leading-relaxed text-ink/50">
        Add colleagues to your institution, choose what each person can do, and set the request limits your team works within.
      </p>
      {error && <p className="mt-3 rounded-[8px] border border-danger-border bg-danger-bg px-3.5 py-2.5 text-[12px] font-bold text-danger-fg" role="alert">{error}</p>}

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <section className="card p-5" aria-label="Team members">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Users size={13} /> Team members</p>
          <h2 className="mt-1 text-[18px] font-extrabold tracking-[-0.03em]">Who works on your deals.</h2>
          <p className="mt-1 text-[11.5px] font-medium text-ink/45">Your role: <strong className="text-ink/70">{myRole}</strong>. {ROLE_HELP[myRole]}</p>
          <ul className="mt-3 space-y-2">
            {members.map((member) => (
              <li key={member.userId} className="flex flex-wrap items-center justify-between gap-2 rounded-[8px] border border-ink/[0.08] bg-white px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="text-[12.5px] font-extrabold">{member.name}{member.isYou ? ' (you)' : ''}</p>
                  <p className="truncate text-[11px] font-semibold text-ink/45">{member.email}</p>
                  <p className="mt-0.5 text-[10px] font-semibold text-ink/35">{ROLE_HELP[member.role]}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {canManage && member.role !== 'owner' ? (
                    <>
                      <select value={member.role} onChange={(event) => void updateRole(member.userId, event.target.value)} disabled={busy === `role:${member.userId}`} className="input py-1 text-[11px]" aria-label={`Role for ${member.name}`}>
                        <option value="manager">Manager</option>
                        <option value="analyst">Analyst</option>
                        <option value="viewer">Viewer</option>
                      </select>
                      {!member.isYou && <button type="button" onClick={() => void removeMember(member.userId)} disabled={busy === `remove:${member.userId}`} className="btn btn-ghost btn-sm text-danger-fg" aria-label={`Remove ${member.name}`}><Trash2 size={13} /></button>}
                    </>
                  ) : (
                    <span className="rounded-full bg-ink/[0.06] px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.06em] text-ink/55">{member.role}</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {canManage ? (
            <form onSubmit={(event) => void addMember(event)} className="mt-4 space-y-2 rounded-[8px] border border-dashed border-ink/15 p-3">
              <p className="text-[11.5px] font-extrabold text-ink/60">Add a colleague who already has a Vouch lender account</p>
              <div className="flex flex-wrap gap-2">
                <input type="email" required value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="colleague@lender.com" className="input min-w-[180px] flex-1 text-[12px]" aria-label="Colleague email" />
                <select value={inviteRole} onChange={(event) => setInviteRole(event.target.value)} className="input w-[120px] text-[12px]" aria-label="New member role">
                  <option value="manager">Manager</option>
                  <option value="analyst">Analyst</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button type="submit" disabled={busy === 'add'} className="btn btn-primary btn-sm"><Plus size={13} /> {busy === 'add' ? 'Adding…' : 'Add'}</button>
              </div>
              <p className="text-[10.5px] font-medium text-ink/40">Ask your colleague to register a lender account with that email first. You can then add them here.</p>
            </form>
          ) : (
            <p className="mt-3 text-[11px] font-medium text-ink/40">Only an owner or manager can change the team.</p>
          )}
        </section>

        <section className="card p-5" aria-label="Auto-decline lending rules">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Settings2 size={13} /> Auto-decline rules</p>
          <h2 className="mt-1 text-[18px] font-extrabold tracking-[-0.03em]">Skip requests outside your limits.</h2>
          <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/45">
            The Deal Market marks requests that fall outside these limits and hides them when you turn on the filter. No one is automatically declined; your team stays in control.
          </p>
          <form onSubmit={(event) => void saveRules(event)} className="mt-4 space-y-3">
            <label className="flex items-center gap-2.5 text-[12px] font-bold text-ink/70">
              <input type="checkbox" checked={rules.enabled} onChange={(event) => setRules({ ...rules, enabled: event.target.checked })} className="h-4 w-4 accent-[#08120E]" />
              Apply these rules in my deal market
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className="label">Minimum amount (ZMW)</span><input type="number" min={0} value={rules.minAmountCents} onChange={(event) => setRules({ ...rules, minAmountCents: event.target.value })} className="input mt-1 text-[12px]" placeholder="Any" /></label>
              <label className="block"><span className="label">Maximum amount (ZMW)</span><input type="number" min={0} value={rules.maxAmountCents} onChange={(event) => setRules({ ...rules, maxAmountCents: event.target.value })} className="input mt-1 text-[12px]" placeholder="Any" /></label>
              <label className="block"><span className="label">Shortest term (months)</span><input type="number" min={1} max={120} value={rules.minTermMonths} onChange={(event) => setRules({ ...rules, minTermMonths: event.target.value })} className="input mt-1 text-[12px]" placeholder="Any" /></label>
              <label className="block"><span className="label">Longest term (months)</span><input type="number" min={1} max={120} value={rules.maxTermMonths} onChange={(event) => setRules({ ...rules, maxTermMonths: event.target.value })} className="input mt-1 text-[12px]" placeholder="Any" /></label>
            </div>
            <label className="block">
              <span className="label">Excluded purpose categories (comma separated)</span>
              <input value={rules.excludedCategories} onChange={(event) => setRules({ ...rules, excludedCategories: event.target.value })} className="input mt-1 text-[12px]" placeholder="e.g. Gambling, Crypto" />
            </label>
            <button type="submit" disabled={busy === 'rules' || !canManage} className="btn btn-primary btn-sm">
              <ShieldCheck size={13} /> {busy === 'rules' ? 'Saving…' : 'Save lending rules'}
            </button>
            {!canManage && <p className="text-[10.5px] font-medium text-ink/40">Only an owner or manager can change lending rules.</p>}
          </form>
          <div className="mt-4 border-t border-ink/[0.06] pt-3 text-[11px] font-medium text-ink/45">
            <Link to="/lender/market" className="inline-flex items-center gap-1 font-extrabold text-ink hover:underline">Open the Deal Market <ArrowUpRight size={12} /></Link>
          </div>
        </section>
      </div>
      <p className="mt-4 flex items-center gap-1.5 text-[10.5px] font-semibold text-ink/35"><ReceiptText size={12} /> Signed in as {me?.user.name || 'team member'}.</p>
    </div>
  );
}
