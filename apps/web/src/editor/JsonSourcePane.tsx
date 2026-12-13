import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Save } from 'lucide-react';
import type { DiagramDocument, RevisionSummary, ValidationResult } from '@smart-diagram/shared';
import { computeDocumentDiff, summarizeDiff, validateDiagramDocument } from '@smart-diagram/shared';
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
  const [comparison,setComparison]=useState('');
  const originalBase = useRef<string | null>(null);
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
    if(!dirtyRef.current) originalBase.current=baseRevisionId ?? null;
    setValidation(null);
    setText(value);
    dirtyRef.current = true;
    setSaveState('idle');
    if (validationTimer.current) clearTimeout(validationTimer.current);
    validationTimer.current = setTimeout(() => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(value);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Invalid JSON';
        const position = Number(message.match(/position (\d+)/)?.[1] ?? value.length);
        const lines = value.slice(0,position).split('\n');
        setValidation({ valid:false,errors:[{path:'Line '+lines.length+', column '+(lines.at(-1)!.length+1),code:'syntax',message}] });
        return;
      }
      setValidation(validateDiagramDocument(parsed));
    }, 250);
  }, [baseRevisionId]);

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
  }, [tab, loadRevisions,baseRevisionId]);

  const parsedDoc = useMemo<DiagramDocument | null>(() => {
    if (!text.trim()) return null;
    try {
      return JSON.parse(text) as DiagramDocument;
    } catch {
      return null;
    }
  }, [text]);

  const canSave = dirtyRef.current && Boolean(diagramId) && parsedDoc !== null && validation?.valid === true && saveState !== 'saving';

  const save = useCallback(async () => {
    if (!diagramId || !parsedDoc) return;
    setSaveState('saving');
    setSaveError(null);
    try {
      const result = await api.saveDiagram(diagramId, {
        document: doc ? {...parsedDoc, diagram:{...parsedDoc.diagram,id:diagramId}, project:doc.project} : {...parsedDoc, diagram:{...parsedDoc.diagram,id:diagramId}},
        baseRevisionId:originalBase.current,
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
  }, [diagramId, parsedDoc, doc, onSaved]);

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
        {dirtyRef.current && <button onClick={()=>{
          if(!window.confirm('Discard pending JSON changes?')) return;
          if(validationTimer.current)clearTimeout(validationTimer.current);
          dirtyRef.current=false;
          setText(doc?JSON.stringify(doc,null,2):'');
          setValidation(doc?validateDiagramDocument(doc):null);
          setSaveError(null);
          setSaveState('idle');
        }}>Revert</button>}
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
                disabled={saveState==='saving'} value={text}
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
              <p role="status" className="text-blue-800">{comparison}</p>
              {revisions.length === 0 ? (
                <p className="text-slate-400">No revisions yet — save the JSON to create one.</p>
              ) : (
                <ul className="space-y-0.5">
                  {revisions.map((rev) => (
                    <li key={rev.id} className="flex items-center gap-2">
                      <span className="text-slate-600">Version {rev.revisionNo ?? rev.id.slice(0,8)} · {rev.changeSummary ?? 'Canvas edit'}</span>
                      {rev.id!==baseRevisionId && diagramId && doc && <>
                        <button className="text-blue-700" onClick={async()=>{
                          try {
                            const previous=await api.getRevision(diagramId,rev.id);
                            setComparison('Changes since version '+rev.revisionNo+' · '+summarizeDiff(computeDocumentDiff(previous.document as DiagramDocument,doc)));
                          } catch {setComparison('Could not compare this version.');}
                        }}>Compare</button>
                        <button className="text-blue-700" disabled={dirtyRef.current || saveState==='saving'} onClick={async()=>{
                          if(!window.confirm('Restore this version as a new revision?'))return;
                          setSaveState('saving');
                          try {
                            await api.restoreRevision(diagramId,{revisionId:rev.id,baseRevisionId});
                            onSaved?.(rev);
                            setSaveState('saved');
                            setComparison('Restored as a new revision.');
                          } catch {setSaveState('error');setComparison('Restore failed. Check for a newer version.');}
                        }}>Restore</button></>}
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
