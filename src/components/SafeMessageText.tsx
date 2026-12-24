import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, ShieldAlert, X } from 'lucide-react';

const URL_PATTERN = /(https?:\/\/[^\s<>"')\]]+|\bwww\.[^\s<>"')\]]+\.[a-z]{2,}[^\s<>"')\]]*)/gi;
const TRAILING = /[.,;:!?]+$/;

function normalizeUrl(raw: string): string {
  const trimmed = raw.replace(TRAILING, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'an external site'; }
}

// Renders message text as plain text. Links never open directly: the reader sees the
// destination first and must confirm before leaving Vouch.
export function SafeMessageText({ text, mine = false, className = '' }: { text: string; mine?: boolean; className?: string }) {
  const [pending, setPending] = useState<{ url: string; host: string } | null>(null);
  const parts = useMemo(() => {
    const out: { type: 'text' | 'link'; value: string; url?: string }[] = [];
    let last = 0;
    const regex = new RegExp(URL_PATTERN.source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      if (match.index > last) out.push({ type: 'text', value: text.slice(last, match.index) });
      const url = normalizeUrl(match[0]);
      out.push({ type: 'link', value: match[0], url });
      last = match.index + match[0].length;
    }
    if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
    return out;
  }, [text]);

  const hasLink = parts.some((part) => part.type === 'link');

  useEffect(() => {
    if (!pending) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setPending(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending]);

  return (
    <>
      <p className={`whitespace-pre-wrap break-words text-[12.5px] font-medium leading-relaxed ${className}`}>
        {parts.map((part, index) => {
          if (part.type === 'text') return <span key={index}>{part.value}</span>;
          const url = part.url || '';
          const host = hostOf(url);
          return (
            <button
              key={index}
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                setPending({ url, host });
              }}
              className={`inline-flex max-w-full items-center gap-1 break-all text-left font-bold underline decoration-1 underline-offset-2 ${mine ? 'text-lime' : 'text-sky-fg'}`}
              title={`Check this link before opening: ${host}`}
            >
              {part.value} <ExternalLink size={11} className="shrink-0" />
            </button>
          );
        })}
        {hasLink && (
          <span className={`mt-1 flex items-center gap-1 text-[10px] font-bold ${mine ? 'text-cream/50' : 'text-ink/40'}`}>
            <ShieldAlert size={10} /> Links open outside Vouch. Check the address first.
          </span>
        )}
      </p>
      {pending && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-ink/50 p-4" role="dialog" aria-modal="true" aria-label="External link warning" onClick={() => setPending(null)}>
          <div className="w-full max-w-sm rounded-[12px] border border-ink/10 bg-white p-5 text-ink shadow-lift" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="eyebrow text-ink/40">Before you leave Vouch</p>
                <h3 className="mt-1 text-[17px] font-extrabold tracking-[-0.025em]">Open an external link?</h3>
              </div>
              <button type="button" onClick={() => setPending(null)} aria-label="Close" className="rounded p-1 text-ink/40 hover:bg-ink/5"><X size={15} /></button>
            </div>
            <p className="mt-3 text-[12.5px] font-medium leading-relaxed text-ink/60">
              This link goes to <strong className="break-all text-ink">{pending.host}</strong>, outside Vouch. Never enter your Vouch password or pay a fee on another site.
            </p>
            <p className="mt-2 break-all rounded-[6px] bg-paper px-3 py-2 font-mono text-[10.5px] font-semibold text-ink/55">{pending.url}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setPending(null)} className="btn btn-outline btn-sm">Cancel</button>
              <a href={pending.url} target="_blank" rel="noopener noreferrer nofollow" onClick={() => setPending(null)} className="btn btn-primary btn-sm">
                <ExternalLink size={13} /> Open {pending.host}
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
