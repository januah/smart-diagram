import { createContext, ReactNode, useContext, useMemo, useState } from 'react';
import type { DiagramDocument, DiagramSummary, ProjectSummary } from '@smart-diagram/shared';
import type { ModelUiState } from './types';
import { fakeDiagrams, fakeDocuments, fakeModels, fakeProjects } from './fakeData';

interface StoreValue {
  projects: ProjectSummary[];
  diagrams: DiagramSummary[];
  models: ModelUiState[];
  getProject: (id: string) => ProjectSummary | undefined;
  getDiagram: (id: string) => DiagramSummary | undefined;
  getDocument: (diagramId: string) => DiagramDocument | undefined;
  defaultModel: ModelUiState | undefined;
}

const StoreContext = createContext<StoreValue | null>(null);

/** Lightweight in-memory store holding fake data until the real API client is
 *  connected (PRD §8 endpoints via src/api/client.ts). Shapes are the shared
 *  package types (packages/shared/src/types.ts); the UI-only model default flag
 *  lives in ModelUiState because the API exposes the active model via
 *  AppSettings.activeModel, not on OllamaModelDetail. */
export function StoreProvider({ children }: { children: ReactNode }) {
  const [projects] = useState<ProjectSummary[]>(fakeProjects);
  const [diagrams] = useState<DiagramSummary[]>(fakeDiagrams);
  const [models] = useState<ModelUiState[]>(fakeModels);

  const value = useMemo<StoreValue>(
    () => ({
      projects,
      diagrams,
      models,
      getProject: (id) => projects.find((p) => p.id === id),
      getDiagram: (id) => diagrams.find((d) => d.id === id),
      getDocument: (diagramId) => fakeDocuments[diagramId],
      defaultModel: models.find((m) => m.isDefault),
    }),
    [projects, diagrams, models],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used within StoreProvider');
  return ctx;
}