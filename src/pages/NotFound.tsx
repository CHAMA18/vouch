import { Link } from 'react-router-dom';
import { ArrowLeft, Compass } from 'lucide-react';
import { Logo } from '../components/Logo';

export default function NotFound() {
  return (
    <div className="grain relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-ink px-5 text-center text-cream">
      <div className="bg-grid-dark absolute inset-0 opacity-50" aria-hidden="true" />
      <div className="absolute -right-32 top-1/4 h-96 w-96 rounded-full bg-lime/[0.14] blur-[120px]" aria-hidden="true" />
      <div className="relative">
        <Logo />
        <div className="mx-auto mt-10 flex h-16 w-16 items-center justify-center rounded-[6px] bg-lime text-ink">
          <Compass size={28} />
        </div>
        <p className="eyebrow mt-7 text-lime">Error 404</p>
        <h1 className="display mt-3 max-w-2xl text-[clamp(2.8rem,6vw,5rem)]">
          This page took its business <em className="text-lime">elsewhere.</em>
        </h1>
        <p className="mx-auto mt-5 max-w-md text-[14px] font-medium leading-relaxed text-cream/50">
          The link may be old, or the page moved. The marketplace is still open.
        </p>
        <Link to="/" className="btn btn-lime btn-lg mt-8">
          <ArrowLeft size={17} /> Back to Vouch
        </Link>
      </div>
    </div>
  );
}
