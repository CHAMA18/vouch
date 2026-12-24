import { useEffect, useState } from 'react';
import { Download, FileText, LockKeyhole, ShieldAlert } from 'lucide-react';
import { errorMessage } from '../lib/api';
import {
  decryptAttachmentBytes, fetchChatAttachmentCiphertext, safeAttachmentMimeType, type E2eeAttachmentMeta,
} from '../lib/e2ee';

export interface DealChatAttachmentRow {
  id: number;
  sizeBytes: number;
}

interface DecryptedAttachment {
  status: 'loading' | 'ok' | 'error';
  url?: string;
  name?: string;
  mimeType?: string;
  sizeBytes?: number;
  error?: string;
}

function formatBytes(bytes: number): string {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function safeAttachmentName(value: string): string {
  return String(value || 'attachment')
    .replace(/[\u0000-\u001f\u007f/\\]/g, '_')
    .trim()
    .slice(0, 120) || 'attachment';
}

// Shows encrypted deal chat attachments. The browser downloads ciphertext, checks it
// against the signed attachment metadata, decrypts it, and only then makes a local blob URL.
export function DealChatAttachments({
  attachments, meta, mine = false,
}: {
  attachments: DealChatAttachmentRow[];
  meta: E2eeAttachmentMeta[];
  mine?: boolean;
}) {
  const [states, setStates] = useState<Record<number, DecryptedAttachment>>({});
  const rowsKey = attachments.map((item) => `${item.id}:${item.sizeBytes}`).join(',');
  const metaKey = meta.map((item) => `${item.name}:${item.mimeType}:${item.sizeBytes}:${item.iv}:${item.key}`).join('|');

  useEffect(() => {
    let cancelled = false;
    const urls: string[] = [];
    if (!attachments.length) {
      setStates({});
      return undefined;
    }
    setStates(Object.fromEntries(attachments.map((item) => [item.id, { status: 'loading' }])) as Record<number, DecryptedAttachment>);
    (async () => {
      const next: Record<number, DecryptedAttachment> = {};
      for (let index = 0; index < attachments.length; index += 1) {
        const row = attachments[index];
        const details = meta[index];
        if (!details) {
          next[row.id] = { status: 'error', error: 'Attachment details are missing. Ask the sender to send it again.' };
        } else if (row.sizeBytes !== details.sizeBytes + 16) {
          next[row.id] = { status: 'error', error: 'Attachment details do not match this file.' };
        } else {
          try {
            const ciphertext = await fetchChatAttachmentCiphertext(row.id);
            if (ciphertext.length !== row.sizeBytes) throw new Error('The attachment size does not match.');
            const plain = await decryptAttachmentBytes({ ciphertext, meta: details });
            if (plain.byteLength !== details.sizeBytes) throw new Error('The attachment details do not match this file.');
            const mimeType = safeAttachmentMimeType(details.mimeType);
            const blob = new Blob([plain], { type: mimeType });
            const url = URL.createObjectURL(blob);
            urls.push(url);
            next[row.id] = {
              status: 'ok',
              url,
              name: safeAttachmentName(details.name),
              mimeType,
              sizeBytes: details.sizeBytes,
            };
          } catch (err) {
            next[row.id] = { status: 'error', error: errorMessage(err) || 'Could not decrypt this attachment.' };
          }
        }
        if (!cancelled) setStates({ ...next });
      }
      if (cancelled) urls.forEach((url) => URL.revokeObjectURL(url));
    })();
    return () => {
      cancelled = true;
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowsKey, metaKey]);

  const border = mine ? 'border-cream/15 bg-cream/10' : 'border-ink/10 bg-cream/60';
  const label = mine ? 'text-cream' : 'text-ink';
  const muted = mine ? 'text-cream/65' : 'text-ink/50';

  return (
    <div className="space-y-1.5">
      {attachments.map((row) => {
        const state = states[row.id] || { status: 'loading' };
        if (state.status === 'loading') {
          return (
            <p key={row.id} className={`flex items-center gap-1.5 rounded-[8px] border px-2.5 py-2 text-[11px] font-bold ${border} ${muted}`}>
              <LockKeyhole size={12} className="shrink-0" /> Decrypting attachment on your device…
            </p>
          );
        }
        if (state.status === 'error') {
          return (
            <p key={row.id} className={`flex items-start gap-1.5 rounded-[8px] border px-2.5 py-2 text-[11px] font-bold ${border} ${mine ? 'text-cream/80' : 'text-danger-fg'}`}>
              <ShieldAlert size={13} className="mt-0.5 shrink-0" /> {state.error}
            </p>
          );
        }
        const url = state.url || '';
        const name = state.name || 'attachment';
        const mimeType = state.mimeType || 'application/octet-stream';
        if (mimeType.startsWith('image/')) {
          return (
            <div key={row.id} className={`overflow-hidden rounded-[8px] border ${border}`}>
              <a href={url} target="_blank" rel="noopener noreferrer" title={`Open ${name}`} className="block">
                <img src={url} alt={name} loading="lazy" className="max-h-[220px] w-full object-cover" />
              </a>
              <div className={`flex items-center gap-1.5 px-2 py-1.5 text-[10px] font-bold ${muted}`}>
                <FileText size={11} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="shrink-0 opacity-70">{formatBytes(state.sizeBytes || 0)}</span>
                <a
                  href={url}
                  download={name}
                  className={`shrink-0 rounded p-0.5 transition ${mine ? 'hover:bg-cream/15' : 'hover:bg-ink/5'}`}
                  aria-label={`Download ${name}`}
                  title={`Download ${name}`}
                >
                  <Download size={12} />
                </a>
              </div>
            </div>
          );
        }
        if (mimeType.startsWith('audio/')) {
          return (
            <div key={row.id} className={`rounded-[8px] border px-2.5 py-2 ${border}`}>
              <div className={`mb-1.5 flex items-center gap-1.5 text-[10px] font-bold ${muted}`}>
                <FileText size={11} className="shrink-0" />
                <span className="min-w-0 flex-1 truncate">{name}</span>
                <span className="shrink-0 opacity-70">{formatBytes(state.sizeBytes || 0)}</span>
              </div>
              <audio controls preload="metadata" src={url} className="h-9 w-full max-w-[260px]" aria-label={`Voice note ${name}`} />
            </div>
          );
        }
        const isPdf = mimeType === 'application/pdf';
        return (
          <div key={row.id} className={`flex items-center gap-2 rounded-[8px] border px-2.5 py-2 ${border}`}>
            <FileText size={14} className={`shrink-0 ${muted}`} />
            {isPdf ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className={`min-w-0 flex-1 truncate text-[11px] font-bold ${label} transition hover:underline`}
                title={`Open ${name}`}
              >
                {name}
              </a>
            ) : (
              <span className={`min-w-0 flex-1 truncate text-[11px] font-bold ${label}`}>{name}</span>
            )}
            <span className={`shrink-0 text-[9.5px] font-bold ${muted}`}>{formatBytes(state.sizeBytes || 0)}</span>
            <a
              href={url}
              download={name}
              className={`shrink-0 rounded p-0.5 transition ${mine ? 'text-cream/70 hover:bg-cream/15' : 'text-ink/45 hover:bg-ink/5'}`}
              aria-label={`Download ${name}`}
              title={`Download ${name}`}
            >
              <Download size={12} />
            </a>
          </div>
        );
      })}
    </div>
  );
}
