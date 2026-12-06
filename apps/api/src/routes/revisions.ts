import { Router } from "express";
import { revisionsRepo } from "../db/index.js";

export const revisionsRouter = Router();

/**
 * GET /api/revisions/:id — retrieve an exact revision by its UUID id.
 * The document is included (RevisionSummary.document); 404 via the global
 * handler when the revision does not exist.
 */
revisionsRouter.get("/:id", async (req, res) => {
  const revision = await revisionsRepo.getRevisionById(req.params.id!);
  if (!revision) {
    res.status(404).json({ error: { code: "not_found", message: `revision ${req.params.id} not found` } });
    return;
  }
  res.json(revision);
});