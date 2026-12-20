/** Shared API/DTO types (PRD §8). */

export interface ProjectSummary {
  id: string;
  name: string;
  description?: string;
  contextNotes?: string;
  diagramCount: number;
  updatedAt: string;
  createdAt: string;
}

export interface ProjectDetail extends ProjectSummary {
  /** Present on detail reads. */
  diagrams?: DiagramSummary[];
}

export type DiagramStatus = "draft" | "generated" | "validated" | "exported" | "archived";

export interface DiagramSummary {
  id: string;
  projectId: string;
  name: string;
  type: string;
  status: DiagramStatus;
  latestRevisionId?: string;
  updatedAt: string;
  createdAt: string;
}

export interface RevisionSummary {
  changeSummary?: string;
  revisionNo?: number;
  id: string;
  diagramId: string;
  createdAt: string;
  /** Present only on GET /api/revisions/:id. */
  document?: unknown;
}

export interface ValidationErrorItem {
  path: string;
  code: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationErrorItem[];
}

export interface OllamaModelInfo {
  name: string;
  size?: number;
  /** Whether the capability probe has passed for structured output. */
  probed?: boolean;
}

export type GenerationJobStatus = "queued" | "running" | "completed" | "failed" | "cancelled";

export interface GenerationJob {
  jobId: string;
  diagramId?: string;
  status: GenerationJobStatus;
  createdAt: string;
  error?: string;
}

export interface AttachmentSummary {
  id: string;
  projectId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  createdAt: string;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: ValidationErrorItem[];
  };
}

// ---------------------------------------------------------------------------
// Append-only extensions: local AI generation layer (PRD §6, §8)
// ---------------------------------------------------------------------------

/** Stage labels reported by the generation worker (PRD §6.2: stage-based progress). */
export type GenerationJobStage =
  | "queued"
  | "probing_model"
  | "prompting"
  | "awaiting_response"
  | "validating"
  | "repairing"
  | "completed"
  | "failed"
  | "cancelled";

export interface GenerationJobMetrics {
  model: string;
  durationMs?: number;
  promptEvalCount?: number;
  evalCount?: number;
  attempts?: number;
  validationValid?: boolean;
  validationErrors?: ValidationErrorItem[];
}

export interface GenerationJobDiagnostics {
  code: string;
  message: string;
  /** Schema validation errors from the last attempt, when the model output was invalid. */
  validationErrors?: ValidationErrorItem[];
}

/**
 * Extended generation job record (superset of the base GenerationJob shape).
 * Job state lives in apps/api/src/ollama/jobs.ts; do not source it from stubs.
 */
export interface GenerationJobDetail extends GenerationJob {
  stage: GenerationJobStage;
  updatedAt: string;
  /** Requested generation kind: fresh generation vs. refinement of a base revision. */
  kind?: "generate" | "refine";
  model?: string;
  /** Present once status === "completed". */
  document?: unknown;
  revisionId?: string;
  /** Present once status === "failed". */
  diagnostics?: GenerationJobDiagnostics;
  metrics?: GenerationJobMetrics;
  /** Refine jobs carry the base revision the proposal was generated from. */
  baseRevisionId?: string;
  /** Attachment ids the generation request referenced (PRD §8). Persisted on
   *  the resulting document so the attachment reference policy can protect them. */
  attachmentIds?: string[];
}

/** Settings editable via GET/PATCH /api/settings (PRD §8). */
export interface AppSettings {
  numCtx?: number;
  numPredict?: number;
  temperature?: number;
  keepAlive?: string;
  timeoutSeconds?: number;
  ollamaUrl: string;
  maxUploadMb: number;
  activeModel: string | null;
  concurrency: number;
  /**
   * Model gating (PRD §6.1): when true, a generation/refine request whose model
   * has been probed and failed structured-output validation is rejected instead
   * of burning an inference run. Default true; explicit per-request `model`
   * selection is always an override (PRD: fallback only with user approval).
   */
  enforceProbeGate: boolean;
  /** Optional system persona / domain role prepended to AI generation & refine prompts. */
  aiRole?: string;
}

export interface OllamaModelDetail {
  name: string;
  size?: number;
  /** True once the capability probe has been run for this model. */
  probed: boolean;
  /** True when the last capability probe produced schema-valid structured JSON. */
  structuredOutputOk?: boolean;
  probeError?: string;
  probedAt?: string;
}

export interface OllamaStatus {
  available: boolean;
  url: string;
  models: OllamaModelDetail[];
}

export interface OllamaCapability {
  available: boolean;
  url: string;
  activeModel: string | null;
  probed: boolean;
  structuredOutputOk?: boolean;
  error?: string;
}
