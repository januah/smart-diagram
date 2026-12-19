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

import { Router, type Request, type Response, type RequestHandler } from "express";
import { listModels } from "../ollama/client.js";
import { getCachedProbe, probeModel } from "../ollama/probe.js";
import { getSettings, patchSettings } from "../ollama/settings-store.js";
import { env, normalizeLlmBaseUrl } from "../env.js";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";
import type { OllamaModelDetail } from "@smart-diagram/shared";

export const ollamaRouter = Router();

/**
 * Routers here register each handler under both the PRD prefix (/api/v1) and
 * the legacy unprefixed path (/api). Express strips the mount prefix before a
 * router sees the URL, so full paths are required. See paths.ts.
 */
function both(method: "get" | "post" | "patch" | "delete", suffix: string, handler: RequestHandler): void {
  ollamaRouter[method](`${API_PREFIX}${suffix}`, handler);
  ollamaRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

// In-flight background probes, keyed by model name (dedup).
const probing = new Map<string, Promise<void>>();

function backgroundProbe(model: string): void {
  if (probing.has(model) || getCachedProbe(model, getSettings().ollamaUrl)) return;
  const p = probeModel(model, getSettings().ollamaUrl)
    .then(() => undefined)
    .catch(() => undefined)
    .finally(() => probing.delete(model));
  probing.set(model, p);
}

const handleModels = async (_req: Request, res: Response): Promise<void> => {
  try {
    const settings = getSettings();
    const { models } = await listModels(settings.ollamaUrl, 5_000);
    const detail: OllamaModelDetail[] = models.map((m) => {
      const probe = getCachedProbe(m.name, settings.ollamaUrl);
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
      error: { code: "ollama_unavailable", message: `Cannot reach Ollama at ${getSettings().ollamaUrl}` },
    });
  }
};

both("get", "/ollama/models", handleModels);

both("post", "/ollama/test", async (req, res) => {
  try {
    const raw = typeof req.body?.ollamaUrl === "string" ? req.body.ollamaUrl.trim() : "";
    const normalized = raw.startsWith("//") ? `https:${raw}` : raw;
    const url = new URL(normalized);
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    const envUrl = new URL(env.ollamaUrl);
    const llmUrl = env.llmBaseUrl ? new URL(env.llmBaseUrl) : null;
    const configuredOrigin =
      url.origin === envUrl.origin || (llmUrl !== null && url.origin === llmUrl.origin);
    const cleanPath = url.pathname.replace(/\/+$/, "");
    const allowedPath =
      cleanPath === "" ||
      cleanPath === "/" ||
      cleanPath === "/v1" ||
      (configuredOrigin &&
        (cleanPath === normalizeLlmBaseUrl(url.href).replace(url.origin, "") ||
          /^\/v1(\/chat\/completions|\/models)?$/i.test(cleanPath)));
    if (
      (!local && !configuredOrigin) ||
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      !allowedPath ||
      url.search ||
      url.hash
    ) {
      res.status(400).json({ error: { code: "invalid_url", message: "Use a local Ollama server or the configured LLM endpoint." } });
      return;
    }
    const targetBase = normalizeLlmBaseUrl(url.href);
    const { models } = await listModels(targetBase || url.origin);
    res.json({ count: models.length });
  } catch {
    res.status(503).json({ error: { code: "unavailable", message: "Check the server address and port." } });
  }
});

both("get", "/ollama/capabilities", async (_req: Request, res: Response) => {
  const settings = getSettings();
  const model = settings.activeModel;
  if (!model) {
    res.json({
      available: false,
      url: settings.ollamaUrl,
      activeModel: null,
      probed: false,
      message: "No active model configured; set activeModel via PATCH /api/v1/ollama/settings",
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

const handleGetSettings = (_req: Request, res: Response): void => {
  res.json(getSettings());
};

const handlePatchSettings = (req: Request, res: Response): void => {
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
};

both("get", "/ollama/settings", handleGetSettings);
both("patch", "/ollama/settings", handlePatchSettings);

// PRD §8 lists GET /models and GET/PATCH /settings as top-level paths, and the
// web client (apps/web/src/api/client.ts) calls exactly those. Alias them onto
// the same handlers so both shapes resolve.
ollamaRouter.get(`${API_PREFIX}/models`, handleModels);
ollamaRouter.get(`${LEGACY_PREFIX}/models`, handleModels);
ollamaRouter.get(`${API_PREFIX}/settings`, handleGetSettings);
ollamaRouter.get(`${LEGACY_PREFIX}/settings`, handleGetSettings);
ollamaRouter.patch(`${API_PREFIX}/settings`, handlePatchSettings);
ollamaRouter.patch(`${LEGACY_PREFIX}/settings`, handlePatchSettings);
