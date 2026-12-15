import "dotenv/config";

function intFromEnv(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export const env = {
  port: intFromEnv("PORT", 4001),
  ollamaUrl: process.env.OLLAMA_URL?.trim() || "http://127.0.0.1:11434",
  maxUploadMb: intFromEnv("MAX_UPLOAD_MB", 10),
  corsOrigin: process.env.CORS_ORIGIN?.trim() || "http://localhost:4173",
  // --- local AI layer (PRD §6.1 tunables; append-only) ---
  /** Active generation model; overridden at runtime by PATCH /api/settings (data/settings.json). */
  activeModel: process.env.OLLAMA_MODEL?.trim() || "",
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
