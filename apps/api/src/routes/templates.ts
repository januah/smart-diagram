/**
 * FR-15 templates + icon library routes (PRD §8).
 *
 * GET /api/v1/templates          — full catalog summaries
 * GET /api/v1/templates?q=&category= — filtered/searched summaries
 * GET /api/v1/templates/:id      — template with its document skeleton
 * GET /api/v1/icons              — full icon library
 * GET /api/v1/icons?q=&category= — searched icons
 *
 * Templates are static shared-package content (no DB state), so these routes
 * are read-only and cache-friendly. Full paths are registered under both the
 * PRD prefix and the legacy /api form (see paths.ts).
 */
import { Router } from "express";
import {
  ICON_CATEGORIES,
  searchIcons,
  searchTemplates,
  templateCatalog,
  getTemplate,
  TEMPLATE_CATEGORIES,
  type IconCategory,
  type TemplateCategory,
} from "@smart-diagram/shared";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";

export const templatesRouter = Router();

function both(method: "get", suffix: string, handler: (req: import("express").Request, res: import("express").Response) => void): void {
  templatesRouter[method](`${API_PREFIX}${suffix}`, handler);
  templatesRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

function isTemplateCategory(value: string): value is TemplateCategory {
  return (TEMPLATE_CATEGORIES as readonly string[]).includes(value);
}

function isIconCategory(value: string): value is IconCategory {
  return (ICON_CATEGORIES as readonly string[]).includes(value);
}

both("get", "/templates", (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q : "";
  const categoryRaw = typeof req.query.category === "string" ? req.query.category : undefined;
  const category = categoryRaw && isTemplateCategory(categoryRaw) ? categoryRaw : undefined;
  res.json({ templates: searchTemplates(q, category) });
});

both("get", "/templates/:id", (req, res) => {
  try {
    res.json({ template: getTemplate(req.params.id!) });
  } catch {
    res.status(404).json({ error: { code: "not_found", message: `template ${req.params.id} not found` } });
  }
});

both("get", "/icons", (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q : "";
  const categoryRaw = typeof req.query.category === "string" ? req.query.category : undefined;
  const category = categoryRaw && isIconCategory(categoryRaw) ? categoryRaw : undefined;
  res.json({ icons: searchIcons(q, category) });
});
