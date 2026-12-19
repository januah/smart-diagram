/**
 * Settings store (PRD §8: GET/PATCH /settings).
 *
 * Small JSON file under apps/api/data/settings.json, created on demand.
 * data/ is gitignored at runtime. Allowed keys only; patches are validated.
 *
 * The path can be redirected with SETTINGS_FILE so the test suite never writes
 * to the live settings file (probe-gate.test.ts patches activeModel).
 */

import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_AI_ROLE, type AppSettings } from "@smart-diagram/shared";
import { env } from "../env.js";

const here = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(here, "..", "..", "data");
const SETTINGS_FILE = process.env.SETTINGS_FILE?.trim() || join(DATA_DIR, "settings.json");

function defaultSettings(): AppSettings {
  return {
    ollamaUrl: env.ollamaUrl,
    numCtx:32768, numPredict:8192, temperature:0.15, keepAlive:"5m",
    timeoutSeconds: Math.ceil(env.ollamaTimeoutMs/1000),
    maxUploadMb: env.maxUploadMb,
    activeModel: env.activeModel !== "" ? env.activeModel : null,
    concurrency: env.generationConcurrency,
    enforceProbeGate: env.enforceProbeGate,
    aiRole: DEFAULT_AI_ROLE,
  };
}

let cached: AppSettings | null = null;
const explicitKeys = new Set<keyof AppSettings>();

export function hasExplicitSetting(key: keyof AppSettings): boolean {
  return explicitKeys.has(key);
}

function load(): AppSettings {
  if (cached) return cached;
  if (!existsSync(SETTINGS_FILE)) {
    cached = defaultSettings();
    save();
    return cached;
  }
  try {
    const raw = readFileSync(SETTINGS_FILE, "utf8");
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    cached = { ...defaultSettings(), ...parsed };
    return cached;
  } catch {
    // Corrupt file: fall back to defaults without crashing the API.
    cached = defaultSettings();
    return cached;
  }
}

function save(): void {
  if (!cached) return;
  mkdirSync(dirname(SETTINGS_FILE), { recursive: true });
  const tmp = `${SETTINGS_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(cached, null, 2), "utf8");
  renameSync(tmp, SETTINGS_FILE);
}

export function getSettings(): AppSettings {
  return { ...load() };
}

function isHttpUrl(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\/[^\s]+$/i.test(value.trim());
}

/** Validate + apply a partial settings patch. Returns the updated settings or an error message. */
export function patchSettings(patch: Record<string, unknown>): { settings?: AppSettings; error?: string } {
  const current = load();
  const next: AppSettings = { ...current };
  const errors: string[] = [];

  if ("ollamaUrl" in patch) {
    if (isHttpUrl(patch.ollamaUrl)) {
      next.ollamaUrl = (patch.ollamaUrl as string).trim();
    } else {
      errors.push("ollamaUrl must be an http(s) URL");
    }
  }
  if ("maxUploadMb" in patch) {
    const v = patch.maxUploadMb;
    if (typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 512) {
      next.maxUploadMb = Math.trunc(v);
    } else {
      errors.push("maxUploadMb must be a positive number (<= 512)");
    }
  }
  if ("activeModel" in patch) {
    const v = patch.activeModel;
    if (v === null) {
      next.activeModel = null;
    } else if (typeof v === "string" && v.trim() !== "") {
      next.activeModel = v.trim();
    } else {
      errors.push("activeModel must be a non-empty string or null");
    }
  }
  if ("concurrency" in patch) {
    const v = patch.concurrency;
    if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 8) {
      next.concurrency = v;
    } else {
      errors.push("concurrency must be an integer between 1 and 8");
    }
  }
  if ("enforceProbeGate" in patch) {
    const v = patch.enforceProbeGate;
    if (typeof v === "boolean") {
      next.enforceProbeGate = v;
    } else {
      errors.push("enforceProbeGate must be a boolean");
    }
  }
  if ("aiRole" in patch) {
    const v = patch.aiRole;
    if (typeof v === "string" && v.trim().length <= 1000) {
      next.aiRole = v.trim();
    } else {
      errors.push("aiRole must be a string up to 1000 characters");
    }
  }

  for (const [key,min,max] of [["numCtx",512,262144],["numPredict",64,65536],["temperature",0,1],["timeoutSeconds",1,3600]] as const) {
    if (!(key in patch)) continue;
    const value = patch[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max ||
        (key!=="temperature" && !Number.isInteger(value))) errors.push(key+" is outside the allowed range");
    else next[key]=value;
  }
  if ((next.numPredict ?? 4096) > (next.numCtx ?? 32768)) errors.push("Output budget exceeds context window");
  if ("keepAlive" in patch) {
    if (patch.keepAlive==="5m" || patch.keepAlive==="15m" || patch.keepAlive==="0") next.keepAlive=patch.keepAlive;
    else errors.push("Invalid keep alive");
  }
  if (errors.length > 0) return { error: errors.join("; ") };

  for (const k of Object.keys(patch) as (keyof AppSettings)[]) {
    explicitKeys.add(k);
  }
  cached = next;
  try { save(); } catch (e) {cached=current; throw e;}
  return { settings: getSettings() };
}
