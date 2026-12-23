import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Bell, Banknote, Timer, Trophy, CircleCheck, Hourglass, CircleX, CircleAlert, Info, Check, ShieldCheck, MessageSquare, Handshake,
} from 'lucide-react';
import { api } from '../lib/api';
import { timeAgo } from '../lib/format';
import type { NotificationItem, NotificationsData } from '../lib/types';

const TYPE_STYLE: Record<string, { icon: typeof Bell; className: string }> = {
  offer: { icon: Banknote, className: 'bg-lime text-ink' },
  first_look: { icon: Timer, className: 'bg-sky text-ink' },
  first_look_reminder: { icon: Timer, className: 'bg-sky text-ink' },
  won: { icon: Trophy, className: 'bg-lime text-ink' },
  accepted: { icon: CircleCheck, className: 'bg-green-soft text-green-soft-fg' },
  expired: { icon: Hourglass, className: 'bg-ink/10 text-ink/60' },
  expiring: { icon: Hourglass, className: 'bg-warn-bg text-warn-fg' },
  lost: { icon: CircleX, className: 'bg-coral-soft text-coral-soft-fg' },
  withdrawn: { icon: CircleAlert, className: 'bg-ink/10 text-ink/60' },
  closing: { icon: Handshake, className: 'bg-lime text-ink' },
  negotiation: { icon: MessageSquare, className: 'bg-sky text-ink' },
  message: { icon: MessageSquare, className: 'bg-lime text-ink' },
  support: { icon: MessageSquare, className: 'bg-lime text-ink' },
  dispute: { icon: MessageSquare, className: 'bg-coral-soft text-coral-soft-fg' },
  security: { icon: ShieldCheck, className: 'bg-ink text-lime' },
  privacy: { icon: ShieldCheck, className: 'bg-ink text-lime' },
  info: { icon: Info, className: 'bg-ink/10 text-ink/60' },
};

export function Notifications() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [live, setLive] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  );
  const wrapRef = useRef<HTMLDivElement>(null);

  // Keep the app shell badge in step with the alert count.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('vouch-notif-unread', { detail: { count: unreadCount } }));
  }, [unreadCount]);

  // Share the live stream state so chat polls faster when the stream is down.
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('vouch-live-state', { detail: { live } }));
  }, [live]);

  function showBrowserAlert(item: NotificationItem) {
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (document.visibilityState === 'visible' && document.hasFocus()) return;
    const payload = { type: 'notify', title: item.title, body: item.body || '', url: item.link || '/', tag: `vouch-${item.id}` };
    if (navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage(payload);
    } else if (navigator.serviceWorker?.ready) {
      void navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage(payload)).catch(() => {});
    }
  }

  async function enableBrowserAlerts() {
    if (typeof Notification === 'undefined') return;
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result === 'granted' && navigator.serviceWorker?.ready) {
        const reg = await navigator.serviceWorker.ready;
        reg.active?.postMessage({ type: 'notify', title: 'Browser alerts are on', body: 'Vouch will show new proposal, message and closing alerts here while the site is open.', url: '/', tag: 'vouch-welcome' });
      }
    } catch { /* permission prompt can fail in some embedded browsers */ }
  }

  const applyData = useCallback((data: NotificationsData) => {
    setItems(data.notifications);
    setUnreadCount(data.unreadCount);
    setLoaded(true);
  }, []);

  const load = useCallback(async () => {
    try {
      applyData(await api<NotificationsData>('/api/notifications'));
    } catch {
      setLoaded(true);
    }
  }, [applyData]);

  useEffect(() => {
    let source: EventSource | null = null;
    let cancelled = false;

    const connect = (afterId: number) => {
      if (cancelled || typeof EventSource === 'undefined') return;
      source = new EventSource(`/api/notifications/stream?after=${afterId}`);
      source.addEventListener('ready', () => setLive(true));
      source.addEventListener('unread', (event) => {
        try {
          const data = JSON.parse((event as MessageEvent).data) as { unreadCount?: number };
          if (typeof data.unreadCount === 'number') setUnreadCount(data.unreadCount);
        } catch { /* ignore malformed event */ }
      });
      source.addEventListener('notification', (event) => {
        try {
          const item = JSON.parse((event as MessageEvent).data) as NotificationItem;
          if (!item || typeof item.id !== 'number') return;
          setItems((current) => (current.some((n) => n.id === item.id) ? current : [item, ...current].slice(0, 40)));
          if (!item.readAt) setUnreadCount((count) => count + 1);
          showBrowserAlert(item);
        } catch { /* ignore malformed event */ }
      });
      // Chat rides on this same stream: new messages wake the open chat and update the badge.
      source.addEventListener('chat', (event) => {
        try {
          const detail = JSON.parse((event as MessageEvent).data);
          window.dispatchEvent(new CustomEvent('vouch-chat-live', { detail }));
        } catch { /* ignore malformed event */ }
      });
      source.addEventListener('chat_unread', (event) => {
        try {
          const detail = JSON.parse((event as MessageEvent).data) as { unreadCount?: number };
          if (typeof detail.unreadCount === 'number') {
            window.dispatchEvent(new CustomEvent('vouch-live-chat-unread', { detail: { count: detail.unreadCount } }));
          }
        } catch { /* ignore malformed event */ }
      });
      // Support chat replies also ride on this stream.
      source.addEventListener('support', (event) => {
        try {
          const detail = JSON.parse((event as MessageEvent).data);
          window.dispatchEvent(new CustomEvent('vouch-support-live', { detail }));
        } catch { /* ignore malformed event */ }
      });
      source.addEventListener('support_unread', (event) => {
        try {
          const detail = JSON.parse((event as MessageEvent).data) as { unreadCount?: number };
          if (typeof detail.unreadCount === 'number') {
            window.dispatchEvent(new CustomEvent('vouch-support-unread', { detail: { count: detail.unreadCount } }));
          }
        } catch { /* ignore malformed event */ }
      });
      source.onerror = () => setLive(false);
      source.onopen = () => setLive(true);
    };

    (async () => {
      try {
        const data = await api<NotificationsData>('/api/notifications');
        if (cancelled) return;
        applyData(data);
        const newest = data.notifications.reduce((max, item) => Math.max(max, item.id), 0);
        connect(newest);
      } catch {
        if (!cancelled) {
          setLoaded(true);
          connect(0);
        }
      }
    })();

    const onVisible = () => { if (document.visibilityState === 'visible' && !source) void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      source?.close();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [applyData, load]);

  useEffect(() => {
    if (open) void load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return;
    const onClick = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function openItem(item: NotificationItem) {
    if (!item.readAt) {
      setItems((current) => current.map((n) => (n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n)));
      setUnreadCount((count) => Math.max(0, count - 1));
      try {
        await api(`/api/notifications/${item.id}/read`, { method: 'POST' });
      } catch { /* keep the optimistic state */ }
    }
    setOpen(false);
    if (item.link) navigate(item.link);
  }

  async function markAllRead() {
    setItems((current) => current.map((n) => ({ ...n, readAt: n.readAt || new Date().toISOString() })));
    setUnreadCount(0);
    try {
      await api('/api/notifications/read-all', { method: 'POST' });
    } catch { /* ignore */ }
  }

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="relative flex h-10 w-10 items-center justify-center rounded-full border border-ink/10 bg-white/70 text-ink transition hover:bg-white"
        aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}
        aria-expanded={open}
      >
        <Bell size={17} strokeWidth={2.2} />
        {unreadCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-paper bg-coral px-1 text-[9px] font-extrabold text-ink">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.985 }}
            transition={{ duration: 0.16 }}
            className="absolute right-0 top-[calc(100%+10px)] z-50 w-[min(372px,calc(100vw-1.5rem))] overflow-hidden rounded-[10px] border border-ink/10 bg-cream shadow-lift"
          >
            <div className="flex items-center justify-between border-b border-ink/[0.07] px-4 py-3.5">
              <div className="flex items-center gap-2">
                <h3 className="text-[14px] font-extrabold tracking-[-0.02em]">Notifications</h3>
                {unreadCount > 0 && <span className="rounded-full bg-lime px-2 py-0.5 text-[10px] font-extrabold">{unreadCount} new</span>}
                <span className="inline-flex items-center gap-1 text-[9.5px] font-bold uppercase tracking-[0.08em] text-ink/35" title={live ? 'Live alerts are connected' : 'Reconnecting to live alerts'}>
                  <span className={`h-1.5 w-1.5 rounded-full ${live ? 'bg-online' : 'bg-amber'}`} /> {live ? 'Live' : 'Syncing'}
                </span>
              </div>
              {unreadCount > 0 && (
                <button type="button" onClick={() => void markAllRead()} className="flex items-center gap-1 text-[11.5px] font-bold text-ink/50 transition hover:text-ink">
                  <Check size={13} strokeWidth={2.6} /> Mark all read
                </button>
              )}
            </div>
            {permission === 'default' && (
              <div className="flex items-center justify-between gap-2 border-b border-ink/[0.07] bg-lime-soft/30 px-4 py-2.5">
                <p className="text-[11px] font-semibold leading-snug text-ink/55">Show alerts on this device when Vouch is open in a background tab.</p>
                <button type="button" onClick={() => void enableBrowserAlerts()} className="shrink-0 rounded-full border border-ink/15 bg-white px-2.5 py-1 text-[10.5px] font-extrabold text-ink transition hover:bg-lime">
                  Enable
                </button>
              </div>
            )}

            <div className="max-h-[390px] overflow-y-auto" aria-live="polite">
              {!loaded && (
                <div className="space-y-3 p-4">
                  {[0, 1, 2].map((i) => <div key={i} className="h-14 animate-pulse rounded-[6px] bg-ink/[0.05]" />)}
                </div>
              )}
              {loaded && items.length === 0 && (
                <div className="flex flex-col items-center px-6 py-10 text-center">
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[6px] bg-ink/[0.05] text-ink/40"><Bell size={18} /></div>
                  <p className="text-[13.5px] font-extrabold">You’re all caught up</p>
                  <p className="mt-1 text-[12.5px] font-medium text-ink/45">Proposal and deal updates will show up here.</p>
                </div>
              )}
              {loaded && items.map((item) => {
                const style = TYPE_STYLE[item.type] || TYPE_STYLE.info;
                const Icon = style.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void openItem(item)}
                    className={`flex w-full items-start gap-3 border-b border-ink/[0.05] px-4 py-3.5 text-left transition last:border-b-0 hover:bg-white ${item.readAt ? '' : 'bg-lime-soft/25'}`}
                  >
                    <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-[6px] ${style.className}`}>
                      <Icon size={16} strokeWidth={2.2} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start justify-between gap-2">
                        <span className={`text-[12.5px] leading-snug tracking-[-0.01em] ${item.readAt ? 'font-bold text-ink/75' : 'font-extrabold text-ink'}`}>{item.title}</span>
                        {!item.readAt && <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-coral" />}
                      </span>
                      {item.body && <span className="mt-1 block text-[11.5px] font-medium leading-relaxed text-ink/50">{item.body}</span>}
                      <span className="mt-1.5 block text-[10.5px] font-bold uppercase tracking-[0.08em] text-ink/35">{timeAgo(item.createdAt)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
