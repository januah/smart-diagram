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
  ProjectSummary,
} from '@smart-diagram/shared';
import { applyTemplate, collapseDocument } from '@smart-diagram/shared';
import type { ModelUiState } from './types';
import { fakeDiagrams, fakeModels, fakeProjects } from './fakeData';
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

interface StoreValue {
  projects: ProjectSummary[];
  diagrams: DiagramSummary[];
  models: ModelUiState[];
  load: StoreLoadState;
  /** Refresh projects + diagrams from the API. */
  refresh: () => Promise<void>;
  createProject: (name: string, description?: string) => Promise<ProjectSummary>;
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
  defaultModel: ModelUiState | undefined;
  /** FR-13: ids of groups the user collapsed in a given diagram (per diagram,
   *  so switching diagrams does not inherit collapse state). */
  collapsedGroups: (diagramId: string) => string[];
  /** FR-13: toggle a group's collapse state. View-only — never persisted as a
   *  revision, because the collapsed set is a viewing preference, not semantics. */
  toggleGroupCollapsed: (diagramId: string, groupId: string) => void;
  /** FR-13: the visible document for the canvas (collapsed groups hidden). */
  viewDocument: (diagramId: string) => DiagramDocument | undefined;
}

const StoreContext = createContext<StoreValue | null>(null);

/** Derive the UI-only "is this the active model" flag from AppSettings. */
function toModelUiState(detail: api.OllamaModelDetail, activeModel: string | null): ModelUiState {
  return { ...detail, isDefault: detail.name === activeModel };
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [projects, setProjects] = useState<ProjectSummary[]>(fakeProjects);
  const [diagrams, setDiagrams] = useState<DiagramSummary[]>(fakeDiagrams);
  const [models, setModels] = useState<ModelUiState[]>(fakeModels);
  const [documents, setDocuments] = useState<Record<string, DiagramDocument>>({});
  const [history, setHistory] = useState<Record<string, DocumentHistory>>({});
  const [collapsed, setCollapsed] = useState<Record<string, string[]>>({});
  const [load, setLoad] = useState<StoreLoadState>({ loading: true, error: null });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const loadModels = useCallback(async (): Promise<void> => {
    // /models proxies Ollama and 503s when it is unreachable; keep the fixture
    // list in that case rather than blanking the sidebar.
    try {
      const list = await api.getModels();
      const settings = await api.getSettings().catch(() => null);
      if (!mounted.current) return;
      setModels(list.map((m) => toModelUiState(m, settings?.activeModel ?? null)));
    } catch {
      /* offline: fixtures remain */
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

    // Fetch the current document for each diagram so the editor renders live
    // content instead of fixtures. Bounded: diagrams are user-created, and each
    // fetch is a single request; failures leave the fixture document in place.
    const docs = await Promise.all(
      loadedDiagrams.map(async (d) => {
        try {
          const revision = await api.getRevision(d.id, d.latestRevisionId ?? '1');
          return [d.id, revision.document as DiagramDocument] as const;
        } catch {
          return null;
        }
      }),
    );
    if (!mounted.current) return;
    setDocuments((prev) => {
      const next = { ...prev };
      for (const entry of docs) {
        if (entry) next[entry[0]] = entry[1];
      }
      return next;
    });

    setLoad({ loading: false, error: errors.length > 0 ? errors.join('; ') : null });
    void loadModels();
  }, [loadModels]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const createProject = useCallback(async (name: string, description?: string) => {
    const project = await api.createProject({ name, ...(description ? { description } : {}) });
    setProjects((prev) => [project, ...prev.filter((p) => p.id !== project.id)]);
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
   *  onto the undo stack (bounded, PRD FR-04). */
  const updateDocument = useCallback(async (diagramId: string, document: DiagramDocument): Promise<boolean> => {
    setDocuments((prev) => {
      const previous = prev[diagramId];
      if (previous) {
        setHistory((h) => recordEdit(h, diagramId, previous));
      }
      return { ...prev, [diagramId]: document };
    });
    try {
      const revision = await api.saveDiagram(diagramId, { document });
      setDiagrams((prev) =>
        prev.map((d) => (d.id === diagramId ? { ...d, latestRevisionId: revision.revision.id } : d)),
      );
      return true;
    } catch {
      // Keep the optimistic local state; the error surfaces via load.error on
      // the next refresh.
      return false;
    }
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
      await updateDocument(diagramId, result.restored);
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
      defaultModel: models.find((m) => m.isDefault),
      collapsedGroups,
      toggleGroupCollapsed,
      viewDocument,
    }),
    [projects, diagrams, models, documents, load, refresh, createProject, renameProject, deleteProject, createDiagram, renameDiagram, deleteDiagram, updateDocument, undoDocument, redoDocument, canUndo, canRedo, collapsedGroups, toggleGroupCollapsed, viewDocument],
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
    return 'Cannot reach the smart-diagram API — is the backend running on port 3001?';
  }
  return err instanceof Error ? err.message : String(err);
}