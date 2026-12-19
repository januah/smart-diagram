import dotenv from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const rootEnv = resolve(here, "../../../.env");
if (existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv, override: false });
}
dotenv.config({ override: false });

function intFromEnv(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Normalize an OpenAI-compatible base URL (strips trailing slashes and /chat/completions or /models). */
export function normalizeLlmBaseUrl(raw: string): string {
  let url = raw.trim();
  if (url === "") return "";
  if (url.startsWith("//")) url = `https:${url}`;
  url = url.replace(/\/+$/, "");
  url = url.replace(/\/(chat\/completions|models)$/i, "");
  return url.replace(/\/+$/, "");
}

const rawLlmBaseUrl = process.env.LLM_BASE_URL?.trim() ?? "";
const llmBaseUrl = normalizeLlmBaseUrl(rawLlmBaseUrl);
const rawProvider = process.env.LLM_PROVIDER?.trim().toLowerCase() ?? "";
const llmProvider: "ollama" | "openai-compat" =
  rawProvider === "openai-compat" || (rawProvider === "" && llmBaseUrl !== "")
    ? "openai-compat"
    : "ollama";
const llmModel = process.env.LLM_MODEL?.trim() || "";
const rawOllamaUrl = process.env.OLLAMA_URL?.trim() || "";

export const env = {
  port: intFromEnv("PORT", 4001),
  ollamaUrl:
    llmProvider === "openai-compat" && llmBaseUrl !== ""
      ? llmBaseUrl
      : rawOllamaUrl || "http://127.0.0.1:11434",
  maxUploadMb: intFromEnv("MAX_UPLOAD_MB", 10),
  corsOrigin: process.env.CORS_ORIGIN?.trim() || "http://localhost:4173",
  // --- Option B: OpenAI-compatible provider (server-side only; never sent to browser) ---
  llmProvider,
  llmBaseUrl,
  llmModel,
  llmApiKey: process.env.LLM_API_KEY?.trim() || "",
  // --- local AI layer (PRD §6.1 tunables; append-only) ---
  /** Active generation model; overridden at runtime by PATCH /api/settings (data/settings.json). */
  activeModel: llmModel || process.env.OLLAMA_MODEL?.trim() || "",
  /** Concurrent inference jobs (PRD default: 1). */
  generationConcurrency: intFromEnv("GENERATION_CONCURRENCY", 1),
  /** Max wait for an Ollama HTTP response, ms (PRD job deadline initial 300 s). */
  ollamaTimeoutMs: intFromEnv("OLLAMA_TIMEOUT_MS", 300_000),
  /** Max wait for capability probe requests, ms. Default 120 s: a cold load of
   *  a large local model (e.g. a 37 GB MoE) can exceed 20 s, which made the
   *  probe abort ("This operation was aborted") and miscalibrate the gate
   *  (AC-01 run: probe failed on every job while real generation was 20/20). */
  probeTimeoutMs: intFromEnv("OLLAMA_PROBE_TIMEOUT_MS", 120_000),
  /** Retention cap for finished generation jobs (LRU + TTL, see jobs.ts). */
  maxTerminalJobs: intFromEnv("MAX_TERMINAL_JOBS", 100),
  /** How long a finished job record is retained, ms (default 30 min). */
  terminalJobTtlMs: intFromEnv("TERMINAL_JOB_TTL_MS", 30 * 60 * 1000),
  /** Model gating (PRD §6.1): reject requests whose model failed the capability
   *  probe, unless the request explicitly selects a model (user override). */
  enforceProbeGate:
    (process.env.ENFORCE_PROBE_GATE?.trim().toLowerCase() || "true") !== "false",
};
