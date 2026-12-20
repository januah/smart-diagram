import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Database, FileImage, FileJson, FileSpreadsheet, FileText, Image, PenTool } from 'lucide-react';
import {
  documentToExcalidraw,
  documentToMermaid,
  documentToSql,
  type DiagramDocument,
  type RevisionSummary,
  type SqlDialect,
} from '@smart-diagram/shared';
import { exportPdf, exportPng, exportSvg } from './exportDiagram';
import * as api from '../api/client';
import { GlassSpinner, triggerRipple } from '../components/MotionPrimitives';
import { useToast } from '../components/ToastContext';

interface ExportMenuProps {
  /** Getter so the live canvas SVG is read at click time, not render time. */
  getSvg: () => SVGSVGElement | null;
  filename: string;
  /** When set, export goes through the server endpoint (PRD §8). */
  diagramId?: string;
  /** The live canonical document (for Mermaid / JSON / groups). */
  getDocument?: () => DiagramDocument | null;
  /** Currently selected node's groupId (pre-populates scope selector if desired). */
  selectedGroupId?: string;
  /** Initial state for the 3D isometric export option (layered diagrams only). */
  defaultView3d?: boolean;
  /** Optional callback to open the editable Tech Stack Summary modal. */
  onOpenTechStack?: () => void;
}

function sanitizePart(value: string): string {
  return value.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'diagram';
}

/**
 * Export dropdown for the editor top bar (PRD FR-08 / UX-15).
 * Supports SVG, PNG (1x/2x/3x), PDF, JSON, Excalidraw (.excalidraw), and Mermaid (.mmd)
 * with scope (full diagram vs group), revision selector, and legend toggle.
 */
export function ExportMenu({ getSvg, filename, diagramId, getDocument, selectedGroupId, defaultView3d, onOpenTechStack }: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scopeGroupId, setScopeGroupId] = useState<string>('');
  const [includeLegend, setIncludeLegend] = useState(true);
  const [view3d, setView3d] = useState(Boolean(defaultView3d));
  const [sqlDialect, setSqlDialect] = useState<SqlDialect>('postgresql');
  const [revisionId, setRevisionId] = useState<string>('');
  const [revisions, setRevisions] = useState<RevisionSummary[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const { showToast } = useToast();

  const doc = getDocument?.() ?? null;
  const groups = doc?.groups ?? [];
  const isLayered = doc?.diagram?.type === 'layered';
  const isErd = doc?.diagram?.type === 'erd';

  useEffect(() => {
    setView3d(Boolean(defaultView3d));
  }, [defaultView3d]);

  useEffect(() => {
    if (!open) return;
    if (diagramId) {
      void api
        .listRevisions(diagramId)
        .then(setRevisions)
        .catch(() => setRevisions([]));
    }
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
  }, [open, diagramId]);

  // Clear stale group selection if the selected group no longer exists.
  useEffect(() => {
    if (scopeGroupId && !groups.some((g) => g.id === scopeGroupId)) {
      setScopeGroupId('');
    }
  }, [groups, scopeGroupId]);

  const buildDownloadName = (ext: string, suffix = ''): string => {
    const base = sanitizePart(filename);
    const group = groups.find((g) => g.id === scopeGroupId);
    const groupPart = group ? `-${sanitizePart(group.label)}` : '';
    const rev = revisions.find((r) => r.id === revisionId);
    const revPart = rev ? `-v${rev.revisionNo ?? rev.id.slice(0, 6)}` : '';
    const viewPart = isLayered && view3d && (ext === 'svg' || ext === 'png' || ext === 'pdf') ? '-3d' : '';
    return `${base}${groupPart}${revPart}${viewPart}${suffix}.${ext}`;
  };

  const run = async (label: string, fn: () => Promise<void> | void) => {
    setBusy(label);
    setError(null);
    setOpen(false);
    try {
      await fn();
      showToast({ title: `Exported ${label}`, tone: 'success' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      showToast({ title: 'Export failed', detail: msg, tone: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const exportOptions = () => ({
    ...(revisionId ? { revisionId } : {}),
    ...(scopeGroupId ? { groupId: scopeGroupId } : {}),
    includeLegend,
    ...(isLayered && view3d ? { view3d: true } : {}),
  });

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
    const suffix = '';
    await api.downloadExport(
      diagramId,
      { format, scale, ...exportOptions() },
      buildDownloadName(format, suffix),
    );
  };

  const exportJson = async (): Promise<void> => {
    if (diagramId) {
      await api.downloadJsonExport(diagramId, exportOptions(), buildDownloadName('json'));
      return;
    }
    const live = getDocument?.();
    if (!live) throw new Error('Nothing to export yet — open a diagram with a saved document.');
    const blob = new Blob([JSON.stringify(live, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = buildDownloadName('json');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportMermaid = (): void => {
    const live = getDocument?.();
    if (!live) throw new Error('Nothing to export yet — open a diagram with a saved document.');
    const { text, warnings } = documentToMermaid(live);
    const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = buildDownloadName('mmd');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (warnings.length > 0) {
      setError(`Mermaid export noted ${warnings.length} semantic warning(s) — JSON preserves full fidelity.`);
    }
  };

  const exportExcalidraw = async (): Promise<void> => {
    if (diagramId) {
      await api.downloadExport(
        diagramId,
        { format: 'excalidraw', ...exportOptions() },
        buildDownloadName('excalidraw'),
      );
      return;
    }
    const live = getDocument?.();
    if (!live) throw new Error('Nothing to export yet — open a diagram with a saved document.');
    const scene = documentToExcalidraw(live);
    const blob = new Blob([JSON.stringify(scene, null, 2)], {
      type: 'application/vnd.excalidraw+json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = buildDownloadName('excalidraw');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const exportTechStackExcel = async (): Promise<void> => {
    if (!diagramId) {
      if (onOpenTechStack) {
        onOpenTechStack();
        return;
      }
      throw new Error('Save the diagram first to export a Tech Stack workbook.');
    }
    const live = getDocument?.() ?? undefined;
    await api.downloadTechStackExcel(
      diagramId,
      {
        ...(revisionId ? { revisionId } : { document: live }),
      },
      buildDownloadName('xlsx', '-tech-stack'),
    );
  };

  const exportSql = async (): Promise<void> => {
    if (diagramId) {
      await api.downloadExport(
        diagramId,
        { format: 'sql', sqlDialect, ...exportOptions() },
        buildDownloadName('sql'),
      );
      return;
    }
    const live = getDocument?.();
    if (!live) throw new Error('Nothing to export yet — open a diagram with a saved document.');
    const { sql, warnings } = documentToSql(live, { dialect: sqlDialect });
    const blob = new Blob([sql], { type: 'application/sql;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = buildDownloadName('sql');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (warnings.length > 0) {
      setError(`SQL export noted ${warnings.length} schema warning(s).`);
    }
  };

  const items: { label: string; icon: typeof FileImage; action: () => void | Promise<void> }[] = [
    { label: 'SVG (vector)', icon: FileText, action: () => exportVia('svg', 1, () => exportSvg(getSvg()!, filename)) },
    { label: 'PNG (high-res)', icon: Image, action: () => exportVia('png', 3, () => exportPng(getSvg()!, filename, 3)) },
    { label: 'PDF (print)', icon: FileText, action: () => exportVia('pdf', 3, () => exportPdf(getSvg()!, filename)) },
    ...(isErd ? [{ label: 'SQL Script (.sql)', icon: Database, action: exportSql }] : []),
    { label: 'Tech Stack (.xlsx)', icon: FileSpreadsheet, action: exportTechStackExcel },
    { label: 'JSON (.json)', icon: FileJson, action: exportJson },
    { label: 'Excalidraw (.excalidraw)', icon: PenTool, action: exportExcalidraw },
    { label: 'Mermaid (.mmd)', icon: FileText, action: exportMermaid },
  ];

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={(e) => {
          triggerRipple(e);
          setOpen((o) => !o);
        }}
        disabled={busy !== null}
        aria-haspopup="menu"
        aria-expanded={open}
        className="lg-pill lg-ripple-host text-xs font-medium px-3 py-1.5 rounded-full text-slate-700 hover:bg-white/85 dark:text-slate-100 dark:hover:bg-slate-800/80 flex items-center gap-1.5 disabled:opacity-50 transition-all"
        title="Export diagram"
      >
        {busy ? (
          <>
            <GlassSpinner size={12} /> {busy}
          </>
        ) : (
          <>
            <FileImage className="w-4 h-4" /> Export <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
          </>
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Export options"
          className="lg-popover lg-menu-pop absolute right-0 top-full mt-2 w-64 rounded-2xl py-2 z-[80] origin-top-right"
        >
          <div className="px-3 pb-2 mb-1 border-b border-slate-100 space-y-2 text-xs">
            <label className="block text-slate-600">
              <span className="font-medium block mb-0.5">Scope</span>
              <select
                aria-label="Export scope"
                value={scopeGroupId}
                onChange={(e) => setScopeGroupId(e.target.value)}
                className="w-full rounded border border-slate-200 px-2 py-1 bg-white text-slate-800"
              >
                <option value="">Full diagram</option>
                {selectedGroupId && groups.some((g) => g.id === selectedGroupId) && (
                  <option value={selectedGroupId}>
                    Selected group: {groups.find((g) => g.id === selectedGroupId)?.label}
                  </option>
                )}
                {groups
                  .filter((g) => g.id !== selectedGroupId)
                  .map((g) => (
                    <option key={g.id} value={g.id}>
                      Group: {g.label}
                    </option>
                  ))}
              </select>
            </label>
            {revisions.length > 0 && (
              <label className="block text-slate-600">
                <span className="font-medium block mb-0.5">Revision</span>
                <select
                  aria-label="Export revision"
                  value={revisionId}
                  onChange={(e) => setRevisionId(e.target.value)}
                  className="w-full rounded border border-slate-200 px-2 py-1 bg-white text-slate-800"
                >
                  <option value="">Current revision</option>
                  {revisions.map((r) => (
                    <option key={r.id} value={r.id}>
                      v{r.revisionNo ?? r.id.slice(0, 6)} · {r.changeSummary ?? 'edit'}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeLegend}
                onChange={(e) => setIncludeLegend(e.target.checked)}
                className="accent-blue-600"
              />
              Include legend
            </label>
            {isLayered && (
              <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={view3d}
                  onChange={(e) => setView3d(e.target.checked)}
                  className="accent-blue-600"
                />
                3D isometric view
              </label>
            )}
            {isErd && (
              <label className="block text-slate-600">
                <span className="font-medium block mb-0.5">SQL dialect</span>
                <select
                  aria-label="SQL dialect"
                  value={sqlDialect}
                  onChange={(e) => setSqlDialect(e.target.value as SqlDialect)}
                  className="w-full rounded border border-slate-200 px-2 py-1 bg-white text-slate-800"
                >
                  <option value="postgresql">PostgreSQL</option>
                  <option value="mysql">MySQL</option>
                  <option value="sqlite">SQLite</option>
                </select>
              </label>
            )}
          </div>
          {items.map((item) => (
            <button
              key={item.label}
              role="menuitem"
              onClick={(e) => {
                triggerRipple(e);
                void run(item.label, item.action);
              }}
              className="lg-ripple-host w-full text-left px-3 py-1.5 text-sm text-slate-700 dark:text-slate-100 hover:bg-blue-500/10 dark:hover:bg-white/10 rounded-lg mx-1 transition-colors flex items-center gap-2"
              style={{ width: 'calc(100% - 8px)' }}
            >
              <item.icon className="w-4 h-4 text-slate-600 dark:text-slate-300" />
              {item.label}
            </button>
          ))}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="absolute right-0 top-full mt-1 w-72 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-lg px-3 py-2 z-50 flex items-start gap-2"
        >
          <span className="flex-1">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            aria-label="Dismiss export notice"
            className="text-amber-800 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
