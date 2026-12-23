import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

const canAnimate = () =>
  typeof window.matchMedia === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** True while the element is on screen; with `once` it stays true after the first time. */
export function useInView(ref: RefObject<HTMLElement | null>, once = true): boolean {
  const [inView, setInView] = useState(typeof IntersectionObserver === 'undefined');
  const done = once && inView;

  useEffect(() => {
    if (done || !ref.current || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), {
      rootMargin: '0px 0px -8% 0px',
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, done]);

  return inView;
}

/** Direct children rise in one after another the first time this scrolls into view. */
export function Reveal({ children, className = '' }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const visible = useInView(ref);
  return (
    <div ref={ref} className={`lf-stagger ${visible ? 'is-visible' : ''} ${className}`}>
      {children}
    </div>
  );
}

/**
 * Counts to `value` whenever it changes, and from zero each time `play` turns on.
 * Screen readers and reduced-motion users get the final number straight away.
 */
export function AnimatedNumber({
  value,
  format = String,
  play = true,
}: {
  value: number;
  format?: (n: number) => string;
  play?: boolean;
}) {
  const [shown, setShown] = useState(value);
  const current = useRef(value);
  const wasPlaying = useRef(play);

  useEffect(() => {
    const restarted = play && !wasPlaying.current;
    wasPlaying.current = play;
    if (!play || !canAnimate()) {
      current.current = value;
      setShown(value);
      return undefined;
    }
    const from = restarted ? 0 : current.current;
    if (from === value) return undefined;
    const started = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, Math.max(0, (now - started) / (restarted ? 700 : 350)));
      current.current = from + (value - from) * (1 - (1 - t) ** 3);
      setShown(current.current);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [value, play]);

  return (
    <>
      <span aria-hidden="true" className="tabular-nums">
        {format(shown)}
      </span>
      <span className="sr-only">{format(value)}</span>
    </>
  );
}
