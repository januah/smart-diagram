/**
 * Generation routes (PRD §8).
 *
 * PRD path shapes:
 *   POST /api/diagrams/:id/generate   -> 202 + job
 *   POST /api/diagrams/:id/refine     -> 202 + job (baseRevisionId + selection)
 *   POST /api/diagrams/:id/apply      -> validate proposal, apply atomically
 *   GET  /api/jobs/:id                -> authoritative status/result/diagnostics
 *   GET  /api/jobs/:id/events         -> SSE stage updates
 *   POST /api/jobs/:id/cancel         -> cancel (aborts in-flight Ollama request)
 *
 * Job state lives in ../ollama/jobs.ts (NOT stubs.ts).
 */

import { Router, type Request, type Response, type RequestHandler } from "express";
import {
  DIAGRAM_TYPES,
  detectDiagramType,
  hasMeaningfulProjectContext,
  type DiagramDocument,
  type PromptAttachment,
} from "@smart-diagram/shared";
import { validateDocument } from "../validation.js";
import { cancelJob, enqueueJob, getJob, getJobStreamedText, onJobEvent, onStreamReset, onTextChunk } from "../ollama/jobs.js";
import { DiagramNotFoundError, StaleRevisionError } from "../db/index.js";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";

import { getDiagram } from "../db/diagramsRepo.js";
import { loadProjectContext } from "../db/projectContext.js";
import { getRevisionById } from "../db/revisionsRepo.js";
import { readFile } from "node:fs/promises";
import { getAttachment, getAttachmentStorageKey } from "../storage/attachmentsStore.js";
import { attachmentPath } from "../storage/attachmentFiles.js";

async function textContext(projectId: string, id: string): Promise<PromptAttachment | undefined> {
  const file = await getAttachment(id);
  if (
    !file ||
    file.projectId !== projectId ||
    file.byteSize > 16384 ||
    !/\.(txt|md|csv|json|yaml|yml|sql|ts|tsx|js|jsx|py|java|go|rs|cs|cpp|css|html)$/i.test(file.filename)
  ) {
    return;
  }
  const key = await getAttachmentStorageKey(id);
  if (!key) return;
  try {
    const text = new TextDecoder("utf8", { fatal: true }).decode(await readFile(attachmentPath(key)));
    if (!text.includes("\0")) return { filename: file.filename, size: file.byteSize, text };
  } catch {
    return;
  }
}

export const generationRouter = Router();

/**
 * Routers here register each handler under both the PRD prefix (/api/v1) and
 * the legacy unprefixed path (/api). Express strips the mount prefix before a
 * router sees the URL, so full paths are required. See paths.ts.
 */
function both(method: "get" | "post" | "patch" | "delete", suffix: string, handler: RequestHandler): void {
  generationRouter[method](`${API_PREFIX}${suffix}`, handler);
  generationRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

/**
 * Mount-agnostic path normalization: this router serves BOTH the PRD shapes
 * (`:id/generate|refine|apply`, `jobs/:id*`) and legacy `/jobs*` paths.
 * Routes now carry full paths (see paths.ts), so this only strips a residual
 * `/api/jobs` shape left by older callers.
 */
generationRouter.use((req: Request, _res: Response, next) => {
  if (req.url.startsWith("/api/jobs")) {
    req.url = req.url.replace(/^\/api\/jobs/, "/jobs");
  }
  next();
});

function err(res: Response, status: number, code: string, message: string, details?: unknown): void {
  res.status(status).json({ error: { code, message, details } });
}

function isDiagramType(v: unknown): v is DiagramDocument["diagram"]["type"] {
  return typeof v === "string" && (DIAGRAM_TYPES as readonly string[]).includes(v);
}

/** Normalize a request's attachmentIds field to a bounded list of unique ids.
 *  Untrusted input: non-string entries are dropped, duplicates collapsed. */
function normalizeAttachmentIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const ids: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const id = entry.trim();
    if (id !== "" && !ids.includes(id)) ids.push(id);
    if (ids.length >= 64) break; // bound untrusted input
  }
  return ids;
}

/**
 * Reject a job whose target diagram does not exist. Without this the job is
 * accepted (202) and then fails deep inside the worker with a diagnostics error
 * that blames the model rather than the missing resource, and PRD §8 specifies
 * 404 for a missing diagram.
 */
async function requireDiagram(diagramId: string, res: Response): Promise<boolean> {
  const { getDiagram } = await import("../db/diagramsRepo.js");
  const diagram = await getDiagram(diagramId);
  if (diagram) return true;
  err(res, 404, "not_found", `diagram ${diagramId} not found`);
  return false;
}

both("get", "/projects/:projectId/attachments/:id/preview", async (req,res) => {
  const preview = await textContext(req.params.projectId!, req.params.id!);
  if (!preview) return err(res, 422, "unsupported", "Choose a UTF-8 text file up to 16 KiB.");
  res.json(preview);
});

async function resolveAttachments(
  projectId: string,
  attachmentIds: string[],
): Promise<{ files: PromptAttachment[]; ok: true } | { ok: false }> {
  if (attachmentIds.length === 0) return { ok: true, files: [] };
  const loaded = await Promise.all(attachmentIds.map((id) => textContext(projectId, id)));
  if (loaded.some((f) => !f)) return { ok: false };
  const files = loaded as PromptAttachment[];
  if (JSON.stringify(files).length > 32768) return { ok: false };
  return { ok: true, files };
}

// --- POST /api/diagrams/:id/generate -------------------------------------
async function handleGenerate(req: Request, res: Response): Promise<void> {
  const diagramId = req.params.id!;
  const body = (req.body ?? {}) as {
    prompt?: unknown;
    diagramType?: unknown;
    model?: unknown;
    attachmentIds?: unknown;
    includeProjectContext?: unknown;
  };
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt === "") {
    err(res, 400, "invalid_request", "prompt is required");
    return;
  }
  if (!(await requireDiagram(diagramId, res))) return;
  const diagramType = isDiagramType(body.diagramType) ? body.diagramType : detectDiagramType(prompt);
  const model = typeof body.model === "string" && body.model.trim() !== "" ? body.model.trim() : undefined;
  const attachmentIds = normalizeAttachmentIds(body.attachmentIds);
  const includeProjectContext = body.includeProjectContext !== false;

  const diagram = await getDiagram(diagramId);
  const ctx = await resolveAttachments(diagram!.projectId, attachmentIds);
  if (!ctx.ok) {
    return err(res, 422, "invalid_context", "Check file selection and reduce the combined text size.");
  }
  const projectContext = includeProjectContext
    ? await loadProjectContext(diagram!.projectId, diagramId)
    : undefined;
  const job = enqueueJob({
    diagramId,
    kind: "generate",
    prompt,
    diagramType,
    model,
    ...(attachmentIds.length > 0 ? { attachmentIds, attachments: ctx.files } : {}),
    ...(hasMeaningfulProjectContext(projectContext) ? { projectContext } : {}),
  });
  res.status(202).json(job);
}

// --- POST /api/diagrams/:id/refine ---------------------------------------
async function handleRefine(req: Request, res: Response): Promise<void> {
  const diagramId = req.params.id!;
  const body = (req.body ?? {}) as {
    instruction?: unknown;
    baseRevisionId?: unknown;
    selectedIds?: unknown;
    model?: unknown;
    prompt?: unknown;
    attachmentIds?: unknown;
    includeProjectContext?: unknown;
  };
  const instruction = typeof body.instruction === "string" ? body.instruction.trim() : "";
  if (instruction === "") {
    err(res, 400, "invalid_request", "instruction is required");
    return;
  }
  if (!(await requireDiagram(diagramId, res))) return;
  const baseRevisionId =
    typeof body.baseRevisionId === "string" && body.baseRevisionId.trim() !== "" ? body.baseRevisionId.trim() : undefined;
  const selectedIds = Array.isArray(body.selectedIds)
    ? body.selectedIds.filter((x): x is string => typeof x === "string")
    : undefined;
  const model = typeof body.model === "string" && body.model.trim() !== "" ? body.model.trim() : undefined;
  const attachmentIds = normalizeAttachmentIds(body.attachmentIds);
  const includeProjectContext = body.includeProjectContext !== false;

  const target = await getDiagram(diagramId);
  if (baseRevisionId && baseRevisionId !== target?.latestRevisionId) {
    return err(res, 409, "stale_revision", "Reload before refining this diagram.");
  }
  const ctx = await resolveAttachments(target!.projectId, attachmentIds);
  if (!ctx.ok) {
    return err(res, 422, "invalid_context", "Check file selection and reduce the combined text size.");
  }
  const projectContext = includeProjectContext
    ? await loadProjectContext(target!.projectId, diagramId)
    : undefined;
  const base = target?.latestRevisionId ? await getRevisionById(target.latestRevisionId) : undefined;
  const job = enqueueJob({
    diagramId,
    kind: "refine",
    contextDocument: base?.document,
    prompt: instruction,
    instruction,
    baseRevisionId: target?.latestRevisionId,
    selectedIds,
    model,
    ...(attachmentIds.length > 0 ? { attachmentIds, attachments: ctx.files } : {}),
    ...(hasMeaningfulProjectContext(projectContext) ? { projectContext } : {}),
  });
  res.status(202).json(job);
}

// --- POST /api/diagrams/:id/apply -----------------------------------------
// Validate a proposed document and apply it atomically as a new revision via
// the existing revisions repo (optimistic baseRevisionId check -> 409 stale).
async function handleApply(req: Request, res: Response): Promise<void> {
  const diagramId = req.params.id!;
  const body = (req.body ?? {}) as { document?: unknown; baseRevisionId?: unknown };
  const document = body.document;
  if (document === undefined || document === null || typeof document !== "object") {
    err(res, 400, "invalid_request", "document is required");
    return;
  }

  const validation = validateDocument(document);
  if (!validation.valid) {
    err(res, 400, "validation_failed", "proposed document failed validation", validation.errors);
    return;
  }

  const baseRevisionId =
    typeof body.baseRevisionId === "string" && body.baseRevisionId.trim() !== "" ? body.baseRevisionId.trim() : undefined;

  try {
    const { createRevision } = await import("../db/revisionsRepo.js");
    const target = await getDiagram(diagramId);
    if (!target) return err(res,404,"not_found","Diagram not found");
    const candidate = document as DiagramDocument;
    candidate.diagram = {...candidate.diagram, id:diagramId, name:target.name};
    candidate.project = {...candidate.project, id:target.projectId};
    const revision = await createRevision(diagramId, candidate, {
      baseRevisionId: body.baseRevisionId === null ? null : baseRevisionId,
      changeSummary: "applied AI proposal",
      source: "ai_proposal",
    });
    res.status(201).json({ revisionId: revision.id, diagramId, status: "applied" });
  } catch (e) {
    if (e instanceof StaleRevisionError) {
      err(res, 409, "stale_revision", "baseRevisionId does not match the current revision");
      return;
    }
    if (e instanceof DiagramNotFoundError) {
      err(res, 404, "not_found", `diagram ${diagramId} not found`);
      return;
    }
    throw e;
  }
}

// --- GET /api/jobs/:id ----------------------------------------------------
function handleGetJob(req: Request, res: Response): void {
  const job = getJob(req.params.id!);
  if (!job) {
    err(res, 404, "not_found", `job ${req.params.id} not found`);
    return;
  }
  res.json(job);
}

// --- GET /api/jobs/:id/events (SSE) ----------------------------------------
function handleJobEvents(req: Request, res: Response): void {
  const jobId = req.params.id!;
  if (!getJob(jobId)) {
    err(res, 404, "not_found", `job ${jobId} not found`);
    return;
  }

  req.socket?.setNoDelay(true);
  res.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
    "x-accel-buffering": "no",
  });
  res.flushHeaders?.();

  const send = (event: string, data: unknown): void => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  // Initial snapshot so reconnecting clients can reconcile via polling too.
  send("job", getJob(jobId));
  const existingText = getJobStreamedText(jobId);
  if (existingText) {
    send("text_chunk", existingText);
  }

  const unsubscribe = onJobEvent(jobId, (job) => {
    send("job", job);
    const terminal = job.status === "completed" || job.status === "failed" || job.status === "cancelled";
    if (terminal) {
      send("end", { jobId, status: job.status });
      cleanup();
      res.end();
    }
  });

  // UX-16: Stream text chunks for live preview
  const textUnsubscribe = onTextChunk(jobId, (text) => {
    send("text_chunk", text);
  });
  const resetUnsubscribe = onStreamReset(jobId, () => {
    send("stream_reset", {});
  });

  // Heartbeat keeps proxies/browsers from dropping idle streams.
  const heartbeat = setInterval(() => {
    res.write(": heartbeat\n\n");
  }, 15_000);

  let cleaned = false;
  function cleanup(): void {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    unsubscribe();
    textUnsubscribe();
    resetUnsubscribe();
  }

  req.on("close", cleanup);
}

// --- POST /api/jobs/:id/cancel --------------------------------------------
function handleCancel(req: Request, res: Response): void {
  const result = cancelJob(req.params.id!);
  if (result === "not_found") {
    err(res, 404, "not_found", `job ${req.params.id} not found`);
    return;
  }
  // already_terminal: idempotent 204 (job finished before cancel arrived).
  res.status(204).end();
}

// --- PRD shapes (full paths; see paths.ts) ---------------------------------
both("post", "/diagrams/:id/generate", (req, res, next) => {
  handleGenerate(req, res).catch(next);
});
both("post", "/diagrams/:id/refine", (req, res, next) => {
  handleRefine(req, res).catch(next);
});
both("post", "/diagrams/:id/apply", (req, res, next) => {
  handleApply(req, res).catch(next);
});
both("get", "/jobs/:id", handleGetJob);
both("get", "/jobs/:id/events", handleJobEvents);
both("post", "/jobs/:id/cancel", handleCancel);

// --- Legacy aliases ---------------------------------------------------------
// Old /api/generation/* paths kept as trivial aliases (mounted by server.ts if
// present; harmless no-ops otherwise).
export const generationAliasRouter = Router();
generationAliasRouter.post("/jobs", (req, res) => {
  const body = (req.body ?? {}) as { diagramId?: unknown };
  const diagramId = typeof body.diagramId === "string" ? body.diagramId : "unknown";
  const prompt = typeof (body as { prompt?: unknown }).prompt === "string" ? (body as { prompt: string }).prompt : "";
  if (prompt.trim() === "") {
    err(res, 400, "invalid_request", "prompt is required");
    return;
  }
  const job = enqueueJob({
    diagramId,
    kind: "generate",
    prompt,
    diagramType: isDiagramType((body as { diagramType?: unknown }).diagramType)
      ? ((body as { diagramType: string }).diagramType as DiagramDocument["diagram"]["type"])
      : "architecture",
  });
  res.status(202).json(job);
});
generationAliasRouter.get("/jobs/:id", handleGetJob);
generationAliasRouter.post("/jobs/:id/cancel", handleCancel);
