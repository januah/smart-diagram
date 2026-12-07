import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Save } from 'lucide-react';
import type { DiagramDocument, RevisionSummary, ValidationResult } from '@smart-diagram/shared';
import { validateDiagramDocument } from '@smart-diagram/shared';
import * as api from '../api/client';

interface JsonSourcePaneProps {
  /** The live document for the open diagram, if any. */
  document: DiagramDocument | null;
  /** Diagram id, when the document came from the API (enables save). */
  diagramId?: string;
  /** Current revision id used for optimistic concurrency on save. */
  baseRevisionId?: string;
  /** Called after a successful save so the store can refresh. */
  onSaved?: (revision: RevisionSummary) => void;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Bottom dock: JSON source / diagnostics / revisions (PRD FR-07, FR-09).
 *
 * The JSON tab is an editable view of the live canonical document: edits are
 * parsed and schema-validated (AJV, same validator as the server) as you type,
 * and "Save JSON" commits a new revision with optimistic concurrency (409 when
 * the base revision is stale). No dangerouslySetInnerHTML anywhere.
 */
export function JsonSourcePane({ document: doc, diagramId, baseRevisionId, onSaved }: JsonSourcePaneProps) {
  const [tab, setTab] = useState<'json' | 'diagnostics' | 'revisions'>('json');
  const [collapsed, setCollapsed] = useState(false);
  const [text, setText] = useState('');
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<RevisionSummary[]>([]);
  const dirtyRef = useRef(false);

  // Undo/redo replaces the document object identity even when the node/edge
  // counts stay equal (e.g. only positions or labels changed), so the resync
  // key must track identity, not counts. JSON.stringify gives a stable key for
  // deep-equal documents and changes as soon as any field differs. Once the
  // user has typed, their buffer wins until they save (dirtyRef clears).
  const docKey = useMemo(() => (doc ? JSON.stringify(doc) : ''), [doc]);
  useEffect(() => {
    if (!doc) {
      setText('');
      setValidation(null);
      dirtyRef.current = false;
      return;
    }
    if (dirtyRef.current) return; // keep the user's in-progress edit
    setText(JSON.stringify(doc, null, 2));
    setValidation(validateDiagramDocument(doc));
  }, [doc, docKey]);

  // Validate as the user types (debounced via a microtask-free timer).
  const validationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTextChange = useCallback((value: string) => {
    setText(value);
    dirtyRef.current = true;
    setSaveState('idle');
    if (validationTimer.current) clearTimeout(validationTimer.current);
    validationTimer.current = setTimeout(() => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch {
        setValidation({ valid: false, errors: [{ path: '/', code: 'syntax', message: 'invalid JSON' }] });
        return;
      }
      setValidation(validateDiagramDocument(parsed));
    }, 300);
  }, []);

  const loadRevisions = useCallback(async () => {
    if (!diagramId) return;
    try {
      setRevisions(await api.listRevisions(diagramId));
    } catch {
      setRevisions([]);
    }
  }, [diagramId]);

  useEffect(() => {
    if (tab === 'revisions') void loadRevisions();
  }, [tab, loadRevisions]);

  const parsedDoc = useMemo<DiagramDocument | null>(() => {
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as DiagramDocument;
    } catch {
      return null;
    }
  }, [text]);

  const canSave = Boolean(diagramId) && parsedDoc !== null && validation?.valid === true && saveState !== 'saving';

  const save = useCallback(async () => {
    if (!diagramId || !parsedDoc) return;
    setSaveState('saving');
    setSaveError(null);
    try {
      const result = await api.saveDiagram(diagramId, {
        document: parsedDoc,
        ...(baseRevisionId ? { baseRevisionId } : {}),
        changeSummary: 'edited via JSON source pane',
        source: 'json-pane',
      });
      dirtyRef.current = false;
      setSaveState('saved');
      onSaved?.(result.revision);
    } catch (err) {
      setSaveState('error');
      setSaveError(err instanceof api.ApiError ? describeApiError(err) : String(err));
    }
  }, [diagramId, parsedDoc, baseRevisionId, onSaved]);

  const tabBtn = (key: typeof tab, label: React.ReactNode) => (
    <button
      onClick={() => setTab(key)}
      className={`h-9 px-1 ${tab === key ? 'text-blue-600 border-b-2 border-blue-600 font-medium' : 'text-slate-500 hover:text-slate-700'}`}
    >
      {label}
    </button>
  );

  const errorCount = validation && !validation.valid ? validation.errors.length : 0;

  return (
    <div className="border-t border-slate-200 bg-white shrink-0">
      <div className="flex items-center text-xs px-3 h-9 gap-4">
        {tabBtn('json', 'JSON source')}
        {tabBtn(
          'diagnostics',
          <>
            Diagnostics{' '}
            {errorCount > 0 && (
              <span className="ml-1 bg-amber-100 text-amber-700 rounded px-1">{errorCount}</span>
            )}
          </>,
        )}
        {tabBtn('revisions', 'Revisions')}
        <div className="flex-1" />
        {tab === 'json' && (
          <button
            onClick={() => void save()}
            disabled={!canSave}
            title={canSave ? 'Save as a new revision' : 'Fix validation errors or open a diagram first'}
            className="flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Save className="w-3.5 h-3.5" />
            {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : 'Save JSON'}
          </button>
        )}
        <button
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand panel' : 'Collapse panel'}
          className="text-slate-400 hover:text-slate-600"
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${collapsed ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {!collapsed && (
        <div className="max-h-40 overflow-auto px-4 pb-3">
          {tab === 'json' && (
            <>
              <textarea
                value={text}
                onChange={(e) => onTextChange(e.target.value)}
                spellCheck={false}
                aria-label="Diagram JSON source"
                className="w-full h-32 sd-json bg-transparent outline-none resize-y"
              />
              {saveError && (
                <p className="text-xs text-red-600 mt-1" role="alert">
                  {saveError}
                </p>
              )}
            </>
          )}
          {tab === 'diagnostics' && (
            <div className="text-xs py-1">
              {validation && !validation.valid ? (
                <ul className="space-y-1">
                  {validation.errors.map((err, i) => (
                    <li key={i} className="text-amber-700">
                      <span className="font-mono text-slate-500">{err.path}</span> — {err.code}: {err.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-400">No schema errors in the current document.</p>
              )}
              {doc?.warnings && doc.warnings.length > 0 && (
                <div className="mt-2 border-t border-slate-100 pt-2">
                  <p className="font-medium text-amber-800 mb-1">Model warnings</p>
                  {doc.warnings.map((w, i) => (
                    <p key={i} className="text-amber-700">
                      · {typeof w === 'string' ? w : JSON.stringify(w)}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
          {tab === 'revisions' && (
            <div className="text-xs py-1">
              {revisions.length === 0 ? (
                <p className="text-slate-400">No revisions yet — save the JSON to create one.</p>
              ) : (
                <ul className="space-y-0.5">
                  {revisions.map((rev) => (
                    <li key={rev.id} className="flex items-center gap-2">
                      <span className="font-mono text-slate-400">{rev.id.slice(0, 8)}</span>
                      <span className="text-slate-500">{new Date(rev.createdAt).toLocaleString()}</span>
                      {rev.id === baseRevisionId && (
                        <span className="text-blue-600 border border-blue-200 rounded px-1">current</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function describeApiError(err: api.ApiError): string {
  if (err.status === 409) {
    return 'This diagram changed since you loaded it (409 stale revision). Refresh and re-apply your edit.';
  }
  return err.errorBody?.message ?? err.message;
}