import { useEffect, useRef, useState } from 'react';
import { clockFormat, longRemaining } from '../lib/format';

export function useRemaining(iso: string | null | undefined, onEnd?: () => void): number {
  const [remaining, setRemaining] = useState(() => (iso ? new Date(iso).getTime() - Date.now() : 0));
  const onEndRef = useRef(onEnd);
  onEndRef.current = onEnd;

  useEffect(() => {
    if (!iso) {
      setRemaining(0);
      return;
    }
    let ended = false;
    const tick = () => {
      const left = new Date(iso).getTime() - Date.now();
      setRemaining(left);
      if (left <= 0 && !ended) {
        ended = true;
        onEndRef.current?.();
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [iso]);

  return Math.max(0, remaining);
}

export function Countdown({
  to,
  mode = 'clock',
  className = '',
  onEnd,
}: {
  to: string | null | undefined;
  mode?: 'clock' | 'long';
  className?: string;
  onEnd?: () => void;
}) {
  const ms = useRemaining(to, onEnd);
  return <span className={`num ${className}`}>{mode === 'clock' ? clockFormat(ms) : longRemaining(ms)}</span>;
}

export function FirstLookCountdown({ expiresAt }: { expiresAt: string | null }) {
  return <Countdown to={expiresAt} mode="clock" />;
}
