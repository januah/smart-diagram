import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Copy, Info, X } from 'lucide-react';
import { mermaidToDocument, type DiagramDocument } from '@smart-diagram/shared';

interface ImportMermaidDialogProps {
  open: boolean;
  projectId: string;
  projectName: string;
  diagramId: string;
  diagramName: string;
  existingNodes?: string[];
  onClose: () => void;
  /** Commit the parsed document as a new revision. Returns true if the save succeeded. */
  onApply: (document: DiagramDocument, warnings: string[]) => Promise<boolean>;
  /** Create a separate copy diagram seeded with the imported document (UX-07). */
  onImportAsCopy?: (document: DiagramDocument, warnings: string[]) => Promise<boolean>;
}

/**
 * Mermaid import dialog (PRD FR-16, UX-07, UX-23).
 * Uses native <dialog> for focus containment, Escape closing, and focus restore.
 * Retains pasted text and shows an inline error if saving fails.
 */
export function ImportMermaidDialog({
  open,
  projectId,
  projectName,
  diagramId,
  diagramName,
  existingNodes,
  onClose,
  onApply,
  onImportAsCopy,
}: ImportMermaidDialogProps) {
  const [text, setText] = useState('');
  const [applying, setApplying] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (open) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
      setSaveError(null);
      if (el && !el.open) el.showModal();
    } else if (el?.open) {
      el.close();
      requestAnimationFrame(() => returnFocusRef.current?.focus());
    }
  }, [open]);

  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    try {
      return mermaidToDocument(text, { projectId, projectName, diagramId, diagramName });
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) } as const;
    }
  }, [text, projectId, projectName, diagramId, diagramName]);

  const doc = parsed && 'document' in parsed ? parsed.document : null;
  const warnings = parsed && 'warnings' in parsed ? parsed.warnings : [];
  const parseError = parsed && 'error' in parsed ? parsed.error : null;

  const lostNodes = useMemo(() => {
    if (!doc || !existingNodes) return [];
    const importedIds = new Set(doc.nodes.map((n) => n.id));
    return existingNodes.filter((id) => !importedIds.has(id));
  }, [doc, existingNodes]);

  const handleClose = () => {
    if (applying) return;
    onClose();
    requestAnimationFrame(() => returnFocusRef.current?.focus());
  };

  const handleApply = async () => {
    if (!doc || !doc.nodes.length || applying) return;
    setApplying(true);
    setSaveError(null);
    try {
      const success = await onApply(doc, warnings);
      if (success) {
        setText('');
        onClose();
        requestAnimationFrame(() => returnFocusRef.current?.focus());
      } else {
        setSaveError('Could not save imported diagram. Your pasted text is preserved — retry or import as copy.');
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Import failed. Your pasted text is preserved.');
    } finally {
      setApplying(false);
    }
  };

  const handleCopy = async () => {
    if (!doc || !doc.nodes.length || !onImportAsCopy || applying) return;
    setApplying(true);
    setSaveError(null);
    try {
      const success = await onImportAsCopy(doc, warnings);
      if (success) {
        setText('');
        onClose();
      } else {
        setSaveError('Could not create a copy. Your pasted text is preserved.');
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Import as copy failed.');
    } finally {
      setApplying(false);
    }
  };

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      aria-labelledby="import-mermaid-title"
      className="m-auto w-full max-w-2xl rounded-xl p-0 backdrop:bg-black/30"
    >
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl flex flex-col max-h-[85vh]">
        <div className="flex items-center gap-2 px-4 h-12 border-b border-slate-200 shrink-0">
          <h2 id="import-mermaid-title" className="text-sm font-semibold text-slate-900">
            Import Mermaid flowchart
          </h2>
          <span className="text-[11px] text-slate-600 border border-slate-200 rounded px-1.5 py-0.5">
            flowchart subset
          </span>
          <div className="flex-1" />
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close import dialog"
            className="p-1.5 rounded hover:bg-slate-100 text-slate-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto">
          <div>
            <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="mermaid-source">
              Mermaid source
            </label>
            <textarea
              id="mermaid-source"
              rows={8}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (saveError) setSaveError(null);
              }}
              placeholder={'flowchart TD\n  subgraph vpc ["VPC"]\n    api[API]\n    db[(Database)]\n  end\n  api --> db'}
              spellCheck={false}
              className="w-full text-xs font-mono rounded-lg border border-slate-300 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y"
            />
          </div>

          {parseError && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2" role="alert">
              {parseError}
            </div>
          )}

          {saveError && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2" role="alert">
              {saveError}
            </div>
          )}

          {doc && (
            <div className="text-xs space-y-2">
              <p className="text-slate-700">
                Parsed {doc.nodes.length} node(s), {doc.edges.length} edge(s), {doc.groups.length} group(s).
              </p>
              {doc.nodes.length === 0 && (
                <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                  No nodes parsed yet — Apply is disabled until the input defines at least one node or edge.
                </p>
              )}
              {warnings.length > 0 && (
                <div className="border border-amber-200 bg-amber-50 rounded px-3 py-2">
                  <p className="font-medium text-amber-900 flex items-center gap-1.5 mb-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> {warnings.length} loss warning(s)
                  </p>
                  <ul className="space-y-0.5 text-amber-800">
                    {warnings.map((w, i) => (
                      <li key={i}>· {w}</li>
                    ))}
                  </ul>
                </div>
              )}
              {lostNodes.length > 0 && (
                <div className="border border-amber-200 bg-amber-50 rounded px-3 py-2">
                  <p className="font-medium text-amber-900 flex items-center gap-1.5 mb-1">
                    <Info className="w-3.5 h-3.5" /> Will replace {lostNodes.length} existing node(s)
                  </p>
                  <ul className="space-y-0.5 text-amber-800">
                    {lostNodes.slice(0, 12).map((id) => (
                      <li key={id}>· Node id: {id}</li>
                    ))}
                    {lostNodes.length > 12 && <li>· …and {lostNodes.length - 12} more</li>}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 px-4 py-3 border-t border-slate-200 shrink-0">
          <button
            type="button"
            onClick={handleClose}
            disabled={applying}
            className="text-sm px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700"
          >
            Cancel
          </button>
          {onImportAsCopy && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              disabled={!doc?.nodes.length || applying}
              className="text-sm px-3 py-1.5 rounded-lg border border-blue-200 text-blue-700 hover:bg-blue-50 flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Copy className="w-3.5 h-3.5" /> Import as copy
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleApply()}
            disabled={!doc?.nodes.length || applying}
            className="text-sm px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {applying ? 'Importing…' : 'Apply as new revision'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
