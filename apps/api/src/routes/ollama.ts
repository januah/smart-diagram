/**
 * Ollama + settings routes (PRD §8).
 *
 *   GET /api/ollama/models      -> installed models with capability probe status
 *   GET /api/ollama/capabilities-> active model capability probe result
 *   GET  /api/ollama/settings   -> allowed settings
 *   PATCH /api/ollama/settings  -> validate + persist settings patch
 *
 * Probe results are cached in memory (../ollama/probe.ts). /models stays fast
 * and never blocks on probing: cached probe state is merged onto the tags list;
 * probing for uncached models is kicked off in the background and visible on
 * subsequent requests.
 */

import { Router, type Request, type Response } from "express";
import { listModels } from "../ollama/client.js";
import { getCachedProbe, probeModel } from "../ollama/probe.js";
import { getSettings, patchSettings } from "../ollama/settings-store.js";
import { env } from "../env.js";
import type { OllamaModelDetail } from "@smart-diagram/shared";

export const ollamaRouter = Router();

// In-flight background probes, keyed by model name (dedup).
const probing = new Map<string, Promise<void>>();

function backgroundProbe(model: string): void {
  if (probing.has(model) || getCachedProbe(model)) return;
  const p = probeModel(model)
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => probing.delete(model));
  probing.set(model, p);
}

ollamaRouter.get("/models", async (_req: Request, res: Response) => {
  try {
    const { models } = await listModels(undefined, 5_000);
    const settings = getSettings();
    const detail: OllamaModelDetail[] = models.map((m) => {
      const probe = getCachedProbe(m.name);
      return {
        name: m.name,
        size: m.size,
        probed: probe !== undefined,
        structuredOutputOk: probe?.structuredOutputOk,
        probeError: probe?.error,
        probedAt: probe?.probedAt,
      };
    });

    // Kick off background probes for models not yet probed (bounded: only the
    // active model + at most 3 others per request, so /models stays fast).
    const active = settings.activeModel;
    const candidates = detail.filter((m) => !m.probed).slice(0, 4);
    if (active && !detail.some((m) => m.name === active && m.probed)) {
      backgroundProbe(active);
    }
    for (const m of candidates) backgroundProbe(m.name);

    res.json({ available: true, url: settings.ollamaUrl, models: detail });
  } catch {
    res.status(503).json({
      error: { code: "ollama_unavailable", message: `Cannot reach Ollama at ${env.ollamaUrl}` },
    });
  }
});

ollamaRouter.get("/capabilities", async (_req: Request, res: Response) => {
  const settings = getSettings();
  const model = settings.activeModel;
  if (!model) {
    res.json({
      available: false,
      url: settings.ollamaUrl,
      activeModel: null,
      probed: false,
      message: "No active model configured; set activeModel via PATCH /api/ollama/settings",
    });
    return;
  }
  try {
    const result = await probeModel(model, settings.ollamaUrl);
    res.json({
      available: true,
      url: settings.ollamaUrl,
      activeModel: model,
      probed: result.probed,
      structuredOutputOk: result.structuredOutputOk,
      error: result.error,
    });
  } catch (e) {
    res.status(503).json({
      available: false,
      url: settings.ollamaUrl,
      activeModel: model,
      probed: false,
      error: e instanceof Error ? e.message : String(e),
    });
  }
});

ollamaRouter.get("/settings", (_req: Request, res: Response) => {
  res.json(getSettings());
});

ollamaRouter.patch("/settings", (req: Request, res: Response) => {
  const body = req.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).json({ error: { code: "invalid_request", message: "settings patch must be a JSON object" } });
    return;
  }
  const result = patchSettings(body as Record<string, unknown>);
  if (result.error) {
    res.status(400).json({ error: { code: "invalid_settings", message: result.error } });
    return;
  }
  res.json(result.settings);
});