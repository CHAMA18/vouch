import { Link } from 'react-router-dom';

export function Logo({ to = '/', theme = 'dark' }: { to?: string; theme?: 'dark' | 'light' }) {
  return (
    <Link to={to} className="group inline-flex items-center gap-2.5" aria-label="Vouch home">
      <span className="flex h-8 w-8 items-center justify-center rounded-[11px] bg-lime transition-transform duration-300 group-hover:-rotate-6">
        <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" aria-hidden="true">
          <path d="M5 6.2 12 18.2 19 6.2" stroke="#08120E" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M8.9 6.2 12 11.4l3.1-5.2" stroke="#08120E" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" opacity="0.55" />
          <circle cx="12" cy="18.1" r="1.6" fill="#08120E" />
        </svg>
      </span>
      <span className={`text-[22px] font-extrabold leading-none tracking-[-0.055em] ${theme === 'dark' ? 'text-cream' : 'text-ink'}`}>
        vouch<span className={theme === 'dark' ? 'text-lime' : 'text-moss'}>.</span>
      </span>
    </Link>
  );
}
