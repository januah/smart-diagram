/**
 * LLM HTTP client facade (PRD §6).
 *
 * Defaults to native Ollama at `env.ollamaUrl`. When Option B is configured
 * (`LLM_PROVIDER=openai-compat` or `LLM_BASE_URL` in `.env`), delegates to
 * `./openaiCompat.ts` while keeping the exact same exported interface so
 * callers (jobs, probe, routes) and mocks remain unchanged.
 *
 * Fetch-based, no external deps. API keys stay server-side in `.env`.
 */

import { env } from "../env.js";
import type { OllamaModelInfo } from "@smart-diagram/shared";
import { isOpenAiCompatEnabled, openAiChat, openAiListModels } from "./openaiCompat.js";

/** Thrown when a request is aborted via its AbortSignal (user cancel / timeout). */
export class OllamaAbortError extends Error {
  constructor(message = "request aborted") {
    super(message);
    this.name = "OllamaAbortError";
  }
}

/** Thrown when Ollama/LLM API responds with a non-2xx status. */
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

/** Callback for streaming text chunks (UX-16: Live Preview). */
export interface ChatCallbacks {
  onTextChunk?: (chunk: string) => void;
}

export interface ChatOptions extends ChatCallbacks {
  model: string;
  messages: ChatMessage[];
  /** Optional per-request Ollama/LLM base URL override (settings store); defaults to env.ollamaUrl. */
  settingsOllamaUrl?: string;
  /** JSON Schema (or bare schema object) for structured output; passed as Ollama `format` or OpenAI `response_format`. */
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

/** Pure helper: buffer NDJSON lines across arbitrary TCP chunk boundaries. */
export function consumeNdjsonChunk(
  prevBuffer: string,
  chunkText: string,
  flush: boolean,
): { lines: string[]; rest: string } {
  const combined = prevBuffer + chunkText;
  const parts = combined.split(/\r?\n/);
  if (flush) {
    return { lines: parts, rest: "" };
  }
  const rest = parts.pop() ?? "";
  return { lines: parts, rest };
}

/** Resolve the base Ollama URL for a request; settings store may override env. */
export function ollamaBaseUrl(settingsOllamaUrl?: string): string {
  return trimBase(settingsOllamaUrl && settingsOllamaUrl.trim() !== "" ? settingsOllamaUrl : env.ollamaUrl);
}

/**
 * POST /api/chat (streaming enabled for UX-16; PRD §6.2).
 *
 * Delegates to the OpenAI-compatible adapter when enabled; otherwise uses
 * native Ollama NDJSON streaming with a proper cross-chunk line buffer.
 */
export async function chat(opts: ChatOptions): Promise<ChatResult> {
  const base = ollamaBaseUrl(opts.settingsOllamaUrl);
  if (isOpenAiCompatEnabled(base)) {
    return openAiChat({ ...opts, settingsOllamaUrl: base });
  }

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
        stream: true,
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

    // Streaming NDJSON response: buffer incomplete trailing lines across chunks.
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let lineBuffer = "";
    let content = "";
    let done = false;
    let doneReason: string | undefined;
    let promptEvalCount: number | undefined;
    let evalCount: number | undefined;
    let totalDuration: number | undefined;

    const processLine = (line: string): void => {
      const trimmed = line.trim();
      if (trimmed === "") return;

      let chunk: {
        message?: { content?: string };
        done?: boolean;
        done_reason?: string;
        prompt_eval_count?: number;
        eval_count?: number;
        total_duration?: number;
      };
      try {
        chunk = JSON.parse(trimmed);
      } catch {
        // Skip malformed lines.
        return;
      }

      if (chunk.message?.content) {
        const textChunk = chunk.message.content;
        content += textChunk;
        opts.onTextChunk?.(textChunk);
      }

      if (chunk.done) {
        done = true;
        doneReason = chunk.done_reason;
        promptEvalCount = chunk.prompt_eval_count;
        evalCount = chunk.eval_count;
        totalDuration = chunk.total_duration;
      }
    };

    while (!done) {
      const { value, done: readDone } = await reader.read();
      const text = readDone ? decoder.decode() : decoder.decode(value, { stream: true });
      const { lines, rest } = consumeNdjsonChunk(lineBuffer, text, readDone);
      lineBuffer = rest;
      for (const line of lines) {
        processLine(line);
        if (done) break;
      }
      if (readDone) break;
    }

    if (content === "") {
      throw new Error("ollama returned an empty message content");
    }

    return {
      content,
      done: true,
      doneReason,
      promptEvalCount,
      evalCount,
      totalDuration,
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

/** GET /api/tags (Ollama) or GET /models (OpenAI-compatible). Never auto-downloads. */
export async function listModels(baseUrl?: string, timeoutMs = 5_000, signal?: AbortSignal): Promise<TagsResult> {
  const base = trimBase(baseUrl ?? env.ollamaUrl);
  if (isOpenAiCompatEnabled(base)) {
    return openAiListModels(base, timeoutMs, signal);
  }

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
  if (isOpenAiCompatEnabled(base)) {
    return { model, provider: "openai-compat", baseUrl: base };
  }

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
