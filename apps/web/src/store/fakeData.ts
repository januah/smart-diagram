import type { DiagramDocument, DiagramSummary, ProjectSummary } from '@smart-diagram/shared';
import { seedDiagrams, seedDocuments, seedPrompt, seedProjects } from '@smart-diagram/shared';
import type { ModelUiState } from './types';

/** Fixtures used by the UI. The content itself lives in packages/shared so the
 *  API seed script (apps/api/scripts/seed.ts) writes exactly the same data the
 *  UI would otherwise fake — one source of truth, no drift. */

export const fakeProjects: ProjectSummary[] = seedProjects;
export const fakeDiagrams: DiagramSummary[] = seedDiagrams;
export const fakeDocuments: Record<string, DiagramDocument> = seedDocuments;
export const defaultPrompt = seedPrompt;

/** UI-only model list state: the API's OllamaModelDetail has no isDefault field
 *  (the active model lives in AppSettings.activeModel). See store/types.ts. */
export const fakeModels: ModelUiState[] = [
  { name: 'qwen3:32b-q4_k_m', size: 20_000_000_000, probed: true, structuredOutputOk: true, isDefault: true },
  { name: 'llama3.1:8b', size: 4_900_000_000, probed: false, isDefault: false },
];