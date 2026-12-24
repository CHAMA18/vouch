import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnnouncementBanner, OfflineBanner } from './SystemBanners';
import { AnimatePresence, motion } from 'motion/react';
import {
  LogOut, Menu, X, ArrowUpRight, Sun, Moon, MailCheck, MessageSquare,
} from 'lucide-react';
import { Logo } from './Logo';
import { Notifications } from './Notifications';
import { SupportWidget } from './SupportWidget';
import { LenderDisclosureNotice } from './DisclosureNotice';
import { useAuth } from '../context/AuthContext';
import { Theme, useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { api, errorMessage } from '../lib/api';
import { ROLE_DEFINITIONS, navForRole } from '../lib/rbac';

export function AppShell() {
  const { me, logout, refresh } = useAuth();
  const { theme, setTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [resending, setResending] = useState(false);
  const [chatUnread, setChatUnread] = useState(0);
  const [notifUnread, setNotifUnread] = useState(0);

  async function resendVerification() {
    setResending(true);
    try {
      const res = await api<{ alreadyVerified?: boolean; verificationUrl?: string }>('/api/auth/resend-verification', { method: 'POST' });
      if (res.alreadyVerified) { toast('Your email is already verified.', 'success'); await refresh(); }
      else toast(res.verificationUrl ? 'Verification link created. Open it from Security & Privacy.' : 'Verification email sent. Check your inbox.', 'success');
    } catch (error) {
      toast(errorMessage(error), 'error');
    } finally { setResending(false); }
  }

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    const loadChatUnread = async () => {
      try {
        const res = await api<{ unreadCount: number }>('/api/chat/unread');
        if (active) setChatUnread(Math.max(0, Number(res.unreadCount) || 0));
      } catch { /* keep the last known count */ }
    };
    void loadChatUnread();

    // Chat updates arrive on the notifications stream. The notifications menu listens to
    // that stream and passes chat events to the shell through these window events.
    const onChatUnread = (event: Event) => {
      const count = Number((event as CustomEvent<{ count?: number }>).detail?.count);
      if (Number.isFinite(count)) setChatUnread(Math.max(0, count));
    };
    const onChatLive = (event: Event) => {
      const count = Number((event as CustomEvent<{ unreadCount?: number }>).detail?.unreadCount);
      if (Number.isFinite(count)) setChatUnread(Math.max(0, count));
    };

    // Slow fallback poll in case the live stream is down or blocked.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadChatUnread();
    }, 30000);
    const onFocus = () => void loadChatUnread();
    const onVisible = () => { if (document.visibilityState === 'visible') void loadChatUnread(); };
    const onUpdated = () => void loadChatUnread();
    const onNotif = (event: Event) => {
      const count = Number((event as CustomEvent<{ count?: number }>).detail?.count);
      if (Number.isFinite(count)) setNotifUnread(Math.max(0, count));
    };
    const onLiveState = (event: Event) => {
      // Catch up as soon as the stream connects or reconnects after a drop.
      if ((event as CustomEvent<{ live?: boolean }>).detail?.live !== false) void loadChatUnread();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('vouch-chat-updated', onUpdated);
    window.addEventListener('vouch-chat-live', onChatLive);
    window.addEventListener('vouch-live-chat-unread', onChatUnread);
    window.addEventListener('vouch-live-state', onLiveState);
    window.addEventListener('vouch-notif-unread', onNotif);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('vouch-chat-updated', onUpdated);
      window.removeEventListener('vouch-chat-live', onChatLive);
      window.removeEventListener('vouch-live-chat-unread', onChatUnread);
      window.removeEventListener('vouch-live-state', onLiveState);
      window.removeEventListener('vouch-notif-unread', onNotif);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  // App-icon badge (installed app / supported phones): chat plus alert unread total.
  useEffect(() => {
    const nav = navigator as Navigator & { setAppBadge?: (count: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    const total = chatUnread + notifUnread;
    try {
      if (total > 0) void nav.setAppBadge?.(total)?.catch?.(() => {});
      else void nav.clearAppBadge?.()?.catch?.(() => {});
    } catch { /* badge is a progressive enhancement */ }
  }, [chatUnread, notifUnread]);

  // Register the service worker that shows browser alerts from background tabs.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [mobileOpen]);

  if (!me) return null;
  const currentMe = me;
  const roleDef = ROLE_DEFINITIONS[me.user.role];
  const RoleIcon = roleDef.icon;
  const navSections = navForRole(me.user.role);
  const initials = me.user.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');
  const chatLanding = me.user.role === 'lender' ? '/lender/messages' : '/app/messages';
  const chatUnreadLabel = chatUnread > 99 ? '99+' : String(chatUnread);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await logout();
      navigate('/');
    } catch (error) {
      toast(errorMessage(error), 'error');
      setLoggingOut(false);
    }
  }

  function themeOptionClass(target: Theme) {
    return `relative z-10 inline-flex items-center justify-center gap-1.5 rounded-full py-1.5 text-[11px] font-extrabold transition-colors ${
      theme === target ? 'text-ink' : 'text-cream/55 hover:text-cream'
    }`;
  }

  function sidebarContent() {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="flex items-center justify-between px-1 pb-6 pt-1">
          <Logo to="/" />
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="flex h-9 w-9 items-center justify-center rounded-full text-cream/60 transition hover:bg-white/10 hover:text-cream lg:hidden"
            aria-label="Close menu"
          >
            <X size={19} />
          </button>
        </div>

        <nav className="flex flex-col gap-4" aria-label={`${roleDef.label} Workspace`}>
          {navSections.map((section) => (
            <div key={section.id} className="flex flex-col gap-1">
              <p className="eyebrow mb-1.5 px-3 text-cream/30">{section.label}</p>
              {section.items.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end}
                    className={({ isActive }) =>
                      `group flex items-center gap-3 rounded-[6px] px-3.5 py-3 text-[13.5px] font-bold tracking-[-0.01em] transition-all ${
                        isActive ? 'bg-lime text-ink shadow-[0_10px_25px_-14px_rgba(200,241,105,0.75)]' : 'text-cream/60 hover:bg-white/[0.06] hover:text-cream'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <Icon size={17} strokeWidth={2.3} />
                        <span className="flex-1">{item.label}</span>
                        {item.to === chatLanding && chatUnread > 0 && (
                          <span
                            className={`flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10px] font-extrabold ${
                              isActive ? 'bg-night text-lime' : 'bg-coral text-ink'
                            }`}
                            aria-label={`${chatUnread} unread chat ${chatUnread === 1 ? 'message' : 'messages'}`}
                            title={`${chatUnread} unread chat ${chatUnread === 1 ? 'message' : 'messages'}`}
                          >
                            {chatUnreadLabel}
                          </span>
                        )}
                        <ArrowUpRight size={14} className={`transition ${isActive ? 'opacity-60' : 'opacity-0 group-hover:opacity-50'}`} />
                      </>
                    )}
                  </NavLink>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="mt-auto space-y-3 pt-7">
          <div className="rounded-[10px] border border-white/[0.08] bg-white/[0.035] p-3">
            <div className="mb-2.5 flex items-center justify-between px-1">
              <p className="eyebrow text-cream/35">Appearance</p>
              <span className="text-[10px] font-bold text-cream/45">{theme === 'dark' ? 'Dark mode' : 'Light mode'}</span>
            </div>
            <div className="relative grid grid-cols-2 rounded-full border border-white/[0.08] bg-night/60 p-1" role="group" aria-label="Color mode">
              <span
                aria-hidden="true"
                className={`theme-switch-thumb pointer-events-none absolute inset-y-1 left-1 w-[calc(50%-4px)] rounded-full bg-lime shadow-[0_6px_16px_-8px_rgba(200,241,105,0.9)] ${theme === 'dark' ? 'translate-x-full' : 'translate-x-0'}`}
              />
              <button
                type="button"
                onClick={() => setTheme('light')}
                aria-pressed={theme === 'light'}
                className={themeOptionClass('light')}
              >
                <Sun size={13} strokeWidth={2.4} /> Light
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark')}
                aria-pressed={theme === 'dark'}
                className={themeOptionClass('dark')}
              >
                <Moon size={13} strokeWidth={2.4} /> Dark
              </button>
            </div>
          </div>

        </div>

        <div className="mt-5 flex items-center gap-3 border-t border-white/[0.08] pt-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-lime text-[12px] font-extrabold text-ink">{initials || 'V'}</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12.5px] font-extrabold tracking-[-0.01em] text-cream">{currentMe.user.name}</p>
            <p className="truncate text-[11px] font-medium text-cream/40">{currentMe.user.email}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-cream/50 transition hover:bg-white/10 hover:text-cream disabled:opacity-40"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="theme-app min-h-screen bg-paper text-ink" data-theme={theme}>
      <a href="#main-content" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-full focus:bg-lime focus:px-4 focus:py-2.5 focus:text-[13px] focus:font-extrabold focus:text-ink">Skip to main content</a>
      <aside
        className={`theme-night fixed inset-y-0 left-0 z-40 hidden w-[264px] flex-col overflow-y-auto bg-ink px-5 pb-5 pt-5 lg:flex ${
          theme === 'dark' ? 'border-r border-white/[0.06]' : ''
        }`}
      >
        {sidebarContent()}
      </aside>

      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-[90] lg:hidden">
            <motion.button
              type="button"
              aria-label="Close menu"
              className="absolute inset-0 bg-night/70 backdrop-blur-sm"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileOpen(false)}
            />
            <motion.aside
              className="theme-night absolute inset-y-0 left-0 flex w-[286px] max-w-[86vw] flex-col overflow-y-auto bg-ink px-5 pb-5 pt-5 shadow-2xl"
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'tween', duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            >
              {sidebarContent()}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="lg:pl-[264px]">
        {!me.user.emailVerified && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-warn-border bg-warn-bg px-4 py-2.5 text-[11.5px] font-bold text-warn-fg sm:px-7 lg:px-10">
            <span className="flex items-center gap-2"><MailCheck size={15} /> Verify your email so you do not lose access to deal alerts and recovery.</span>
            <button type="button" onClick={() => void resendVerification()} disabled={resending} className="rounded-full border border-warn-border bg-white/60 px-3 py-1 text-[11px] font-extrabold transition hover:bg-white disabled:opacity-50">{resending ? 'Sending…' : 'Resend email'}</button>
          </div>
        )}

        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-4 border-b border-ink/[0.07] bg-paper/85 px-4 backdrop-blur-xl sm:px-7 lg:px-10">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="flex h-10 w-10 items-center justify-center rounded-full border border-ink/10 bg-white/70 text-ink transition hover:bg-white lg:hidden"
              aria-label="Open menu"
            >
              <Menu size={18} />
            </button>
            <Logo theme="light" />
            <span className="hidden h-5 w-px bg-ink/10 sm:block" />
            <span className="hidden items-center gap-1.5 text-[12px] font-bold text-ink/45 sm:flex">
              <RoleIcon size={13} className="text-ink/35" />
              {location.pathname === '/app/requests/new' ? 'New Request' : location.pathname.endsWith('/messages') ? 'Messages' : roleDef.workspace}
            </span>
          </div>
          <div className="flex items-center gap-2.5 sm:gap-3">
            <span className="hidden items-center gap-2 rounded-full border border-ink/[0.08] bg-white/55 px-3 py-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.1em] text-ink/50 md:inline-flex">
              <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-[#31A05F]" /> Marketplace live
            </span>
            <Link
              to={chatLanding}
              className="relative flex h-10 w-10 items-center justify-center rounded-full border border-ink/10 bg-white/70 text-ink transition hover:bg-white"
              aria-label={`Chat messages${chatUnread > 0 ? `, ${chatUnread} unread` : ''}`}
              title={chatUnread > 0 ? `${chatUnread} unread chat ${chatUnread === 1 ? 'message' : 'messages'}` : 'Chat messages'}
            >
              <MessageSquare size={17} strokeWidth={2.2} />
              {chatUnread > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-paper bg-coral px-1 text-[9px] font-extrabold text-ink">
                  {chatUnreadLabel}
                </span>
              )}
            </Link>
            <Notifications />
            <div className="flex items-center gap-2 rounded-full border border-ink/[0.08] bg-white/60 py-1 pl-1 pr-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-night text-[10.5px] font-extrabold text-lime">{initials || 'V'}</span>
              <span className="hidden text-[12px] font-extrabold tracking-[-0.01em] sm:block">{me.user.name.split(' ')[0]}</span>
            </div>
          </div>
        </header>

        <OfflineBanner />
        <AnnouncementBanner />

        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-[1380px] px-4 py-7 outline-none sm:px-7 lg:px-10 lg:py-9">
          <LenderDisclosureNotice />
          <Outlet />
        </main>
      </div>
      <SupportWidget />
    </div>
  );
}
