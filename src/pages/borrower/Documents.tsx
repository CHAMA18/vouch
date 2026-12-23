import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Banknote, CircleAlert, Eye, FileCheck2, FileText, Handshake, History, Plus, ReceiptText, ShieldCheck, Sparkles, Trash2, UploadCloud, X,
} from 'lucide-react';
import { Badge, Button, Modal, PageLoader, SectionEmpty } from '../../components/ui';
import { useToast } from '../../context/ToastContext';
import { api, errorMessage } from '../../lib/api';
import { dateShort, dateTime, formatBytes, kindLabel, timeAgo } from '../../lib/format';
import { openDocument } from '../../lib/docs';
import type { DocumentKind, DocumentMeta } from '../../lib/types';

const KIND_OPTIONS: { value: DocumentKind; label: string; hint: string }[] = [
  { value: 'payslip', label: 'Payslip', hint: 'Proof of regular pay' },
  { value: 'contract', label: 'Contract', hint: 'Employment or work contract' },
  { value: 'deal', label: 'Signed deal', hint: 'Client agreement or invoice' },
  { value: 'bank_statement', label: 'Bank statement', hint: 'Business or personal account' },
  { value: 'other', label: 'Other', hint: 'Supporting document' },
];

const FILTERS: { value: 'all' | DocumentKind; label: string }[] = [
  { value: 'all', label: 'All files' },
  { value: 'payslip', label: 'Payslips' },
  { value: 'contract', label: 'Contracts' },
  { value: 'deal', label: 'Signed deals' },
  { value: 'bank_statement', label: 'Statements' },
  { value: 'other', label: 'Other' },
];

const DOC_STYLE: Record<DocumentKind, { bg: string; icon: typeof FileText }> = {
  payslip: { bg: 'bg-lime text-ink', icon: Banknote },
  contract: { bg: 'bg-sky text-ink', icon: FileText },
  deal: { bg: 'bg-peach text-ink', icon: Handshake },
  bank_statement: { bg: 'bg-lavender text-ink', icon: ReceiptText },
  other: { bg: 'bg-ink/[0.07] text-ink/60', icon: FileCheck2 },
};

const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED_EXT = ['.pdf', '.png', '.jpg', '.jpeg', '.webp'];
const PROOF_MONTHS = 3;
const AUTO_KIND = { value: 'auto' as const, label: 'Detect automatically', hint: 'AI scanner picks the type' };
const KIND_TILES = [AUTO_KIND, ...KIND_OPTIONS];

type UploadKind = 'auto' | DocumentKind;

interface SelectedFile { id: string; file: File; kind: UploadKind }

interface VaultInfo {
  maxFiles: number; maxBytes: number; linkTtlSeconds: number; encryption: string; scanEngine: string; keyConfigured: boolean;
  aiScanner?: { configured: boolean; engine: string; model: string };
}

function periodLabel(period?: string | null) {
  if (!period || !/^\d{4}-\d{2}$/.test(period)) return '';
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function fieldLabel(key: string) {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^./, (char) => char.toUpperCase());
}

function ProofNeed({ label, have, hint }: { label: string; have: number; hint: string }) {
  const done = have >= PROOF_MONTHS;
  return (
    <div className={`flex items-center gap-2.5 rounded-[6px] border px-3 py-2.5 ${done ? 'border-moss/25 bg-mint-bg text-mint-fg' : 'border-ink/10 bg-white text-ink'}`}>
      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${done ? 'bg-moss text-white' : 'bg-ink/[0.06] text-ink/35'}`}>
        {done ? <FileCheck2 size={12} /> : <span className="num text-[10px] font-extrabold">{have}/{PROOF_MONTHS}</span>}
      </span>
      <span className="min-w-0">
        <span className="block text-[11.5px] font-extrabold tracking-[-0.01em]">{label}</span>
        <span className={`mt-0.5 block text-[10px] font-semibold ${done ? 'text-mint-fg/70' : 'text-ink/40'}`}>{done ? 'Complete' : hint}</span>
      </span>
    </div>
  );
}

interface ActivityEntry {
  id: number; action: string; actorRole: string; actorName: string; ip: string; createdAt: string; metadata: Record<string, unknown>;
}

export default function Documents() {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [documents, setDocuments] = useState<DocumentMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<'all' | DocumentKind>('all');
  const [uploadOpen, setUploadOpen] = useState(searchParams.get('upload') === '1');
  const [deleting, setDeleting] = useState<DocumentMeta | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [vault, setVault] = useState<VaultInfo | null>(null);
  const [activityDoc, setActivityDoc] = useState<DocumentMeta | null>(null);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);

  // Upload form
  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [batchKind, setBatchKind] = useState<UploadKind>('auto');
  const [title, setTitle] = useState('');
  const [dragOver, setDragOver] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const result = await api<{ documents: DocumentMeta[]; vault?: VaultInfo }>('/api/documents');
      setDocuments(result.documents);
      if (result.vault) setVault(result.vault);
      setError('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (searchParams.get('upload') === '1') setUploadOpen(true);
  }, [searchParams]);

  function closeUpload() {
    if (uploading) return;
    setUploadOpen(false);
    setUploadError('');
    setFiles([]);
    setTitle('');
    setBatchKind('auto');
    if (searchParams.get('upload') === '1') {
      const next = new URLSearchParams(searchParams);
      next.delete('upload');
      setSearchParams(next, { replace: true });
    }
  }

  function openUpload() {
    setUploadError('');
    setUploadOpen(true);
  }

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: documents.length };
    for (const doc of documents) map[doc.kind] = (map[doc.kind] || 0) + 1;
    return map;
  }, [documents]);

  const visible = filter === 'all' ? documents : documents.filter((doc) => doc.kind === filter);
  const totalBytes = documents.reduce((sum, doc) => sum + doc.sizeBytes, 0);
  const typeCount = new Set(documents.map((doc) => doc.kind)).size;
  const payslipCount = documents.filter((doc) => doc.kind === 'payslip').length;
  const statementCount = documents.filter((doc) => doc.kind === 'bank_statement').length;
  const vaultCapacity = Math.max(0, 30 - documents.length);
  const aiScannerConfigured = Boolean(vault?.aiScanner?.configured);

  function setKindForAll(nextKind: UploadKind) {
    setBatchKind(nextKind);
    setFiles((current) => current.map((item) => ({ ...item, kind: nextKind })));
  }

  function pickFiles(list: FileList | File[] | null | undefined) {
    const incoming = Array.from(list || []);
    if (!incoming.length) return;
    setUploadError('');
    const problems: string[] = [];
    const next = [...files];
    for (const candidate of incoming) {
      const lower = candidate.name.toLowerCase();
      if (!ALLOWED_EXT.some((ext) => lower.endsWith(ext))) {
        problems.push(`${candidate.name}: choose a PDF, PNG, JPG, or WebP file.`);
        continue;
      }
      if (candidate.size > MAX_BYTES) {
        problems.push(`${candidate.name} is larger than 4 MB. Choose a smaller file.`);
        continue;
      }
      if (next.some((item) => item.file.name === candidate.name && item.file.size === candidate.size)) continue;
      if (next.length >= vaultCapacity) {
        problems.push(`Your vault can hold ${vaultCapacity} more document${vaultCapacity === 1 ? '' : 's'}.`);
        break;
      }
      next.push({ id: `${Date.now()}-${Math.random().toString(36).slice(2)}`, file: candidate, kind: batchKind });
    }
    setFiles(next);
    if (problems.length) setUploadError(problems.slice(0, 2).join(' '));
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    pickFiles(event.dataTransfer.files);
  }

  function removeFile(id: string) {
    setFiles((current) => current.filter((item) => item.id !== id));
  }

  async function handleUpload(event: FormEvent) {
    event.preventDefault();
    setUploadError('');
    if (files.length === 0) {
      setUploadError('Choose a file to upload first.');
      return;
    }
    if (files.length > vaultCapacity) {
      setUploadError(`Your vault can hold ${vaultCapacity} more document${vaultCapacity === 1 ? '' : 's'}. Remove some files first.`);
      return;
    }
    setUploading(true);
    setUploadProgress({ done: 0, total: files.length });
    const added: DocumentMeta[] = [];
    const failed: { id: string; name: string; message: string }[] = [];
    for (const [index, item] of files.entries()) {
      setUploadProgress({ done: index, total: files.length });
      try {
        const form = new FormData();
        form.append('file', item.file);
        form.append('kind', item.kind);
        if (files.length === 1 && title.trim()) form.append('title', title.trim());
        const result = await api<{ document: DocumentMeta }>('/api/documents', { method: 'POST', body: form });
        added.push(result.document);
      } catch (err) {
        failed.push({ id: item.id, name: item.file.name, message: errorMessage(err) });
      }
    }
    setUploadProgress({ done: files.length, total: files.length });
    if (added.length) setDocuments((current) => [...added.slice().reverse(), ...current]);
    if (failed.length === 0) {
      const aiCount = added.filter((doc) => doc.aiScan?.engine === 'ai').length;
      if (added.length === 1) {
        const scanned = added[0].aiScan?.engine === 'ai' && added[0].aiScan.summary ? ` AI scan: ${added[0].aiScan.summary}` : '';
        toast(`${kindLabel(added[0].kind)} added to your vault.${scanned}`, 'success');
      } else {
        toast(`${added.length} documents added to your vault.${aiCount ? ` AI scan read ${aiCount} of ${added.length} files.` : ''}`, 'success');
      }
      setFiles([]);
      setTitle('');
      setBatchKind('auto');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setUploadProgress(null);
      setUploading(false);
      closeUpload();
      return;
    }
    const failedIds = new Set(failed.map((item) => item.id));
    setFiles((current) => current.filter((item) => failedIds.has(item.id)));
    setUploadError(`${added.length ? `${added.length} uploaded. ` : ''}${failed.length} file${failed.length === 1 ? '' : 's'} failed: ${failed[0].name} — ${failed[0].message}`);
    setUploadProgress(null);
    setUploading(false);
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await api(`/api/documents/${deleting.id}`, { method: 'DELETE' });
      setDocuments((current) => current.filter((doc) => doc.id !== deleting.id));
      toast('Document removed from your vault.', 'success');
      setDeleting(null);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function requestDeletion(doc: DocumentMeta) {
    setDeleteBusy(true);
    try {
      const res = await api<{ deleted: boolean; queued: boolean; message?: string }>(`/api/documents/${doc.id}/deletion-request`, { method: 'POST' });
      if (res.deleted) setDocuments((current) => current.filter((item) => item.id !== doc.id));
      else toast(res.message || 'Deletion is queued for the next retention cleanup run.', 'success');
      if (res.deleted) toast('Document removed from your vault.', 'success');
      setDeleting(null);
      await load();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setDeleteBusy(false);
    }
  }

  async function openActivity(doc: DocumentMeta) {
    setActivityDoc(doc);
    setActivity([]);
    setActivityLoading(true);
    try {
      const res = await api<{ activity: ActivityEntry[] }>(`/api/documents/${doc.id}/activity`);
      setActivity(res.activity);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setActivityLoading(false);
    }
  }

  if (loading) return <PageLoader label="Opening your vault" />;

  return (
    <div>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-ink/40">Private vault</p>
          <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.05em] sm:text-[42px]">
            Your proof, <span className="display text-[1.12em] font-normal italic tracking-[-0.02em]">under lock and key.</span>
          </h1>
          <p className="mt-3 max-w-xl text-[14px] font-medium leading-relaxed text-ink/50">
            Upload three months of payslips and three months of bank statements once. Attach them to any request, and control exactly what each lender can open.
          </p>
        </div>
        <Button onClick={openUpload} className="shrink-0 self-start sm:self-auto">
          <UploadCloud size={17} /> Upload document
        </Button>
      </div>

      <div className="mt-7 grid gap-4 sm:grid-cols-3">
        <div className="card flex items-center gap-4 p-5">
          <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-night text-lime"><FileText size={19} /></span>
          <div>
            <p className="num text-[24px] font-extrabold leading-none tracking-[-0.04em]">{documents.length}</p>
            <p className="mt-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ink/40">{documents.length === 1 ? 'Document' : 'Documents'} on file</p>
          </div>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-lime text-ink"><FileCheck2 size={19} /></span>
          <div>
            <p className="num text-[24px] font-extrabold leading-none tracking-[-0.04em]">{typeCount}</p>
            <p className="mt-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ink/40">Proof {typeCount === 1 ? 'type' : 'types'}</p>
          </div>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <span className="flex h-11 w-11 items-center justify-center rounded-[6px] bg-sky text-ink"><ShieldCheck size={19} /></span>
          <div>
            <p className="num text-[24px] font-extrabold leading-none tracking-[-0.04em]">{formatBytes(totalBytes)}</p>
            <p className="mt-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-ink/40">Stored privately</p>
          </div>
        </div>
      </div>

      <div className="mt-4 rounded-[10px] border border-ink/[0.07] bg-white/60 p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="eyebrow text-ink/40">Your proof pack</p>
            <p className="mt-1.5 text-[14px] font-extrabold tracking-[-0.02em]">Lenders ask for three months of payslips and bank statements.</p>
          </div>
          {(payslipCount < PROOF_MONTHS || statementCount < PROOF_MONTHS) && (
            <Button onClick={openUpload} className="shrink-0 self-start sm:self-auto"><Plus size={15} /> Add missing files</Button>
          )}
        </div>
        <div className="mt-3.5 grid gap-2.5 sm:grid-cols-2">
          <ProofNeed label={`Payslips · ${Math.min(payslipCount, PROOF_MONTHS)} of ${PROOF_MONTHS} months`} have={payslipCount} hint={`Add ${PROOF_MONTHS - Math.min(payslipCount, PROOF_MONTHS)} more payslip${PROOF_MONTHS - Math.min(payslipCount, PROOF_MONTHS) === 1 ? '' : 's'}`} />
          <ProofNeed label={`Bank statements · ${Math.min(statementCount, PROOF_MONTHS)} of ${PROOF_MONTHS} months`} have={statementCount} hint={`Add ${PROOF_MONTHS - Math.min(statementCount, PROOF_MONTHS)} more statement${PROOF_MONTHS - Math.min(statementCount, PROOF_MONTHS) === 1 ? '' : 's'}`} />
        </div>
        <p className="mt-3 flex items-start gap-2 text-[11px] font-medium leading-relaxed text-ink/45">
          <Sparkles size={13} className="mt-0.5 shrink-0 text-moss" />
          {aiScannerConfigured
            ? `The AI scanner (${vault?.aiScanner?.model}) reads each file, picks the proof type and month, and fills the title. You can add several files at once.`
            : 'The AI scanner is not set up on this server yet. A basic scan reads each file name to pick the proof type and month.'}
        </p>
      </div>

      {!aiScannerConfigured && (
        <div className="mt-3 rounded-[6px] border border-warn-border bg-warn-bg px-4 py-3 text-[11.5px] font-semibold leading-relaxed text-warn-fg" role="status">
          AI scanning is off right now. Files are still checked for malware and encrypted, but the type and month are read from the file name only. Check each file before you attach it to a request.
        </div>
      )}

      <div className="mt-3 flex flex-col gap-3 rounded-[10px] border border-ink/[0.07] bg-white/45 px-5 py-4 text-[12px] font-semibold text-ink/50 sm:flex-row sm:items-center sm:justify-between">
        <span className="flex items-start gap-2.5 sm:items-center"><ShieldCheck size={16} className="mt-0.5 shrink-0 text-moss sm:mt-0" /> Lenders cannot browse your vault. Files unlock only through the rules of the request you attach them to.</span>
        <span className="shrink-0 text-[10.5px] font-extrabold uppercase tracking-[0.1em] text-ink/35">PDF · PNG · JPG · WebP · 4 MB max</span>
      </div>

      {vault && (
        <div className={`mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-[6px] border px-4 py-3 text-[11px] font-semibold ${vault.keyConfigured ? 'border-ink/[0.07] bg-white/35 text-ink/50' : 'border-warn-border bg-warn-bg text-warn-fg'}`}>
          <span><strong className="font-extrabold">Encryption:</strong> {vault.encryption}</span>
          <span><strong className="font-extrabold">Malware scan:</strong> {vault.scanEngine}</span>
          <span><strong className="font-extrabold">AI scanner:</strong> {vault.aiScanner?.configured ? `active · ${vault.aiScanner.model}` : 'not set up yet'}</span>
          <span><strong className="font-extrabold">Links:</strong> expire after {Math.round(vault.linkTtlSeconds / 60)} min</span>
          <span><strong className="font-extrabold">Previews:</strong> watermarked with your name</span>
          {!vault.keyConfigured && <span className="font-extrabold">Vault key is not configured on this server yet.</span>}
        </div>
      )}

      <div className="mt-7 flex items-center justify-between gap-4">
        <div className="no-scrollbar -mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {FILTERS.map((item) => {
            const active = filter === item.value;
            const count = counts[item.value] || 0;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => setFilter(item.value)}
                className={`flex shrink-0 items-center gap-2 rounded-full px-3.5 py-2 text-[12px] font-extrabold transition ${
                  active ? 'bg-ink text-cream shadow-sm' : 'border border-ink/10 bg-white/60 text-ink/55 hover:border-ink/25 hover:text-ink'
                }`}
              >
                {item.label}
                <span className={`num rounded-full px-1.5 py-0.5 text-[9.5px] ${active ? 'bg-white/15 text-cream' : 'bg-ink/[0.06] text-ink/45'}`}>{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="mt-5 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg">
          <CircleAlert size={17} className="mt-0.5 shrink-0" /><span>{error}</span>
        </div>
      )}

      {documents.length === 0 && !error ? (
        <div className="mt-5">
          <SectionEmpty
            icon={<UploadCloud size={22} />}
            title="Your vault is empty."
            body="Start with three months of payslips and three months of bank statements. Drop all six files at once and the AI scanner sorts them."
            action={<Button onClick={openUpload}><Plus size={16} /> Upload your first documents</Button>}
          />
        </div>
      ) : visible.length === 0 ? (
        <div className="mt-5">
          <SectionEmpty icon={<FileText size={21} />} title="No files in this category." body="Try another filter, or add a document of this type to keep your proof pack complete." />
        </div>
      ) : (
        <div className="mt-2 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((doc) => {
            const style = DOC_STYLE[doc.kind] || DOC_STYLE.other;
            const Icon = style.icon;
            return (
              <article key={doc.id} className="card group flex flex-col p-5 transition duration-300 hover:-translate-y-0.5 hover:shadow-soft">
                <div className="flex items-start justify-between gap-3">
                  <span className={`flex h-12 w-12 items-center justify-center rounded-[6px] ${style.bg}`}><Icon size={21} strokeWidth={2.1} /></span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone="outline">{kindLabel(doc.kind)}</Badge>
                    <button
                      type="button"
                      onClick={() => setDeleting(doc)}
                      className="flex h-8 w-8 items-center justify-center rounded-full text-ink/25 transition hover:bg-coral-soft hover:text-coral-soft-fg"
                      aria-label={`Delete ${doc.title}`}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                <h3 className="mt-5 text-[16px] font-extrabold leading-snug tracking-[-0.025em]">{doc.title}</h3>
                <p className="mt-1 truncate font-mono text-[10.5px] text-ink/35" title={doc.originalName}>{doc.originalName}</p>

                {doc.aiScan && doc.aiScan.ok && (
                  <div className="mt-3.5 rounded-[6px] border border-ink/[0.07] bg-paper px-2.5 py-2 text-[10.5px] font-semibold leading-relaxed text-ink/55">
                    <p className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-[0.07em] text-ink/50">
                      <Sparkles size={11} className="text-moss" /> {doc.aiScan.engine === 'ai' ? 'AI scan' : 'Basic scan'}
                      {doc.aiScan.period ? ` · ${periodLabel(doc.aiScan.period)}` : ''}
                    </p>
                    {(doc.aiScan.issuer || doc.aiScan.summary) && (
                      <p className="mt-0.5">{[doc.aiScan.issuer, doc.aiScan.summary].filter(Boolean).join(' · ')}</p>
                    )}
                    {doc.aiScan.fields && Object.keys(doc.aiScan.fields).length > 0 && (
                      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-ink/[0.06] pt-2">
                        {Object.entries(doc.aiScan.fields).slice(0, 8).map(([key, value]) => (
                          <div key={key} className="min-w-0">
                            <dt className="truncate text-[9px] font-extrabold uppercase tracking-[0.08em] text-ink/40">{fieldLabel(key)}</dt>
                            <dd className="truncate text-[10.5px] font-bold text-ink/70" title={value}>{value}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    {doc.aiScan.error && <p className="mt-0.5 text-warn-fg">{doc.aiScan.error}</p>}
                  </div>
                )}

                <div className="mt-4 flex items-center justify-between gap-3 border-t border-ink/[0.07] pt-3.5 text-[10.5px] font-bold text-ink/40">
                  <span>{formatBytes(doc.sizeBytes)} · {doc.mimeType.includes('pdf') ? 'PDF' : 'Image'} · scanned {doc.scanStatus || 'clean'}</span>
                  <span>Added {dateShort(doc.createdAt)}</span>
                </div>
                {doc.retentionUntil && <p className="mt-2 text-[10px] font-semibold text-ink/35">Keep until {dateShort(doc.retentionUntil)}{doc.deletionRequestedAt ? ' · deletion requested' : ''}</p>}

                <div className="mt-4 flex items-center gap-2">
                  <button type="button" onClick={() => void openDocument(doc.id).catch((err) => toast(errorMessage(err), 'error'))} className="btn btn-white btn-sm flex-1">
                    <Eye size={14} /> View file
                  </button>
                  <button type="button" onClick={() => void openActivity(doc)} className="flex h-9 w-9 items-center justify-center rounded-full border border-ink/10 bg-white text-ink/45 transition hover:border-ink/25 hover:text-ink" title="Access log" aria-label={`Access log for ${doc.title}`}>
                    <History size={15} />
                  </button>
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-green-soft text-green-soft-fg" title="Encrypted on file">
                    <FileCheck2 size={15} />
                  </span>
                </div>
              </article>
            );
          })}
        </div>
      )}

      <div className="mt-6 flex items-center gap-2 px-1 text-[11.5px] font-medium text-ink/40">
        <ShieldCheck size={14} /> Need a fresh file for a new request? <Link to="/app/requests/new" className="font-extrabold text-ink underline decoration-ink/20 underline-offset-4 hover:decoration-ink">Build a request →</Link>
      </div>

      {/* Upload modal */}
      <Modal
        open={uploadOpen}
        onClose={closeUpload}
        eyebrow="Secure upload"
        title="Add to your vault."
        maxWidth="max-w-[580px]"
      >
        <form onSubmit={(event) => void handleUpload(event)} noValidate>
          <div className="mb-4 rounded-[8px] border border-ink/[0.08] bg-paper px-3.5 py-3">
            <p className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-ink/45">Lenders ask for three months of each</p>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <ProofNeed label={`Payslips · ${Math.min(payslipCount, PROOF_MONTHS)} of ${PROOF_MONTHS}`} have={payslipCount} hint="Add 3 months of payslips" />
              <ProofNeed label={`Bank statements · ${Math.min(statementCount, PROOF_MONTHS)} of ${PROOF_MONTHS}`} have={statementCount} hint="Add 3 months of statements" />
            </div>
            <p className="mt-2 text-[10.5px] font-medium leading-relaxed text-ink/45">Drop all six files at once. The scanner sorts each file, then you can check the result.</p>
          </div>

          <div
            onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') fileInputRef.current?.click(); }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-[10px] border-2 border-dashed px-5 py-7 text-center transition ${
              dragOver ? 'border-ink bg-lime-soft/60' : files.length ? 'border-ink/25 bg-white' : 'border-ink/15 bg-white/55 hover:border-ink/35 hover:bg-white'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
              onChange={(event) => { pickFiles(event.target.files); event.target.value = ''; }}
            />
            {files.length > 0 ? (
              <>
                <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-lime text-ink"><FileCheck2 size={21} /></span>
                <p className="mt-3 text-[14px] font-extrabold tracking-[-0.015em]">{files.length} file{files.length === 1 ? '' : 's'} ready to add</p>
                <p className="mt-1 text-[11.5px] font-semibold text-ink/45">Click or drop to add more files · {vaultCapacity - files.length} space{vaultCapacity - files.length === 1 ? '' : 's'} left in your vault</p>
              </>
            ) : (
              <>
                <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-night text-lime"><UploadCloud size={22} /></span>
                <p className="mt-3 text-[14px] font-extrabold tracking-[-0.015em]">Drop your files here, or click to browse</p>
                <p className="mt-1 text-[11.5px] font-semibold text-ink/45">Add several files at once · PDF, PNG, JPG, or WebP · up to 4 MB each</p>
              </>
            )}
          </div>

          {files.length > 0 && (
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between px-0.5">
                <span className="label mb-0">{files.length} file{files.length === 1 ? '' : 's'} selected</span>
                {files.length > 1 && !uploading && (
                  <button type="button" onClick={() => { setFiles([]); setUploadError(''); }} className="text-[11px] font-extrabold text-ink/45 underline underline-offset-2 hover:text-ink">Clear all</button>
                )}
              </div>
              <div className="max-h-[190px] space-y-2 overflow-y-auto pr-0.5">
                {files.map((item) => (
                  <div key={item.id} className="flex items-center gap-2 rounded-[6px] border border-ink/10 bg-white px-2.5 py-2">
                    <FileText size={15} className="shrink-0 text-ink/35" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12px] font-extrabold tracking-[-0.01em]">{item.file.name}</p>
                      <p className="mt-0.5 text-[10px] font-semibold text-ink/40">{formatBytes(item.file.size)}</p>
                    </div>
                    <select
                      aria-label={`Proof type for ${item.file.name}`}
                      value={item.kind}
                      disabled={uploading}
                      onChange={(event) => { const value = event.target.value as UploadKind; setFiles((current) => current.map((entry) => entry.id === item.id ? { ...entry, kind: value } : entry)); }}
                      className="shrink-0 rounded-[5px] border border-ink/15 bg-paper px-1.5 py-1 text-[10.5px] font-bold text-ink outline-none focus:border-ink/40"
                    >
                      <option value="auto">{aiScannerConfigured ? 'AI detect' : 'Auto-detect'}</option>
                      {KIND_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                    </select>
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => removeFile(item.id)}
                      aria-label={`Remove ${item.file.name}`}
                      className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink/35 transition hover:bg-ink/[0.06] hover:text-ink disabled:opacity-40"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="mt-5">
            <span className="label">What kind of proof is this? <span className="normal-case tracking-normal text-ink/30">(applies to all files)</span></span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {KIND_TILES.map((option) => {
                const active = batchKind === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={uploading}
                    onClick={() => setKindForAll(option.value)}
                    className={`rounded-[6px] border px-3 py-2.5 text-left transition ${
                      active ? 'border-ink bg-ink text-cream' : 'border-ink/10 bg-white text-ink hover:border-ink/30'
                    }`}
                  >
                    <span className="block text-[12px] font-extrabold tracking-[-0.01em]">{option.label}</span>
                    <span className={`mt-0.5 block text-[10px] font-semibold leading-snug ${active ? 'text-cream/45' : 'text-ink/40'}`}>{option.hint}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {files.length <= 1 && (
            <div className="mt-5">
              <label htmlFor="doc-title" className="label">Document title <span className="normal-case tracking-normal text-ink/30">(optional)</span></label>
              <input
                id="doc-title"
                className="input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. Payslip, November 2026"
                maxLength={100}
              />
            </div>
          )}

          {uploadError && (
            <div className="mt-4 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert">
              <CircleAlert size={17} className="mt-0.5 shrink-0" /><span>{uploadError}</span>
            </div>
          )}

          <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="ghost" onClick={closeUpload} disabled={uploading}>Cancel</Button>
            <Button type="submit" loading={uploading} disabled={files.length === 0}>
              {uploading
                ? `Scanning ${Math.min((uploadProgress?.done ?? 0) + 1, uploadProgress?.total ?? files.length)} of ${uploadProgress?.total ?? files.length}…`
                : files.length > 1 ? `Add ${files.length} files to vault` : 'Add to vault'}
              {!uploading && <UploadCloud size={16} />}
            </Button>
          </div>
          <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[11px] font-semibold text-ink/40">
            <Sparkles size={13} className="text-moss" />
            {aiScannerConfigured
              ? 'Each file is read by the AI scanner, then encrypted and stored privately.'
              : 'AI scanner is not set up yet. A basic scan reads the file name; files are encrypted and stored privately.'}
          </p>
        </form>
      </Modal>

      {/* Delete confirm */}
      <Modal
        open={deleting !== null}
        onClose={() => { if (!deleteBusy) setDeleting(null); }}
        eyebrow="Remove document"
        title="Take this file out of your vault?"
        maxWidth="max-w-md"
      >
        {deleting && (
          <>
            <div className="flex items-center gap-3 rounded-[10px] border border-ink/[0.08] bg-white p-4">
              <span className="flex h-10 w-10 items-center justify-center rounded-[6px] bg-ink/[0.06] text-ink/55"><FileText size={18} /></span>
              <div className="min-w-0">
                <p className="truncate text-[13px] font-extrabold">{deleting.title}</p>
                <p className="mt-0.5 text-[11px] font-semibold text-ink/40">{kindLabel(deleting.kind)} · {formatBytes(deleting.sizeBytes)}</p>
              </div>
            </div>
            <p className="mt-4 text-[13px] font-medium leading-relaxed text-ink/50">
              This removes the encrypted file from your vault for good. Documents attached to a request cannot be removed directly; use a deletion request and Vouch operations will handle it under the retention rules.
            </p>
            <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="ghost" onClick={() => setDeleting(null)} disabled={deleteBusy}>Keep it</Button>
              <Button variant="outline" onClick={() => void requestDeletion(deleting)} disabled={deleteBusy}>Request deletion</Button>
              <Button variant="danger" onClick={() => void confirmDelete()} loading={deleteBusy}>
                {deleteBusy ? 'Removing…' : 'Remove now'} {!deleteBusy && <Trash2 size={15} />}
              </Button>
            </div>
          </>
        )}
      </Modal>

      {/* Access log */}
      <Modal
        open={activityDoc !== null}
        onClose={() => setActivityDoc(null)}
        eyebrow="Document access log"
        title={activityDoc ? activityDoc.title : ''}
        maxWidth="max-w-[560px]"
      >
        {activityDoc && (
          <>
            <p className="text-[12px] font-medium leading-relaxed text-ink/50">Every upload, link, preview, download and deletion is recorded with the account and time.</p>
            {activityLoading && <div className="mt-4 h-24 animate-pulse rounded-[6px] bg-ink/[0.05]" />}
            {!activityLoading && activity.length === 0 && <p className="mt-4 text-[12.5px] font-medium text-ink/45">No access events recorded yet.</p>}
            {!activityLoading && activity.length > 0 && (
              <ol className="mt-4 max-h-[340px] space-y-2 overflow-y-auto pr-1">
                {activity.map((entry) => (
                  <li key={entry.id} className="rounded-[6px] border border-ink/[0.08] bg-white px-3.5 py-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <p className="text-[12px] font-extrabold capitalize">{entry.action.replace('_', ' ')}</p>
                      <span className="shrink-0 text-[10.5px] font-bold text-ink/35" title={dateTime(entry.createdAt)}>{timeAgo(entry.createdAt)}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] font-semibold text-ink/45">{entry.actorName}{entry.ip ? ` · IP ${entry.ip}` : ''} · {dateTime(entry.createdAt)}</p>
                  </li>
                ))}
              </ol>
            )}
            <div className="mt-4 flex justify-end">
              <Button onClick={() => setActivityDoc(null)}>Close</Button>
            </div>
          </>
        )}
      </Modal>
    </div>
  );
}
