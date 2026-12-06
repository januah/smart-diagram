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
import type { ModelUiState } from './types';
import { fakeDiagrams, fakeModels, fakeProjects } from './fakeData';
import * as api from '../api/client';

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
  deleteProject: (id: string) => Promise<void>;
  createDiagram: (projectId: string, name?: string, type?: string) => Promise<DiagramSummary>;
  deleteDiagram: (id: string) => Promise<void>;
  getProject: (id: string) => ProjectSummary | undefined;
  getDiagram: (id: string) => DiagramSummary | undefined;
  getDocument: (diagramId: string) => DiagramDocument | undefined;
  defaultModel: ModelUiState | undefined;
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
    if (projectsResult.status === 'fulfilled') setProjects(projectsResult.value);
    else errors.push(describeError(projectsResult.reason));
    if (diagramsResult.status === 'fulfilled') setDiagrams(diagramsResult.value);
    else errors.push(describeError(diagramsResult.reason));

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

  const deleteDiagram = useCallback(async (id: string) => {
    await api.deleteDiagram(id);
    setDiagrams((prev) => prev.filter((d) => d.id !== id));
  }, []);

  const value = useMemo<StoreValue>(
    () => ({
      projects,
      diagrams,
      models,
      load,
      refresh,
      createProject,
      deleteProject,
      createDiagram,
      deleteDiagram,
      getProject: (id) => projects.find((p) => p.id === id),
      getDiagram: (id) => diagrams.find((d) => d.id === id),
      getDocument: () => undefined,
      defaultModel: models.find((m) => m.isDefault),
    }),
    [projects, diagrams, models, load, refresh, createProject, deleteProject, createDiagram, deleteDiagram],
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