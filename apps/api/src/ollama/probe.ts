/**
 * Capability probe (PRD §6.1): before enabling a model, verify it can produce
 * schema-valid structured JSON output. Results are cached in memory per model.
 *
 * The probe is deliberately fast/optional: short timeout, tiny prompt, tiny
 * schema. /api/models must still work when Ollama is down or a probe fails.
 */

import { Ajv } from "ajv";
import { chat } from "./client.js";
import { PROBE_SYSTEM, PROBE_USER } from "./prompts.js";
import { env } from "../env.js";
import type { OllamaModelDetail } from "@smart-diagram/shared";

/** Minimal structured-output schema for the probe (subset of the real document schema). */
const PROBE_SCHEMA = {
  type: "object",
  required: ["schemaVersion", "diagram", "nodes"],
  properties: {
    schemaVersion: { type: "integer" },
    project: { type: "object", required: ["id", "name"], properties: { id: { type: "string" }, name: { type: "string" } } },
    diagram: { type: "object", required: ["id", "type", "name"], properties: { id: { type: "string" }, type: { type: "string" }, name: { type: "string" } } },
    groups: { type: "array" },
    nodes: { type: "array", items: { type: "object", required: ["id", "label", "kind"], properties: { id: { type: "string" }, label: { type: "string" }, kind: { type: "string" } } } },
    edges: { type: "array" },
    layout: { type: "object", properties: { pins: { type: "array" } } },
    assumptions: { type: "array" },
    warnings: { type: "array" },
  },
} as const;

export interface ProbeResult {
  probed: boolean;
  structuredOutputOk: boolean;
  error?: string;
  probedAt?: string;
}

/** Validate probe output against the probe's own minimal schema (the format
 *  contract the model was given), not the full document schema. */
const probeAjv = new Ajv({ allErrors: true, strict: false });
const validateProbe = probeAjv.compile(PROBE_SCHEMA);

function validateProbeOutput(parsed: unknown): { valid: boolean; errors: { path: string; message: string }[] } {
  const ok = validateProbe(parsed);
  if (ok) return { valid: true, errors: [] };
  return {
    valid: false,
    errors: (validateProbe.errors ?? []).map((e) => ({
      path: e.instancePath || "/",
      message: e.message ?? "invalid",
    })),
  };
}

const cache = new Map<string, ProbeResult>();
const inFlight = new Map<string, Promise<ProbeResult>>();

export function getCachedProbe(model: string, url = env.ollamaUrl): ProbeResult | undefined {
  return cache.get(url + "/" + model);
}

export function hasCachedProbe(model: string): boolean {
  return getCachedProbe(model) !== undefined;
}

/**
 * Probe a model for structured-output capability. Deduplicated per model
 * (concurrent callers share one in-flight probe). Never throws — failures are
 * recorded and returned so callers stay resilient.
 */
export function probeModel(model: string, baseUrl?: string): Promise<ProbeResult> {
  const key = (baseUrl ?? env.ollamaUrl) + "/" + model;
  const existing = cache.get(key);
  if (existing) return Promise.resolve(existing);
  const pending = inFlight.get(key);
  if (pending) return pending;

  const p = (async (): Promise<ProbeResult> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.probeTimeoutMs);
    try {
      const res = await chat({
        model,
        messages: [
          { role: "system", content: PROBE_SYSTEM },
          { role: "user", content: PROBE_USER },
        ],
        format: PROBE_SCHEMA,
        temperature: 0,
        numCtx: 4096,
        // 256 truncated verbose models mid-JSON (done_reason: "length" ->
        // "model output was not valid JSON" -> gate miscalibrated). 1024 is
        // still a tiny budget but survives the wordiest emitter.
        numPredict: 1024,
        keepAlive: "1m",
        signal: controller.signal,
        timeoutMs: env.probeTimeoutMs,
        settingsOllamaUrl: baseUrl,
      });

      let parsed: unknown;
      try {
        parsed = JSON.parse(res.content);
      } catch {
        const result: ProbeResult = {
          probed: true,
          structuredOutputOk: false,
          error: "model output was not valid JSON",
          probedAt: new Date().toISOString(),
        };
        cache.set(key, result);
        return result;
      }

      // The gate tests the STRUCTURED-OUTPUT capability PRD §6.1 cares about:
      // can the model emit JSON conforming to the schema it was given via
      // `format`? Validating against the full document schema here would test
      // something else (complete-document fidelity) and miscalibrate the gate —
      // a model can satisfy the probe schema yet omit optional document fields.
      const validation = validateProbeOutput(parsed);
      const result: ProbeResult = {
        probed: true,
        structuredOutputOk: validation.valid,
        error: validation.valid ? undefined : validation.errors.slice(0, 3).map((e) => `${e.path}: ${e.message}`).join("; "),
        probedAt: new Date().toISOString(),
      };
      cache.set(key, result);
      return result;
    } catch (err) {
      const result: ProbeResult = {
        probed: true,
        structuredOutputOk: false,
        error: err instanceof Error ? err.message : String(err),
        probedAt: new Date().toISOString(),
      };
      cache.set(key, result);
      return result;
    } finally {
      clearTimeout(timer);
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, p);
  return p;
}

/** Merge cached probe state onto a plain model list (no new probing). */
export function withProbeState(models: { name: string; size?: number }[]): OllamaModelDetail[] {
  return models.map((m) => {
    const p = getCachedProbe(m.name);
    return {
      name: m.name,
      size: m.size,
      probed: p !== undefined,
      structuredOutputOk: p?.structuredOutputOk,
      probeError: p?.error,
      probedAt: p?.probedAt,
    };
  });
}

/** Test hook: clear the probe cache. */
export function clearProbeCache(): void {
  cache.clear();
  inFlight.clear();
}
