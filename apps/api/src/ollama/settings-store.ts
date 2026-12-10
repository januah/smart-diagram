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
import type { AppSettings } from "@smart-diagram/shared";
import { env } from "../env.js";

const here = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(here, "..", "..", "data");
const SETTINGS_FILE = process.env.SETTINGS_FILE?.trim() || join(DATA_DIR, "settings.json");

function defaultSettings(): AppSettings {
  return {
    ollamaUrl: env.ollamaUrl,
    maxUploadMb: env.maxUploadMb,
    activeModel: env.activeModel !== "" ? env.activeModel : null,
    concurrency: env.generationConcurrency,
    enforceProbeGate: env.enforceProbeGate,
  };
}

let cached: AppSettings | null = null;

function load(): AppSettings {
  if (cached) return cached;
  if (!existsSync(SETTINGS_FILE)) {
    cached = defaultSettings();
    save();
    return cached;
  }
  try {
    const raw = readFileSync(SETTINGS_FILE, "utf8");
    cached = { ...defaultSettings(), ...(JSON.parse(raw) as Partial<AppSettings>) };
    return cached;
  } catch {
    // Corrupt file: fall back to defaults without crashing the API.
    cached = defaultSettings();
    return cached;
  }
}

function save(): void {
  if (!cached) return;
  mkdirSync(DATA_DIR, { recursive: true });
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

  if (errors.length > 0) return { error: errors.join("; ") };

  cached = next;
  save();
  return { settings: getSettings() };
}