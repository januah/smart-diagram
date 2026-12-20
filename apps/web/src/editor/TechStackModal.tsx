import { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileSpreadsheet,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  TECH_STACK_COLUMNS,
  extractTechStackSummary,
  type DiagramDocument,
  type TechStackRow,
  type TechStackSummary,
} from '@smart-diagram/shared';
import * as api from '../api/client';
import { GlassSpinner, triggerRipple } from '../components/MotionPrimitives';
import { useToast } from '../components/ToastContext';

interface TechStackModalProps {
  open: boolean;
  onClose: () => void;
  diagramId?: string;
  diagramName: string;
  document: DiagramDocument | null;
}

function sanitizePart(value: string): string {
  return value.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'diagram';
}

const EDITABLE_KEYS: Array<keyof Omit<TechStackRow, 'id'>> = [
  'layer',
  'component',
  'technology',
  'categoryProvider',
  'explanation',
  'integratesWith',
  'notes',
];

export function TechStackModal({
  open,
  onClose,
  diagramId,
  diagramName,
  document: doc,
}: TechStackModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const { showToast } = useToast();

  const [summary, setSummary] = useState<TechStackSummary | null>(null);
  const [edited, setEdited] = useState(false);
  const [enriching, setEnriching] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [filter, setFilter] = useState('');

  // Populate deterministic summary immediately when opened; reset when closed.
  useEffect(() => {
    if (open && doc) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
      setSummary(extractTechStackSummary(doc));
      setEdited(false);
      setFilter('');
    } else if (!open) {
      setSummary(null);
    }
  }, [open, doc]);

  // Open/close native <dialog> once the element is mounted (after summary is populated).
  const hasSummary = summary !== null;
  useEffect(() => {
    const el = dialogRef.current;
    if (open && doc && hasSummary) {
      if (el && !el.open) el.showModal();
    } else if (!open) {
      if (el?.open) el.close();
      const target = returnFocusRef.current;
      if (target) {
        returnFocusRef.current = null;
        requestAnimationFrame(() => target.focus());
      }
    }
  }, [open, doc, hasSummary]);

  const filteredRows = useMemo(() => {
    if (!summary) return [];
    const q = filter.trim().toLowerCase();
    if (!q) return summary.rows;
    return summary.rows.filter(
      (r) =>
        r.layer.toLowerCase().includes(q) ||
        r.component.toLowerCase().includes(q) ||
        r.technology.toLowerCase().includes(q) ||
        r.categoryProvider.toLowerCase().includes(q) ||
        r.explanation.toLowerCase().includes(q) ||
        r.integratesWith.toLowerCase().includes(q) ||
        r.notes.toLowerCase().includes(q),
    );
  }, [summary, filter]);

  const handleReset = () => {
    if (!doc) return;
    setSummary(extractTechStackSummary(doc));
    setEdited(false);
    showToast({ title: 'Reset to structured extract', tone: 'info', durationMs: 2200 });
  };

  const handleEnrich = async () => {
    if (!diagramId || !doc || enriching) return;
    setEnriching(true);
    try {
      const result = await api.generateTechStack(diagramId, {
        mode: 'ai',
        document: doc,
      });
      setSummary(result);
      setEdited(false);
      if (result.fallbackReason) {
        showToast({
          title: 'Using structured extract',
          detail: result.fallbackReason,
          tone: 'info',
          durationMs: 4200,
        });
      } else {
        showToast({
          title: 'Tech stack enriched with AI',
          detail: result.model ? `Powered by ${result.model}` : undefined,
          tone: 'success',
        });
      }
    } catch (err) {
      showToast({
        title: 'AI enrichment failed',
        detail: err instanceof Error ? err.message : String(err),
        tone: 'error',
      });
    } finally {
      setEnriching(false);
    }
  };

  const handleExport = async () => {
    if (!diagramId || !summary || exporting) return;
    setExporting(true);
    try {
      const filename = `${sanitizePart(summary.diagramName || diagramName)}-tech-stack.xlsx`;
      await api.downloadTechStackExcel(diagramId, { summary }, filename);
      showToast({ title: 'Exported Tech Stack (.xlsx)', detail: filename, tone: 'success' });
    } catch (err) {
      showToast({
        title: 'Excel export failed',
        detail: err instanceof Error ? err.message : String(err),
        tone: 'error',
      });
    } finally {
      setExporting(false);
    }
  };

  const updateParagraph = (value: string) => {
    setSummary((prev) => (prev ? { ...prev, summaryParagraph: value } : prev));
    setEdited(true);
  };

  const updateCell = (rowId: string, key: keyof Omit<TechStackRow, 'id'>, value: string) => {
    setSummary((prev) =>
      prev
        ? {
            ...prev,
            rows: prev.rows.map((r) => (r.id === rowId ? { ...r, [key]: value } : r)),
          }
        : prev,
    );
    setEdited(true);
  };

  const addRow = () => {
    const newRow: TechStackRow = {
      id: `custom-${crypto.randomUUID().slice(0, 8)}`,
      layer: 'Core / Top-Level',
      component: 'New Component',
      technology: '',
      categoryProvider: 'Custom / Application',
      explanation: '',
      integratesWith: '—',
      notes: '—',
    };
    setSummary((prev) => (prev ? { ...prev, rows: [...prev.rows, newRow] } : prev));
    setEdited(true);
  };

  const removeRow = (rowId: string) => {
    setSummary((prev) =>
      prev ? { ...prev, rows: prev.rows.filter((r) => r.id !== rowId) } : prev,
    );
    setEdited(true);
  };

  if (!open || !doc || !summary) return null;

  const badgeLabel = edited
    ? 'Edited'
    : summary.generatedBy === 'ai'
      ? `AI-enriched${summary.model ? ` · ${summary.model}` : ''}`
      : 'Structured extract';

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="tech-stack-title"
      data-testid="tech-stack-modal"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-[min(96vw,84rem)] max-h-[90vh] rounded-3xl p-0 bg-transparent backdrop:bg-slate-950/55 dark:backdrop:bg-black/70 backdrop:backdrop-blur-md overflow-visible"
    >
      <div className="bg-white/95 dark:bg-[#151821]/95 backdrop-blur-2xl rounded-3xl w-full max-h-[90vh] overflow-hidden flex flex-col text-slate-900 dark:text-slate-100 border border-white/80 dark:border-white/15 shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-2.5 px-6 py-4 border-b border-slate-200/70 dark:border-white/10 shrink-0">
          <div className="w-9 h-9 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
            <FileSpreadsheet className="w-5 h-5" />
          </div>
          <div className="min-w-0 mr-auto">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 id="tech-stack-title" className="text-base font-semibold tracking-tight">
                Tech Stack Summary
              </h2>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-white/70 dark:bg-white/10 border border-slate-200/70 dark:border-white/15 capitalize">
                {summary.diagramType}
              </span>
              <span
                data-testid="tech-stack-source-badge"
                className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                  summary.generatedBy === 'ai' && !edited
                    ? 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/25'
                    : edited
                      ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/25'
                      : 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20'
                }`}
              >
                {badgeLabel}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
              {summary.diagramName} · {summary.rows.length} component{summary.rows.length === 1 ? '' : 's'}
            </p>
          </div>

          <button
            type="button"
            data-testid="tech-stack-enrich-btn"
            disabled={enriching || !diagramId}
            onClick={(e) => {
              triggerRipple(e);
              void handleEnrich();
            }}
            className="lg-pill lg-ripple-host text-xs font-medium px-3.5 py-2 rounded-full flex items-center gap-1.5 text-violet-700 dark:text-violet-300 hover:bg-violet-50/80 dark:hover:bg-violet-500/15 disabled:opacity-50"
          >
            {enriching ? <GlassSpinner size={13} /> : <Sparkles className="w-3.5 h-3.5" />}
            {enriching ? 'Enriching…' : 'Enrich with AI'}
          </button>

          <button
            type="button"
            onClick={(e) => {
              triggerRipple(e);
              handleReset();
            }}
            disabled={enriching}
            className="lg-btn-ghost lg-ripple-host text-xs font-medium px-3 py-2 rounded-full flex items-center gap-1.5 text-slate-600 dark:text-slate-300"
            title="Reset to instant structured extract from the current diagram"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>

          <button
            type="button"
            data-testid="tech-stack-export-btn"
            disabled={exporting || !diagramId}
            onClick={(e) => {
              triggerRipple(e);
              void handleExport();
            }}
            className="lg-btn-primary lg-ripple-host text-xs font-medium px-4 py-2 rounded-full flex items-center gap-1.5 disabled:opacity-50"
          >
            {exporting ? <GlassSpinner size={13} /> : <FileSpreadsheet className="w-3.5 h-3.5" />}
            {exporting ? 'Exporting…' : 'Export Excel (.xlsx)'}
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close tech stack summary"
            className="w-8 h-8 rounded-full lg-btn-ghost flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Section 1: Paragraph Summary FIRST */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                1. Executive Paragraph Summary
              </h3>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Appears first in the exported Excel sheet (above the table)
              </span>
            </div>
            <textarea
              data-testid="tech-stack-paragraph"
              rows={6}
              value={summary.summaryParagraph}
              onChange={(e) => updateParagraph(e.target.value)}
              className="w-full rounded-2xl px-4 py-3 text-sm leading-relaxed resize-y bg-white/95 border border-slate-200/90 text-slate-900 dark:bg-[#0e1017] dark:border-white/15 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500/35 focus:border-blue-500/70 transition-colors"
              aria-label="Executive tech stack summary paragraph"
            />
          </section>

          {/* Section 2: Detailed 7-Column Tech Stack Table */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                  2. Detailed Tech Stack Table
                </h3>
                <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-100/80 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                  {filteredRows.length} / {summary.rows.length} rows
                </span>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    placeholder="Filter rows…"
                    aria-label="Filter tech stack rows"
                    className="lg-input rounded-full pl-8 pr-3 py-1.5 text-xs w-48"
                  />
                </div>
                <button
                  type="button"
                  onClick={addRow}
                  className="lg-pill text-xs font-medium px-3 py-1.5 rounded-full flex items-center gap-1 text-slate-700 dark:text-slate-200"
                >
                  <Plus className="w-3.5 h-3.5" /> Add row
                </button>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/85 dark:border-white/15 overflow-x-auto bg-white/95 dark:bg-[#0f1219]">
              <table className="w-full text-xs border-collapse min-w-[1040px]" data-testid="tech-stack-table">
                <thead>
                  <tr className="bg-slate-900 text-white dark:bg-[#1e2433]">
                    {TECH_STACK_COLUMNS.map((col) => (
                      <th
                        key={col}
                        scope="col"
                        className="text-left font-semibold px-3 py-2.5 border-r border-slate-700/60 last:border-r-0 whitespace-nowrap"
                      >
                        {col}
                      </th>
                    ))}
                    <th className="w-9 px-2 py-2.5" aria-label="Row actions" />
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row, idx) => (
                    <tr
                      key={row.id}
                      className={
                        idx % 2 === 0
                          ? 'bg-white dark:bg-[#121620] border-t border-slate-200/70 dark:border-white/10'
                          : 'bg-slate-50/90 dark:bg-[#171c28] border-t border-slate-200/70 dark:border-white/10'
                      }
                    >
                      {EDITABLE_KEYS.map((key) => {
                        const isWide = key === 'explanation';
                        const isMed = key === 'integratesWith' || key === 'notes';
                        const isBold = key === 'component';
                        return (
                          <td
                            key={key}
                            className={`align-top p-1.5 border-r border-slate-200/55 dark:border-white/10 ${
                              isWide
                                ? 'min-w-[260px]'
                                : isMed
                                  ? 'min-w-[165px]'
                                  : 'min-w-[130px]'
                            }`}
                          >
                            <textarea
                              rows={isWide ? 4 : isMed ? 3 : 2}
                              value={row[key]}
                              onChange={(e) => updateCell(row.id, key, e.target.value)}
                              aria-label={`${row.component} ${key}`}
                              className={`w-full bg-transparent rounded-lg px-2 py-1.5 text-[11.5px] leading-snug resize-none focus:bg-white dark:focus:bg-[#0b0d13] focus:outline-none focus:ring-2 focus:ring-blue-500/35 ${
                                isBold ? 'font-semibold text-slate-900 dark:text-white' : 'text-slate-700 dark:text-slate-100'
                              }`}
                            />
                          </td>
                        );
                      })}
                      <td className="align-top p-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => removeRow(row.id)}
                          aria-label={`Remove ${row.component}`}
                          title="Remove row"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50/70 dark:hover:bg-red-500/15 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {filteredRows.length === 0 && (
                    <tr>
                      <td
                        colSpan={8}
                        className="px-4 py-8 text-center text-slate-500 dark:text-slate-400 text-xs"
                      >
                        No matching components. Clear the filter or click “Add row”.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </dialog>
  );
}
