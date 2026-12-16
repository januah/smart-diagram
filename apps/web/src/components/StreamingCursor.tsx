/**
 * StreamingCursor.tsx — Animated blinking caret for UX-16 (Live Preview).
 *
 * Renders a thin vertical line that blinks, positioned relative to its
 * container. Optionally shows an "AI is thinking…" label when the stream
 * is still active.
 *
 * Uses CSS keyframes for the blink effect — no JavaScript animation.
 */
import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';

export interface StreamingCursorProps {
  /** Character position within the text stream; maps to a rough visual offset. */
  position?: number;
  /** Whether generation is still in progress (affects the label text). */
  isComplete?: boolean;
  /** Optional custom label text; defaults to "AI is thinking…". */
  label?: string;
  /** Whether to show the label at all. */
  showLabel?: boolean;
  /** Additional CSS class for the outer wrapper. */
  className?: string;
}

/**
 * The cursor component itself — the blinking caret.
 */
function BlinkingCaret({ className }: { className?: string }) {
  const style: CSSProperties = {
    display: 'inline-block',
    width: 2,
    height: 18,
    background: '#3B82F6',
    animation: 'sd-blink-caret 600ms ease-in-out infinite',
    verticalAlign: 'middle',
  };
  return <span className={className} style={style} />;
}

/**
 * The cursor component — blinking caret with optional label.
 */
export function StreamingCursor({
  position = 0,
  isComplete = false,
  label,
  showLabel = true,
  className = '',
}: StreamingCursorProps) {
  const [offset, setOffset] = useState(0);

  // Subtle horizontal drift based on character position (UX: shows "parsing" feel)
  useEffect(() => {
    let frame: number;
    const tick = () => {
      const t = Date.now() / 1000;
      setOffset(Math.sin(t * 2 + position * 0.1) * 3);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [position]);

  if (isComplete) return null; // No cursor when generation is done

  return (
    <div
      className={className}
      style={{
        position: 'absolute',
        left: 8 + offset,
        top: 4,
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        zIndex: 10,
        pointerEvents: 'none',
      }}
    >
      <BlinkingCaret />
      {showLabel && (
        <span
          style={{
            fontSize: 11,
            color: '#6B7280',
            fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
            fontStyle: 'italic',
          }}
        >
          {label ?? 'AI is thinking…'}
        </span>
      )}
    </div>
  );
}

/**
 * Inject the blink keyframes once into the document head.
 * This component should only render once (it won't duplicate on re-renders).
 */
export function StreamingCursorStyles() {
  useEffect(() => {
    const styleId = 'sd-streaming-cursor-styles';
    if (document.getElementById(styleId)) return;

    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = `
      @keyframes sd-blink-caret {
        0%, 100% { opacity: 1; }
        50% { opacity: 0; }
      }
    `;
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, []);

  return null;
}
