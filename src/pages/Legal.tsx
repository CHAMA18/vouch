import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, CircleAlert, FileText, ShieldCheck } from 'lucide-react';
import { Logo } from '../components/Logo';
import { api, ApiError, errorMessage } from '../lib/api';
import type { LegalDoc } from '../lib/types';

const FALLBACK: LegalDoc = {
  slug: 'terms', title: 'Terms of Service', version: '2026-12',
  summary: 'The terms that apply when you use Vouch.',
  sections: [{ heading: 'About Vouch', paragraphs: ['Vouch is a loan marketplace that connects borrowers in Zambia with lenders. Vouch is not a lender and does not lend money itself.'] }],
};

export default function Legal() {
  const { slug = 'terms' } = useParams();
  const [meta, setMeta] = useState<{ version: string; documents: { slug: string; title: string; summary: string }[] } | null>(null);
  const [doc, setDoc] = useState<LegalDoc | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true); setError('');
      try {
        const [list, detail] = await Promise.all([
          api<{ version: string; documents: { slug: string; title: string; summary: string }[] }>('/api/legal').catch(() => null),
          api<{ document: LegalDoc; version: string }>(`/api/legal/${slug}`),
        ]);
        if (!active) return;
        setMeta(list);
        setDoc(detail.document);
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError && err.status === 404) {
          setDoc(FALLBACK); setError('That legal document could not be found. Showing the Terms of Service instead.');
        } else {
          setError(errorMessage(err));
        }
      } finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [slug]);

  const navDocs = meta?.documents || [
    { slug: 'terms', title: 'Terms of Service', summary: '' },
    { slug: 'privacy', title: 'Privacy Policy', summary: '' },
    { slug: 'document-sharing', title: 'Document Sharing Consent', summary: '' },
    { slug: 'lender-disclosures', title: 'Lender Disclosures', summary: '' },
    { slug: 'complaints', title: 'Complaint Handling', summary: '' },
    { slug: 'data-deletion', title: 'Data Deletion', summary: '' },
  ];

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-ink/[0.07] bg-paper/85 backdrop-blur-xl">
        <div className="mx-auto flex h-16 w-full max-w-[1180px] items-center justify-between px-5 sm:px-8">
          <Logo theme="light" />
          <div className="flex items-center gap-3">
            <Link to="/auth" className="btn btn-ghost btn-sm">Sign in</Link>
            <Link to="/" className="btn btn-outline btn-sm"><ArrowLeft size={13} /> Home</Link>
          </div>
        </div>
      </header>
      <main id="main-content" className="mx-auto grid w-full max-w-[1180px] gap-8 px-5 py-9 sm:px-8 lg:grid-cols-[250px_1fr]">
        <aside>
          <p className="eyebrow text-ink/40">Legal and trust</p>
          <nav className="mt-3 flex flex-col gap-1" aria-label="Legal documents">
            {navDocs.map((item) => (
              <Link key={item.slug} to={`/legal/${item.slug}`} className={`rounded-[6px] px-3 py-2.5 text-[12.5px] font-bold transition ${item.slug === slug ? 'bg-ink text-cream' : 'text-ink/60 hover:bg-ink/[0.05] hover:text-ink'}`}>
                {item.title}
              </Link>
            ))}
          </nav>
          {meta && <p className="mt-4 px-3 text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/35">Version {meta.version}</p>}
          <div className="mt-5 rounded-[10px] border border-ink/[0.08] bg-white p-3.5">
            <p className="flex items-center gap-1.5 text-[11.5px] font-extrabold"><ShieldCheck size={14} /> Questions?</p>
            <p className="mt-1 text-[11.5px] font-medium leading-relaxed text-ink/50">Read the Complaint Handling page or open a support dispute from your workspace.</p>
            <Link to="/support" className="mt-2 inline-block text-[11.5px] font-extrabold underline decoration-ink/20 underline-offset-4">Contact support</Link>
          </div>
        </aside>

        <article className="card min-w-0 p-6 sm:p-9">
          {loading && <div className="space-y-4"><div className="h-8 w-2/3 animate-pulse rounded bg-ink/[0.06]" /><div className="h-4 w-full animate-pulse rounded bg-ink/[0.04]" /><div className="h-40 animate-pulse rounded-[6px] bg-ink/[0.04]" /></div>}
          {error && <div className="mb-5 flex items-start gap-2.5 rounded-[6px] border border-warn-border bg-warn-bg px-4 py-3 text-[12.5px] font-bold text-warn-fg" role="alert"><CircleAlert size={17} className="mt-0.5 shrink-0" /> {error}</div>}
          {doc && (
            <>
              <p className="eyebrow flex items-center gap-1.5 text-ink/40"><FileText size={13} /> {doc.version ? `Version ${doc.version}` : 'Legal'}{doc.effectiveDate ? ` · Effective ${doc.effectiveDate}` : ''}</p>
              <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.03] tracking-[-0.045em] sm:text-[42px]">{doc.title}</h1>
              {doc.summary && <p className="mt-4 border-l-2 border-lime pl-4 text-[14px] font-semibold leading-relaxed text-ink/65">{doc.summary}</p>}
              <div className="mt-7 space-y-7">
                {(doc.sections || []).map((section, index) => (
                  <section key={section.heading || index}>
                    <h2 className="text-[17px] font-extrabold tracking-[-0.025em]">{section.heading}</h2>
                    {(section.paragraphs || []).map((text, i) => (
                      <p key={i} className="mt-2.5 text-[13.5px] font-medium leading-[1.75] text-ink/65">{text}</p>
                    ))}
                    {(section.bullets || []).length > 0 && (
                      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[13.5px] font-medium leading-relaxed text-ink/65">
                        {(section.bullets || []).map((text, i) => <li key={i}>{text}</li>)}
                      </ul>
                    )}
                  </section>
                ))}
              </div>
              {doc.reviewNotes && (
                <div className="mt-8 rounded-[6px] border border-info-border bg-info-bg px-4 py-3.5 text-[12px] font-semibold leading-relaxed text-ink/70">
                  <p className="font-extrabold">Zambia-specific review</p>
                  <p className="mt-1">{doc.reviewNotes}</p>
                </div>
              )}
            </>
          )}
        </article>
      </main>
    </div>
  );
}
