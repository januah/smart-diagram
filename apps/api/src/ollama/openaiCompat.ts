/**
 * OpenAI-compatible LLM adapter (Option B).
 *
 * Activated when LLM_PROVIDER=openai-compat or LLM_BASE_URL is configured in
 * `.env` (server-side only — API keys are never sent to the browser).
 *
 * Supports:
 * - Normalized base URLs (e.g. `//api.ilmu.ai/v1/chat/completions` -> `https://api.ilmu.ai/v1`).
 * - Automatic `response_format` fallback on HTTP 400/422:
 *     json_schema -> json_object -> omitted (prompt-only JSON).
 * - Cross-chunk SSE streaming parser (`data: ...` / `data: [DONE]`) with
 *   non-stream JSON fallback and `<think>...</think>` stripping.
 * - Model discovery via GET /models with configured LLM_MODEL synthesis when
 *   a gateway does not expose /models (404/405/501), while propagating 401/403/5xx
 *   and network errors accurately (UX-10).
 */

import type { OllamaModelInfo } from "@smart-diagram/shared";
import { env, normalizeLlmBaseUrl } from "../env.js";
import {
  OllamaAbortError,
  OllamaHttpError,
  type ChatOptions,
  type ChatResult,
  type TagsResult,
} from "./client.js";

export { normalizeLlmBaseUrl as normalizeOpenAiBaseUrl };

function isLoopbackOllamaPort(url: string): boolean {
  try {
    const u = new URL(url.startsWith("//") ? `https:${url}` : url);
    return (
      ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname) &&
      u.port === "11434"
    );
  } catch {
    return false;
  }
}

/** True when requests targeting `targetUrl` should use the OpenAI-compatible adapter. */
export function isOpenAiCompatEnabled(targetUrl?: string): boolean {
  const raw = targetUrl?.trim();
  const effective = raw || env.llmBaseUrl || env.ollamaUrl;
  if (isLoopbackOllamaPort(effective)) return false;
  if (/\/v1(\/|$)/i.test(effective)) return true;
  if (!raw) return env.llmProvider === "openai-compat" || env.llmBaseUrl !== "";
  try {
    const targetOrigin = new URL(raw.startsWith("//") ? `https:${raw}` : raw).origin;
    if (env.llmBaseUrl && targetOrigin === new URL(env.llmBaseUrl).origin) return true;
    // Explicit URL pointing to a different host without /v1 (e.g. a local mock Ollama server).
    return false;
  } catch {
    return env.llmProvider === "openai-compat" || env.llmBaseUrl !== "";
  }
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (env.llmApiKey) {
    headers["authorization"] = `Bearer ${env.llmApiKey}`;
  }
  return headers;
}

function signalError(err: unknown): OllamaAbortError | undefined {
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) {
    return new OllamaAbortError(err.message || "request aborted");
  }
  return undefined;
}

/** Strip a leading `<think>...</think>` reasoning block if emitted inline. */
export function stripThinkBlock(text: string): string {
  return text.replace(/^\s*<think>[\s\S]*?<\/think>\s*/i, "");
}

interface SseChunkPayload {
  choices?: {
    delta?: { content?: string | null; reasoning_content?: string | null };
    message?: { content?: string | null };
    finish_reason?: string | null;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

/** Pure helper: consume one decoded SSE chunk into complete lines, returning leftover buffer. */
export function consumeSseLines(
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

function buildResponseFormat(
  mode: "json_schema" | "json_object" | "none",
  schema: unknown,
): Record<string, unknown> | undefined {
  if (!schema || mode === "none") return undefined;
  if (mode === "json_schema") {
    return {
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "diagram_response",
          strict: false,
          schema,
        },
      },
    };
  }
  return { response_format: { type: "json_object" } };
}

/** Remember the working response_format mode per (baseUrl, model) so we skip stalled retries. */
const preferredFormatMode = new Map<string, "json_schema" | "json_object" | "none">();

export function clearOpenAiFormatCache(): void {
  preferredFormatMode.clear();
}

function formatModeOrder(
  base: string,
  model: string,
  hasSchema: boolean,
): { modes: ("json_schema" | "json_object" | "none")[]; cached?: "json_schema" | "json_object" | "none" } {
  if (!hasSchema) return { modes: ["none"] };
  const cacheKey = `${base}::${model}`;
  const cached = preferredFormatMode.get(cacheKey);
  if (cached === "json_schema") return { modes: ["json_schema", "json_object", "none"], cached };
  if (cached === "json_object") return { modes: ["json_object", "none"], cached };
  if (cached === "none") return { modes: ["none"], cached };
  // Third-party OpenAI-compatible gateways often stall on nested json_schema constraints;
  // default to json_object so tokens stream immediately (full AJV + repair validates output).
  if (!/^https:\/\/api\.openai\.com(\/|$)/i.test(base)) {
    return { modes: ["json_object", "none"] };
  }
  return { modes: ["json_schema", "json_object", "none"] };
}

export async function openAiChat(opts: ChatOptions): Promise<ChatResult> {
  const base = normalizeLlmBaseUrl(opts.settingsOllamaUrl || env.llmBaseUrl || env.ollamaUrl);
  const controller = new AbortController();
  const timeoutMs = opts.timeoutMs ?? env.ollamaTimeoutMs;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  const onAbort = (): void => controller.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  if (opts.signal?.aborted) controller.abort();

  const startedAt = performance.now();
  const cacheKey = `${base}::${opts.model}`;
  const { modes, cached } = formatModeOrder(base, opts.model, Boolean(opts.format));

  try {
    for (let i = 0; i < modes.length; i++) {
      const mode = modes[i]!;
      const bodyObj: Record<string, unknown> = {
        model: opts.model,
        messages: opts.messages,
        temperature: opts.temperature ?? 0.15,
        max_tokens: opts.numPredict ?? 4096,
        stream: true,
        ...buildResponseFormat(mode, opts.format),
      };

      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify(bodyObj),
        signal: controller.signal,
      });

      if (!res.ok) {
        const lastBody = await res.text().catch(() => "");
        // Auto-fallback response_format only on 400/422 when another mode remains.
        if ((res.status === 400 || res.status === 422) && i < modes.length - 1) {
          continue;
        }
        throw new OllamaHttpError(res.status, `LLM API returned ${res.status}: ${lastBody.slice(0, 300)}`);
      }

      const contentType = res.headers.get("content-type") ?? "";
      let rawContent = "";
      let emittedLength = 0;
      let finishReason: string | undefined;
      let promptTokens: number | undefined;
      let completionTokens: number | undefined;
      const chunks: string[] = [];
      const shouldStreamLive = mode !== "json_schema" || cached === "json_schema" || i === modes.length - 1;

      const emitDelta = (delta: string): void => {
        if (!shouldStreamLive) {
          chunks.push(delta);
          return;
        }
        const trimmedStart = rawContent.trimStart();
        if (trimmedStart.startsWith("<think>")) {
          const closeIdx = rawContent.toLowerCase().indexOf("</think>");
          if (closeIdx === -1) return; // hold emitting until think block finishes
          const stripped = stripThinkBlock(rawContent);
          if (stripped.length > emittedLength) {
            opts.onTextChunk?.(stripped.slice(emittedLength));
            emittedLength = stripped.length;
          }
          return;
        }
        // Wait if only a partial `<think` prefix has arrived so we never leak it.
        if (trimmedStart.length > 0 && "<think>".startsWith(trimmedStart.toLowerCase())) {
          return;
        }
        const unsent = rawContent.slice(emittedLength);
        if (unsent.length > 0) {
          opts.onTextChunk?.(unsent);
          emittedLength = rawContent.length;
        }
      };

      if (contentType.includes("application/json") || !res.body) {
        const data = (await res.json()) as SseChunkPayload;
        const choice = data.choices?.[0];
        rawContent = choice?.message?.content ?? choice?.delta?.content ?? "";
        finishReason = choice?.finish_reason ?? undefined;
        promptTokens = data.usage?.prompt_tokens;
        completionTokens = data.usage?.completion_tokens;
        if (rawContent) chunks.push(stripThinkBlock(rawContent));
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let lineBuffer = "";
        let streamDone = false;

        const handleLine = (rawLine: string): void => {
          const line = rawLine.trim();
          if (line === "" || line.startsWith(":")) return;
          if (!line.startsWith("data:")) return;
          const payload = line.slice(5).trim();
          if (payload === "[DONE]") {
            streamDone = true;
            return;
          }
          let parsed: SseChunkPayload;
          try {
            parsed = JSON.parse(payload) as SseChunkPayload;
          } catch {
            return;
          }
          if (parsed.usage) {
            if (parsed.usage.prompt_tokens !== undefined) promptTokens = parsed.usage.prompt_tokens;
            if (parsed.usage.completion_tokens !== undefined) completionTokens = parsed.usage.completion_tokens;
          }
          const choice = parsed.choices?.[0];
          if (!choice) return;
          if (choice.finish_reason) finishReason = choice.finish_reason;
          // Ignore reasoning_content — never treat chain-of-thought as diagram JSON.
          const delta = choice.delta?.content;
          if (typeof delta === "string" && delta.length > 0) {
            rawContent += delta;
            emitDelta(delta);
          }
        };

        while (!streamDone) {
          const { value, done: readDone } = await reader.read();
          const decoded = readDone ? decoder.decode() : decoder.decode(value, { stream: true });
          const { lines, rest } = consumeSseLines(lineBuffer, decoded, readDone);
          lineBuffer = rest;
          for (const line of lines) {
            handleLine(line);
            if (streamDone) break;
          }
          if (readDone) break;
        }
      }

      const content = stripThinkBlock(rawContent);
      // Some OpenAI-compatible gateways accept `json_schema` with HTTP 200 but
      // loop on unconstrained fields until finish_reason === "length" / broken JSON.
      // Fall back to `json_object` when that happens so valid JSON is returned.
      if (mode === "json_schema" && i < modes.length - 1) {
        let validJson = false;
        if (content.trim() !== "" && finishReason !== "length") {
          try {
            JSON.parse(content.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1").trim());
            validJson = true;
          } catch {
            validJson = false;
          }
        }
        if (!validJson) {
          continue;
        }
        if (!shouldStreamLive) {
          for (const delta of chunks) opts.onTextChunk?.(delta);
        }
      } else if (contentType.includes("application/json") || !res.body) {
        for (const delta of chunks) opts.onTextChunk?.(delta);
      } else if (shouldStreamLive && content.length > emittedLength) {
        // Flush any remaining bytes held back during `<think` prefix disambiguation.
        opts.onTextChunk?.(content.slice(emittedLength));
      }

      if (content.trim() === "") {
        throw new Error("LLM API returned empty message content");
      }

      if (opts.format) {
        preferredFormatMode.set(cacheKey, mode);
      }

      const elapsedNs = Math.round((performance.now() - startedAt) * 1_000_000);
      return {
        content,
        done: true,
        doneReason: finishReason === "length" ? "length" : finishReason,
        promptEvalCount: promptTokens,
        evalCount: completionTokens,
        totalDuration: elapsedNs,
      };
    }

    throw new Error("LLM API failed across all response_format modes");
  } catch (err) {
    const abort = signalError(err);
    if (abort) throw abort;
    if (err instanceof Error && err.name === "TypeError" && /fetch failed/i.test(err.message)) {
      throw new Error(`cannot reach LLM API at ${base}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

export async function openAiListModels(
  baseUrl?: string,
  timeoutMs = 5_000,
  signal?: AbortSignal,
): Promise<TagsResult> {
  const base = normalizeLlmBaseUrl(baseUrl || env.llmBaseUrl || env.ollamaUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = (): void => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  if (signal?.aborted) controller.abort();

  try {
    const res = await fetch(`${base}/models`, {
      headers: env.llmApiKey ? { authorization: `Bearer ${env.llmApiKey}` } : undefined,
      redirect: "error",
      signal: controller.signal,
    });

    if (res.status === 404 || res.status === 405 || res.status === 501) {
      // Gateway does not expose GET /models; synthesize configured LLM_MODEL only
      // when targeting the configured provider origin.
      const configuredBase = normalizeLlmBaseUrl(env.llmBaseUrl || env.ollamaUrl);
      if (env.llmModel && base === configuredBase) {
        return { models: [{ name: env.llmModel, probed: false }] };
      }
      throw new OllamaHttpError(res.status, `LLM API returned ${res.status}`);
    }

    if (!res.ok) {
      throw new OllamaHttpError(res.status, `LLM API returned ${res.status}`);
    }

    const data = (await res.json()) as { data?: { id?: string }[]; models?: { name?: string; id?: string }[] };
    const list: OllamaModelInfo[] = [];
    const seen = new Set<string>();
    for (const item of data.data ?? []) {
      if (item.id && !seen.has(item.id)) {
        seen.add(item.id);
        list.push({ name: item.id, probed: false });
      }
    }
    for (const item of data.models ?? []) {
      const name = item.name ?? item.id;
      if (name && !seen.has(name)) {
        seen.add(name);
        list.push({ name, probed: false });
      }
    }
    if (env.llmModel && !seen.has(env.llmModel)) {
      list.unshift({ name: env.llmModel, probed: false });
    }
    return { models: list };
  } catch (err) {
    const abort = signalError(err);
    if (abort) throw abort;
    if (err instanceof Error && err.name === "TypeError") {
      throw new Error(`cannot reach LLM API at ${base}`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}
