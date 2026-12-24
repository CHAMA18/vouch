import { useEffect, useState } from 'react';
import { Megaphone, WifiOff, X } from 'lucide-react';
import { api } from '../lib/api';

// Feature flags are fetched once per page load and shared across components.
let flagsPromise: Promise<Record<string, boolean>> | null = null;

export function loadFlags(force = false): Promise<Record<string, boolean>> {
  if (!flagsPromise || force) {
    flagsPromise = api<{ flags: Record<string, boolean> }>('/api/flags')
      .then((res) => res.flags || {})
      .catch(() => ({}));
  }
  return flagsPromise;
}

export function useFlags(): Record<string, boolean> {
  const [flags, setFlags] = useState<Record<string, boolean>>({});
  useEffect(() => {
    let active = true;
    void loadFlags().then((next) => { if (active) setFlags(next); });
    return () => { active = false; };
  }, []);
  // Unknown flags stay on so a flag-service hiccup never hides a working feature.
  return new Proxy(flags, {
    get: (target, prop: string) => (prop in target ? Boolean(target[prop]) : true),
  }) as Record<string, boolean>;
}

export function OfflineBanner() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => {
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
    };
  }, []);
  if (online) return null;
  return (
    <div role="status" className="flex items-center justify-center gap-2 border-b border-warn-border bg-warn-bg px-4 py-2 text-[12px] font-bold text-warn-fg">
      <WifiOff size={14} /> You are offline. Pages already opened stay readable. New data loads when the connection returns.
    </div>
  );
}

interface ActiveAnnouncement {
  id: number;
  title: string;
  body: string;
}

export function AnnouncementBanner() {
  const [items, setItems] = useState<ActiveAnnouncement[]>([]);
  const [hidden, setHidden] = useState<number[]>(() => {
    try { return JSON.parse(localStorage.getItem('vouch-banner-dismissed') || '[]') as number[]; } catch { return []; }
  });
  useEffect(() => {
    let active = true;
    api<{ announcements: ActiveAnnouncement[] }>('/api/announcements/active')
      .then((res) => { if (active) setItems(res.announcements || []); })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  const visible = items.filter((item) => !hidden.includes(item.id));
  if (!visible.length) return null;
  function dismiss(id: number) {
    const next = [...hidden, id].slice(-50);
    setHidden(next);
    try { localStorage.setItem('vouch-banner-dismissed', JSON.stringify(next)); } catch { /* private mode */ }
  }
  return (
    <div className="space-y-2 px-4 pt-3 sm:px-6" role="region" aria-label="Vouch announcement">
      {visible.map((item) => (
        <div key={item.id} className="card flex items-start gap-3 border-lime/40 bg-lime-soft px-4 py-3">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] bg-ink text-lime"><Megaphone size={14} /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] font-extrabold text-ink">{item.title}</p>
            <p className="mt-0.5 text-[11.5px] font-medium leading-relaxed text-ink/60">{item.body}</p>
          </div>
          <button type="button" onClick={() => dismiss(item.id)} aria-label="Dismiss announcement" className="rounded p-1 text-ink/40 transition hover:bg-ink/5 hover:text-ink">
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
