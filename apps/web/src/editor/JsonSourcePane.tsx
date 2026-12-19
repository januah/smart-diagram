import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Save } from 'lucide-react';
import type { DiagramDocument, RevisionSummary, ValidationResult } from '@smart-diagram/shared';
import { computeDocumentDiff, summarizeDiff, validateDiagramDocument } from '@smart-diagram/shared';
import * as api from '../api/client';
import { findJsonSyntaxError, tokenizeJson } from '../utils/jsonHighlight';

interface JsonSourcePaneProps {
  document: DiagramDocument | null;
  diagramId?: string;
  baseRevisionId?: string;
  onSaved?: (revision: RevisionSummary) => void;
  /** Optional dirty-state notifier for beforeunload protection (UX-03). */
  onDirtyChange?: (dirty: boolean) => void;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Bottom dock: JSON source / diagnostics / revisions (PRD FR-07, FR-09, UX-13, UX-20).
 * Starts collapsed by default so laptop viewports give maximum space to the canvas;
 * clicking any tab expands it automatically. Includes zero-dependency React
 * tokenized syntax highlighting and deterministic cross-browser line/column errors.
 */
export function JsonSourcePane({
  document: doc,
  diagramId,
  baseRevisionId,
  onSaved,
  onDirtyChange,
}: JsonSourcePaneProps) {
  const [tab, setTab] = useState<'json' | 'diagnostics' | 'revisions'>('json');
  const [collapsed, setCollapsed] = useState(true);
  const [text, setText] = useState('');
  const [validation, setValidation] = useState<ValidationResult | null>(null);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [revisions, setRevisions] = useState<RevisionSummary[]>([]);
  const [comparison, setComparison] = useState('');
  const [dirty, setDirty] = useState(false);
  const [dockHeight, setDockHeight] = useState(192);
  const originalBase = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  const preRef = useRef<HTMLPreElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const setDirtyFlag = useCallback(
    (next: boolean) => {
      dirtyRef.current = next;
      setDirty(next);
      onDirtyChange?.(next);
    },
    [onDirtyChange],
  );

  const docKey = useMemo(() => (doc ? JSON.stringify(doc) : ''), [doc]);
  useEffect(() => {
    if (!doc) {
      setText('');
      setValidation(null);
      setDirtyFlag(false);
      return;
    }
    if (dirtyRef.current) return;
    setText(JSON.stringify(doc, null, 2));
    setValidation(validateDiagramDocument(doc));
  }, [doc, docKey, setDirtyFlag]);

  const validationTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTextChange = useCallback(
    (value: string) => {
      if (!dirtyRef.current) originalBase.current = baseRevisionId ?? null;
      setValidation(null);
      setText(value);
      setDirtyFlag(true);
      setSaveState('idle');
      if (validationTimer.current) clearTimeout(validationTimer.current);
      validationTimer.current = setTimeout(() => {
        const syntaxErr = findJsonSyntaxError(value);
        if (syntaxErr) {
          setValidation({
            valid: false,
            errors: [
              {
                path: `Line ${syntaxErr.line}, column ${syntaxErr.column}`,
                code: 'syntax',
                message: syntaxErr.message,
              },
            ],
          });
          return;
        }
        setValidation(validateDiagramDocument(JSON.parse(value)));
      }, 200);
    },
    [baseRevisionId, setDirtyFlag],
  );

  const loadRevisions = useCallback(async () => {
    if (!diagramId) return;
    try {
      setRevisions(await api.listRevisions(diagramId));
    } catch {
      setRevisions([]);
    }
  }, [diagramId]);

  useEffect(() => {
    if (tab === 'revisions' && !collapsed) void loadRevisions();
  }, [tab, collapsed, loadRevisions, baseRevisionId]);

  const parsedDoc = useMemo<DiagramDocument | null>(() => {
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as DiagramDocument;
    } catch {
      return null;
    }
  }, [text]);

  const tokens = useMemo(() => tokenizeJson(text), [text]);
  const syntaxErrorLine = useMemo(() => {
    const first = validation?.errors?.[0];
    if (!first || first.code !== 'syntax') return null;
    const m = /Line (\d+)/.exec(first.path);
    return m ? Number(m[1]) : null;
  }, [validation]);

  const canSave =
    dirty && Boolean(diagramId) && parsedDoc !== null && validation?.valid === true && saveState !== 'saving';

  const save = useCallback(async () => {
    if (!diagramId || !parsedDoc) return;
    setSaveState('saving');
    setSaveError(null);
    try {
      const result = await api.saveDiagram(diagramId, {
        document: doc
          ? { ...parsedDoc, diagram: { ...parsedDoc.diagram, id: diagramId }, project: doc.project }
          : { ...parsedDoc, diagram: { ...parsedDoc.diagram, id: diagramId } },
        baseRevisionId: originalBase.current,
        changeSummary: 'edited via JSON source pane',
        source: 'json-pane',
      });
      setDirtyFlag(false);
      setSaveState('saved');
      onSaved?.(result.revision);
    } catch (err) {
      setSaveState('error');
      setSaveError(err instanceof api.ApiError ? describeApiError(err) : String(err));
    }
  }, [diagramId, parsedDoc, doc, onSaved, setDirtyFlag]);

  const syncScroll = () => {
    if (!preRef.current || !textareaRef.current) return;
    preRef.current.scrollTop = textareaRef.current.scrollTop;
    preRef.current.scrollLeft = textareaRef.current.scrollLeft;
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = dockHeight;
    const onMove = (ev: PointerEvent) => {
      setDockHeight(Math.max(120, Math.min(360, startH + (startY - ev.clientY))));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const tabBtn = (key: typeof tab, label: React.ReactNode) => (
    <button
      type="button"
      onClick={() => {
        setTab(key);
        setCollapsed(false);
      }}
      className={`h-9 px-1 ${tab === key && !collapsed ? 'text-blue-700 border-b-2 border-blue-600 font-medium' : 'text-slate-600 hover:text-slate-900'}`}
    >
      {label}
    </button>
  );

  const errorCount = validation && !validation.valid ? validation.errors.length : 0;

  return (
    <div className="lg-surface rounded-2xl shrink-0 overflow-hidden">
      {!collapsed && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize source panel"
          onPointerDown={startResize}
          className="h-1 cursor-row-resize hover:bg-blue-200 transition-colors"
        />
      )}
      <div className="flex items-center text-xs px-3 h-8 gap-4">
        {tabBtn('json', 'JSON source')}
        {tabBtn(
          'diagnostics',
          <>
            Diagnostics{' '}
            {errorCount > 0 && (
              <span className="ml-1 bg-amber-100 text-amber-800 rounded px-1 font-medium">{errorCount}</span>
            )}
          </>,
        )}
        {tabBtn('revisions', 'Revisions')}
        <div className="flex-1" />
        {dirty && (
          <button
            type="button"
            title="Revert to saved"
            className="text-slate-700 hover:text-red-700 underline"
            onClick={() => {
              if (!window.confirm('Discard pending JSON changes?')) return;
              if (validationTimer.current) clearTimeout(validationTimer.current);
              setDirtyFlag(false);
              setText(doc ? JSON.stringify(doc, null, 2) : '');
              setValidation(doc ? validateDiagramDocument(doc) : null);
              setSaveError(null);
              setSaveState('idle');
            }}
          >
            Revert
          </button>
        )}
        {tab === 'json' && (
          <button
            type="button"
            onClick={() => void save()}
            disabled={!canSave}
            title={canSave ? 'Save as a new revision' : 'Fix validation errors or edit JSON first'}
            className="flex items-center gap-1 px-2 py-1 rounded border border-slate-200 hover:bg-slate-50 text-slate-700 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Save className="w-3.5 h-3.5" />
            {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : 'Save JSON'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand source panel' : 'Collapse source panel'}
          aria-expanded={!collapsed}
          className="text-slate-600 hover:text-slate-900"
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${collapsed ? 'rotate-180' : ''}`} />
        </button>
      </div>
      <div
        className={collapsed ? 'hidden' : 'overflow-auto px-4 pb-3 lg-slide-up'}
        style={collapsed ? undefined : { height: dockHeight }}
      >
          {tab === 'json' && (
            <div className="flex flex-col h-full gap-1">
              {validation && !validation.valid && validation.errors[0] && (
                <div className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded px-2 py-1" role="status">
                  <span className="font-mono font-semibold">{validation.errors[0].path}</span>:{' '}
                  {validation.errors[0].message}
                </div>
              )}
              <div className="relative flex-1 min-h-[100px] border border-slate-200 rounded-md overflow-hidden bg-slate-50/40">
                <pre
                  ref={preRef}
                  aria-hidden="true"
                  className="sd-json pointer-events-none absolute inset-0 m-0 p-2 overflow-hidden whitespace-pre"
                >
                  {tokens.map((tok, i) =>
                    tok.type === 'plain' ? (
                      <span key={i}>{tok.text}</span>
                    ) : (
                      <span key={i} className={tok.type === 'boolean' || tok.type === 'null' ? 'b' : tok.type[0]}>
                        {tok.text}
                      </span>
                    ),
                  )}
                  {'\n'}
                </pre>
                <textarea
                  ref={textareaRef}
                  disabled={saveState === 'saving'}
                  value={text}
                  onChange={(e) => onTextChange(e.target.value)}
                  onScroll={syncScroll}
                  spellCheck={false}
                  aria-label="Diagram JSON source"
                  data-error-line={syntaxErrorLine ?? undefined}
                  className="sd-json relative z-10 w-full h-full p-2 m-0 bg-transparent text-transparent caret-slate-900 selection:bg-blue-500/20 outline-none resize-none"
                />
              </div>
              {saveError && (
                <p className="text-xs text-red-700 mt-1" role="alert">
                  {saveError}
                </p>
              )}
            </div>
          )}
          {tab === 'diagnostics' && (
            <div className="text-xs py-1">
              {validation && !validation.valid ? (
                <ul className="space-y-1">
                  {validation.errors.map((err, i) => (
                    <li key={i} className="text-amber-800">
                      <span className="font-mono text-slate-700">{err.path}</span> — {err.code}: {err.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-slate-600">No schema errors in the current document.</p>
              )}
              {doc?.warnings && doc.warnings.length > 0 && (
                <div className="mt-2 border-t border-slate-100 pt-2">
                  <p className="font-medium text-amber-900 mb-1">Model warnings</p>
                  {doc.warnings.map((w, i) => (
                    <p key={i} className="text-amber-800">
                      · {typeof w === 'string' ? w : JSON.stringify(w)}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
          {tab === 'revisions' && (
            <div className="text-xs py-1">
              {comparison && (
                <p role="status" className="text-blue-800 mb-1">
                  {comparison}
                </p>
              )}
              {revisions.length === 0 ? (
                <p className="text-slate-600">No revisions yet — save the JSON to create one.</p>
              ) : (
                <ul className="space-y-1">
                  {revisions.map((rev) => (
                    <li key={rev.id} className="flex flex-wrap items-center gap-2">
                      <span className="text-slate-700">
                        Version {rev.revisionNo ?? rev.id.slice(0, 8)} · {rev.changeSummary ?? 'Canvas edit'}
                      </span>
                      {rev.id !== baseRevisionId && diagramId && doc && (
                        <>
                          <button
                            type="button"
                            className="text-blue-700 hover:underline"
                            onClick={async () => {
                              try {
                                const previous = await api.getRevision(diagramId, rev.id);
                                setComparison(
                                  'Changes since version ' +
                                    rev.revisionNo +
                                    ' · ' +
                                    summarizeDiff(computeDocumentDiff(previous.document as DiagramDocument, doc)),
                                );
                              } catch {
                                setComparison('Could not compare this version.');
                              }
                            }}
                          >
                            Compare
                          </button>
                          <button
                            type="button"
                            className="text-blue-700 hover:underline disabled:opacity-40"
                            disabled={dirty || saveState === 'saving'}
                            onClick={async () => {
                              if (!window.confirm('Restore this version as a new revision?')) return;
                              setSaveState('saving');
                              try {
                                await api.restoreRevision(diagramId, { revisionId: rev.id, baseRevisionId });
                                onSaved?.(rev);
                                setSaveState('saved');
                                setComparison('Restored as a new revision.');
                              } catch {
                                setSaveState('error');
                                setComparison('Restore failed. Check for a newer version.');
                              }
                            }}
                          >
                            Restore
                          </button>
                        </>
                      )}
                      <span className="text-slate-600">{new Date(rev.createdAt).toLocaleString()}</span>
                      {rev.id === baseRevisionId && (
                        <span className="text-blue-700 border border-blue-200 rounded px-1">current</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
    </div>
  );
}

function describeApiError(err: api.ApiError): string {
  if (err.status === 409) {
    return 'This diagram changed since you loaded it (409 stale revision). Refresh and re-apply your edit.';
  }
  return err.errorBody?.message ?? err.message;
}
