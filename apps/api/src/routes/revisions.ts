import { Router, type RequestHandler } from "express";
import { revisionsRepo } from "../db/index.js";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";

export const revisionsRouter = Router();

/**
 * Routers here register each handler under both the PRD prefix (/api/v1) and
 * the legacy unprefixed path (/api). Express strips the mount prefix before a
 * router sees the URL, so full paths are required. See paths.ts.
 */
function both(method: "get" | "post" | "patch" | "delete", suffix: string, handler: RequestHandler): void {
  revisionsRouter[method](`${API_PREFIX}${suffix}`, handler);
  revisionsRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

/**
 * GET /api/v1/revisions/:id — retrieve an exact revision by its UUID id.
 * The document is included (RevisionSummary.document); 404 via the global
 * handler when the revision does not exist.
 */
both("get", "/revisions/:id", async (req, res) => {
  const revision = await revisionsRepo.getRevisionById(req.params.id!);
  if (!revision) {
    res.status(404).json({ error: { code: "not_found", message: `revision ${req.params.id} not found` } });
    return;
  }
  res.json(revision);
});