import { useEffect, useRef, useState } from 'react';

const LANDSCAPE = {
  video: '/media/hero-current.mp4',
  poster: '/media/hero-current-poster.webp',
};
const PORTRAIT = {
  video: '/media/hero-current-portrait.mp4',
  poster: '/media/hero-current-portrait-poster.webp',
};
const PORTRAIT_QUERY = '(max-width: 1023px)';

function getIsPortrait() {
  return typeof window !== 'undefined' && window.matchMedia(PORTRAIT_QUERY).matches;
}

type NetworkInformationLike = { saveData?: boolean; effectiveType?: string };

function connectionAllowsVideo(): boolean {
  if (typeof navigator === 'undefined') return false;
  const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
  if (!connection) return true;
  if (connection.saveData) return false;
  const type = String(connection.effectiveType || '');
  return !(type.includes('2g') || type === 'slow-2g');
}

// Mobile-first hero: the poster renders immediately, and the heavier video is
// requested only when the hero is visible on a connection that can afford it.
export function HeroBackdrop() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPortrait, setIsPortrait] = useState(getIsPortrait);
  const [shouldLoad, setShouldLoad] = useState(false);
  const [ready, setReady] = useState(false);
  const source = isPortrait ? PORTRAIT : LANDSCAPE;

  useEffect(() => {
    const query = window.matchMedia(PORTRAIT_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      setReady(false);
      setShouldLoad(false);
      setIsPortrait(event.matches);
    };
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    const node = wrapRef.current;
    if (!node) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    let visible = false;
    let cancelled = false;

    const update = () => {
      if (cancelled) return;
      const allowed = visible && !reduce.matches && connectionAllowsVideo() && !document.hidden;
      setShouldLoad(allowed);
    };

    const observer = 'IntersectionObserver' in window
      ? new IntersectionObserver((entries) => {
          visible = Boolean(entries[0]?.isIntersecting);
          update();
        }, { threshold: 0.05 })
      : null;
    if (observer) observer.observe(node);
    else { visible = true; update(); }

    const onChange = () => update();
    reduce.addEventListener?.('change', onChange);
    document.addEventListener('visibilitychange', onChange);
    return () => {
      cancelled = true;
      observer?.disconnect();
      reduce.removeEventListener?.('change', onChange);
      document.removeEventListener('visibilitychange', onChange);
    };
  }, [isPortrait]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !shouldLoad) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const tryPlay = () => {
      if (reduce.matches) { video.pause(); return; }
      const attempt = video.play();
      if (attempt) attempt.catch(() => {});
    };
    video.load();
    tryPlay();
    video.addEventListener('canplay', tryPlay);
    return () => video.removeEventListener('canplay', tryPlay);
  }, [shouldLoad, isPortrait]);

  return (
    <div ref={wrapRef} className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <img
        src={source.poster}
        alt=""
        decoding="async"
        fetchPriority="high"
        className="h-full w-full object-cover"
      />
      {shouldLoad && (
        <video
          ref={videoRef}
          key={source.video}
          src={source.video}
          className={`hero-motion-video absolute inset-0 h-full w-full object-cover transition-opacity duration-700 ${
            ready ? 'opacity-100' : 'opacity-0'
          }`}
          autoPlay
          muted
          loop
          playsInline
          preload="none"
          poster={source.poster}
          tabIndex={-1}
          onPlaying={() => setReady(true)}
        />
      )}

      {/* Legibility overlays keep the hero copy sharp without flattening the current. */}
      <div className="absolute inset-0 bg-ink/45 sm:bg-transparent" />
      <div className="absolute inset-0 hidden bg-[linear-gradient(90deg,#08120E_0%,rgba(8,18,14,0.90)_16%,rgba(8,18,14,0.70)_36%,rgba(8,18,14,0.26)_58%,rgba(8,18,14,0.04)_80%,rgba(8,18,14,0)_100%)] sm:block" />
      <div className="absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-ink via-ink/55 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-ink via-ink/60 to-transparent" />
      <div className="bg-grid-dark absolute inset-0 opacity-30 [mask-image:linear-gradient(to_bottom,black,transparent_82%)]" />
    </div>
  );
}
