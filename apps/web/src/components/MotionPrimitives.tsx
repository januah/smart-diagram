import { useEffect, useRef, useState } from 'react';
import type { NavigateFunction } from 'react-router-dom';

/**
 * Expanding circular ripple wave radiating from the click/tap point.
 * Safe under prefers-reduced-motion (CSS suppresses animation).
 */
export function triggerRipple(event: React.MouseEvent<HTMLElement>) {
  const host = event.currentTarget;
  const rect = host.getBoundingClientRect();
  const size = Math.max(rect.width, rect.height) * 1.8;
  const x = event.clientX - rect.left - size / 2;
  const y = event.clientY - rect.top - size / 2;
  const wave = document.createElement('span');
  wave.className = 'lg-ripple-wave';
  wave.style.width = `${size}px`;
  wave.style.height = `${size}px`;
  wave.style.left = `${x}px`;
  wave.style.top = `${y}px`;
  host.appendChild(wave);
  window.setTimeout(() => wave.remove(), 520);
}

/**
 * Navigate using the browser View Transitions API when available so
 * shared elements / hero cards morph smoothly into the detail view.
 */
export function navigateWithTransition(navigate: NavigateFunction, to: string) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => void };
  if (typeof doc.startViewTransition === 'function') {
    doc.startViewTransition(() => navigate(to));
  } else {
    navigate(to);
  }
}

/** Animated SVG stroke checkmark with subtle radial success burst particles. */
export function SuccessBurstCheck({ size = 16 }: { size?: number }) {
  return (
    <span className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="text-emerald-600"
      >
        <circle
          cx="12"
          cy="12"
          r="10"
          fill="rgba(16, 185, 129, 0.14)"
          stroke="currentColor"
          strokeWidth="1.8"
          className="lg-check-ring"
        />
        <path
          d="M7.5 12.4L10.6 15.5L16.8 9"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="lg-check-stroke"
        />
      </svg>
      <span className="lg-burst-dot" style={{ '--angle': '0deg' } as React.CSSProperties} />
      <span className="lg-burst-dot" style={{ '--angle': '60deg' } as React.CSSProperties} />
      <span className="lg-burst-dot" style={{ '--angle': '120deg' } as React.CSSProperties} />
      <span className="lg-burst-dot" style={{ '--angle': '180deg' } as React.CSSProperties} />
      <span className="lg-burst-dot" style={{ '--angle': '240deg' } as React.CSSProperties} />
      <span className="lg-burst-dot" style={{ '--angle': '300deg' } as React.CSSProperties} />
    </span>
  );
}

/** Crisp Apple-style circular spinner for indeterminate waits. */
export function GlassSpinner({ size = 14, className = '' }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      style={{ width: size, height: size }}
      className={`lg-spinner inline-block rounded-full border-2 border-current border-t-transparent shrink-0 ${className}`}
    />
  );
}

/**
 * Viewport reveal hook: observes when an element enters view and marks it visible
 * for staggered fade+slide entrance. Defaults to visible if IntersectionObserver is unavailable.
 */
export function useReveal<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null);
  const [visible, setVisible] = useState(typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (visible) return;
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '40px 0px', threshold: 0.02 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);

  return { ref, visible };
}
