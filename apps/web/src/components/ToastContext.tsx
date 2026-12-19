import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Info, X } from 'lucide-react';
import { SuccessBurstCheck } from './MotionPrimitives';

export type ToastTone = 'info' | 'success' | 'error';

export interface ToastInput {
  title: string;
  detail?: string;
  tone?: ToastTone;
  durationMs?: number;
}

interface ToastItem extends ToastInput {
  id: string;
  tone: ToastTone;
  closing?: boolean;
}

interface ToastContextValue {
  showToast: (toast: ToastInput) => void;
}

const ToastContext = createContext<ToastContextValue>({ showToast: () => {} });

export function useToast() {
  return useContext(ToastContext);
}

/**
 * Swipeable Liquid Glass Toast / Snackbar stack.
 * Supports smooth slide entrance/exit, card-stack depth, and horizontal
 * swipe-to-dismiss with rotation & opacity physics.
 */
function SwipeableToastCard({
  item,
  stackIndex,
  onDismiss,
}: {
  item: ToastItem;
  stackIndex: number;
  onDismiss: (id: string) => void;
}) {
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef<number | null>(null);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    startXRef.current = e.clientX;
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (startXRef.current === null) return;
    setDragX(e.clientX - startXRef.current);
  };

  const finishDrag = () => {
    if (startXRef.current === null) return;
    startXRef.current = null;
    setDragging(false);
    if (Math.abs(dragX) > 72) {
      onDismiss(item.id);
    } else {
      setDragX(0);
    }
  };

  const stackScale = Math.max(0.92, 1 - stackIndex * 0.035);
  const stackLift = stackIndex * -4;
  const dragOpacity = Math.max(0.25, 1 - Math.abs(dragX) / 220);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="lg-toast"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDrag}
      onPointerCancel={finishDrag}
      style={{
        transform: `translate3d(${dragX}px, ${stackLift}px, 0) rotate(${dragX * 0.045}deg) scale(${stackScale})`,
        opacity: dragging ? dragOpacity : undefined,
        transition: dragging
          ? 'none'
          : 'transform 260ms cubic-bezier(0.34, 1.56, 0.64, 1), opacity 200ms ease',
        touchAction: 'pan-y',
      }}
      className={`lg-pill pointer-events-auto select-none cursor-grab active:cursor-grabbing rounded-2xl px-3.5 py-2.5 flex items-center gap-2.5 min-w-[240px] max-w-[340px] ${
        item.closing ? 'lg-toast-exit' : 'lg-toast-enter'
      } ${item.tone === 'error' ? 'lg-shake border-red-200/90' : ''}`}
    >
      <span className="shrink-0 flex items-center justify-center">
        {item.tone === 'success' ? (
          <SuccessBurstCheck size={18} />
        ) : item.tone === 'error' ? (
          <AlertCircle className="w-4 h-4 text-red-600" />
        ) : (
          <Info className="w-4 h-4 text-blue-600" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-slate-900 truncate">{item.title}</div>
        {item.detail && <div className="text-[11px] text-slate-600 truncate">{item.detail}</div>}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(item.id)}
        aria-label="Dismiss notification"
        className="p-1 rounded-full lg-btn-ghost text-slate-400 hover:text-slate-700 shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, closing: true } : t)));
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 220);
  }, []);

  const showToast = useCallback(
    (input: ToastInput) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const item: ToastItem = { ...input, id, tone: input.tone ?? 'info' };
      setToasts((prev) => [item, ...prev].slice(0, 3));
      window.setTimeout(() => dismiss(id), input.durationMs ?? 3200);
    },
    [dismiss],
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div
        aria-label="Notifications"
        className="fixed bottom-4 right-4 z-[60] pointer-events-none flex flex-col-reverse gap-2 items-end"
      >
        {toasts.map((item, idx) => (
          <SwipeableToastCard key={item.id} item={item} stackIndex={idx} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}
