import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FileImage, FileText, Image } from 'lucide-react';
import { exportPdf, exportPng, exportSvg } from './exportDiagram';

interface ExportMenuProps {
  /** Getter so the live canvas SVG is read at click time, not render time. */
  getSvg: () => SVGSVGElement | null;
  filename: string;
}

/**
 * Export dropdown for the editor top bar (PRD FR-08: SVG, PNG 1x/2x/3x, PDF).
 * Client-side export of the current canvas geometry; the server-side export
 * endpoint (PRD §8) will supersede this in Phase 2.
 */
export function ExportMenu({ getSvg, filename }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const run = async (label: string, fn: () => Promise<void> | void) => {
    const svg = getSvg();
    if (!svg) return;
    setBusy(label);
    setOpen(false);
    try {
      await fn();
    } catch (err) {
      console.error('Export failed:', err);
      window.alert(`Export failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(null);
    }
  };

  const items: { label: string; icon: typeof FileImage; action: () => void | Promise<void> }[] = [
    { label: 'SVG (vector)', icon: FileText, action: () => exportSvg(getSvg()!, filename) },
    { label: 'PNG · 1x', icon: Image, action: () => exportPng(getSvg()!, filename, 1) },
    { label: 'PNG · 2x', icon: Image, action: () => exportPng(getSvg()!, filename, 2) },
    { label: 'PNG · 3x', icon: Image, action: () => exportPng(getSvg()!, filename, 3) },
    { label: 'PDF (print)', icon: FileText, action: () => exportPdf(getSvg()!, filename) },
  ];

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        disabled={busy !== null}
        className="text-sm px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-50"
        title="Export diagram"
      >
        {busy ? busy : (
          <>
            <FileImage className="w-4 h-4" /> Export <ChevronDown className="w-3.5 h-3.5" />
          </>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-1 w-44 bg-white rounded-lg border border-slate-200 shadow-lg py-1 z-50">
          {items.map((item) => (
            <button
              key={item.label}
              onClick={() => run(item.label, item.action)}
              className="w-full text-left px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
            >
              <item.icon className="w-4 h-4 text-slate-400" />
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
