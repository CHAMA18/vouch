import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  LayoutDashboard, Plus, FileText, Users, Gavel, ReceiptText, LogOut, Menu, X, Timer, ArrowUpRight, BadgeCheck, Sun, Moon,
} from 'lucide-react';
import { Logo } from './Logo';
import { Notifications } from './Notifications';
import { useAuth } from '../context/AuthContext';
import { Theme, useTheme } from '../context/ThemeContext';
import { useToast } from '../context/ToastContext';
import { errorMessage } from '../lib/api';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}

const BORROWER_NAV: NavItem[] = [
  { to: '/app', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/app/requests/new', label: 'New request', icon: Plus },
  { to: '/app/documents', label: 'Document vault', icon: FileText },
  { to: '/app/profile', label: 'Income profile', icon: Users },
];

const LENDER_NAV: NavItem[] = [
  { to: '/lender', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: '/lender/market', label: 'Deal market', icon: Gavel },
  { to: '/lender/proposals', label: 'My proposals', icon: ReceiptText },
];

export function AppShell() {
  const { me, logout } = useAuth();
  const { theme, setTheme } = useTheme();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    document.body.style.overflow = mobileOpen ? 'hidden' : '';
    return () => { document.body.style.overflow = ''; };
  }, [mobileOpen]);

  if (!me) return null;
  const currentMe = me;
  const isLender = me.user.role === 'lender';
  const nav = isLender ? LENDER_NAV : BORROWER_NAV;
  const initials = me.user.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('');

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

        <div className="mb-5 rounded-[20px] border border-white/[0.08] bg-white/[0.045] p-3.5">
          <p className="eyebrow text-cream/35">{isLender ? 'Lender workspace' : 'Borrower workspace'}</p>
          {isLender && currentMe.institution ? (
            <div className="mt-2.5 flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl text-[10px] font-extrabold text-white" style={{ backgroundColor: currentMe.institution.accent }}>
                {currentMe.institution.initials}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-extrabold tracking-[-0.01em] text-cream">{currentMe.institution.name}</p>
                <p className="mt-0.5 flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.08em] text-lime"><BadgeCheck size={11} /> Registered lender</p>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex items-center justify-between">
              <p className="text-[12.5px] font-extrabold tracking-[-0.01em] text-cream">Your money, in motion.</p>
              <span className="flex items-center gap-1.5 rounded-full bg-lime/15 px-2 py-1 text-[9.5px] font-extrabold uppercase tracking-[0.08em] text-lime">
                <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-lime" /> Live
              </span>
            </div>
          )}
        </div>

        <nav className="flex flex-col gap-1" aria-label="Workspace">
          <p className="eyebrow mb-2 px-3 text-cream/30">Menu</p>
          {nav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `group flex items-center gap-3 rounded-2xl px-3.5 py-3 text-[13.5px] font-bold tracking-[-0.01em] transition-all ${
                    isActive ? 'bg-lime text-ink shadow-[0_10px_25px_-14px_rgba(200,241,105,0.75)]' : 'text-cream/60 hover:bg-white/[0.06] hover:text-cream'
                  }`
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon size={17} strokeWidth={2.3} />
                    <span className="flex-1">{item.label}</span>
                    <ArrowUpRight size={14} className={`transition ${isActive ? 'opacity-60' : 'opacity-0 group-hover:opacity-50'}`} />
                  </>
                )}
              </NavLink>
            );
          })}
        </nav>

        <div className="mt-auto space-y-3 pt-7">
          <div className="rounded-[20px] border border-white/[0.08] bg-white/[0.035] p-3">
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

          <div className="rounded-[22px] border border-white/[0.09] bg-gradient-to-br from-white/[0.07] to-transparent p-4">
            <div className="mb-2.5 flex items-center justify-between">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-lime/15 text-lime"><Timer size={16} strokeWidth={2.3} /></span>
              <span className="eyebrow text-cream/30">{isLender ? 'First look' : 'The rule'}</span>
            </div>
            <p className="text-[13px] font-extrabold leading-snug tracking-[-0.015em] text-cream">
              {isLender ? 'First to claim gets 15 minutes.' : 'First accepted offer wins.'}
            </p>
            <p className="mt-1.5 text-[11.5px] font-medium leading-relaxed text-cream/45">
              {isLender
                ? 'Claim a fresh request to unlock its documents and bid before every other lender.'
                : 'One proof file. Live competing offers. Accept one and every other proposal closes.'}
            </p>
            <Link to="/#how-it-works" className="mt-3 inline-flex items-center gap-1 text-[11.5px] font-extrabold text-lime transition hover:gap-2">
              See how it works <ArrowUpRight size={13} />
            </Link>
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
            <span className="hidden text-[12px] font-bold text-ink/45 sm:block">
              {location.pathname === '/app/requests/new' ? 'New request' : isLender ? 'Lender workspace' : 'Borrower workspace'}
            </span>
          </div>
          <div className="flex items-center gap-2.5 sm:gap-3">
            <span className="hidden items-center gap-2 rounded-full border border-ink/[0.08] bg-white/55 px-3 py-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.1em] text-ink/50 md:inline-flex">
              <span className="pulse-dot h-1.5 w-1.5 rounded-full bg-[#31A05F]" /> Marketplace live
            </span>
            <Notifications />
            <div className="flex items-center gap-2 rounded-full border border-ink/[0.08] bg-white/60 py-1 pl-1 pr-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-night text-[10.5px] font-extrabold text-lime">{initials || 'V'}</span>
              <span className="hidden text-[12px] font-extrabold tracking-[-0.01em] sm:block">{me.user.name.split(' ')[0]}</span>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1380px] px-4 py-7 sm:px-7 lg:px-10 lg:py-9">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
