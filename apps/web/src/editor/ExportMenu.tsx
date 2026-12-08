import { useEffect, useRef, useState } from 'react';
import { ChevronDown, FileImage, FileText, Image } from 'lucide-react';
import { documentToMermaid, type DiagramDocument } from '@smart-diagram/shared';
import { exportPdf, exportPng, exportSvg } from './exportDiagram';
import * as api from '../api/client';

interface ExportMenuProps {
  /** Getter so the live canvas SVG is read at click time, not render time. */
  getSvg: () => SVGSVGElement | null;
  filename: string;
  /** When set, export goes through the server endpoint (PRD §8) instead of the
   *  client-side renderer. The client-side path remains the fallback for
   *  diagrams that are not in the API (e.g. the demo route). */
  diagramId?: string;
  /** The live canonical document, when known. Required for the Mermaid export,
   *  which serialises semantics rather than pixels (PRD FR-16). */
  getDocument?: () => DiagramDocument | null;
}

/**
 * Export dropdown for the editor top bar (PRD FR-08: SVG, PNG 1x/2x/3x, PDF).
 * Prefers the server export endpoint (deterministic renderer, works for every
 * format); falls back to the client-side canvas export when the diagram has no
 * API row, so the demo route still exports something.
 */
export function ExportMenu({ getSvg, filename, diagramId, getDocument }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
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
    setBusy(label);
    setError(null);
    setOpen(false);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  /** Server export when a diagram id is known; client-side canvas export
   *  otherwise (demo route has no API row). */
  const exportVia = async (
    format: 'svg' | 'png' | 'pdf',
    scale: 1 | 2 | 3,
    clientFn: () => void,
  ): Promise<void> => {
    if (!diagramId) {
      const svg = getSvg();
      if (!svg) throw new Error('Nothing to export yet — open a diagram with a saved document.');
      clientFn();
      return;
    }
    await api.downloadExport(diagramId, { format, scale });
  };

  /** Mermaid text export is a semantic serialisation, not a pixel one, so it
   *  always comes from the live document (FR-16). Loss warnings are surfaced
   *  inline rather than silently dropped. */
  const exportMermaid = (): void => {
    const doc = getDocument?.();
    if (!doc) throw new Error('Nothing to export yet — open a diagram with a saved document.');
    const { text, warnings } = documentToMermaid(doc);
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filename}.mmd`;
    a.click();
    URL.revokeObjectURL(url);
    if (warnings.length > 0) {
      setError(`Mermaid export dropped ${warnings.length} semantic field(s) — see the import/export note in the docs.`);
    }
  };

  const items: { label: string; icon: typeof FileImage; action: () => void | Promise<void> }[] = [
    { label: 'SVG (vector)', icon: FileText, action: () => exportVia('svg', 1, () => exportSvg(getSvg()!, filename)) },
    { label: 'PNG · 1x', icon: Image, action: () => exportVia('png', 1, () => exportPng(getSvg()!, filename, 1)) },
    { label: 'PNG · 2x', icon: Image, action: () => exportVia('png', 2, () => exportPng(getSvg()!, filename, 2)) },
    { label: 'PNG · 3x', icon: Image, action: () => exportVia('png', 3, () => exportPng(getSvg()!, filename, 3)) },
    { label: 'PDF (print)', icon: FileText, action: () => exportVia('pdf', 2, () => exportPdf(getSvg()!, filename)) },
    { label: 'Mermaid (.mmd)', icon: FileText, action: exportMermaid },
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
      {error && (
        <div className="absolute right-0 top-full mt-1 w-64 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg px-3 py-2 z-50">
          Export failed: {error}
        </div>
      )}
    </div>
  );
}