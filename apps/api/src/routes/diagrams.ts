import { Router, type RequestHandler } from "express";
import type { DiagramDocument } from "@smart-diagram/shared";
import { diagramsRepo, revisionsRepo } from "../db/index.js";
import { validateDocument } from "../validation.js";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";

export const diagramsRouter = Router();

/**
 * Routers here register each handler under both the PRD prefix (/api/v1) and
 * the legacy unprefixed path (/api). Express strips the mount prefix before a
 * router sees the URL, so full paths are required. See paths.ts.
 */
function both(method: "get" | "post" | "patch" | "delete", suffix: string, handler: RequestHandler): void {
  diagramsRouter[method](`${API_PREFIX}${suffix}`, handler);
  diagramsRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

// GET/POST /api/v1/diagrams?projectId=... — list (optionally filtered) / create.
both("get", "/diagrams", async (req, res) => {
  const projectId = typeof req.query.projectId === "string" ? req.query.projectId : undefined;
  const diagrams = await diagramsRepo.listDiagrams(projectId);
  res.json({ diagrams });
});

both("post", "/diagrams", async (req, res) => {
  const diagram = await diagramsRepo.createDiagram(req.body ?? {});
  res.status(201).json(diagram);
});

// PRD §8: GET/POST /projects/:id/diagrams — the canonical nested form.
export const projectDiagramsRouter = Router({ mergeParams: true });

function projectIdParam(req: { params: Record<string, string | undefined> }): string | undefined {
  return req.params.id;
}

function bothNested(method: "get" | "post", suffix: string, handler: RequestHandler): void {
  projectDiagramsRouter[method](`${API_PREFIX}${suffix}`, handler);
  projectDiagramsRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

bothNested("get", "/projects/:id/diagrams", async (req, res) => {
  const diagrams = await diagramsRepo.listDiagrams(projectIdParam(req));
  res.json({ diagrams });
});

bothNested("post", "/projects/:id/diagrams", async (req, res) => {
  const diagram = await diagramsRepo.createDiagram({ ...(req.body ?? {}), projectId: projectIdParam(req) });
  res.status(201).json(diagram);
});

both("get", "/diagrams/:id", async (req, res) => {
  const diagram = await diagramsRepo.getDiagram(req.params.id!);
  if (!diagram) {
    res.status(404).json({ error: { code: "not_found", message: `diagram ${req.params.id} not found` } });
    return;
  }
  res.json(diagram);
});

both("patch", "/diagrams/:id", async (req, res) => {
  const diagram = await diagramsRepo.updateDiagram(req.params.id!, req.body ?? {});
  if (!diagram) {
    res.status(404).json({ error: { code: "not_found", message: `diagram ${req.params.id} not found` } });
    return;
  }
  res.json(diagram);
});

both("delete", "/diagrams/:id", async (req, res) => {
  const ok = await diagramsRepo.deleteDiagram(req.params.id!);
  if (!ok) {
    res.status(404).json({ error: { code: "not_found", message: `diagram ${req.params.id} not found` } });
    return;
  }
  res.status(204).end();
});

// GET /api/v1/diagrams/:id/revisions — revision history (newest first).
both("get", "/diagrams/:id/revisions", async (req, res) => {
  const diagram = await diagramsRepo.getDiagram(req.params.id!);
  if (!diagram) {
    res.status(404).json({ error: { code: "not_found", message: `diagram ${req.params.id} not found` } });
    return;
  }
  const revisions = await revisionsRepo.listRevisions(diagram.id);
  res.json({ revisions });
});

// GET /api/v1/diagrams/:id/revisions/:rev — exact revision (by number or UUID id).
both("get", "/diagrams/:id/revisions/:rev", async (req, res) => {
  const { id, rev } = req.params;
  const revNo = revisionsRepo.parseRevisionNo(rev!);
  const revision =
    revNo !== undefined ? await revisionsRepo.getRevision(id!, revNo) : await revisionsRepo.getRevisionById(rev!);
  if (!revision) {
    res.status(404).json({ error: { code: "not_found", message: `revision ${rev} not found` } });
    return;
  }
  res.json(revision);
});

/**
 * POST /api/v1/diagrams/:id/revisions — save a validated canonical document.
 * Body: { document?, baseRevisionId?, changeSummary?, source? }.
 * 400 when the document fails AJV validation; 409 when baseRevisionId does not
 * match the diagram's current revision (StaleRevisionError).
 */
both("post", "/diagrams/:id/revisions", async (req, res) => {
  const body = (req.body ?? {}) as { document?: unknown; baseRevisionId?: unknown; changeSummary?: unknown; source?: unknown };
  const document = (body.document ?? req.body ?? {}) as Record<string, unknown>;
  const result = validateDocument(document);
  if (!result.valid) {
    res.status(400).json({ error: { code: "validation_failed", message: "document failed schema validation", details: result.errors } });
    return;
  }
  const baseRevisionId = typeof body.baseRevisionId === "string" ? body.baseRevisionId : undefined;
  const revision = await revisionsRepo.createRevision(req.params.id!, document as unknown as DiagramDocument, {
    baseRevisionId: body.baseRevisionId === null ? null : baseRevisionId,
    changeSummary: typeof body.changeSummary === "string" ? body.changeSummary : undefined,
    source: typeof body.source === "string" ? body.source : undefined,
  });
  const diagram = await diagramsRepo.getDiagram(req.params.id!);
  res.status(201).json({ revision, diagram });
});

// POST /api/v1/diagrams/:id/restore — restore a historical revision as a new
// revision (append-only; history is never rewritten).
both("post", "/diagrams/:id/restore", async (req, res) => {
  const { id } = req.params;
  const body = (req.body ?? {}) as { revision?: unknown; revisionId?: unknown; baseRevisionId?: unknown };
  const raw =
    typeof body.revision === "string"
      ? body.revision
      : typeof body.revision === "number"
        ? String(body.revision)
        : typeof body.revisionId === "string"
          ? body.revisionId
          : undefined;
  if (!raw) {
    res.status(400).json({ error: { code: "invalid_request", message: "body must include revision (number) or revisionId (uuid)" } });
    return;
  }

  const revNo = revisionsRepo.parseRevisionNo(raw);
  const source =
    revNo !== undefined ? await revisionsRepo.getRevision(id!, revNo) : await revisionsRepo.getRevisionById(raw);
  if (!source) {
    res.status(404).json({ error: { code: "not_found", message: `revision ${raw} not found` } });
    return;
  }
  if (source.diagramId !== id) {
    res.status(404).json({ error: { code: "not_found", message: `revision ${raw} does not belong to diagram ${id}` } });
    return;
  }

  // Optional optimistic concurrency: only restore when the diagram is still at
  // the revision the client believes is current.
  const diagram = await diagramsRepo.getDiagram(id!);
  if (!diagram) {
    res.status(404).json({ error: { code: "not_found", message: `diagram ${id} not found` } });
    return;
  }
  if (typeof body.baseRevisionId === "string" && body.baseRevisionId !== diagram.latestRevisionId) {
    res.status(409).json({ error: { code: "stale_revision", message: "diagram has a newer revision; reload before restoring" } });
    return;
  }

  const revision = await revisionsRepo.createRevision(id!, source.document as DiagramDocument, {
    baseRevisionId: diagram.latestRevisionId,
    changeSummary: `restore of revision ${source.id}`,
    source: "restore",
  });
  const updated = await diagramsRepo.getDiagram(id!);
  res.status(201).json({ revision, diagram: updated });
});

// POST /api/v1/diagrams/:id/validate — AJV validation of a candidate document.
both("post", "/diagrams/:id/validate", (req, res) => {
  const result = validateDocument(req.body);
  res.json(result);
});
