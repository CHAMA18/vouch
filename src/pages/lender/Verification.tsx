import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BadgeCheck, Building2, CircleAlert, CircleCheck, FileText, Plus, RefreshCw, ShieldCheck, Trash2, Upload, UserCheck } from 'lucide-react';
import { api, errorMessage } from '../../lib/api';
import { dateShort, dateTime } from '../../lib/format';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { can } from '../../lib/rbac';
import type { InstitutionVerification } from '../../lib/types';

export default function Verification() {
  const { toast } = useToast();
  const { me, refresh } = useAuth();
  const canManage = can(me?.user.role, 'institution.manage');
  const [data, setData] = useState<{ institution: InstitutionVerification; canBid: boolean; canClaim: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [form, setForm] = useState({ legalName: '', registrationNo: '', licenseNo: '', taxId: '', website: '', country: 'Zambia', city: '', address: '', contactEmail: '', contactPhone: '' });
  const [contact, setContact] = useState({ name: '', roleTitle: '', email: '', phone: '', idNumber: '' });
  const [docKind, setDocKind] = useState('business_registration');
  const [docTitle, setDocTitle] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{ institution: InstitutionVerification; canBid: boolean; canClaim: boolean }>('/api/lender/institution');
      setData(res);
      setForm({
        legalName: res.institution.legalName, registrationNo: res.institution.registrationNo,
        licenseNo: res.institution.licenseNo, taxId: res.institution.taxId, website: res.institution.website,
        country: res.institution.country || 'Zambia', city: res.institution.city, address: res.institution.address,
        contactEmail: res.institution.contactEmail, contactPhone: res.institution.contactPhone,
      });
      setError('');
    } catch (err) { setError(errorMessage(err)); } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    try { await action(); } catch (err) { toast(errorMessage(err), 'error'); } finally { setBusy(''); }
  }

  function saveIdentity(event: FormEvent) {
    event.preventDefault();
    void run('identity', async () => {
      const res = await api<{ institution: InstitutionVerification; canBid: boolean; canClaim: boolean; reopened: boolean }>('/api/lender/institution', { method: 'PATCH', body: JSON.stringify(form) });
      setData({ institution: res.institution, canBid: res.canBid, canClaim: res.canClaim });
      toast(res.reopened ? 'Details saved. Identity changes reopen verification review.' : 'Business details saved.', 'success');
      await refresh();
    });
  }

  function addContact(event: FormEvent) {
    event.preventDefault();
    void run('contact', async () => {
      await api('/api/lender/institution/contacts', { method: 'POST', body: JSON.stringify(contact) });
      setContact({ name: '', roleTitle: '', email: '', phone: '', idNumber: '' });
      toast('Contact person added. Vouch operations must approve them.', 'success');
      await load();
    });
  }

  function removeContact(id: number) {
    void run(`contact:${id}`, async () => {
      await api(`/api/lender/institution/contacts/${id}`, { method: 'DELETE' });
      toast('Contact removed.', 'success');
      await load();
    });
  }

  function uploadDoc(event: FormEvent) {
    event.preventDefault();
    const file = fileRef.current?.files?.[0];
    if (!file) { toast('Choose a document file.', 'error'); return; }
    const body = new FormData();
    body.append('file', file);
    body.append('kind', docKind);
    if (docTitle.trim()) body.append('title', docTitle.trim());
    void run('doc', async () => {
      await api('/api/lender/institution/documents', { method: 'POST', body });
      if (fileRef.current) fileRef.current.value = '';
      setDocTitle('');
      toast('Verification document uploaded and scanned.', 'success');
      await load();
    });
  }

  if (loading) return <div className="grid gap-5"><div className="h-36 animate-pulse rounded-[10px] bg-ink/[0.05]" /><div className="h-80 animate-pulse rounded-[10px] bg-ink/[0.05]" /></div>;
  if (error || !data) return <div className="card flex items-center justify-between gap-3 p-5 text-[12.5px] font-bold text-danger-fg"><span>{error || 'Verification details could not load.'}</span><button type="button" onClick={() => void load()} className="btn btn-white btn-sm"><RefreshCw size={13} /> Retry</button></div>;

  const inst = data.institution;
  const statusTone = inst.approvalStatus === 'approved' ? 'border-mint-border bg-mint-bg text-mint-fg' : inst.approvalStatus === 'suspended' ? 'border-danger-border bg-danger-bg text-danger-fg' : 'border-warn-border bg-warn-bg text-warn-fg';

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow text-ink/40">Lender verification</p>
          <h1 className="mt-2 text-[32px] font-extrabold leading-[1.03] tracking-[-0.045em] sm:text-[38px]">Verify your institution.</h1>
          <p className="mt-2 max-w-[620px] text-[13px] font-medium leading-relaxed text-ink/50">Borrowers trust verified lenders. Vouch operations checks your business identity, licence, and approved contact persons before you can claim first looks or bid.</p>
        </div>
        <button type="button" onClick={() => void load()} className="btn btn-white btn-sm"><RefreshCw size={13} /> Refresh</button>
      </div>

      <div className={`flex flex-wrap items-start justify-between gap-3 rounded-[10px] border p-4 sm:p-5 ${statusTone}`}>
        <div className="flex items-start gap-3">
          {inst.approvalStatus === 'approved' ? <BadgeCheck size={22} className="mt-0.5 shrink-0" /> : <CircleAlert size={22} className="mt-0.5 shrink-0" />}
          <div>
            <p className="text-[15px] font-extrabold tracking-[-0.02em]">
              {inst.approvalStatus === 'approved' ? `${inst.name} is a verified lender` : inst.approvalStatus === 'suspended' ? `${inst.name} is suspended` : 'Verification is pending review'}
            </p>
            <p className="mt-1 text-[12px] font-semibold leading-relaxed opacity-85">
              {inst.approvalStatus === 'approved' ? 'You can claim first looks, unlock borrower documents, and submit live proposals.' : inst.approvalStatus === 'suspended' ? `Reason: ${inst.suspendedReason || 'Contact Vouch operations.'}` : inst.verificationNotes || 'Complete every requirement below. Vouch operations reviews submitted profiles during working hours.'}
            </p>
            {inst.submittedAt && <p className="mt-1.5 text-[11px] font-bold opacity-70">Submitted {dateTime(inst.submittedAt)}{inst.reviewedAt ? ` · Reviewed ${dateShort(inst.reviewedAt)}` : ''}</p>}
          </div>
        </div>
        <div className="flex gap-2">
          <span className="rounded-[5px] bg-white/65 px-2.5 py-1 text-[10px] font-extrabold uppercase tracking-[0.08em]">{inst.approvalStatus}</span>
        </div>
      </div>

      {!canManage && (
        <div className="flex items-start gap-2.5 rounded-[10px] border border-warn-border bg-warn-bg px-4 py-3.5 text-[12px] font-bold leading-relaxed text-warn-fg">
          <CircleAlert size={17} className="mt-0.5 shrink-0" />
          Your role can view verification details, but only a role with the manage permission can change them.
        </div>
      )}

      <section className="card p-5 sm:p-6">
        <p className="eyebrow flex items-center gap-1.5 text-ink/40"><ShieldCheck size={13} /> Requirements</p>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {inst.requirements.map((item) => (
            <li key={item.key} className={`flex items-center gap-2 rounded-[6px] border px-3 py-2.5 text-[12px] font-bold ${item.met ? 'border-mint-border bg-mint-bg text-mint-fg' : 'border-ink/10 bg-white text-ink/55'}`}>
              {item.met ? <CircleCheck size={15} className="shrink-0" /> : <span className="h-3.5 w-3.5 shrink-0 rounded-full border border-ink/20" />} {item.label}
            </li>
          ))}
        </ul>
        {inst.approvalStatus === 'approved' && (
          <p className="mt-3 text-[11.5px] font-medium text-ink/45">Changing your registered legal name, registration number, licence, tax ID, or country reopens review.</p>
        )}
      </section>

      {canManage && (<form onSubmit={saveIdentity} className="card p-5 sm:p-6">
        <p className="eyebrow flex items-center gap-1.5 text-ink/40"><Building2 size={13} /> Business identity</p>
        <h2 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">Registered institution details</h2>
        <div className="mt-4 grid gap-3.5 sm:grid-cols-2">
          <div className="sm:col-span-2"><label htmlFor="ver-legal" className="label">Registered legal name</label><input id="ver-legal" className="input py-2.5 text-[13px]" value={form.legalName} onChange={(event) => setForm({ ...form, legalName: event.target.value })} required /></div>
          <div><label htmlFor="ver-reg" className="label">Business registration number</label><input id="ver-reg" className="input py-2.5 text-[13px]" value={form.registrationNo} onChange={(event) => setForm({ ...form, registrationNo: event.target.value })} placeholder="PACRA registration" /></div>
          <div><label htmlFor="ver-license" className="label">Lending licence or exemption reference</label><input id="ver-license" className="input py-2.5 text-[13px]" value={form.licenseNo} onChange={(event) => setForm({ ...form, licenseNo: event.target.value })} placeholder="Bank of Zambia licence or exemption" /></div>
          <div><label htmlFor="ver-tax" className="label">Tax identification number (TPIN)</label><input id="ver-tax" className="input py-2.5 text-[13px]" value={form.taxId} onChange={(event) => setForm({ ...form, taxId: event.target.value })} /></div>
          <div><label htmlFor="ver-country" className="label">Country</label><input id="ver-country" className="input py-2.5 text-[13px]" value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} /></div>
          <div><label htmlFor="ver-city" className="label">City</label><input id="ver-city" className="input py-2.5 text-[13px]" value={form.city} onChange={(event) => setForm({ ...form, city: event.target.value })} placeholder="Lusaka" /></div>
          <div><label htmlFor="ver-website" className="label">Website</label><input id="ver-website" className="input py-2.5 text-[13px]" value={form.website} onChange={(event) => setForm({ ...form, website: event.target.value })} placeholder="https://" /></div>
          <div className="sm:col-span-2"><label htmlFor="ver-address" className="label">Registered address</label><input id="ver-address" className="input py-2.5 text-[13px]" value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></div>
          <div><label htmlFor="ver-email" className="label">Institution contact email</label><input id="ver-email" type="email" className="input py-2.5 text-[13px]" value={form.contactEmail} onChange={(event) => setForm({ ...form, contactEmail: event.target.value })} /></div>
          <div><label htmlFor="ver-phone" className="label">Institution contact phone</label><input id="ver-phone" type="tel" className="input py-2.5 text-[13px]" value={form.contactPhone} onChange={(event) => setForm({ ...form, contactPhone: event.target.value })} placeholder="+260..." /></div>
        </div>
        <button type="submit" disabled={busy === 'identity'} className="btn btn-primary btn-sm mt-4">{busy === 'identity' ? 'Saving…' : 'Save business details'}</button>
      </form>)}

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="card p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><UserCheck size={13} /> Approved contact persons</p>
          <h2 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">People Vouch can verify</h2>
          <ul className="mt-3 space-y-2">
            {inst.contacts.map((person) => (
              <li key={person.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-ink/[0.08] bg-white px-3 py-2.5">
                <div>
                  <p className="text-[12.5px] font-extrabold">{person.name} {person.roleTitle && <span className="font-semibold text-ink/45">· {person.roleTitle}</span>}</p>
                  <p className="text-[11px] font-semibold text-ink/45">{person.email || 'No email'}{person.phone ? ` · ${person.phone}` : ''}{person.idNumber ? ` · ID ${person.idNumber}` : ''}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className={`rounded-[5px] px-2 py-0.5 text-[9.5px] font-extrabold uppercase tracking-[0.08em] ${person.approved ? 'bg-mint-bg text-mint-fg' : 'bg-warn-bg text-warn-fg'}`}>{person.approved ? 'Approved' : 'Pending'}</span>
                  {canManage && !person.approved && <button type="button" onClick={() => removeContact(person.id)} disabled={busy === `contact:${person.id}`} className="btn btn-ghost btn-sm text-danger-fg" aria-label={`Remove ${person.name}`}><Trash2 size={13} /></button>}
                </div>
              </li>
            ))}
            {inst.contacts.length === 0 && <li className="text-[12px] font-medium text-ink/45">No contact person listed yet.</li>}
          </ul>
          {canManage && (<form onSubmit={addContact} className="mt-4 space-y-3 border-t border-ink/[0.07] pt-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div><label htmlFor="con-name" className="label">Full name</label><input id="con-name" className="input py-2.5 text-[13px]" value={contact.name} onChange={(event) => setContact({ ...contact, name: event.target.value })} required /></div>
              <div><label htmlFor="con-role" className="label">Role</label><input id="con-role" className="input py-2.5 text-[13px]" value={contact.roleTitle} onChange={(event) => setContact({ ...contact, roleTitle: event.target.value })} placeholder="Credit manager" /></div>
              <div><label htmlFor="con-email" className="label">Email</label><input id="con-email" type="email" className="input py-2.5 text-[13px]" value={contact.email} onChange={(event) => setContact({ ...contact, email: event.target.value })} /></div>
              <div><label htmlFor="con-phone" className="label">Phone</label><input id="con-phone" type="tel" className="input py-2.5 text-[13px]" value={contact.phone} onChange={(event) => setContact({ ...contact, phone: event.target.value })} placeholder="+260..." /></div>
              <div className="sm:col-span-2"><label htmlFor="con-id" className="label">NRC or passport number</label><input id="con-id" className="input py-2.5 text-[13px]" value={contact.idNumber} onChange={(event) => setContact({ ...contact, idNumber: event.target.value })} /></div>
            </div>
            <button type="submit" disabled={busy === 'contact'} className="btn btn-outline btn-sm"><Plus size={14} /> {busy === 'contact' ? 'Adding…' : 'Add contact person'}</button>
          </form>)}
        </section>

        <section className="card p-5 sm:p-6">
          <p className="eyebrow flex items-center gap-1.5 text-ink/40"><FileText size={13} /> Verification documents</p>
          <h2 className="mt-1.5 text-[19px] font-extrabold tracking-[-0.03em]">Licence and registration files</h2>
          <p className="mt-1.5 text-[12px] font-medium text-ink/50">Files are scanned for malware and encrypted at rest. Only Vouch operations can open them.</p>
          <ul className="mt-3 space-y-2">
            {inst.documents.map((doc) => (
              <li key={doc.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-ink/[0.08] bg-white px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-[12.5px] font-extrabold">{doc.title}</p>
                  <p className="text-[11px] font-semibold text-ink/45">{doc.kind.replace('_', ' ')} · {doc.originalName} · scanned {doc.scanStatus} · {dateShort(doc.createdAt)}</p>
                </div>
                <a href={`/api/institution-documents/${doc.id}/file`} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">View</a>
              </li>
            ))}
            {inst.documents.length === 0 && <li className="text-[12px] font-medium text-ink/45">No verification document uploaded yet.</li>}
          </ul>
          {canManage && (<form onSubmit={uploadDoc} className="mt-4 space-y-3 border-t border-ink/[0.07] pt-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="doc-kind" className="label">Document type</label>
                <select id="doc-kind" className="input py-2.5 text-[13px]" value={docKind} onChange={(event) => setDocKind(event.target.value)}>
                  <option value="business_registration">Business registration</option>
                  <option value="tax_clearance">Tax clearance</option>
                  <option value="license">Lending licence</option>
                  <option value="bank_statement">Bank statement</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div><label htmlFor="doc-title" className="label">Title <span className="normal-case tracking-normal text-ink/30">(optional)</span></label><input id="doc-title" className="input py-2.5 text-[13px]" value={docTitle} onChange={(event) => setDocTitle(event.target.value)} maxLength={100} /></div>
            </div>
            <div><label htmlFor="doc-file" className="label">File (PDF, JPG, PNG, DOCX, max 4 MB)</label><input id="doc-file" ref={fileRef} type="file" className="input py-2.5 text-[13px]" accept=".pdf,.png,.jpg,.jpeg,.webp,.docx" required /></div>
            <button type="submit" disabled={busy === 'doc'} className="btn btn-primary btn-sm"><Upload size={14} /> {busy === 'doc' ? 'Uploading…' : 'Upload document'}</button>
          </form>)}
        </section>
      </div>
    </div>
  );
}
