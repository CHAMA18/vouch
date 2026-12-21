import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { RefreshCw, X } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

type Variant = 'primary' | 'lime' | 'outline' | 'white' | 'ghost' | 'danger';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  className = '',
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  const sizeClass = size === 'sm' ? 'btn-sm' : size === 'lg' ? 'btn-lg' : '';
  return (
    <button
      type={type}
      className={`btn btn-${variant} ${sizeClass} ${className}`}
      disabled={disabled || loading}
      {...rest}
    >
      {loading && <RefreshCw size={15} strokeWidth={2.4} className="animate-spin" />}
      {children}
    </button>
  );
}

type BadgeTone = 'neutral' | 'lime' | 'coral' | 'sky' | 'green' | 'outline' | 'danger';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-ink/[0.06] text-ink/70',
  lime: 'bg-lime text-ink',
  coral: 'bg-coral-soft text-coral-soft-fg',
  sky: 'bg-sky-soft text-sky-soft-fg',
  green: 'bg-green-soft text-green-soft-fg',
  outline: 'border border-ink/15 bg-transparent text-ink/65',
  danger: 'bg-danger-soft text-danger-soft-fg',
};

export function Badge({
  children,
  tone = 'neutral',
  className = '',
  dot = false,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
  dot?: boolean;
}) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold uppercase tracking-[0.09em] ${BADGE_TONES[tone]} ${className}`}>
      {dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

export function PageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div className="flex min-h-[52vh] flex-col items-center justify-center gap-3 text-ink/45">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-ink/10 border-t-ink" />
      <p className="text-[13px] font-bold">{label}…</p>
    </div>
  );
}

export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return <span className={`inline-block animate-spin rounded-full border-2 border-current border-t-transparent ${className}`} aria-hidden="true" />;
}

export function InitialsAvatar({
  name,
  accent = '#163C2E',
  size = 'md',
  rounded = 'full',
}: {
  name: string;
  accent?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  rounded?: 'full' | '2xl';
}) {
  const sizeClass = size === 'sm' ? 'h-8 w-8 text-[10px]' : size === 'lg' ? 'h-14 w-14 text-[16px]' : size === 'xl' ? 'h-20 w-20 text-[22px]' : 'h-10 w-10 text-[12px]';
  const letters = String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center font-extrabold tracking-[-0.02em] text-white ${sizeClass} ${rounded === 'full' ? 'rounded-full' : 'rounded-[6px]'}`}
      style={{ backgroundColor: accent }}
      aria-hidden="true"
    >
      {letters || 'V'}
    </span>
  );
}

export function Modal({
  open,
  onClose,
  title,
  eyebrow,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  eyebrow?: ReactNode;
  children: ReactNode;
  maxWidth?: string;
}) {
  const { theme } = useTheme();
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[110] flex items-end justify-center bg-night/70 p-0 backdrop-blur-[6px] sm:items-center sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            data-theme={theme}
            className={`theme-app relative max-h-[92vh] w-full ${maxWidth} overflow-y-auto rounded-t-[10px] border border-ink/10 bg-cream p-6 text-ink shadow-lift sm:rounded-[10px] sm:p-8`}
            initial={{ opacity: 0, y: 28, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
          >
            {(eyebrow || title) && (
              <div className="mb-5 flex items-start justify-between gap-4 pr-10">
                <div>
                  {eyebrow && <p className="eyebrow mb-2 text-ink/45">{eyebrow}</p>}
                  {title && <h2 className="text-[24px] font-extrabold leading-[1.08] tracking-[-0.04em]">{title}</h2>}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="absolute right-5 top-5 flex h-9 w-9 items-center justify-center rounded-full border border-ink/10 bg-white text-ink/60 transition hover:bg-paper hover:text-ink"
              aria-label="Close dialog"
            >
              <X size={17} />
            </button>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  className = '',
}: {
  options: { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  className?: string;
}) {
  return (
    <div className={`inline-flex rounded-full border border-ink/10 bg-white p-1 ${className}`}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={`rounded-full font-bold transition ${size === 'sm' ? 'px-3 py-1.5 text-[11.5px]' : 'px-4 py-2 text-[12.5px]'} ${
              active ? 'bg-ink text-cream shadow-sm' : 'text-ink/55 hover:text-ink'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export function SectionEmpty({
  icon,
  title,
  body,
  action,
}: {
  icon: ReactNode;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-[10px] border border-dashed border-ink/15 bg-white/40 px-6 py-10 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-[6px] bg-ink/[0.05] text-ink/50">{icon}</div>
      <h3 className="text-[16px] font-extrabold tracking-[-0.02em]">{title}</h3>
      <p className="mt-1.5 max-w-sm text-[13px] font-medium leading-relaxed text-ink/50">{body}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
