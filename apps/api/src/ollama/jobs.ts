/**
 * In-process generation job queue + worker (PRD §6, §8).
 *
 * Lifecycle: queued -> running -> completed | failed | cancelled.
 * Bounded concurrency (settings.concurrency, default 1). Cancellation aborts
 * the in-flight Ollama HTTP request via AbortController. Job state lives here —
 * NOT in stubs.ts.
 *
 * SSE stage updates are fanned out to listeners per job; the authoritative
 * status remains GET /api/jobs/:id (clients poll on reconnect).
 */

import { randomUUID } from "node:crypto";
import { diagramDocumentSchema, type ProjectContextPayload, type PromptAttachment } from "@smart-diagram/shared";
import type {
  GenerationJobDetail,
  GenerationJobStage,
  GenerationJobStatus,
  ValidationErrorItem,
} from "@smart-diagram/shared";
import { chat, OllamaAbortError, type ChatResult } from "./client.js";
import { systemPrompt, userPrompt, repairPrompt, type GeneratePromptInput } from "./prompts.js";
import { probeModel } from "./probe.js";
import { validateDocument } from "../validation.js";
import { getSettings } from "./settings-store.js";
import { env } from "../env.js";

export type JobEventListener = (job: GenerationJobDetail) => void;

export interface EnqueueInput {
  diagramId: string;
  kind: "generate" | "refine";
  prompt: string;
  diagramType?: string;
  /** Explicit per-request model choice counts as user approval and bypasses
   *  the probe gate (PRD §6.1: fallback only with user approval). */
  model?: string;
  baseRevisionId?: string;
  instruction?: string;
  selectedIds?: string[];
  contextDocument?: unknown;
  /** Attachment ids referenced by this request (PRD §8). Persisted onto the
   *  generated document so the attachment reference policy can protect them. */
  attachmentIds?: string[];
  /** Resolved UTF-8 attachment contents passed as untrusted reference data. */
  attachments?: PromptAttachment[];
  /** Shared project-wide context (project brief + sibling diagrams). */
  projectContext?: ProjectContextPayload;
}

interface InternalJob {
  detail: GenerationJobDetail;
  controller: AbortController;
  started?: boolean;
  /** Accumulated streamed text so late-connecting SSE clients don't miss early tokens. */
  streamedText: string;
  /** Set when the job reaches a terminal state; drives LRU/TTL eviction. */
  settledAt?: string;
}

/**
 * Bounded retention for finished jobs (PRD §9: no unbounded growth). Terminal
 * jobs are kept until the LRU cap or TTL is exceeded, then evicted — including
 * their prompt payload and listener set. Active/queued jobs are never evicted.
 */
const jobs = new Map<string, InternalJob>();
/** Insertion-ordered set of terminal job ids (oldest first) for LRU eviction. */
const terminalOrder: string[] = [];
const queue: string[] = [];
const listeners = new Map<string, Set<JobEventListener>>();
const payloads = new Map<string, EnqueueInput>();

const MAX_TERMINAL_JOBS = env.maxTerminalJobs;
const TERMINAL_TTL_MS = env.terminalJobTtlMs;

let activeCount = 0;

// Text chunk & reset listeners for UX-16 (Live Preview) SSE streaming.
const textChunkListeners = new Map<string, Set<(text: string) => void>>();
const streamResetListeners = new Map<string, Set<() => void>>();

/** Subscribe to text chunk emissions for a job. Returns an unsubscribe function. */
export function onTextChunk(jobId: string, fn: (text: string) => void): () => void {
  let set = textChunkListeners.get(jobId);
  if (!set) {
    set = new Set();
    textChunkListeners.set(jobId, set);
  }
  set.add(fn);
  return () => {
    const s = textChunkListeners.get(jobId);
    if (s) {
      s.delete(fn);
      if (s.size === 0) textChunkListeners.delete(jobId);
    }
  };
}

/** Subscribe to stream reset events (emitted when entering a bounded repair retry). */
export function onStreamReset(jobId: string, fn: () => void): () => void {
  let set = streamResetListeners.get(jobId);
  if (!set) {
    set = new Set();
    streamResetListeners.set(jobId, set);
  }
  set.add(fn);
  return () => {
    const s = streamResetListeners.get(jobId);
    if (s) {
      s.delete(fn);
      if (s.size === 0) streamResetListeners.delete(jobId);
    }
  };
}

export function getJobStreamedText(jobId: string): string {
  return jobs.get(jobId)?.streamedText ?? "";
}

function emitTextChunk(jobId: string, text: string): void {
  const internal = jobs.get(jobId);
  if (internal) {
    internal.streamedText += text;
  }
  for (const fn of textChunkListeners.get(jobId) ?? []) {
    try {
      fn(text);
    } catch {
      // A dead listener must not break the job.
    }
  }
}

function emitStreamReset(jobId: string): void {
  const internal = jobs.get(jobId);
  if (internal) {
    internal.streamedText = "";
  }
  for (const fn of streamResetListeners.get(jobId) ?? []) {
    try {
      fn();
    } catch {
      // A dead listener must not break the job.
    }
  }
}

function now(): string {
  return new Date().toISOString();
}

function isTerminal(status: GenerationJobStatus): boolean {
  return status === "completed" || status === "failed" || status === "cancelled";
}

/**
 * Evict terminal jobs beyond the LRU cap or past the TTL. Called after every
 * terminal transition and from enqueueJob, so the maps cannot grow without
 * bound even under a long-running process with many generations.
 */
function evictTerminalJobs(): void {
  const cutoff = Date.now() - TERMINAL_TTL_MS;
  while (terminalOrder.length > 0) {
    const jobId = terminalOrder[0]!;
    const internal = jobs.get(jobId);
    if (!internal) {
      terminalOrder.shift();
      continue;
    }
    const settled = internal.settledAt ? Date.parse(internal.settledAt) : NaN;
    const expired = Number.isNaN(settled) ? true : settled < cutoff;
    if (terminalOrder.length > MAX_TERMINAL_JOBS || expired) {
      terminalOrder.shift();
      jobs.delete(jobId);
      payloads.delete(jobId);
      listeners.delete(jobId);
      textChunkListeners.delete(jobId);
      streamResetListeners.delete(jobId);
    } else {
      break;
    }
  }
}

/** Mark a job terminal, record the settle time, and prune retention. */
function markSettled(internal: InternalJob): void {
  if (internal.settledAt) return;
  internal.settledAt = now();
  if (!terminalOrder.includes(internal.detail.jobId)) {
    terminalOrder.push(internal.detail.jobId);
  }
  evictTerminalJobs();
}

function concurrencyLimit(): number {
  const c = getSettings().concurrency;
  return Number.isInteger(c) && c > 0 ? c : 1;
}

function emit(jobId: string): void {
  const internal = jobs.get(jobId);
  if (!internal) return;
  const snapshot: GenerationJobDetail = { ...internal.detail };
  for (const fn of listeners.get(jobId) ?? []) {
    try {
      fn(snapshot);
    } catch {
      // A dead listener must not break the queue.
    }
  }
}

function setStage(internal: InternalJob, stage: GenerationJobStage, status: GenerationJobStatus): void {
  // Terminal is final: a cancelled job must never be overwritten back to a
  // non-terminal status by an intermediate stage update (the cancel race —
  // cancel lands while the worker is mid-request, then the worker keeps
  // emitting "running" stages). Once terminal, the status is sticky.
  if (isTerminal(internal.detail.status) && !isTerminal(status)) return;
  internal.detail.stage = stage;
  internal.detail.status = status;
  internal.detail.updatedAt = now();
  if (isTerminal(status)) markSettled(internal);
  emit(internal.detail.jobId);
}

function fail(internal: InternalJob, code: string, message: string, validationErrors?: ValidationErrorItem[]): void {
  internal.detail.diagnostics = { code, message, validationErrors };
  internal.detail.error = message;
  setStage(internal, "failed", "failed");
  pump();
}

function extractJson(text: string): unknown {
  // Model output is untrusted data: parse defensively, strip common wrappers.
  const trimmed = text.trim();
  const fence = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fence?.[1]?.trim() ?? trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    // Last resort: first {...last } slice.
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("model output did not contain parseable JSON");
  }
}

const ALLOWED_GROUP_KEYS = new Set(["id", "label", "kind", "parentId", "properties"]);
const ALLOWED_NODE_KEYS = new Set(["id", "label", "subtitle", "kind", "groupId", "shape", "color", "icon", "notes", "variant"]);
const ALLOWED_EDGE_KEYS = new Set(["id", "source", "target", "label", "kind", "style", "directed", "variant"]);
const ALLOWED_SCENE_KEYS = new Set(["id", "caption", "targetIds", "highlightEdgeIds", "linkedDiagramId", "duration"]);

const VALID_GROUP_KINDS = new Set([
  "region", "vpc", "subnet", "securityGroup", "availabilityZone", "network", "cluster", "lane", "boundary", "custom",
]);
const VALID_NODE_KINDS = new Set([
  "service", "database", "queue", "external", "storage", "person", "group", "other",
]);
const VALID_EDGE_STYLES = new Set(["solid", "dashed", "dotted"]);
const VALID_CARDINALITIES = new Set(["1:1", "1:N", "N:M"]);
const VALID_SEQUENCE_KINDS = new Set(["request", "reply", "create", "delete"]);
const NODE_VARIANT_KEYS = ["fields", "elementType", "gatewayDirection", "linkedDiagramId", "linkedDiagram", "side"] as const;

function pickKeys(obj: Record<string, unknown>, allowed: Set<string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (allowed.has(k)) out[k] = v;
  }
  return out;
}

function normalizeGroupKind(raw: unknown): string {
  if (typeof raw === "string" && VALID_GROUP_KINDS.has(raw)) return raw;
  const k = typeof raw === "string" ? raw.toLowerCase().trim() : "";
  if (["layer", "tier", "pool", "swimlane"].includes(k)) return "lane";
  if (["zone", "domain", "schema", "service"].includes(k)) return "boundary";
  return "boundary";
}

function normalizeNodeKind(raw: unknown): string {
  if (typeof raw === "string" && VALID_NODE_KINDS.has(raw)) return raw;
  const k = typeof raw === "string" ? raw.toLowerCase().trim() : "";
  if (["entity", "table", "schema", "db", "datastore", "cache", "store"].includes(k)) return "database";
  if (["actor", "user", "client", "customer", "human"].includes(k)) return "person";
  if (["api", "gateway", "microservice", "worker", "compute", "function", "lambda", "server"].includes(k)) return "service";
  if (["broker", "topic", "stream", "bus", "event", "messaging"].includes(k)) return "queue";
  if (["bucket", "blob", "object", "archive"].includes(k)) return "storage";
  return "other";
}

function normalizeCardinality(raw: unknown): "1:1" | "1:N" | "N:M" | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (VALID_CARDINALITIES.has(s)) return s as "1:1" | "1:N" | "N:M";
  if (["1:M", "1..*", "1..N", "1..M", "N:1", "M:1", "0:N", "0..*", "ONE-TO-MANY", "ONE_TO_MANY", "MANY-TO-ONE", "MANY_TO_ONE"].includes(s)) {
    return "1:N";
  }
  if (["M:N", "N:M", "*:*", "0:M", "MANY-TO-MANY", "MANY_TO_MANY"].includes(s)) {
    return "N:M";
  }
  if (["1:1", "1..1", "0:1", "ONE-TO-ONE", "ONE_TO_ONE"].includes(s)) {
    return "1:1";
  }
  return undefined;
}

function normalizeUseCaseElementType(raw: unknown): "actor" | "useCase" | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (["actor", "user", "externalactor", "primaryactor", "secondaryactor", "stakeholder"].includes(s)) {
    return "actor";
  }
  if (["usecase", "uc", "case", "oval"].includes(s)) {
    return "useCase";
  }
  return undefined;
}

function normalizeUseCaseRelation(raw: unknown): "association" | "include" | "extend" | "generalization" | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase().replace(/[«»<>]/g, "").replace(/[\s_-]+/g, "");
  if (["include", "includes", "uses"].includes(s)) return "include";
  if (["extend", "extends"].includes(s)) return "extend";
  if (["generalization", "generalize", "inherits", "extendsactor", "isa"].includes(s)) return "generalization";
  if (["association", "associates", "link", "useslink", "calls"].includes(s)) return "association";
  return undefined;
}

function normalizeSequenceKind(raw: unknown): "request" | "reply" | "create" | "delete" | undefined {
  if (typeof raw !== "string") return undefined;
  const s = raw.trim().toLowerCase();
  if (VALID_SEQUENCE_KINDS.has(s)) return s as "request" | "reply" | "create" | "delete";
  if (["sync", "call", "async", "message", "invoke", "event"].includes(s)) return "request";
  if (["response", "return", "callback", "ack", "result"].includes(s)) return "reply";
  return undefined;
}

function normalizeErdFields(raw: unknown): Array<{ name: string; type?: string; key?: "primary" | "foreign" }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ name: string; type?: string; key?: "primary" | "foreign" }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const f = item as Record<string, unknown>;
    if (typeof f.name !== "string" || !f.name.trim()) continue;
    const field: { name: string; type?: string; key?: "primary" | "foreign" } = { name: f.name.trim() };
    if (typeof f.type === "string" && f.type.trim()) field.type = f.type.trim();
    const rawKey = typeof f.key === "string" ? f.key.trim().toLowerCase() : "";
    if (["primary", "pk", "primary_key", "primarykey"].includes(rawKey)) field.key = "primary";
    else if (["foreign", "fk", "foreign_key", "foreignkey"].includes(rawKey)) field.key = "foreign";
    out.push(field);
  }
  return out;
}

/**
 * Normalize common harmless LLM output slips (extra keys, kind aliases,
 * ERD cardinality/field key aliases, sequence direction/kind defaults, empty
 * optional strings, and dangling scene refs) before strict AJV + semantic validation.
 */
export function sanitizeModelDocument(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const doc = { ...(raw as Record<string, unknown>) };
  const diagramType =
    doc.diagram && typeof doc.diagram === "object" && !Array.isArray(doc.diagram)
      ? String((doc.diagram as Record<string, unknown>).type ?? "").toLowerCase()
      : "";

  if (!Array.isArray(doc.groups)) doc.groups = [];
  if (!Array.isArray(doc.warnings)) doc.warnings = [];
  if (!Array.isArray(doc.assumptions)) doc.assumptions = [];
  else {
    doc.assumptions = doc.assumptions
      .map((a) => (typeof a === "string" ? { text: a } : a))
      .filter((a) => a && typeof a === "object" && typeof (a as Record<string, unknown>).text === "string");
  }

  if (!doc.layout || typeof doc.layout !== "object" || Array.isArray(doc.layout)) {
    doc.layout = { pins: [] };
  } else {
    const layout = { ...(doc.layout as Record<string, unknown>) };
    if (!Array.isArray(layout.pins)) layout.pins = [];
    if (diagramType === "sequence") {
      const dir = typeof layout.direction === "string" ? layout.direction.toUpperCase() : "";
      if (!["TB", "TD", "DOWN", "U", "UP"].includes(dir)) {
        layout.direction = "TB";
      }
    }
    doc.layout = layout;
  }

  if (Array.isArray(doc.groups)) {
    doc.groups = doc.groups.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const src = item as Record<string, unknown>;
      const out = pickKeys(src, ALLOWED_GROUP_KEYS);
      out.kind = normalizeGroupKind(out.kind);
      if (out.parentId === "" || out.parentId === out.id || (out.parentId !== null && out.parentId !== undefined && typeof out.parentId !== "string")) {
        delete out.parentId;
      }
      return out;
    });
  }

  if (Array.isArray(doc.nodes)) {
    doc.nodes = doc.nodes.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const src = item as Record<string, unknown>;
      const out = pickKeys(src, ALLOWED_NODE_KEYS);
      out.kind = normalizeNodeKind(out.kind);

      for (const optKey of ["subtitle", "shape", "color", "notes", "icon"] as const) {
        const val = out[optKey];
        if (val === undefined) continue;
        if (typeof val !== "string" || (optKey === "icon" && val.trim() === "")) {
          delete out[optKey];
        }
      }
      if (out.groupId === "" || (out.groupId !== null && out.groupId !== undefined && typeof out.groupId !== "string")) {
        delete out.groupId;
      }

      const misplacedVariant: Record<string, unknown> = {};
      for (const vk of NODE_VARIANT_KEYS) {
        if (src[vk] !== undefined) misplacedVariant[vk] = src[vk];
      }
      if (out.variant && typeof out.variant === "object" && !Array.isArray(out.variant)) {
        out.variant = { ...misplacedVariant, ...(out.variant as Record<string, unknown>) };
      } else if (Object.keys(misplacedVariant).length > 0) {
        out.variant = misplacedVariant;
      }

      if (out.variant && typeof out.variant === "object" && !Array.isArray(out.variant)) {
        const v = { ...(out.variant as Record<string, unknown>) };
        if (v.fields !== undefined) {
          v.fields = normalizeErdFields(v.fields);
        }
        if (diagramType === "usecase") {
          const normalizedEl = normalizeUseCaseElementType(v.elementType);
          if (normalizedEl) v.elementType = normalizedEl;
          else if (out.kind === "person" || !out.groupId) v.elementType = "actor";
          else v.elementType = "useCase";
        }
        out.variant = v;
      } else if (diagramType === "usecase") {
        out.variant = { elementType: out.kind === "person" || !out.groupId ? "actor" : "useCase" };
      }
      return out;
    });
  }

  if (Array.isArray(doc.edges)) {
    doc.edges = doc.edges.map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const src = item as Record<string, unknown>;
      const out = pickKeys(src, ALLOWED_EDGE_KEYS);
      if (out.style !== undefined && (typeof out.style !== "string" || !VALID_EDGE_STYLES.has(out.style))) {
        delete out.style;
      }
      const extras: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(src)) {
        if (!ALLOWED_EDGE_KEYS.has(k)) extras[k] = v;
      }
      const baseVariant =
        out.variant && typeof out.variant === "object" && !Array.isArray(out.variant)
          ? (out.variant as Record<string, unknown>)
          : {};
      const mergedVariant: Record<string, unknown> = { ...extras, ...baseVariant };

      if (diagramType === "erd") {
        mergedVariant.cardinality = normalizeCardinality(mergedVariant.cardinality) ?? "1:N";
      } else if (diagramType === "sequence") {
        mergedVariant.sequenceKind = normalizeSequenceKind(mergedVariant.sequenceKind) ?? "request";
      } else if (diagramType === "usecase") {
        const relFromVariant = normalizeUseCaseRelation(mergedVariant.relation);
        const relFromLabel = normalizeUseCaseRelation(out.label);
        const rel = relFromVariant ?? relFromLabel ?? "association";
        mergedVariant.relation = rel;
        if (rel === "include" || rel === "extend") {
          out.style = "dashed";
          if (!out.label || typeof out.label !== "string" || !out.label.trim()) {
            out.label = rel === "include" ? "«include»" : "«extend»";
          }
        } else if (rel === "association" && out.directed === undefined) {
          out.directed = false;
        }
      }
      if (Object.keys(mergedVariant).length > 0) {
        out.variant = mergedVariant;
      }
      return out;
    });
  }

  if (Array.isArray(doc.scenes)) {
    const validNodeIds = new Set(
      Array.isArray(doc.nodes)
        ? doc.nodes
            .map((n) => (n && typeof n === "object" ? (n as Record<string, unknown>).id : undefined))
            .filter((id): id is string => typeof id === "string" && id !== "")
        : [],
    );
    const validEdgeIds = new Set(
      Array.isArray(doc.edges)
        ? doc.edges
            .map((e) => (e && typeof e === "object" ? (e as Record<string, unknown>).id : undefined))
            .filter((id): id is string => typeof id === "string" && id !== "")
        : [],
    );
    const seenSceneIds = new Set<string>();
    doc.scenes = doc.scenes
      .map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return null;
        const out = pickKeys(item as Record<string, unknown>, ALLOWED_SCENE_KEYS);
        if (typeof out.id !== "string" || !out.id.trim() || seenSceneIds.has(out.id)) return null;
        seenSceneIds.add(out.id);
        if (Array.isArray(out.targetIds)) {
          out.targetIds = out.targetIds.filter((id): id is string => typeof id === "string" && validNodeIds.has(id));
        }
        if (Array.isArray(out.highlightEdgeIds)) {
          out.highlightEdgeIds = out.highlightEdgeIds.filter(
            (id): id is string => typeof id === "string" && validEdgeIds.has(id),
          );
        }
        return out;
      })
      .filter((s): s is Record<string, unknown> => s !== null);
  }
  return doc;
}

async function runJob(jobId: string): Promise<void> {
  const internal = jobs.get(jobId);
  if (!internal) return;
  const wasCancelled = (): boolean => internal.detail.status === "cancelled";
  if (wasCancelled()) {
    pump();
    return;
  }
  const settings = getSettings();
  const model = internal.detail.model ?? settings.activeModel;
  if (!model) {
    fail(internal, "no_model_configured", "No active model configured; set activeModel via PATCH /api/settings");
    return;
  }
  internal.detail.model = model;
  activeCount++;
  let countReleased = false;
  const releaseCount = (): void => {
    if (countReleased) return;
    countReleased = true;
    activeCount = Math.max(0, activeCount - 1);
  };

  const payload = payloads.get(jobId)!;
  const input: GeneratePromptInput = {
    prompt: payload.prompt,
    diagramType: payload.diagramType ?? "architecture",
    instruction: payload.instruction,
    selectedIds: payload.selectedIds,
    contextDocument: payload.contextDocument,
    attachments: payload.attachments,
    projectContext: payload.projectContext,
  };

  setStage(internal, "probing_model", "running");
  const probe = await probeModel(model, settings.ollamaUrl);

  // Model gating (PRD §6.1): a model whose capability probe produced
  // schema-invalid structured output is rejected before burning an inference
  // run — unless the request explicitly selected the model (user approval) or
  // the gate is disabled in settings.
  if (
    settings.enforceProbeGate &&
    probe.probed &&
    !probe.structuredOutputOk &&
    payload.model === undefined
  ) {
    fail(
      internal,
      "model_failed_probe",
      `model "${model}" failed the structured-output capability probe (${probe.error ?? "invalid output"}); ` +
        "select a model explicitly for this request, or set enforceProbeGate=false via PATCH /api/v1/settings",
      undefined,
    );
    releaseCount();
    return;
  }

  internal.detail.metrics = { model, attempts: 0 };

  const messages = [
    { role: "system" as const, content: systemPrompt(settings.aiRole) },
    { role: "user" as const, content: userPrompt(input) },
  ];

  const configuredCtx = settings.numCtx ?? 32768;
  const basePredict = settings.numPredict ?? 8192;
  const effectiveNumPredict = Math.min(
    Math.max(basePredict, input.prompt.length > 800 ? 12288 : 8192),
    Math.max(1024, configuredCtx - 4096),
  );

  let result: ChatResult;
  try {
    setStage(internal, "awaiting_response", "running");
    result = await chat({
      model,
      messages,
      // Native structured output (PRD §6.2 `format`); post-hoc validation still applies.
      format: diagramDocumentSchema,
      temperature: settings.temperature ?? 0.15,
      numCtx: configuredCtx,
      numPredict: effectiveNumPredict,
      keepAlive: settings.keepAlive ?? "5m",
        timeoutMs: settings.timeoutSeconds ? settings.timeoutSeconds*1000 : undefined,
      signal: internal.controller.signal,
      settingsOllamaUrl: settings.ollamaUrl,
      onTextChunk: (text) => {
        // Emit text chunk events for SSE streaming
        emitTextChunk(jobId, text);
      },
    });
    internal.detail.metrics = {
      ...internal.detail.metrics,
      durationMs: result.totalDuration === undefined ? undefined : result.totalDuration / 1_000_000,
      promptEvalCount: result.promptEvalCount,
      evalCount: result.evalCount,
    };
  } catch (err) {
    if (err instanceof OllamaAbortError && !wasCancelled()) {
      fail(internal,"timeout","The model timed out. Increase the deadline or simplify your request.");
      releaseCount(); pump(); return;
    }
    if (wasCancelled()) {
      internal.detail.status = "cancelled";
      setStage(internal, "cancelled", "cancelled");
      releaseCount();
      pump();
      return;
    }
    if (!wasCancelled()) {
      fail(internal, "ollama_request_failed", err instanceof Error ? err.message : String(err));
    }
    releaseCount();
    return;
  }

  // Validate; ONE bounded repair attempt on invalid output (PRD).
  setStage(internal, "validating", "running");
  let parsed: unknown;
  try {
    parsed = sanitizeModelDocument(extractJson(result.content));
    const check = validateDocument(parsed);
    if (!check.valid) throw new Error(JSON.stringify(check.errors).slice(0, 2000));
  } catch (err) {
    // Repair attempt: re-prompt once with validation errors.
    setStage(internal, "repairing", "running");
    emitStreamReset(jobId);
    const wasTruncated = (result.evalCount ?? 0) >= effectiveNumPredict - 16;
    const errMsg = wasTruncated
      ? `Previous JSON output was truncated at ${effectiveNumPredict} tokens. Emit compact single-line JSON with concise labels and omit optional scenes/notes so the entire JSON object closes cleanly. (${err instanceof Error ? err.message : String(err)})`
      : err instanceof Error ? err.message : String(err);
    const repairPredict = Math.min(
      Math.max(effectiveNumPredict, 12288),
      Math.max(1024, configuredCtx - 4096),
    );
    try {
      const repairMessages = [
        { role: "system" as const, content: systemPrompt(settings.aiRole) },
        { role: "user" as const, content: repairPrompt({ ...input, validationErrors: [{ path: "/", code: "parse", message: errMsg }] }) },
      ];
      result = await chat({
        model,
        messages: repairMessages,
        format: diagramDocumentSchema,
        temperature: 0.1,
        numCtx: configuredCtx,
        numPredict: repairPredict,
        keepAlive: settings.keepAlive ?? "5m",
        timeoutMs: settings.timeoutSeconds ? settings.timeoutSeconds*1000 : undefined,
        signal: internal.controller.signal,
        settingsOllamaUrl: settings.ollamaUrl,
        onTextChunk: (text) => {
          // Emit text chunk events for SSE streaming
          emitTextChunk(jobId, text);
        },
      });
      parsed = sanitizeModelDocument(extractJson(result.content));
      internal.detail.metrics = {
        ...internal.detail.metrics,
        promptEvalCount: (internal.detail.metrics?.promptEvalCount ?? 0) + (result.promptEvalCount ?? 0),
        evalCount: (internal.detail.metrics?.evalCount ?? 0) + (result.evalCount ?? 0),
      };
    } catch (err2) {
      if (wasCancelled()) {
        internal.detail.status = "cancelled";
        setStage(internal, "cancelled", "cancelled");
        releaseCount();
        pump();
        return;
      }
      if (!wasCancelled()) {
        fail(
          internal,
          "invalid_model_output",
          err2 instanceof Error ? err2.message : String(err2),
          [{ path: "/", code: "parse", message: err2 instanceof Error ? err2.message : String(err2) }],
        );
      }
      releaseCount();
      return;
    }
  }

  const validation = validateDocument(parsed);
  if (!validation.valid) {
    // Second invalid pass after the single repair attempt -> failed with diagnostics.
    if (!wasCancelled()) {
      fail(internal, "invalid_model_output", "model output failed schema validation after one repair attempt", validation.errors);
    }
    releaseCount();
    return;
  }

  internal.detail.metrics = { ...internal.detail.metrics, validationValid: true };

  // Cancel wins: if cancelJob landed while the Ollama request was in flight,
  // the status is already "cancelled" and a late-resolving fetch must not
  // overwrite it with "completed" (the abort may arrive after the response).
  // A cancelled job carries no document — the proposal is discarded.
  if (!wasCancelled()) {
    // Stamp the request's attachment ids onto the validated document (PRD §8):
    // the persisted revision then carries them, so the attachment reference
    // policy protects them. The model never sees these ids — they are provenance,
    // not content (prompts.ts forbids fabrication).
    if (payload.attachmentIds && payload.attachmentIds.length > 0 && parsed && typeof parsed === "object") {
      (parsed as { attachmentIds?: string[] }).attachmentIds = payload.attachmentIds;
    }
    internal.detail.document = parsed;
    internal.detail.status = "completed";
    internal.detail.stage = "completed";
  }
  internal.detail.updatedAt = now();
  releaseCount();
  emit(jobId);

  // Job completed despite a failed probe: the gate was off or the user overrode
  // the model explicitly — keep the signal for diagnostics.
  if (probe.probed && !probe.structuredOutputOk) {
    console.warn(`[jobs] model ${model} failed capability probe but was used for job ${jobId}`);
  }

  // Candidate only — an explicit apply creates the revision (PRD §8).
  pump();
}

function pump(): void {
  while (activeCount < concurrencyLimit() && queue.length > 0) {
    const next = queue.shift();
    if (next === undefined) break;
    const internal = jobs.get(next);
    if (!internal) continue;
    if (internal.detail.status === "cancelled") continue;
    internal.started = true;
    setStage(internal, "prompting", "running");
    void runJob(next).catch((err) => {
      console.error(`generation job ${next} crashed:`, err);
      const internal2 = jobs.get(next);
      if (internal2 && internal2.detail.status === "running") {
        fail(internal2, "worker_error", err instanceof Error ? err.message : String(err));
      }
      activeCount = Math.max(0, activeCount - 1);
    });
  }
}

/** Enqueue a generation job. Returns the job detail (status: queued). */
export function enqueueJob(input: EnqueueInput): GenerationJobDetail {
  const jobId = randomUUID();
  const detail: GenerationJobDetail = {
    jobId,
    diagramId: input.diagramId,
    kind: input.kind,
    status: "queued",
    stage: "queued",
    createdAt: now(),
    updatedAt: now(),
    model: input.model,
    baseRevisionId: input.baseRevisionId,
    ...(input.attachmentIds && input.attachmentIds.length > 0
      ? { attachmentIds: input.attachmentIds }
      : {}),
  };
  jobs.set(jobId, { detail, controller: new AbortController(), streamedText: "" });
  payloads.set(jobId, input);
  queue.push(jobId);
  evictTerminalJobs();
  // Defer pumping so the HTTP request can return 202 before inference starts.
  setImmediate(pump);
  return { ...detail };
}

export function getJob(jobId: string): GenerationJobDetail | undefined {
  const internal = jobs.get(jobId);
  return internal ? { ...internal.detail } : undefined;
}

/**
 * Cancel a job. Queued jobs are removed from the queue; running jobs abort the
 * in-flight Ollama HTTP request via AbortController.
 */
export function cancelJob(jobId: string): "cancelled" | "not_found" | "already_terminal" {
  const internal = jobs.get(jobId);
  if (!internal) return "not_found";
  const { detail } = internal;
  if (detail.status === "completed" || detail.status === "failed" || detail.status === "cancelled") {
    return "already_terminal";
  }

  // Remove from queue if still queued.
  const qi = queue.indexOf(jobId);
  if (qi >= 0) queue.splice(qi, 1);

  detail.status = "cancelled";
  internal.controller.abort();
  setStage(internal, "cancelled", "cancelled");

  if (internal.started) {
    // runJob will decrement activeCount and pump when it observes the abort.
  } else {
    pump();
  }
  return "cancelled";
}

/** Subscribe to stage updates for a job. Returns an unsubscribe function. */
export function onJobEvent(jobId: string, fn: JobEventListener): () => void {
  let set = listeners.get(jobId);
  if (!set) {
    set = new Set();
    listeners.set(jobId, set);
  }
  set.add(fn);
  return () => {
    const s = listeners.get(jobId);
    if (s) {
      s.delete(fn);
      if (s.size === 0) listeners.delete(jobId);
    }
  };
}

/** Test/ops hook: current queue depth and active count. */
export function queueStats(): { queued: number; active: number } {
  return { queued: queue.length, active: activeCount };
}

/** Test/ops hook: number of retained job records (bounded by MAX_TERMINAL_JOBS). */
export function retainedJobCount(): number {
  return jobs.size;
}
