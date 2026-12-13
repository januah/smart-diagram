import { useMemo, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { mermaidToDocument, type DiagramDocument } from '@smart-diagram/shared';

interface ImportMermaidDialogProps {
  open: boolean;
  /** Ids used to stamp the imported document so it validates against the schema. */
  projectId: string;
  projectName: string;
  diagramId: string;
  diagramName: string;
  onClose: () => void;
  /** Commit the parsed document as a new revision. */
  onApply: (document: DiagramDocument, warnings: string[]) => void | Promise<void>;
}

/**
 * Mermaid import dialog (PRD FR-16): paste flowchart source, preview the parsed
 * canonical document plus every loss warning, then apply it as a new revision.
 *
 * Parsing is local (packages/shared) and the result is schema-validated before
 * the user can apply it, so an unparseable paste can never overwrite a saved
 * diagram.
 */
export function ImportMermaidDialog({
  open,
  projectId,
  projectName,
  diagramId,
  diagramName,
  onClose,
  onApply,
}: ImportMermaidDialogProps) {
  const [text, setText] = useState('');

  const parsed = useMemo(() => {
    if (!text.trim()) return null;
    try {
      return mermaidToDocument(text, { projectId, projectName, diagramId, diagramName });
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) } as const;
    }
  }, [text, projectId, projectName, diagramId, diagramName]);

  if (!open) return null;

  const document = parsed && 'document' in parsed ? parsed.document : null;
  const warnings = parsed && 'warnings' in parsed ? parsed.warnings : [];
  const parseError = parsed && 'error' in parsed ? parsed.error : null;

  return (
    <dialog ref={el=>{if(el && !el.open)el.showModal()}} onCancel={onClose} aria-label="Import Mermaid flowchart" className="m-auto w-full max-w-2xl rounded-xl backdrop:bg-black/30">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-2xl flex flex-col max-h-[85vh]">
        <div className="flex items-center gap-2 px-4 h-12 border-b border-slate-200 shrink-0">
          <h2 className="text-sm font-semibold">Import Mermaid flowchart</h2>
          <span className="text-[11px] text-slate-500 border border-slate-200 rounded px-1.5 py-0.5">
            flowchart subset
          </span>
          <div className="flex-1" />
          <button
            onClick={onClose}
            aria-label="Close import dialog"
            className="p-1.5 rounded hover:bg-slate-100 text-slate-500"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto">
          <div>
            <label className="text-xs font-medium text-slate-600 block mb-1" htmlFor="mermaid-source">
              Mermaid source
            </label>
            <textarea
              id="mermaid-source"
              rows={8}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'flowchart TD\n  subgraph vpc ["VPC"]\n    api[API]\n    db[(Database)]\n  end\n  api --> db'}
              spellCheck={false}
              className="w-full text-xs font-mono rounded-lg border border-slate-200 px-3 py-2 focus:outline-none focus:ring-2 focus:ring-blue-500/30 resize-y"
            />
          </div>

          {parseError && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2" role="alert">
              {parseError}
            </div>
          )}

          {document && (
            <div className="text-xs">
              <p className="text-slate-600 mb-1">
                Parsed {document.nodes.length} node(s), {document.edges.length} edge(s),{' '}
                {document.groups.length} group(s).
              </p>
              {warnings.length > 0 && (
                <div className="border border-amber-200 bg-amber-50 rounded px-3 py-2">
                  <p className="font-medium text-amber-800 flex items-center gap-1.5 mb-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> {warnings.length} loss warning(s)
                  </p>
                  <ul className="space-y-0.5 text-amber-700">
                    {warnings.map((w, i) => (
                      <li key={i}>· {w}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-slate-200 shrink-0">
          <button
            onClick={onClose}
            className="text-sm px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              if (!document) return;
              void onApply(document, warnings);
            }}
            disabled={!document?.nodes.length}
            className="text-sm px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Apply as new revision
          </button>
        </div>
      </div>
    </dialog>
  );
}
