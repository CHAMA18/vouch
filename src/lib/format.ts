import type { DocumentKind, OfferStatus, RequestStatus } from './types';

// Default currency for every amount in Vouch. Money is stored in minor units (100 ngwee per kwacha).
export const CURRENCY = {
  code: 'ZMW',
  symbol: 'K',
  locale: 'en-ZM',
  name: 'Zambian kwacha',
} as const;

const CURRENCY_META: Record<string, { symbol: string; locale: string }> = {
  ZMW: { symbol: 'K', locale: 'en-ZM' },
  USD: { symbol: '$', locale: 'en-US' },
  ZAR: { symbol: 'R', locale: 'en-ZA' },
  KES: { symbol: 'KSh', locale: 'en-KE' },
  NGN: { symbol: '₦', locale: 'en-NG' },
};

export function currencyMeta(code?: string | null): { code: string; symbol: string; locale: string } {
  const resolved = String(code || 'ZMW').toUpperCase();
  const meta = CURRENCY_META[resolved] || CURRENCY_META.ZMW;
  return { code: resolved, ...meta };
}

function amountNumber(value: number, showCents: boolean, locale: string = CURRENCY.locale): string {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: showCents ? 2 : 0,
    maximumFractionDigits: showCents ? 2 : 0,
  }).format(Math.abs(value));
}

export function money(cents: number, opts: { cents?: boolean; currency?: string } = {}): string {
  const showCents = opts.cents ?? false;
  const value = (cents || 0) / 100;
  const meta = currencyMeta(opts.currency);
  return `${value < 0 ? '-' : ''}${meta.symbol}${amountNumber(value, showCents, meta.locale)}`;
}

export function pct(bps: number, digits = 2): string {
  return `${((bps || 0) / 100).toFixed(digits)}%`;
}

export function compactMoney(cents: number): string {
  const value = (cents || 0) / 100;
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1000000) return `${sign}${CURRENCY.symbol}${(abs / 1000000).toFixed(1).replace(/\.0$/, '')}M`;
  if (abs >= 1000) return `${sign}${CURRENCY.symbol}${(abs / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return money(cents);
}

export function dateShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(iso));
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  }).format(new Date(iso));
}

export function dateLong(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(iso));
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '';
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 45000) return 'just now';
  const mins = Math.floor(diff / 60000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return dateShort(iso);
}

export function formatBytes(bytes: number): string {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function clockFormat(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  if (hours > 0) return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function longRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m`;
  const hours = Math.floor(total / 3600);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const rem = hours % 24;
    return rem ? `${days}d ${rem}h` : `${days}d`;
  }
  return `${hours}h ${Math.floor((total % 3600) / 60)}m`;
}

export function kindLabel(kind: DocumentKind | string): string {
  const labels: Record<string, string> = {
    payslip: 'Payslip',
    contract: 'Contract',
    deal: 'Signed deal',
    bank_statement: 'Bank statement',
    other: 'Other',
  };
  return labels[kind] || 'Document';
}

export function requestStatusLabel(status: RequestStatus | string): string {
  const labels: Record<string, string> = {
    open: 'Open',
    funded: 'Funded',
    withdrawn: 'Withdrawn',
    expired: 'Expired',
  };
  return labels[status] || status;
}

export function offerStatusLabel(status: OfferStatus | string): string {
  const labels: Record<string, string> = {
    active: 'Live',
    accepted: 'Accepted',
    declined: 'Not chosen',
    withdrawn: 'Withdrawn',
    expired: 'Expired',
  };
  return labels[status] || status;
}

export function initials(name: string): string {
  return String(name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() || '')
    .join('');
}

export function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function fullName(first: string, last: string): string {
  return `${first} ${last}`.trim();
}
