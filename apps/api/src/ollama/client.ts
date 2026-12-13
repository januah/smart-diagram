/**
 * Ollama HTTP client (PRD §6).
 *
 * Fetch-based, no external deps. Loopback URL by default; the URL comes from
 * env.ollamaUrl / the settings store and is never taken from an arbitrary
 * request field. No cloud fallback exists anywhere in this module.
 */

import { env } from "../env.js";
import type { OllamaModelInfo } from "@smart-diagram/shared";

/** Thrown when a request is aborted via its AbortSignal (user cancel / timeout). */
export class OllamaAbortError extends Error {
  constructor(message = "request aborted") {
    super(message);
    this.name = "OllamaAbortError";
  }
}

/** Thrown when Ollama responds with a non-2xx status. */
export class OllamaHttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "OllamaHttpError";
    this.status = status;
  }
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  model: string;
  messages: ChatMessage[];
  /** Optional per-request Ollama URL override (settings store); defaults to env.ollamaUrl. */
  settingsOllamaUrl?: string;
  /** JSON Schema (or bare schema object) for structured output; passed as Ollama `format`. */
  format?: unknown;
  temperature?: number;
  numCtx?: number;
  numPredict?: number;
  keepAlive?: string;
  /** Aborts the in-flight HTTP request (user cancel). */
  signal?: AbortSignal;
  /** Request deadline override, ms (PRD §6.1: 300 s initial, up to 900 s). */
  timeoutMs?: number;
}

export interface ChatResult {
  content: string;
  done: boolean;
  doneReason?: string;
  promptEvalCount?: number;
  evalCount?: number;
  totalDuration?: number;
}

function trimBase(url: string): string {
  return url.replace(/\/+$/, "");
}

function signalError(err: unknown): OllamaAbortError | undefined {
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
    return new OllamaAbortError(err.message || "request aborted");
  }
  return undefined;
}

/** Resolve the base Ollama URL for a request; settings store may override env. */
export function ollamaBaseUrl(settingsOllamaUrl?: string): string {
  return trimBase(settingsOllamaUrl && settingsOllamaUrl.trim() !== "" ? settingsOllamaUrl : env.ollamaUrl);
}

/**
 * POST /api/chat (non-streaming; PRD §6.2). Validates the response envelope and
 * returns the assistant content string. The caller is responsible for JSON
 * parsing/validation — the client treats content as untrusted data only.
 */
export async function chat(opts: ChatOptions): Promise<ChatResult> {
  const base = ollamaBaseUrl(opts.settingsOllamaUrl);
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? env.ollamaTimeoutMs;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  // Link caller cancellation (user cancel) into our controller.
  const onAbort = (): void => controller.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  if (opts.signal?.aborted) controller.abort();

  try {
    const res = await fetch(`${base}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model: opts.model,
        messages: opts.messages,
        format: opts.format,
        stream: false,
        options: {
          temperature: opts.temperature ?? 0.15,
          num_ctx: opts.numCtx ?? 32768,
          num_predict: opts.numPredict ?? 4096,
        },
        keep_alive: opts.keepAlive ?? "5m",
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new OllamaHttpError(res.status, `ollama returned ${res.status}: ${body.slice(0, 300)}`);
    }

    const data = (await res.json()) as {
      message?: { content?: string };
      done?: boolean;
      done_reason?: string;
      prompt_eval_count?: number;
      eval_count?: number;
      total_duration?: number;
    };

    const content = data.message?.content ?? "";
    if (content === "") {
      throw new Error("ollama returned an empty message content");
    }

    return {
      content,
      done: data.done !== false,
      doneReason: data.done_reason,
      promptEvalCount: data.prompt_eval_count,
      evalCount: data.eval_count,
      totalDuration: data.total_duration,
    };
  } catch (err) {
    const abort = signalError(err);
    if (abort) throw abort;
    if (err instanceof Error && err.name === "TypeError" && /fetch failed/i.test(err.message)) {
      throw new Error(`cannot reach Ollama at ${base}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

export interface TagsResult {
  models: OllamaModelInfo[];
}

/** GET /api/tags — list installed models only (PRD §6). Never auto-downloads. */
export async function listModels(baseUrl?: string, timeoutMs = 5_000, signal?: AbortSignal): Promise<TagsResult> {
  const base = trimBase(baseUrl ?? env.ollamaUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = (): void => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) controller.abort();

  try {
    const res = await fetch(`${base}/api/tags`, { redirect: "error", signal: controller.signal });
    if (!res.ok) throw new OllamaHttpError(res.status, `ollama returned ${res.status}`);
    const data = (await res.json()) as { models?: { name: string; size?: number }[] };
    return {
      models: (data.models ?? []).map((m) => ({ name: m.name, size: m.size, probed: false })),
    };
  } catch (err) {
    const abort = signalError(err);
    if (abort) throw abort;
    if (err instanceof Error && err.name === "TypeError") {
      throw new Error(`cannot reach Ollama at ${base}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** POST /api/show — inspect a model's details (used for capability context). */
export async function showModel(
  model: string,
  baseUrl?: string,
  timeoutMs = 10_000,
  signal?: AbortSignal,
): Promise<Record<string, unknown>> {
  const base = trimBase(baseUrl ?? env.ollamaUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = (): void => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) controller.abort();

  try {
    const res = await fetch(`${base}/api/show`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: controller.signal,
    });
    if (!res.ok) throw new OllamaHttpError(res.status, `ollama /api/show returned ${res.status}`);
    return (await res.json()) as Record<string, unknown>;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
