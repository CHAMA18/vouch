import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft, ArrowRight, Banknote, BriefcaseBusiness, Building2, Check, CircleAlert, CircleCheck, Clock3, FileCheck2,
  FileText, Gavel, Handshake, Info, LockKeyhole, Plus, Scale, Send, Sparkles, Timer, Trophy, UploadCloud, WalletCards, X,
} from 'lucide-react';
import { Button, Modal } from '../../components/ui';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { api, errorMessage, postJson } from '../../lib/api';
import { monthlyPayment } from '../../lib/finance';
import { CURRENCY, formatBytes, kindLabel, money, pct } from '../../lib/format';
import type { DocumentKind, DocumentMeta } from '../../lib/types';
import { RequestTemplatePicker, ProofChecklist } from '../../components/RequestExtras';

const PURPOSES = [
  { value: 'Debt consolidation', icon: Scale, hint: 'Combine high-interest balances' },
  { value: 'Home renovation', icon: Building2, hint: 'Repairs, upgrades, interiors' },
  { value: 'Major purchase', icon: WalletCards, hint: 'Car, wedding, or a big moment' },
  { value: 'Business', icon: BriefcaseBusiness, hint: 'Equipment, stock, cash flow' },
  { value: 'Education', icon: FileCheck2, hint: 'Courses, fees, relocation' },
  { value: 'Other', icon: Sparkles, hint: 'Anything else on your list' },
];

const TITLE_HINTS: Record<string, string> = {
  'Debt consolidation': 'e.g. Consolidate two credit cards',
  'Home renovation': 'e.g. Kitchen and bath refresh',
  'Major purchase': 'e.g. Replace our family car',
  'Business': 'e.g. Second studio and lighting kit',
  'Education': 'e.g. Final year tuition and fees',
  'Other': 'e.g. Peace of mind fund',
};

const TERMS = [12, 24, 36, 48, 60, 72];
const WINDOWS = [
  { hours: 24, label: '24 hours', hint: 'A full day' },
  { hours: 48, label: '48 hours', hint: 'Two days' },
  { hours: 72, label: '72 hours', hint: 'Three days' },
];
const QUICK_AMOUNTS = [5000, 10000, 15000, 25000, 40000];
const MIN_AMOUNT = 1000;
const MAX_AMOUNT = 100000;
const INCOME_KINDS: DocumentKind[] = ['payslip', 'contract', 'deal', 'bank_statement'];

const DOC_ICON: Record<DocumentKind, { bg: string; icon: typeof FileText }> = {
  payslip: { bg: 'bg-lime text-ink', icon: Banknote },
  contract: { bg: 'bg-sky text-ink', icon: FileText },
  deal: { bg: 'bg-peach text-ink', icon: Handshake },
  bank_statement: { bg: 'bg-lavender text-ink', icon: FileText },
  other: { bg: 'bg-ink/[0.07] text-ink/60', icon: FileCheck2 },
};

function SectionNumber({ children }: { children: string }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-night font-mono text-[11px] font-medium text-lime">{children}</span>
  );
}

export default function NewRequest() {
  const { me } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();

  const [amount, setAmount] = useState(15000);
  const [currencies, setCurrencies] = useState<{ code: string; symbol: string; name: string; locale?: string }[]>([{ code: CURRENCY.code, symbol: CURRENCY.symbol, name: 'Zambian kwacha', locale: CURRENCY.locale }]);
  const [currencyCode, setCurrencyCode] = useState<string>(CURRENCY.code);
  const currency = currencies.find((item) => item.code === currencyCode) || currencies[0];
  const [term, setTerm] = useState(36);
  const [purpose, setPurpose] = useState('Debt consolidation');
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [windowHours, setWindowHours] = useState(24);
  const [agreed, setAgreed] = useState(false);
  const [shareConsent, setShareConsent] = useState(false);

  const [docs, setDocs] = useState<DocumentMeta[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState('');
  const [selected, setSelected] = useState<number[]>([]);
  const [limitNote, setLimitNote] = useState('');
  const initializedSelection = useRef(false);
  const [nextOpen, setNextOpen] = useState(false);
  const nextRef = useRef<HTMLDivElement | null>(null);

  const [formError, setFormError] = useState('');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadDocs = useCallback(async () => {
    setDocsLoading(true);
    setDocsError('');
    try {
      const result = await api<{ documents: DocumentMeta[] }>('/api/documents');
      setDocs(result.documents);
      if (!initializedSelection.current) {
        initializedSelection.current = true;
        setSelected(result.documents.filter((d) => INCOME_KINDS.includes(d.kind)).slice(0, 6).map((d) => d.id));
      }
    } catch (err) {
      setDocsError(errorMessage(err));
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => { void loadDocs(); }, [loadDocs]);

  // Currency selector appears only when the operator has enabled more than one market currency.
  useEffect(() => {
    let active = true;
    api<{ currencies: { code: string; symbol: string; name: string; country?: string }[] }>('/api/markets')
      .then((res) => {
        if (!active || !res.currencies?.length) return;
        const list = res.currencies.map((item) => ({ code: item.code, symbol: item.symbol, name: item.name }));
        setCurrencies(list);
        if (!list.some((item) => item.code === currencyCode)) setCurrencyCode(list[0].code);
      })
      .catch(() => {});
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!nextOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNextOpen(false);
    };
    const onPointer = (event: MouseEvent | TouchEvent) => {
      if (nextRef.current && !nextRef.current.contains(event.target as Node)) setNextOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
    };
  }, [nextOpen]);

  const selectedDocs = useMemo(() => docs.filter((doc) => selected.includes(doc.id)), [docs, selected]);
  const hasIncomeProof = selectedDocs.some((doc) => INCOME_KINDS.includes(doc.kind));
  const payslipCount = docs.filter((doc) => doc.kind === 'payslip').length;
  const statementCount = docs.filter((doc) => doc.kind === 'bank_statement').length;
  const amountCents = Math.max(0, Math.round(amount * 100));
  const estimate = useMemo(() => monthlyPayment(amountCents, 990, term), [amountCents, term]);
  const profile = me?.profile;

  function setAmountFromInput(raw: string) {
    const digits = raw.replace(/[^0-9]/g, '').slice(0, 6);
    setAmount(digits ? Number(digits) : 0);
  }

  function clampAmount() {
    if (!Number.isFinite(amount) || amount < MIN_AMOUNT) setAmount(MIN_AMOUNT);
    if (amount > MAX_AMOUNT) setAmount(MAX_AMOUNT);
  }

  function toggleDoc(doc: DocumentMeta) {
    setLimitNote('');
    setFormError('');
    setSelected((current) => {
      if (current.includes(doc.id)) return current.filter((id) => id !== doc.id);
      if (current.length >= 6) {
        setLimitNote('You can attach up to 6 documents to one request.');
        return current;
      }
      return [...current, doc.id];
    });
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError('');
    if (!title.trim()) {
      setFormError('Give your request a short title so lenders know what it is for.');
      return;
    }
    if (amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
      setFormError(`Choose an amount between ${money(MIN_AMOUNT * 100)} and ${money(MAX_AMOUNT * 100)}.`);
      return;
    }
    if (selectedDocs.length === 0) {
      setFormError('Attach at least one proof document from your vault.');
      return;
    }
    if (!hasIncomeProof) {
      setFormError('Attach at least one income document: a payslip, contract, signed deal, or bank statement.');
      return;
    }
    if (!agreed) {
      setFormError('Confirm that you understand the first-look and first-accepted rules.');
      return;
    }
    if (!shareConsent) {
      setFormError('Confirm the document-sharing consent before publishing.');
      return;
    }
    setPublishError('');
    setConfirmOpen(true);
  }

  async function handlePublish() {
    if (submitting) return;
    setPublishError('');
    setSubmitting(true);
    try {
      const result = await postJson<{ id: number; ref: string }>('/api/requests', {
        title: title.trim(),
        purposeCategory: purpose,
        note: note.trim(),
        amountCents,
        termMonths: term,
        currencyCode,
        offerWindowHours: windowHours,
        documentIds: selected,
        shareConsent: true,
      });
      toast(`Request ${result.ref} is live. The race is on.`, 'success');
      navigate(`/app/requests/${result.id}`);
    } catch (err) {
      setPublishError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  function closeConfirm() {
    if (submitting) return;
    setConfirmOpen(false);
    setPublishError('');
  }

  return (
    <div>
      <Link to="/app" className="inline-flex items-center gap-1.5 text-[12px] font-bold text-ink/45 transition hover:text-ink">
        <ArrowLeft size={14} /> Back to overview
      </Link>

      <div className="mt-4 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-ink/40">New loan request</p>
          <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.02] tracking-[-0.05em] sm:text-[42px]">
            Put your proof <span className="display text-[1.12em] font-normal italic tracking-[-0.02em]">to work.</span>
          </h1>
          <p className="mt-3 max-w-xl text-[14px] font-medium leading-relaxed text-ink/50">
            One clear request. Every registered lender sees the same facts. Let them fight over your rate.
          </p>
        </div>
        <div className="hidden items-center gap-2 rounded-full border border-ink/10 bg-white/60 px-3.5 py-2 text-[10.5px] font-extrabold uppercase tracking-[0.09em] text-ink/45 md:flex">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-night text-lime"><LockKeyhole size={11} /></span> Anonymous until you accept
        </div>
      </div>

      <div className="mt-6">
        <RequestTemplatePicker
          current={{ title, purpose, note, amount, term, currencyCode }}
          onApply={(template) => {
            setTitle(template.title); setPurpose(template.purpose); setNote(template.note);
            setAmount(template.amount || MIN_AMOUNT); setTerm(template.term || 36);
            if (currencies.some((item) => item.code === template.currencyCode)) setCurrencyCode(template.currencyCode);
          }}
        />
      </div>

      <form onSubmit={(event) => void handleSubmit(event)} noValidate>
        <div className="mt-8">
          <div className="space-y-4">
            {/* 01 The ask */}
            <section className="card p-6 sm:p-7">
              <div className="flex items-start gap-3.5">
                <SectionNumber>01</SectionNumber>
                <div>
                  <h2 className="text-[21px] font-extrabold leading-tight tracking-[-0.035em]">Shape your request.</h2>
                  <p className="mt-1 text-[12.5px] font-medium text-ink/45">Tell lenders how much you need, for how long, and why.</p>
                </div>
              </div>

              <div className="mt-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label htmlFor="request-amount" className="label">How much do you need? <span className="font-bold text-ink/35">· {currency.code}</span></label>
                  {currencies.length > 1 && (
                    <select value={currencyCode} onChange={(event) => setCurrencyCode(event.target.value)} className="input w-auto py-1 text-[11px]" aria-label="Request currency">
                      {currencies.map((item) => <option key={item.code} value={item.code}>{item.code} · {item.name}</option>)}
                    </select>
                  )}
                </div>
                <div className="rounded-[10px] border border-ink/10 bg-white p-5">
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div className="flex items-baseline gap-2">
                      <span className="text-[28px] font-extrabold leading-none text-ink/30">{currency.symbol}</span>
                      <input
                        id="request-amount"
                        aria-label={`Loan amount in ${currency.name} (${currency.code})`}
                        className="num w-[190px] bg-transparent text-[44px] font-extrabold leading-none tracking-[-0.055em] outline-none sm:w-[230px]"
                        value={amount ? amount.toLocaleString(currency.locale || CURRENCY.locale) : ''}
                        onChange={(event) => setAmountFromInput(event.target.value)}
                        onBlur={clampAmount}
                        placeholder="15,000"
                        inputMode="numeric"
                      />
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {QUICK_AMOUNTS.map((value) => (
                        <button
                          key={value}
                          type="button"
                          onClick={() => setAmount(value)}
                          className={`num rounded-full px-2.5 py-1.5 text-[10.5px] font-extrabold transition ${
                            amount === value ? 'bg-ink text-cream' : 'border border-ink/10 bg-paper text-ink/55 hover:border-ink/25 hover:text-ink'
                          }`}
                        >
                          {currency.symbol}{value / 1000}k
                        </button>
                      ))}
                    </div>
                  </div>
                  <input
                    aria-label="Loan amount slider"
                    type="range"
                    min={MIN_AMOUNT}
                    max={MAX_AMOUNT}
                    step={500}
                    value={Math.min(MAX_AMOUNT, Math.max(MIN_AMOUNT, amount || MIN_AMOUNT))}
                    onChange={(event) => setAmount(Number(event.target.value))}
                    className="mt-5 w-full"
                  />
                  <div className="mt-1.5 flex items-center justify-between text-[10px] font-bold text-ink/35">
                    <span>{money(MIN_AMOUNT * 100)}</span>
                    <span>Move the slider or type an exact amount</span>
                    <span>{money(MAX_AMOUNT * 100)}</span>
                  </div>
                </div>
              </div>

              <div className="mt-6">
                <span className="label">Over how long?</span>
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  {TERMS.map((months) => {
                    const active = term === months;
                    return (
                      <button
                        key={months}
                        type="button"
                        onClick={() => setTerm(months)}
                        className={`rounded-[6px] border py-3 text-center transition ${
                          active ? 'border-ink bg-ink text-cream shadow-soft' : 'border-ink/10 bg-white text-ink hover:border-ink/30'
                        }`}
                      >
                        <span className="num block text-[17px] font-extrabold leading-none tracking-[-0.035em]">{months}</span>
                        <span className={`mt-1 block text-[9.5px] font-extrabold uppercase tracking-[0.1em] ${active ? 'text-cream/45' : 'text-ink/35'}`}>months</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-6">
                <span className="label">What is it for?</span>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {PURPOSES.map((item) => {
                    const Icon = item.icon;
                    const active = purpose === item.value;
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => setPurpose(item.value)}
                        className={`flex items-center gap-3 rounded-[6px] border p-3 text-left transition ${
                          active ? 'border-ink bg-ink text-cream shadow-soft' : 'border-ink/10 bg-white text-ink hover:border-ink/30'
                        }`}
                      >
                        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] ${active ? 'bg-lime text-ink' : 'bg-ink/[0.05] text-ink/55'}`}>
                          <Icon size={16} strokeWidth={2.1} />
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-[12px] font-extrabold tracking-[-0.01em]">{item.value}</span>
                          <span className={`mt-0.5 block truncate text-[10px] font-semibold ${active ? 'text-cream/45' : 'text-ink/40'}`}>{item.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-6 grid gap-4">
                <div>
                  <label htmlFor="request-title" className="label">Name your request</label>
                  <input
                    id="request-title"
                    className="input"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder={TITLE_HINTS[purpose]}
                    maxLength={80}
                    required
                  />
                  <p className="mt-1.5 text-[11px] font-medium text-ink/40">Short and specific works best. {title.length}/80</p>
                </div>
                <div>
                  <label htmlFor="request-note" className="label">Anything lenders should know? <span className="normal-case tracking-normal text-ink/30">(optional)</span></label>
                  <textarea
                    id="request-note"
                    className="input min-h-[94px] resize-y leading-relaxed"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="e.g. Two cards at 22.9% and 19.4%. I want one predictable monthly payment and a clear payoff date."
                    maxLength={600}
                  />
                  <p className="mt-1.5 text-right text-[11px] font-medium text-ink/35">{note.length}/600</p>
                </div>
              </div>
            </section>

            {/* 02 Proof */}
            <section className="card p-6 sm:p-7">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <SectionNumber>02</SectionNumber>
                  <div>
                    <h2 className="text-[21px] font-extrabold leading-tight tracking-[-0.035em]">Attach your proof.</h2>
                    <p className="mt-1 text-[12.5px] font-medium text-ink/45">Pick what lenders see. Attach up to 6 documents.</p>
                  </div>
                </div>
                <Link to="/app/documents" className="shrink-0 rounded-full border border-ink/10 bg-white px-3 py-1.5 text-[11px] font-extrabold text-ink/60 transition hover:border-ink/30 hover:text-ink">
                  Manage vault
                </Link>
              </div>

              <div className="mt-5">
                <ProofChecklist docs={docs} selected={selected} />
              </div>

              {docsLoading && (
                <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
                  {[0, 1, 2, 3].map((i) => <div key={i} className="h-[70px] animate-pulse rounded-[6px] bg-ink/[0.05]" />)}
                </div>
              )}

              {!docsLoading && docsError && (
                <div className="mt-5 flex items-start justify-between gap-3 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3.5 text-[12.5px] font-bold text-danger-fg">
                  <span className="flex items-start gap-2"><CircleAlert size={17} className="mt-0.5 shrink-0" /> {docsError}</span>
                  <button type="button" onClick={() => void loadDocs()} className="shrink-0 underline underline-offset-2">Retry</button>
                </div>
              )}

              {!docsLoading && !docsError && docs.length === 0 && (
                <div className="mt-5 flex flex-col items-center rounded-[10px] border border-dashed border-ink/15 bg-white/45 px-5 py-8 text-center">
                  <span className="flex h-12 w-12 items-center justify-center rounded-[6px] bg-night text-lime"><UploadCloud size={21} /></span>
                  <p className="mt-3 text-[14px] font-extrabold tracking-[-0.015em]">Your vault needs proof first.</p>
                  <p className="mt-1 max-w-sm text-[12.5px] font-medium leading-relaxed text-ink/45">Upload three months of payslips and three months of bank statements. Then come back and publish.</p>
                  <Link to="/app/documents?upload=1" className="btn btn-primary btn-sm mt-4"><Plus size={14} /> Add a document</Link>
                </div>
              )}

              {!docsLoading && !docsError && docs.length > 0 && (
                <>
                  <div className="mt-5 flex items-center justify-between text-[10.5px] font-extrabold uppercase tracking-[0.09em] text-ink/35">
                    <span>{selected.length} of 6 attached</span>
                    <span className={hasIncomeProof ? 'text-moss' : 'text-coral-soft-fg'}>
                      {hasIncomeProof ? 'Income proof included' : 'Add an income document'}
                    </span>
                  </div>
                  <div className="mt-3 grid max-h-[340px] gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
                    {docs.map((doc) => {
                      const isSelected = selected.includes(doc.id);
                      const style = DOC_ICON[doc.kind] || DOC_ICON.other;
                      const Icon = style.icon;
                      return (
                        <button
                          key={doc.id}
                          type="button"
                          onClick={() => toggleDoc(doc)}
                          aria-pressed={isSelected}
                          className={`flex items-center gap-3 rounded-[6px] border p-3 text-left transition ${
                            isSelected ? 'border-ink bg-white shadow-soft' : 'border-ink/10 bg-white/45 hover:border-ink/25 hover:bg-white'
                          }`}
                        >
                          <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[6px] ${style.bg}`}><Icon size={17} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[12.5px] font-extrabold tracking-[-0.01em]">{doc.title}</span>
                            <span className="mt-0.5 block text-[10.5px] font-semibold text-ink/40">{kindLabel(doc.kind)} · {formatBytes(doc.sizeBytes)}</span>
                          </span>
                          <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${isSelected ? 'border-ink bg-night text-lime' : 'border-ink/15 bg-white text-transparent'}`}>
                            <Check size={13} strokeWidth={3} />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {limitNote && <p className="mt-3 text-[11.5px] font-bold text-coral-soft-fg">{limitNote}</p>}
                  <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-[6px] border border-ink/[0.08] bg-paper px-3.5 py-2.5 text-[11px] font-bold">
                    <span className="text-ink/45">Proof pack lenders ask for:</span>
                    <span className={payslipCount >= 3 ? 'text-moss' : 'text-ink/65'}>{Math.min(payslipCount, 3)} of 3 payslips</span>
                    <span className={statementCount >= 3 ? 'text-moss' : 'text-ink/65'}>{Math.min(statementCount, 3)} of 3 bank statements</span>
                    {(payslipCount < 3 || statementCount < 3) && <Link to="/app/documents?upload=1" className="font-extrabold text-ink underline decoration-ink/20 underline-offset-4 hover:decoration-ink">Add the missing files</Link>}
                  </div>
                  <p className="mt-3 flex items-start gap-2 text-[11px] font-medium leading-relaxed text-ink/40">
                    <Info size={14} className="mt-0.5 shrink-0" />
                    Include at least one payslip, contract, signed deal, or bank statement. Other files are welcome as supporting proof.
                  </p>
                </>
              )}
            </section>

            {/* 03 Publish */}
            <section className="card p-6 sm:p-7">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <SectionNumber>03</SectionNumber>
                  <div>
                    <h2 className="text-[21px] font-extrabold leading-tight tracking-[-0.035em]">Set the clock. Publish.</h2>
                    <p className="mt-1 text-[12.5px] font-medium text-ink/45">Choose how long lenders have to compete for your request.</p>
                  </div>
                </div>
                <div ref={nextRef} className="relative mt-1.5 flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setNextOpen((open) => !open)}
                    aria-label="Show what happens next"
                    aria-expanded={nextOpen}
                    aria-controls="request-next-steps"
                    title="What happens next"
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition ${
                      nextOpen ? 'border-ink/30 bg-white text-ink shadow-sm' : 'border-ink/10 bg-white text-ink/45 hover:border-ink/25 hover:text-ink'
                    }`}
                  >
                    <Info size={14} />
                  </button>

                  <AnimatePresence>
                    {nextOpen && (
                      <motion.div
                        id="request-next-steps"
                        role="note"
                        aria-label="What happens next"
                        initial={{ opacity: 0, y: -6, scale: 0.98 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.98 }}
                        transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                        className="absolute right-0 top-full z-30 mt-2.5 w-[min(330px,calc(100vw-4.5rem))] origin-top-right rounded-[10px] border border-ink/[0.08] bg-cream p-4 text-left shadow-lift sm:p-5"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <p className="eyebrow text-ink/40">What happens next</p>
                          <button
                            type="button"
                            onClick={() => setNextOpen(false)}
                            aria-label="Close what happens next"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-ink/10 bg-white text-ink/50 transition hover:border-ink/25 hover:text-ink"
                          >
                            <X size={13} />
                          </button>
                        </div>
                        <div className="mt-3.5 space-y-3">
                          {[
                            { icon: CircleCheck, title: 'Live instantly', copy: 'Every registered lender sees the request in the deal market.' },
                            { icon: Clock3, title: 'First look · up to 15 minutes', copy: 'The first lender to claim gets a private head start to read and bid.' },
                            { icon: ArrowRight, title: 'Open bidding · until you accept', copy: `Everyone can bid until you accept or the ${windowHours}-hour window closes.` },
                          ].map((step, index) => {
                            const Icon = step.icon;
                            return (
                              <div key={step.title} className="flex items-start gap-3">
                                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] bg-night text-lime"><Icon size={15} /></span>
                                <div>
                                  <p className="text-[12px] font-extrabold tracking-[-0.01em]">{step.title}</p>
                                  <p className="mt-0.5 text-[11px] font-medium leading-relaxed text-ink/45">{step.copy}</p>
                                </div>
                                {index < 2 && <span className="sr-only">Then</span>}
                              </div>
                            );
                          })}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <div className="mt-6">
                <span className="label">Keep the request live for</span>
                <div className="grid grid-cols-3 gap-2">
                  {WINDOWS.map((option) => {
                    const active = windowHours === option.hours;
                    return (
                      <button
                        key={option.hours}
                        type="button"
                        onClick={() => setWindowHours(option.hours)}
                        className={`rounded-[6px] border px-3 py-3.5 text-center transition ${
                          active ? 'border-ink bg-ink text-cream shadow-soft' : 'border-ink/10 bg-white text-ink hover:border-ink/30'
                        }`}
                      >
                        <span className="block text-[13px] font-extrabold tracking-[-0.015em]">{option.label}</span>
                        <span className={`mt-0.5 block text-[10.5px] font-semibold ${active ? 'text-cream/45' : 'text-ink/40'}`}>{option.hint}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-5 rounded-[10px] border border-ink/[0.08] bg-paper p-4 sm:p-5">
                <div className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-[5px] bg-lime text-ink"><Timer size={14} strokeWidth={2.4} /></span>
                  <p className="text-[12.5px] font-extrabold uppercase tracking-[0.08em]">How the race runs</p>
                </div>
                <div className="mt-3.5 space-y-3">
                  {[
                    { icon: Timer, text: 'First look: the first lender to claim gets 15 minutes alone with your file.' },
                    { icon: Gavel, text: 'Open bidding: after 15 minutes, every registered lender can submit a proposal.' },
                    { icon: Trophy, text: 'First accepted wins: accepting a live offer closes the request instantly.' },
                  ].map((rule) => {
                    const Icon = rule.icon;
                    return (
                      <div key={rule.text} className="flex items-start gap-3">
                        <Icon size={15} className="mt-0.5 shrink-0 text-ink/40" />
                        <p className="text-[12px] font-semibold leading-relaxed text-ink/55">{rule.text}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-[6px] border border-ink/10 bg-white p-4 transition hover:border-ink/25">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(event) => { setAgreed(event.target.checked); setFormError(''); }}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#08120E]"
                />
                <span>
                  <span className="block text-[12.5px] font-extrabold tracking-[-0.01em]">I understand how the race works.</span>
                  <span className="mt-0.5 block text-[11.5px] font-medium leading-relaxed text-ink/45">My request closes the moment I accept a live proposal. I can withdraw it while it stays open.</span>
                </span>
              </label>

              <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-[6px] border border-ink/10 bg-white p-4 transition hover:border-ink/25">
                <input
                  type="checkbox"
                  checked={shareConsent}
                  onChange={(event) => { setShareConsent(event.target.checked); setFormError(''); }}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#08120E]"
                />
                <span>
                  <span className="block text-[12.5px] font-extrabold tracking-[-0.01em]">I consent to share my selected documents.</span>
                  <span className="mt-0.5 block text-[11.5px] font-medium leading-relaxed text-ink/45">Lenders who claim the first look or win bidding access can view the attached files while the request is open. Only the winning lender keeps access after acceptance. See the <Link to="/legal/document-sharing" target="_blank" className="font-extrabold text-ink underline decoration-ink/20 underline-offset-2">Document Sharing Consent</Link>.</span>
                </span>
              </label>

              {formError && (
                <div className="mt-4 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-4 py-3 text-[12.5px] font-bold text-danger-fg" role="alert">
                  <CircleAlert size={17} className="mt-0.5 shrink-0" /><span>{formError}</span>
                </div>
              )}

              <button type="submit" disabled={submitting} className="btn btn-primary btn-lg mt-5 w-full">
                Review &amp; publish <Send size={17} />
              </button>
              <p className="mt-3 text-center text-[11px] font-semibold text-ink/40">Free to publish · No hard credit check · Withdraw any time while open</p>
            </section>
          </div>

        </div>
      </form>

      <Modal
        open={confirmOpen}
        onClose={closeConfirm}
        eyebrow="Final check"
        title="This is what lenders will see."
        maxWidth="max-w-[1000px]"
      >
        <p className="max-w-[620px] text-[13px] font-medium leading-relaxed text-ink/55">
          Review your request and the proof attached. Nothing goes live until you press confirm.
        </p>

        <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_288px]">
          <div className="grain relative overflow-hidden theme-night rounded-[10px] bg-ink p-5 text-cream shadow-lift sm:p-6">
            <div className="bg-grid-dark absolute inset-0 opacity-40" aria-hidden="true" />
            <div className="absolute -right-20 -top-20 h-56 w-56 rounded-full bg-lime/[0.14] blur-[90px]" aria-hidden="true" />
            <div className="relative">
              <div className="flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/60">
                  <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-lime" /> Draft request
                </span>
                <span className="font-mono text-[10.5px] tracking-[0.08em] text-cream/30">VCH-••••••</span>
              </div>

              <div className="mt-5">
                <p className="eyebrow text-cream/35">{purpose} · {term} months</p>
                <h3 className="display mt-2.5 text-[30px] leading-[0.98] text-cream sm:text-[34px]">
                  {title.trim() || 'Your request title'}.
                </h3>
                <div className="mt-5 flex items-end justify-between gap-4">
                  <div>
                    <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Requested</p>
                    <p className="num mt-1.5 text-[38px] font-extrabold leading-none tracking-[-0.055em] text-cream">{money(amountCents)}</p>
                  </div>
                  <div className="mb-1 rounded-[6px] border border-white/[0.08] bg-white/[0.05] px-3 py-2 text-right">
                    <p className="text-[9px] font-extrabold uppercase tracking-[0.1em] text-cream/35">at 9.9% · est.</p>
                    <p className="num mt-1 text-[15px] font-extrabold tracking-[-0.03em] text-lime">{money(estimate)}<span className="text-[10px] font-bold text-cream/40">/mo</span></p>
                  </div>
                </div>
              </div>

              <div className="mt-5 rounded-[10px] border border-white/[0.08] bg-white/[0.04] p-4">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] bg-lime text-[10.5px] font-extrabold text-ink">YOU</span>
                  <div>
                    <p className="text-[12.5px] font-extrabold tracking-[-0.01em]">Applicant #NEW</p>
                    <p className="mt-0.5 flex items-center gap-1 text-[10px] font-bold text-cream/35"><LockKeyhole size={11} /> Name hidden until you accept</p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 border-t border-white/[0.08] pt-3.5">
                  <div>
                    <p className="text-[8.5px] font-extrabold uppercase tracking-[0.1em] text-cream/30">Income / mo</p>
                    <p className="num mt-1 text-[12.5px] font-extrabold tracking-[-0.02em]">{money(profile?.monthlyIncomeCents || 0)}</p>
                  </div>
                  <div>
                    <p className="text-[8.5px] font-extrabold uppercase tracking-[0.1em] text-cream/30">DTI</p>
                    <p className="num mt-1 text-[12.5px] font-extrabold tracking-[-0.02em]">{pct(profile?.dtiBps || 0, 1)}</p>
                  </div>
                </div>
              </div>

              <div className="mt-4">
                <div className="flex items-center justify-between">
                  <p className="text-[9.5px] font-extrabold uppercase tracking-[0.11em] text-cream/35">Proof attached</p>
                  <span className="num text-[10px] font-bold text-cream/35">{selectedDocs.length}/6</span>
                </div>
                {selectedDocs.length === 0 ? (
                  <div className="mt-2.5 rounded-[6px] border border-dashed border-white/15 px-4 py-4 text-center text-[11.5px] font-semibold text-cream/35">
                    No proof attached yet. Lenders need at least one income document.
                  </div>
                ) : (
                  <div className="mt-2.5 space-y-2">
                    {selectedDocs.slice(0, 4).map((doc) => (
                      <div key={doc.id} className="flex items-center gap-2.5 rounded-[6px] border border-white/[0.07] bg-white/[0.04] px-3 py-2.5">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[5px] bg-lime/15 text-lime"><FileCheck2 size={14} /></span>
                        <p className="min-w-0 flex-1 truncate text-[11.5px] font-bold text-cream/80">{doc.title}</p>
                        <span className="shrink-0 text-[9.5px] font-bold uppercase tracking-[0.07em] text-cream/30">{kindLabel(doc.kind)}</span>
                      </div>
                    ))}
                    {selectedDocs.length > 4 && (
                      <p className="px-1 text-[10.5px] font-semibold text-cream/35">+ {selectedDocs.length - 4} more attached</p>
                    )}
                  </div>
                )}
              </div>

              <div className="mt-4 border-t border-white/10 pt-3.5 text-[10.5px] font-semibold leading-relaxed text-cream/35">
                The monthly estimate assumes a 9.9% rate. Lenders set their own rates, fees, and terms.
              </div>
            </div>
          </div>

          <aside className="flex flex-col rounded-[10px] border border-ink/[0.08] bg-paper p-4 sm:p-5">
            <p className="eyebrow text-ink/40">Before you publish</p>

            <dl className="mt-3 divide-y divide-ink/[0.07] rounded-[8px] border border-ink/[0.08] bg-white px-3.5">
              <div className="flex items-start justify-between gap-3 py-2.5">
                <dt className="text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/40">Amount</dt>
                <dd className="num text-right text-[12px] font-extrabold text-ink">{money(amountCents)}</dd>
              </div>
              <div className="flex items-start justify-between gap-3 py-2.5">
                <dt className="text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/40">Term</dt>
                <dd className="num text-right text-[12px] font-extrabold text-ink">{term} months</dd>
              </div>
              <div className="flex items-start justify-between gap-3 py-2.5">
                <dt className="text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/40">Purpose</dt>
                <dd className="text-right text-[12px] font-extrabold text-ink">{purpose}</dd>
              </div>
              <div className="flex items-start justify-between gap-3 py-2.5">
                <dt className="text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/40">Live for</dt>
                <dd className="num text-right text-[12px] font-extrabold text-ink">{windowHours} hours</dd>
              </div>
              <div className="flex items-start justify-between gap-3 py-2.5">
                <dt className="text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/40">First look</dt>
                <dd className="num text-right text-[12px] font-extrabold text-ink">15 minutes</dd>
              </div>
            </dl>

            <div className="mt-3 rounded-[8px] border border-ink/[0.08] bg-white p-3.5">
              <p className="text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/40">Proof attached · {selectedDocs.length} of 6</p>
              <ul className="mt-2 space-y-2">
                {selectedDocs.map((doc) => (
                  <li key={doc.id} className="flex items-start gap-2">
                    <Check size={12} strokeWidth={3} className="mt-0.5 shrink-0 text-moss" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11.5px] font-extrabold tracking-[-0.01em] text-ink/75">{doc.title}</span>
                      <span className="mt-0.5 block text-[10px] font-semibold text-ink/40">{kindLabel(doc.kind)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {note.trim() && (
              <div className="mt-3 rounded-[8px] border border-ink/[0.08] bg-white p-3.5">
                <p className="text-[9.5px] font-extrabold uppercase tracking-[0.09em] text-ink/40">Note to lenders</p>
                <p className="mt-1.5 max-h-[84px] overflow-y-auto whitespace-pre-line text-[11.5px] font-medium leading-relaxed text-ink/60">{note.trim()}</p>
              </div>
            )}

            <div className="mt-3 flex items-start gap-2 text-[10.5px] font-semibold leading-relaxed text-ink/45">
              <LockKeyhole size={13} className="mt-0.5 shrink-0 text-ink/35" />
              Your name stays hidden until you accept a proposal.
            </div>

            {publishError && (
              <div className="mt-3 flex items-start gap-2.5 rounded-[6px] border border-danger-border bg-danger-bg px-3.5 py-3 text-[12px] font-bold text-danger-fg" role="alert">
                <CircleAlert size={16} className="mt-0.5 shrink-0" /><span>{publishError}</span>
              </div>
            )}

            <div className="mt-4 space-y-2">
              <Button type="button" size="lg" className="w-full" loading={submitting} onClick={() => void handlePublish()}>
                {submitting ? 'Publishing your request…' : 'Confirm & publish'} {!submitting && <Send size={16} />}
              </Button>
              <Button type="button" variant="outline" className="w-full" disabled={submitting} onClick={closeConfirm}>
                Back to edit
              </Button>
            </div>
            <p className="mt-3 text-center text-[10.5px] font-semibold text-ink/40">Free to publish · Withdraw any time while open</p>
          </aside>
        </div>
      </Modal>
    </div>
  );
}
