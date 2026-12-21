import { useEffect, useRef, useState } from 'react';

const LANDSCAPE = {
  video: '/media/hero-current.mp4',
  poster: '/media/hero-current-poster.webp',
};
const PORTRAIT = {
  video: '/media/hero-current-portrait.mp4',
  poster: '/media/hero-current-portrait-poster.webp',
};
// The stacked hero layout runs below the lg breakpoint, so tablets and phones
// both get the portrait composition.
const PORTRAIT_QUERY = '(max-width: 1023px)';

function getIsPortrait() {
  return typeof window !== 'undefined' && window.matchMedia(PORTRAIT_QUERY).matches;
}

export function HeroBackdrop() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isPortrait, setIsPortrait] = useState(getIsPortrait);
  const [ready, setReady] = useState(false);
  const source = isPortrait ? PORTRAIT : LANDSCAPE;

  useEffect(() => {
    const query = window.matchMedia(PORTRAIT_QUERY);
    const onChange = (event: MediaQueryListEvent) => {
      setReady(false);
      setIsPortrait(event.matches);
    };
    query.addEventListener?.('change', onChange);
    return () => query.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');

    const tryPlay = () => {
      if (reduce.matches) {
        video.pause();
        return;
      }
      const attempt = video.play();
      if (attempt) attempt.catch(() => {});
    };

    video.load();
    tryPlay();
    video.addEventListener('canplay', tryPlay);

    const onPreferenceChange = () => {
      setReady(false);
      if (reduce.matches) video.pause();
      else tryPlay();
    };
    reduce.addEventListener?.('change', onPreferenceChange);

    let observer: IntersectionObserver | undefined;
    if ('IntersectionObserver' in window) {
      observer = new IntersectionObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        if (entry.isIntersecting) tryPlay();
        else video.pause();
      }, { threshold: 0.01 });
      observer.observe(video);
    }

    return () => {
      video.removeEventListener('canplay', tryPlay);
      reduce.removeEventListener?.('change', onPreferenceChange);
      observer?.disconnect();
    };
  }, [isPortrait]);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <img
        src={source.poster}
        alt=""
        className="h-full w-full object-cover"
      />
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
        preload="auto"
        poster={source.poster}
        tabIndex={-1}
        onPlaying={() => setReady(true)}
      />

      {/* Legibility overlays keep the hero copy sharp without flattening the current. */}
      <div className="absolute inset-0 bg-ink/45 sm:bg-transparent" />
      <div className="absolute inset-0 hidden bg-[linear-gradient(90deg,#08120E_0%,rgba(8,18,14,0.90)_16%,rgba(8,18,14,0.70)_36%,rgba(8,18,14,0.26)_58%,rgba(8,18,14,0.04)_80%,rgba(8,18,14,0)_100%)] sm:block" />
      <div className="absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-ink via-ink/55 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-ink via-ink/60 to-transparent" />
      <div className="bg-grid-dark absolute inset-0 opacity-30 [mask-image:linear-gradient(to_bottom,black,transparent_82%)]" />
    </div>
  );
}
