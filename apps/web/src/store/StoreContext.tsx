import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type {
  DiagramDocument,
  DiagramSummary,
  DiagramType,
  DocumentEdge,
  DocumentGroup,
  DocumentNode,
  ProjectSummary,
} from '@smart-diagram/shared';
import { applyTemplate, collapseDocument } from '@smart-diagram/shared';
import type { ModelUiState } from './types';
import type { StreamingElement } from '../utils/streamingParser';

import { useLocation } from 'react-router-dom';
import * as api from '../api/client';
import {
  canRedo as canRedoHistory,
  canUndo as canUndoHistory,
  recordEdit,
  redo as redoHistory,
  undo as undoHistory,
  type DocumentHistory,
} from './documentHistory';

/**
 * Live data layer between the UI and the API client (PRD §8).
 *
 * Every list the dashboard/editor/settings screens render comes from here. The
 * store fetches on mount and after mutations; the fixture arrays are used only
 * as an initial/offline fallback so the UI never renders an empty shell while
 * the request is in flight or when the backend is down. `loadError` exposes the
 * last failure so pages can show a banner instead of pretending everything is
 * fine.
 */

export interface StoreLoadState {
  /** True while the initial fetch is in flight. */
  loading: boolean;
  /** Last fetch/mutation error, if any. Pages surface this. */
  error: string | null;
}

export interface LiveStreamState {
  active: boolean;
  kind: 'generate' | 'refine';
  diagramId: string | null;
  stage: string;
  groups: DocumentGroup[];
  nodes: DocumentNode[];
  edges: DocumentEdge[];
  diagramType?: DiagramType;
  statusHint: string;
  charCount: number;
  onCancel?: () => void;
}

export const IDLE_LIVE_STREAM: LiveStreamState = {
  active: false,
  kind: 'generate',
  diagramId: null,
  stage: 'queued',
  groups: [],
  nodes: [],
  edges: [],
  statusHint: '',
  charCount: 0,
};

export interface ProposalPreviewState {
  diagramId: string;
  document: DiagramDocument;
  kind: 'generate' | 'refine';
  summary: string;
  applying: boolean;
  onApply: () => void;
  onDiscard: () => void;
}

interface StoreValue {
  projects: ProjectSummary[];
  diagrams: DiagramSummary[];
  models: ModelUiState[];
  load: StoreLoadState;
  /** Refresh projects + diagrams from the API. */
  refresh: () => Promise<void>;
  createProject: (name: string, description?: string, contextNotes?: string) => Promise<ProjectSummary>;
  updateProject: (id: string, patch: api.UpdateProjectRequest) => Promise<ProjectSummary>;
  renameProject: (id: string, name: string) => Promise<ProjectSummary>;
  deleteProject: (id: string) => Promise<void>;
  createDiagram: (projectId: string, name?: string, type?: string) => Promise<DiagramSummary>;
  /** FR-15: create a diagram whose first revision is the applied template. */
  createDiagramFromTemplate: (
    projectId: string,
    templateId: string,
    name?: string,
  ) => Promise<DiagramSummary>;
  renameDiagram: (id: string, name: string) => Promise<DiagramSummary>;
  deleteDiagram: (id: string) => Promise<void>;
  getProject: (id: string) => ProjectSummary | undefined;
  getDiagram: (id: string) => DiagramSummary | undefined;
  getDocument: (diagramId: string) => DiagramDocument | undefined;
  /** Persist a local document edit (pins, labels) back to the API as a new
   *  revision. Resolves false when the diagram has no API row (demo route). */
  updateDocument: (diagramId: string, document: DiagramDocument) => Promise<boolean>;
  /** Undo the last local document edit for a diagram; persists the result. */
  undoDocument: (diagramId: string) => Promise<void>;
  /** Redo a previously undone edit; persists the result. */
  redoDocument: (diagramId: string) => Promise<void>;
  /** Whether undo/redo is available for a diagram (toolbar button state). */
  canUndo: (diagramId: string) => boolean;
  canRedo: (diagramId: string) => boolean;
  saveStatus: Record<string,string>;
  connection: string;
  defaultModel: ModelUiState | undefined;
  /** FR-13: ids of groups the user collapsed in a given diagram (per diagram,
   *  so switching diagrams does not inherit collapse state). */
  collapsedGroups: (diagramId: string) => string[];
  /** FR-13: toggle a group's collapse state. View-only — never persisted as a
   *  revision, because the collapsed set is a viewing preference, not semantics. */
  toggleGroupCollapsed: (diagramId: string, groupId: string) => void;
  /** FR-13: the visible document for the canvas (collapsed groups hidden). */
  viewDocument: (diagramId: string) => DiagramDocument | undefined;
  /** UX-03: retry a failed save attempt for the given diagram (or first failed). */
  retrySave: (diagramId?: string) => Promise<boolean>;
  /** UX-03: retrieve the unsaved local document for a diagram after a save failure. */
  getUnsavedDocument: (diagramId: string) => DiagramDocument | undefined;
  /** UX-03: true when any diagram has an in-flight or failed save. */
  hasUnsavedChanges: boolean;
  /** UX-16: streaming preview state during generation. */
  streamingElements: StreamingElement[];
  streamingCursorPosition: number;
  streamingIsComplete: boolean;
  streamingDiagramId: string | null;
  liveStream: LiveStreamState;
  proposalPreview: ProposalPreviewState | null;
  setStreamingElements: (elements: StreamingElement[]) => void;
  setStreamingCursorPosition: (pos: number) => void;
  setStreamingIsComplete: (complete: boolean) => void;
  setStreamingDiagramId: (id: string | null) => void;
  setLiveStream: (next: LiveStreamState) => void;
  setProposalPreview: (next: ProposalPreviewState | null) => void;
  clearStreamingState: () => void;
}

const StoreContext = createContext<StoreValue | null>(null);

/** Derive the UI-only "is this the active model" flag from AppSettings. */
function toModelUiState(detail: api.OllamaModelDetail, activeModel: string | null): ModelUiState {
  return { ...detail, isDefault: detail.name === activeModel };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const {pathname} = useLocation();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [diagrams, setDiagrams] = useState<DiagramSummary[]>([]);
  const [models, setModels] = useState<ModelUiState[]>([]);
  const [documents, setDocuments] = useState<Record<string, DiagramDocument>>({});
  const [history, setHistory] = useState<Record<string, DocumentHistory>>({});
  const [collapsed, setCollapsed] = useState<Record<string, string[]>>({});
  const [load, setLoad] = useState<StoreLoadState>({ loading: true, error: null });
  const [connection, setConnection] = useState("Checking Ollama…");
  const [saveStatus,setSaveStatus] = useState<Record<string,string>>({});
  const pending = useRef(new Map<string,Promise<boolean>>());
  const versions = useRef(new Map<string,string>());
  const mounted = useRef(true);
  // UX-04: Track the base revision each edit started from, so stale writes are
  // detected on the client before they reach the server.
  const editBaseVersions = useRef(new Map<string,string|null>());
  // UX-03: Track failed saves PER diagram so switching diagrams never loses drafts.
  const failedDocs = useRef(new Map<string, DiagramDocument>());
  const [failedVersion, setFailedVersion] = useState(0);
  // UX-16: streaming preview state during generation
  const [streamingElements, setStreamingElements] = useState<StreamingElement[]>([]);
  const [streamingCursorPosition, setStreamingCursorPosition] = useState(0);
  const [streamingIsComplete, setStreamingIsComplete] = useState(false);
  const [streamingDiagramId, setStreamingDiagramId] = useState<string | null>(null);
  const [liveStream, setLiveStream] = useState<LiveStreamState>(IDLE_LIVE_STREAM);
  const [proposalPreview, setProposalPreview] = useState<ProposalPreviewState | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadModels = useCallback(async (): Promise<void> => {
    try {
      const list = await api.getModels();
      const settings = await api.getSettings().catch(() => null);
      if (!mounted.current) return;
      if (list.length) {
        setConnection("Ollama connected");
        setModels(list.map((m) => toModelUiState(m, settings?.activeModel ?? null)));
      } else {
        // Ollama is reachable but has no models installed — distinct from unreachable
        setConnection("Ollama reachable · No models installed");
        setModels([]);
      }
    } catch {
      if (mounted.current) { setModels([]); setConnection("Ollama unreachable"); }
    }
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    setLoad((s) => ({ ...s, loading: true }));
    const [projectsResult, diagramsResult] = await Promise.allSettled([
      api.listProjects(),
      api.listDiagrams(),
    ]);

    if (!mounted.current) return;

    const errors: string[] = [];
    let loadedDiagrams: DiagramSummary[] = [];
    if (projectsResult.status === 'fulfilled') setProjects(projectsResult.value);
    else errors.push(describeError(projectsResult.reason));
    if (diagramsResult.status === 'fulfilled') {
      loadedDiagrams = diagramsResult.value;
      setDiagrams(loadedDiagrams);
    } else errors.push(describeError(diagramsResult.reason));

    setLoad({ loading: false, error: errors.length > 0 ? errors.join('; ') : null });
    void loadModels();
  }, [loadModels]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Fetch the active revision only. A delayed response cannot replace a newer edit.
  const activeId = pathname.match(/^\/diagrams\/([^/]+)/)?.[1];
  const active = diagrams.find(d=>d.id===activeId);
  useEffect(()=>{
    if (!active?.latestRevisionId || pending.current.has(active.id)) return;
    const {id,latestRevisionId} = active;
    if (versions.current.get(id)===latestRevisionId) return;
    let cancelled = false;
    void api.getRevision(id,latestRevisionId).then(rev=>{
      if(cancelled || pending.current.has(id)) return;
      versions.current.set(id,latestRevisionId);
      setDocuments(prev=>({...prev,[id]:rev.document as DiagramDocument}));
      setHistory(prev=>{const copy={...prev};delete copy[id];return copy;});
      setSaveStatus(prev=>({...prev,[id]:'Saved'}));
    }).catch(err=>{if(!cancelled)setLoad({loading:false,error:describeError(err)});});
    return ()=>{cancelled=true;};
  },[active]);

  const createProject = useCallback(async (name: string, description?: string, contextNotes?: string) => {
    const project = await api.createProject({
      name,
      ...(description ? { description } : {}),
      ...(contextNotes ? { contextNotes } : {}),
    });
    setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)]);
    return project;
  }, []);

  const updateProject = useCallback(async (id: string, patch: api.UpdateProjectRequest) => {
    const project = await api.updateProject(id, patch);
    setProjects((prev) => prev.map((p) => (p.id === id ? project : p)));
    return project;
  }, []);

  const renameProject = useCallback(async (id: string, name: string) => {
    const project = await api.updateProject(id, { name });
    setProjects((prev) => prev.map((p) => (p.id === id ? project : p)));
    return project;
  }, []);

  const deleteProject = useCallback(async (id: string) => {
    await api.deleteProject(id);
    setProjects((prev) => prev.filter((p) => p.id !== id));
    setDiagrams((prev) => prev.filter((d) => d.projectId !== id));
  }, []);

  const createDiagram = useCallback(async (projectId: string, name?: string, type?: string) => {
    const diagram = await api.createDiagram(projectId, {
      ...(name ? { name } : {}),
      ...(type ? { type } : {}),
    });
    setDiagrams((prev) => [diagram, ...prev.filter((d) => d.id !== diagram.id)]);
    return diagram;
  }, []);

  /** FR-15: create a diagram seeded from a template. The template skeleton is
   *  stamped for the target project/diagram and saved as the first revision. */
  const createDiagramFromTemplate = useCallback(
    async (projectId: string, templateId: string, name?: string): Promise<DiagramSummary> => {
      const template = await api.getTemplate(templateId);
      const diagram = await api.createDiagram(projectId, {
        name: name ?? template.name,
        type: template.diagramType,
      });
      const document = applyTemplate(template.id, {
        projectId,
        diagramId: diagram.id,
        name: name ?? template.name,
      });
      await api.saveDiagram(diagram.id, {
        document,
        changeSummary: `Applied template “${template.name}”`,
        source: 'template',
      });
      const updated = await api.getDiagram(diagram.id);
      setDiagrams((prev) => [updated, ...prev.filter((d) => d.id !== updated.id)]);
      if(updated.latestRevisionId)versions.current.set(updated.id,updated.latestRevisionId);
      setDocuments((prev) => ({ ...prev, [updated.id]: document }));
      return updated;
    },
    [],
  );

  const renameDiagram = useCallback(async (id: string, name: string) => {
    const diagram = await api.updateDiagram(id, { name });
    setDiagrams((prev) => prev.map((d) => (d.id === id ? diagram : d)));
    return diagram;
  }, []);

  const deleteDiagram = useCallback(async (id: string) => {
    await api.deleteDiagram(id);
    setDiagrams((prev) => prev.filter((d) => d.id !== id));
  }, []);

  /** Persist a local document edit as a new revision. Returns false when the
   *  diagram has no API row (e.g. the demo route), so callers can skip the
   *  round-trip without an exception. Each edit pushes the previous document
   *  onto the undo stack (bounded, PRD FR-04).
   *
   *  UX-04: Captures the base revision at edit start; if the server revision
   *  has changed by the time the save completes, the edit is rejected with
   *  "Save failed" so stale writes do not silently overwrite newer work.
   *
   *  UX-03: On save failure the status is set to "Save failed" so the user can
   *  see the problem and retry. */
  const updateDocument = useCallback(async (diagramId: string, document: DiagramDocument, record = true): Promise<boolean> => {
    const previous = documents[diagramId];
    if (record && previous && JSON.stringify(previous) === JSON.stringify(document) && saveStatus[diagramId] !== 'Save failed') return true;
    if (record && previous) setHistory(h=>recordEdit(h,diagramId,previous));
    setDocuments(prev=>({...prev,[diagramId]:document}));
    setSaveStatus(prev=>({...prev,[diagramId]:'Saving…'}));
    const baseRevisionId = versions.current.get(diagramId) ?? diagrams.find(d=>d.id===diagramId)?.latestRevisionId ?? null;
    editBaseVersions.current.set(diagramId, baseRevisionId);
    const prior = pending.current.get(diagramId);
    const task = (async () => {
      if (prior) await prior;
      try {
        const currentBaseRevision = versions.current.get(diagramId) ?? diagrams.find(d=>d.id===diagramId)?.latestRevisionId ?? null;
        if (currentBaseRevision !== baseRevisionId) {
          failedDocs.current.set(diagramId, document);
          setFailedVersion((v) => v + 1);
          setSaveStatus(prev=>({...prev,[diagramId]:'Save failed'}));
          return false;
        }
        const result = await api.saveDiagram(diagramId,{document,baseRevisionId});
        versions.current.set(diagramId,result.revision.id);
        failedDocs.current.delete(diagramId);
        setFailedVersion((v) => v + 1);
        setDiagrams(prev=>prev.map(d=>d.id===diagramId ? result.diagram : d));
        return true;
      } catch {
        failedDocs.current.set(diagramId, document);
        setFailedVersion((v) => v + 1);
        return false;
      }
    })();
    pending.current.set(diagramId,task);
    const ok = await task;
    if(pending.current.get(diagramId)===task){
      pending.current.delete(diagramId);
      setSaveStatus(prev=>({...prev,[diagramId]:ok?'Saved':'Save failed'}));
    }
    return ok;
  },[documents,diagrams,saveStatus]);

  /** UX-03: Retry a failed save for a specific diagram (or first failed diagram). */
  const retrySave = useCallback(async (diagramId?: string): Promise<boolean> => {
    const targetId = diagramId ?? failedDocs.current.keys().next().value;
    if (!targetId) return false;
    const failed = failedDocs.current.get(targetId);
    if (!failed) return false;
    return updateDocument(targetId, failed, false);
  }, [updateDocument]);

  const getUnsavedDocument = useCallback(
    (diagramId: string): DiagramDocument | undefined => failedDocs.current.get(diagramId),
    [],
  );

  const hasUnsavedChanges = failedVersion >= 0 && (failedDocs.current.size > 0 || pending.current.size > 0);

  // Warn before closing/reloading while edits are unsaved (UX-03).
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [hasUnsavedChanges]);

  const clearStreamingState = useCallback(() => {
    setStreamingElements([]);
    setStreamingCursorPosition(0);
    setStreamingIsComplete(false);
    setStreamingDiagramId(null);
    setLiveStream(IDLE_LIVE_STREAM);
  }, []);

  /** Apply a history swap (undo or redo): move the current document between
   *  the undo and redo stacks, restore the target document, and persist it as a
   *  new revision so the server history stays authoritative. No-op when the
   *  stack for the requested direction is empty. */
  const swapHistory = useCallback(
    async (diagramId: string, direction: 'undo' | 'redo'): Promise<void> => {
      const result =
        direction === 'undo' ? undoHistory(history, documents[diagramId], diagramId) : redoHistory(history, documents[diagramId], diagramId);
      if (!result.restored) return;
      setHistory(result.history);
      setDocuments((docs) => ({ ...docs, [diagramId]: result.restored! }));
      await updateDocument(diagramId, result.restored, false);
    },
    [history, documents, updateDocument],
  );

  const undoDocument = useCallback((diagramId: string) => swapHistory(diagramId, 'undo'), [swapHistory]);
  const redoDocument = useCallback((diagramId: string) => swapHistory(diagramId, 'redo'), [swapHistory]);

  const canUndo = useCallback((diagramId: string) => canUndoHistory(history, diagramId), [history]);
  const canRedo = useCallback((diagramId: string) => canRedoHistory(history, diagramId), [history]);

  const toggleGroupCollapsed = useCallback((diagramId: string, groupId: string) => {
    setCollapsed((prev) => {
      const current = prev[diagramId] ?? [];
      const next = current.includes(groupId)
        ? current.filter((id) => id !== groupId)
        : [...current, groupId];
      return { ...prev, [diagramId]: next };
    });
  }, []);

  const collapsedGroups = useCallback((diagramId: string): string[] => collapsed[diagramId] ?? [], [collapsed]);

  const viewDocument = useCallback(
    (diagramId: string): DiagramDocument | undefined => {
      const doc = documents[diagramId];
      if (!doc) return undefined;
      const hide = collapsed[diagramId];
      return hide && hide.length > 0 ? collapseDocument(doc, hide) : doc;
    },
    [documents, collapsed],
  );

  const value = useMemo<StoreValue>(
    () => ({
      projects,
      diagrams,
      models,
      load,
      refresh,
      createProject,
      updateProject,
      renameProject,
      deleteProject,
      createDiagram,
      createDiagramFromTemplate,
      renameDiagram,
      deleteDiagram,
      getProject: (id) => projects.find((p) => p.id === id),
      getDiagram: (id) => diagrams.find((d) => d.id === id),
      getDocument: (diagramId) => documents[diagramId],
      updateDocument,
      undoDocument,
      redoDocument,
      canUndo,
      canRedo,
      connection, saveStatus,
      defaultModel: models.find((m) => m.isDefault) ?? models[0],
      collapsedGroups,
      toggleGroupCollapsed,
      viewDocument,
      retrySave,
      getUnsavedDocument,
      hasUnsavedChanges,
      // UX-16: streaming preview
      streamingElements,
      streamingCursorPosition,
      streamingIsComplete,
      streamingDiagramId,
      liveStream,
      proposalPreview,
      setStreamingElements,
      setStreamingCursorPosition,
      setStreamingIsComplete,
      setStreamingDiagramId,
      setLiveStream,
      setProposalPreview,
      clearStreamingState,
    }),
    [saveStatus, connection, projects, diagrams, models, documents, load, refresh, createProject, updateProject, renameProject, deleteProject, createDiagram, createDiagramFromTemplate, renameDiagram, deleteDiagram, updateDocument, undoDocument, redoDocument, canUndo, canRedo, collapsedGroups, toggleGroupCollapsed, viewDocument, retrySave, getUnsavedDocument, hasUnsavedChanges, streamingElements, streamingCursorPosition, streamingIsComplete, streamingDiagramId, liveStream, proposalPreview, clearStreamingState],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}

/** Turn any thrown value (ApiError, TypeError from fetch, …) into user-facing text. */
function describeError(err: unknown): string {
  if (err instanceof api.ApiError) {
    const code = err.errorBody?.code;
    if (err.status === 503 || code === 'ollama_unavailable') {
      return 'Ollama is not reachable — check the endpoint in Settings.';
    }
    return err.errorBody?.message ?? err.message;
  }
  if (err instanceof TypeError) {
    return 'Cannot reach the smart-diagram API — is the backend running on port 4001?';
  }
  return err instanceof Error ? err.message : String(err);
}
