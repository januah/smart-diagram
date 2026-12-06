/**
 * Frontend-facing data shapes, reconciled with packages/shared (PRD §8).
 *
 * Server-backed shapes are re-exported from @smart-diagram/shared verbatim —
 * the shared package is the source of truth for anything the backend sends.
 * Only genuinely frontend-only view-model types live here.
 */

import type { OllamaModelDetail } from '@smart-diagram/shared';

export type {
  ProjectSummary as Project,
  DiagramSummary,
  RevisionSummary,
  GenerationJob,
  GenerationJobDetail,
  GenerationJobStatus,
  GenerationJobStage,
  GenerationJobDiagnostics,
  GenerationJobMetrics,
  AttachmentSummary,
  OllamaModelInfo,
  OllamaModelDetail,
  OllamaStatus,
  OllamaCapability,
  AppSettings,
  ApiErrorBody,
  ValidationResult,
  ValidationErrorItem,
} from '@smart-diagram/shared';

/** An Ollama model row plus the UI-only "this is the selected model" flag. The
 *  API has no isDefault field — the active model lives in AppSettings.activeModel
 *  (see StoreContext.defaultModel), so this is derived locally. */
export interface ModelUiState extends OllamaModelDetail {
  isDefault: boolean;
}