import { useEffect, useRef, useState } from 'react';

const POSTER = '/media/hero-current-poster.webp';
const VIDEO = '/media/hero-current.mp4';

export function HeroBackdrop() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);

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
  }, []);

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
      <img
        src={POSTER}
        alt=""
        className="h-full w-full object-cover object-[68%_50%] sm:object-center"
      />
      <video
        ref={videoRef}
        className={`hero-motion-video absolute inset-0 h-full w-full object-cover object-[68%_50%] transition-opacity duration-700 sm:object-center ${
          ready ? 'opacity-100' : 'opacity-0'
        }`}
        autoPlay
        muted
        loop
        playsInline
        preload="auto"
        poster={POSTER}
        tabIndex={-1}
        onPlaying={() => setReady(true)}
      >
        <source src={VIDEO} type="video/mp4" />
      </video>

      {/* Legibility overlays keep the hero copy sharp without flattening the current. */}
      <div className="absolute inset-0 bg-ink/45 sm:bg-transparent" />
      <div className="absolute inset-0 hidden bg-[linear-gradient(90deg,#08120E_0%,rgba(8,18,14,0.90)_16%,rgba(8,18,14,0.70)_36%,rgba(8,18,14,0.26)_58%,rgba(8,18,14,0.04)_80%,rgba(8,18,14,0)_100%)] sm:block" />
      <div className="absolute inset-x-0 top-0 h-44 bg-gradient-to-b from-ink via-ink/55 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-ink via-ink/60 to-transparent" />
      <div className="bg-grid-dark absolute inset-0 opacity-30 [mask-image:linear-gradient(to_bottom,black,transparent_82%)]" />
    </div>
  );
}
