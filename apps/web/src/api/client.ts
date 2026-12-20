/**
 * Typed API client mirroring PRD §8 (Local API contract).
 *
 * Contract rules (PRD §8):
 *   - All endpoints are prefixed `/api/v1`; JSON request/response except file
 *     uploads and exports.
 *   - Standard errors: `{ error: { code, message, details } }`; 400 invalid
 *     input, 404 missing, 409 stale revision, 413 too large, 429 queue full,
 *     503 Ollama unavailable.
 *   - Request payloads: generate `{prompt, diagramType, model, attachmentIds,
 *     options}`; refine `{instruction, baseRevisionId, selectedIds, model}`.
 *   - Job states: queued, running, validating, ready, failed, cancelling,
 *     cancelled (PRD §8 prose). The shared GenerationJob type types the status
 *     as the base set; the client accepts both without coercion.
 *
 * NOTE: apps/api currently mounts routes under `/api/...` (no `/v1` segment).
 * Vite dev proxies `/api` -> http://127.0.0.1:4001, so this client works in
 * dev as-is; when the backend adopts the PRD `/api/v1` prefix the paths below
 * are already contract-correct.
 *
 * Base path: API_BASE (default '/api/v1'); overridable for tests/proxies.
 */

import type {
  AppSettings,
  AttachmentSummary,
  BackupEnvelope,
  ClearReport,
  DiagramDocument,
  DiagramSummary,
  GenerationJob,
  GenerationJobDetail,
  OllamaModelDetail,
  ProjectContextPayload,
  ProjectDetail,
  ProjectSummary,
  RestoreReport,
  RevisionSummary,
  SqlDialect,
  TechStackSummary,
} from '@smart-diagram/shared';

export type {
  ProjectSummary as Project,
  ProjectContextPayload,
  DiagramSummary,
  RevisionSummary,
  GenerationJob,
  GenerationJobDetail,
  AttachmentSummary,
  OllamaModelDetail,
  OllamaStatus,
  AppSettings,
  SqlDialect,
  TechStackRow,
  TechStackSummary,
} from '@smart-diagram/shared';
// Backup types are imported as values above (so this module can use them) and
// re-exported here for consumers.
export type { BackupEnvelope, RestoreReport, ClearReport };

export const API_BASE = '/api/v1';

// --- Request payload shapes (PRD §8) ---

/** POST /projects body. */
export interface CreateProjectRequest {
  name: string;
  description?: string;
  contextNotes?: string;
}

/** PATCH /projects/:id body (PRD §7.1 projects table fields). */
export interface UpdateProjectRequest {
  name?: string;
  description?: string;
  contextNotes?: string;
  archived?: boolean;
}

/** POST /projects/:id/diagrams body (PRD §8). */
export interface CreateDiagramRequest {
  name?: string;
  type?: string;
}

/** PATCH /diagrams/:id body (metadata only — documents save via revisions). */
export interface UpdateDiagramRequest {
  name?: string;
  type?: string;
  status?: string;
}

/** POST /diagrams/:id/revisions body (PRD §8: save with baseRevisionId). */
export interface SaveRevisionRequest {
  document?: DiagramDocument;
  /** Optimistic concurrency: the revision the client loaded. 409 when stale. */
  baseRevisionId?: string | null;
  changeSummary?: string;
  source?: string;
}

/** POST /diagrams/:id/generate body (PRD §8). */
export interface GenerateRequest {
  prompt: string;
  diagramType?: string;
  model?: string;
  attachmentIds?: string[];
  includeProjectContext?: boolean;
  options?: Record<string, unknown>;
}

/** POST /diagrams/:id/refine body (PRD §8). */
export interface RefineRequest {
  instruction: string;
  baseRevisionId?: string;
  selectedIds?: string[];
  model?: string;
  attachmentIds?: string[];
  includeProjectContext?: boolean;
  /** UX-11: include the current document so the model understands the context. */
  currentDocument?: DiagramDocument;
}

/** POST /diagrams/:id/apply body (PRD §8: apply validated proposal atomically). */
export interface ApplyRequest {
  document?: DiagramDocument;
  baseRevisionId?: string | null;
}

/** POST /diagrams/:id/restore body (restore a historical revision). */
export interface RestoreRequest {
  revisionId?: string;
  revision?: number;
  baseRevisionId?: string;
}

/** POST /diagrams/:id/export body (PRD §8: revision, format, theme, bounds,
 *  scale for raster formats). */
export interface ExportRequest {
  revisionId?: string;
  format: 'svg' | 'png' | 'pdf' | 'json' | 'excalidraw' | 'sql';
  theme?: string;
  bounds?: { x?: number; y?: number; width?: number; height?: number };
  /** PNG raster scale; the server accepts 1, 2 or 3 (defaults to 2). */
  scale?: 1 | 2 | 3;
  /** Optional scope: export only this group subtree. */
  groupId?: string;
  /** Include the semantic legend bar in SVG/PNG/PDF exports (default true). */
  includeLegend?: boolean;
  /** Render `layered` diagrams in 3D isometric stacked-slab view (default false). */
  view3d?: boolean;
  /** SQL dialect when exporting an ERD diagram as a .sql DDL script. */
  sqlDialect?: SqlDialect;
}

/** JSON export response (format: 'json'). */
export interface ExportJsonResponse {
  diagramId: string;
  revisionId: string | null;
  format: 'json';
  document: DiagramDocument;
}

// --- Errors ---

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** True for 409 responses — stale revision / optimistic-concurrency conflict. */
  get isStale(): boolean {
    return this.status === 409;
  }

  /** True for 404 responses — missing resource. */
  get isNotFound(): boolean {
    return this.status === 404;
  }

  /** True for 429 responses — generation queue full. */
  get isQueueFull(): boolean {
    return this.status === 429;
  }

  /** True for 503 responses — Ollama unavailable. */
  get isServiceUnavailable(): boolean {
    return this.status === 503;
  }

  /** Structured error body per PRD §8: `{ error: { code, message, details } }`. */
  get errorBody():
    | { code: string; message: string; details?: unknown }
    | undefined {
    const body = this.body as { error?: { code?: string; message?: string; details?: unknown } } | undefined;
    if (!body?.error || typeof body.error.code !== 'string') return undefined;
    return body.error as { code: string; message: string; details?: unknown };
  }
}

// --- Transport ---

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  // Browser fetch sends string bodies as text/plain;charset=UTF-8, which
  // Express's express.json() does NOT parse — the body would arrive empty and
  // every JSON mutation would silently lose its payload. Tag JSON bodies
  // explicitly; FormData uploads keep their own multipart Content-Type.
  const headers = new Headers(init?.headers);
  if (typeof init?.body === 'string' && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  } catch (err) {
    // Network failure (backend down, offline). Not an ApiError — caller decides.
    throw err;
  }
  if (!res.ok) {
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, `${init?.method ?? 'GET'} ${path} failed: ${res.status}`, body);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

// --- Health ---

/** GET /health — app, storage and Ollama connectivity status (PRD §8). */
export const getHealth = (): Promise<unknown> => request('/health');

// --- Projects (PRD §8) ---

/** GET /projects — list projects. The server responds with an envelope
 *  (`{projects: [...]}`); tolerate both shapes so the client never crashes on
 *  a contract variant. */
export const listProjects = (archived = false): Promise<ProjectSummary[]> =>
  request<{ projects?: ProjectSummary[] } | ProjectSummary[]>(archived ? '/projects?archived=true' : '/projects').then((body) =>
    Array.isArray(body) ? body : (body?.projects ?? []),
  );

/** POST /projects — create project. */
export const createProject = (body: CreateProjectRequest): Promise<ProjectSummary> =>
  request('/projects', { method: 'POST', body: JSON.stringify(body) });

/** GET /projects/:id — read project (detail shape carries diagrams). */
export const getProject = (id: string): Promise<ProjectDetail> => request(`/projects/${id}`);

/** GET /projects/:id/context — shared project brief + sibling diagram summaries. */
export const getProjectContext = (projectId: string, excludeDiagramId?: string): Promise<ProjectContextPayload> => {
  const qs = excludeDiagramId ? `?excludeDiagramId=${encodeURIComponent(excludeDiagramId)}` : '';
  return request(`/projects/${encodeURIComponent(projectId)}/context${qs}`);
};

/** PATCH /projects/:id — update project. */
export const updateProject = (id: string, body: UpdateProjectRequest): Promise<ProjectSummary> =>
  request(`/projects/${id}`, { method: 'PATCH', body: JSON.stringify(body) });

/** DELETE /projects/:id — delete project. */
export const deleteProject = (id: string): Promise<void> =>
  request(`/projects/${id}`, { method: 'DELETE' });

/** POST /projects/:id/attachments — multipart upload + extraction (PRD §8).
 *  FormData sets its own Content-Type with boundary; never send a JSON header. */
export const uploadAttachment = (projectId: string, file: File): Promise<AttachmentSummary> => {
  const form = new FormData();
  form.append('file', file);
  return fetch(`${API_BASE}/projects/${encodeURIComponent(projectId)}/attachments`, {
    method: 'POST',
    body: form,
  }).then(async (res) => {
    if (!res.ok) {
      let body: unknown;
      try {
        body = await res.json();
      } catch {
        /* non-JSON error body */
      }
      throw new ApiError(res.status, `POST /projects/${projectId}/attachments failed: ${res.status}`, body);
    }
    return (await res.json()) as AttachmentSummary;
  });
};

// --- Diagrams (PRD §8) ---

/** GET /projects/:id/diagrams — list diagrams in a project (all when omitted).
 *  The server responds with an envelope (`{diagrams: [...]}`); tolerate both
 *  shapes so the client never crashes on a contract variant. */
export const listDiagrams = (projectId?: string): Promise<DiagramSummary[]> =>
  request<{ diagrams?: DiagramSummary[] } | DiagramSummary[]>(
    projectId
      ? `/projects/${encodeURIComponent(projectId)}/diagrams`
      : '/diagrams',
  ).then((body) => (Array.isArray(body) ? body : (body?.diagrams ?? [])));

/** POST /projects/:id/diagrams — create diagram. */
export const createDiagram = (projectId: string, body: CreateDiagramRequest = {}): Promise<DiagramSummary> =>
  request(`/projects/${encodeURIComponent(projectId)}/diagrams`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

/** GET /diagrams/:id — read diagram metadata. */
export const getDiagram = (diagramId: string): Promise<DiagramSummary> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}`);

/** PATCH /diagrams/:id — update diagram metadata (not documents). */
export const updateDiagram = (diagramId: string, body: UpdateDiagramRequest): Promise<DiagramSummary> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });

/** DELETE /diagrams/:id — delete diagram. */
export const deleteDiagram = (diagramId: string): Promise<void> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}`, { method: 'DELETE' });

/** POST /diagrams/:id/revisions — save validated document with baseRevisionId.
 *  409 (ApiError.isStale / code 'stale_revision') when the base revision is
 *  out of date; never replace a saved diagram with invalid output (400).
 *  The route responds { revision, diagram }. */
export interface SaveRevisionResponse {
  revision: RevisionSummary & { document?: unknown };
  diagram: DiagramSummary;
}

export const saveDiagram = (
  diagramId: string,
  body: SaveRevisionRequest,
): Promise<SaveRevisionResponse> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}/revisions`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

/** GET /diagrams/:id/revisions — list revision history. The server responds
 *  with an envelope (`{revisions: [...]}`); tolerate both shapes. */
export const listRevisions = (diagramId: string): Promise<RevisionSummary[]> =>
  request<{ revisions?: RevisionSummary[] } | RevisionSummary[]>(
    `/diagrams/${encodeURIComponent(diagramId)}/revisions`,
  ).then((body) => (Array.isArray(body) ? body : (body?.revisions ?? [])));

/** GET /diagrams/:id/revisions/:rev — retrieve exact revision (document included). */
export const getRevision = (diagramId: string, rev: string): Promise<RevisionSummary> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}/revisions/${encodeURIComponent(rev)}`);

/** POST /diagrams/:id/restore — restore a historical revision as a new revision. */
export const restoreRevision = (diagramId: string, body: RestoreRequest): Promise<RevisionSummary> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}/restore`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

// --- Generation jobs (PRD §8) ---

/** POST /diagrams/:id/generate — start generation; 202 + jobId. */
export const startGeneration = (diagramId: string, body: GenerateRequest): Promise<GenerationJob> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}/generate`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

/** POST /diagrams/:id/refine — start proposed AI edit with baseRevisionId + selection. */
export const startRefine = (diagramId: string, body: RefineRequest): Promise<GenerationJob> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}/refine`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

/** POST /diagrams/:id/apply — apply validated proposal atomically (409 stale). */
export const applyProposal = (diagramId: string, body: ApplyRequest): Promise<{ revisionId?: string }> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}/apply`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

/** GET /jobs/:id — job status, result or diagnostics. */
export const getJob = (jobId: string): Promise<GenerationJobDetail> =>
  request(`/jobs/${encodeURIComponent(jobId)}`);

/** POST /jobs/:id/cancel — request cancellation (idempotent 204). */
export const cancelJob = (jobId: string): Promise<void> =>
  request(`/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });

/** SSE stage updates for GET /jobs/:id/events (PRD §8).
 *  Returns a close() handle; the EventSource reconnects on transient drops.
 *  `onJob` receives each parsed `job` event payload (GenerationJobDetail).
 *  `onTextChunk` receives raw text chunks during generation for live preview (UX-16). */
export function streamJobEvents(
  jobId: string,
  handlers: {
    onJob?: (job: GenerationJobDetail) => void;
    onError?: (err: Event) => void;
    onTextChunk?: (text: string) => void;
    onStreamReset?: () => void;
  },
): () => void {
  const es = new EventSource(`${API_BASE}/jobs/${encodeURIComponent(jobId)}/events`);
  es.addEventListener('job', (e: MessageEvent<string>) => {
    try {
      handlers.onJob?.(JSON.parse(e.data) as GenerationJobDetail);
    } catch {
      /* ignore malformed frame */
    }
  });
  // UX-16: Stream text chunks for live preview (server sends JSON-encoded strings via SSE).
  es.addEventListener('text_chunk', (e: MessageEvent<string>) => {
    try {
      const parsed: unknown = JSON.parse(e.data);
      handlers.onTextChunk?.(typeof parsed === 'string' ? parsed : String(parsed));
    } catch {
      handlers.onTextChunk?.(e.data);
    }
  });
  es.addEventListener('stream_reset', () => {
    handlers.onStreamReset?.();
  });
  es.onerror = (err) => handlers.onError?.(err);
  return () => es.close();
}

// --- Attachments (PRD §8) ---

/** DELETE /attachments/:id — remove attachment subject to reference policy. */
export const deleteAttachment = (attachmentId: string): Promise<void> =>
  request(`/attachments/${encodeURIComponent(attachmentId)}`, { method: 'DELETE' });

/** GET /projects/:id/attachments — list attachments uploaded to a project. */
export const listAttachments = (projectId: string): Promise<AttachmentSummary[]> =>
  request<{ attachments?: AttachmentSummary[] } | AttachmentSummary[]>(
    `/projects/${encodeURIComponent(projectId)}/attachments`,
  ).then((body) => (Array.isArray(body) ? body : (body?.attachments ?? [])));

// --- Ollama & settings (PRD §8) ---

/** GET /models — installed model list with capability/probe status. The server
 *  responds with an envelope (`{available, url, models}`); tolerate both
 *  shapes so the client never crashes on a contract variant. */
export const getModels = (): Promise<OllamaModelDetail[]> =>
  request<{ models?: OllamaModelDetail[] } | OllamaModelDetail[]>('/models').then((body) =>
    Array.isArray(body) ? body : (body?.models ?? []),
  );

/** GET /settings — read allowed settings. */
export const previewAttachment = (project:string,id:string): Promise<{text:string}> =>
  request('/projects/'+encodeURIComponent(project)+'/attachments/'+encodeURIComponent(id)+'/preview');

export const checkCapabilities = ():Promise<{structuredOutputOk?:boolean,message?:string}> => request('/ollama/capabilities');
export const testConnection = (ollamaUrl: string): Promise<{count:number}> =>
  request('/ollama/test', { method:'POST', body:JSON.stringify({ollamaUrl}) });

export const getSettings = (): Promise<AppSettings> => request('/settings');

/** PATCH /settings — update allowed settings. */
export const patchSettings = (body: Partial<AppSettings>): Promise<AppSettings> =>
  request('/settings', { method: 'PATCH', body: JSON.stringify(body) });

// --- Export (PRD §8) ---

/** POST /diagrams/:id/export — export specified revision, format, theme, bounds.
 *  JSON format returns the canonical document; SVG/PNG/PDF are served by the
 *  deterministic renderer (Phase 2) and return binary bodies. */
export async function exportDiagram(
  diagramId: string,
  body: ExportRequest,
): Promise<Response> {
  const res = await fetch(`${API_BASE}/diagrams/${encodeURIComponent(diagramId)}/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, `POST /diagrams/${diagramId}/export failed: ${res.status}`, payload);
  }
  return res;
}

/** Convenience: JSON export parsed into the canonical document. */
export async function exportDiagramJson(
  diagramId: string,
  body: Omit<ExportRequest, 'format'> & { format?: 'json' },
): Promise<ExportJsonResponse> {
  const res = await exportDiagram(diagramId, { ...body, format: 'json' });
  return (await res.json()) as ExportJsonResponse;
}

/** Triggers a browser download of a binary or scene export (svg/png/pdf/excalidraw/sql)
 *  served by the server endpoint (PRD §8 POST /diagrams/:id/export). */
export async function downloadExport(
  diagramId: string,
  body: Omit<ExportRequest, 'format'> & { format: 'svg' | 'png' | 'pdf' | 'excalidraw' | 'sql' },
  filename?: string,
): Promise<void> {
  const res = await exportDiagram(diagramId, body);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? `diagram-${diagramId}.${body.format}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Triggers a browser download of the canonical JSON document export (FR-08). */
export async function downloadJsonExport(
  diagramId: string,
  body: Omit<ExportRequest, 'format'>,
  filename?: string,
): Promise<void> {
  const res = await exportDiagramJson(diagramId, body);
  const blob = new Blob([JSON.stringify(res.document, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? `diagram-${diagramId}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Tech Stack Summary (.xlsx) ---

export interface TechStackRequest {
  mode?: 'deterministic' | 'ai';
  revisionId?: string;
  document?: DiagramDocument;
  model?: string;
}

export const generateTechStack = (
  diagramId: string,
  body: TechStackRequest,
): Promise<TechStackSummary & { fallbackReason?: string }> =>
  request(`/diagrams/${encodeURIComponent(diagramId)}/tech-stack`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

export async function downloadTechStackExcel(
  diagramId: string,
  body: TechStackRequest & { summary?: TechStackSummary },
  filename?: string,
): Promise<void> {
  const res = await fetch(`${API_BASE}/diagrams/${encodeURIComponent(diagramId)}/tech-stack/export`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, `POST /diagrams/${diagramId}/tech-stack/export failed: ${res.status}`, payload);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename ?? `diagram-${diagramId}-tech-stack.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Backup / restore / clear (PRD §8: "export/import backup and clear/delete controls") ---

/** GET /backup — download the backup envelope as a JSON file. */
export async function downloadBackup(): Promise<void> {
  const res = await fetch(`${API_BASE}/backup`);
  if (!res.ok) {
    throw new ApiError(res.status, `GET /backup failed: ${res.status}`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `smart-diagram-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** POST /backup/restore — import a backup envelope. Idempotent: rows that
 *  already exist are skipped, and the server validates every revision document
 *  before writing anything. */
export const restoreBackup = (envelope: unknown): Promise<RestoreReport> =>
  request('/backup/restore', { method: 'POST', body: JSON.stringify(envelope) });

/** DELETE /backup/data — clear all user data. The server refuses without the
 *  exact confirmation phrase. */
export const clearAllData = (): Promise<ClearReport> =>
  request('/backup/data', {
    method: 'DELETE',
    body: JSON.stringify({ confirm: 'DELETE ALL DATA' }),
  });

// --- Templates + icon library (FR-15) ---

import type { IconDefinition, TemplateDefinition, TemplateSummary } from '@smart-diagram/shared';

export type { IconDefinition, TemplateDefinition, TemplateSummary };

/** GET /templates?q=&category= — searchable template catalog summaries. */
export const listTemplates = (query?: string, category?: string): Promise<TemplateSummary[]> => {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (category) params.set('category', category);
  const qs = params.toString();
  return request<{ templates?: TemplateSummary[] }>(`/templates${qs ? `?${qs}` : ''}`).then(
    (body) => body?.templates ?? [],
  );
};

/** GET /templates/:id — one template with its document skeleton. */
export const getTemplate = (id: string): Promise<TemplateDefinition> =>
  request<{ template: TemplateDefinition }>(`/templates/${encodeURIComponent(id)}`).then(
    (body) => body.template,
  );

/** GET /icons?q=&category= — searched icon library. */
export const listIcons = (query?: string, category?: string): Promise<IconDefinition[]> => {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (category) params.set('category', category);
  const qs = params.toString();
  return request<{ icons?: IconDefinition[] }>(`/icons${qs ? `?${qs}` : ''}`).then(
    (body) => body?.icons ?? [],
  );
};

// --- DEPRECATED / removed paths (no longer in PRD §8) ---
//
// The following old client paths have no PRD §8 counterpart and were removed:
//   - PUT  /projects/:id/diagrams/:id          -> POST /diagrams/:id/revisions (saveDiagram)
//   - GET  /projects/:id/diagrams/:id          -> GET  /diagrams/:id          (getDiagram)
//   - DELETE /projects/:id/diagrams/:id        -> DELETE /diagrams/:id        (deleteDiagram)
//   - GET  /projects/:id/diagrams/:id/revisions -> GET /diagrams/:id/revisions (listRevisions)
//   - POST /projects/:id/diagrams/:id/revisions/:rev/restore -> POST /diagrams/:id/restore (restoreRevision)
//   - POST /api/generate /api/generate/:id     -> POST /diagrams/:id/generate, GET /jobs/:id
//   - DELETE /api/generate/:id                  -> POST /jobs/:id/cancel
//   - GET  /api/ollama/models                   -> GET  /models
//   - POST /api/import                          -> POST /projects/:id/attachments (uploadAttachment)
//   - GET  /api/projects/:id/diagrams/:id/export.svg -> POST /diagrams/:id/export (exportDiagram)
//   - POST /api/validate                        -> validation is enforced at the save boundary
//     (POST /diagrams/:id/revisions rejects invalid documents with 400).

// Re-export shared validation types for consumers that need them.
export type { ValidationResult } from '@smart-diagram/shared';
