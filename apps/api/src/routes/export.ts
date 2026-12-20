import { Router, type RequestHandler } from "express";
import { documentToSql, type DiagramDocument, type SqlDialect } from "@smart-diagram/shared";
import * as diagramsRepo from "../db/diagramsRepo.js";
import { RenderError, renderDocumentToSvg } from "../exports/renderSvg.js";
import { EXCALIDRAW_CONTENT_TYPE, renderDocumentToExcalidraw } from "../exports/excalidraw.js";
import { svgToPng } from "../exports/rasterize.js";
import { buildImagePdf } from "../exports/pdf.js";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";

/**
 * Export route (PRD §8: POST /diagrams/:id/export — "Export specified
 * revision, format, theme and bounds"; FR-08: SVG, PNG 1x/2x/3x, PDF, JSON).
 *
 * Server-side deterministic rendering (PRD §11 Phase 2):
 *   - svg -> image/svg+xml, ELK-layered geometry, PRD §4.2 tokens
 *   - png -> image/png, scale 1/2/3 via ?scale= (pure-JS rasterizer)
 *   - pdf -> application/pdf, rasterized at 2x embedded on one page
 *   - json -> application/json, the stored canonical document
 *
 * No headless browser, no network access: rendering is pure JS (elkjs +
 * pngjs), keeping the API offline-capable (PRD AC-09).
 */

export const exportRouter = Router();

/**
 * Routers here register each handler under both the PRD prefix (/api/v1) and
 * the legacy unprefixed path (/api). Express strips the mount prefix before a
 * router sees the URL, so full paths are required. See paths.ts.
 */
function both(method: "get" | "post" | "patch" | "delete", suffix: string, handler: RequestHandler): void {
  exportRouter[method](`${API_PREFIX}${suffix}`, handler);
  exportRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

const FORMATS = new Set(["svg", "png", "pdf", "json", "excalidraw", "sql"]);
const SQL_DIALECTS = new Set<SqlDialect>(["postgresql", "mysql", "sqlite"]);
const SCALES = new Set([1, 2, 3]);

interface ExportRequest {
  revisionId?: string;
  format?: string;
  theme?: string;
  bounds?: unknown;
  scale?: unknown;
  /** Optional scope: export only the given group, its child groups, and contained nodes/edges. */
  groupId?: string;
  /** Include the semantic legend bar in SVG/PNG/PDF exports (default true). */
  includeLegend?: boolean;
  /** Render `layered` diagrams in 3D isometric stacked-slab view (default false). */
  view3d?: boolean;
  /** SQL dialect for ERD SQL script export (default "postgresql"). */
  sqlDialect?: string;
}

/** Narrow a canonical document to a single group subtree (for scoped exports). */
function scopeDocumentToGroup(doc: DiagramDocument, groupId: string): DiagramDocument | null {
  if (!doc.groups.some((g) => g.id === groupId)) return null;
  const keepGroups = new Set<string>([groupId]);
  let added = true;
  while (added) {
    added = false;
    for (const g of doc.groups) {
      if (g.parentId && keepGroups.has(g.parentId) && !keepGroups.has(g.id)) {
        keepGroups.add(g.id);
        added = true;
      }
    }
  }
  const nodes = doc.nodes.filter((n) => n.groupId && keepGroups.has(n.groupId));
  const keepNodes = new Set(nodes.map((n) => n.id));
  const groups = doc.groups
    .filter((g) => keepGroups.has(g.id))
    .map((g) => (g.id === groupId ? { ...g, parentId: undefined } : g));
  const edges = doc.edges.filter((e) => keepNodes.has(e.source) && keepNodes.has(e.target));
  const keepEdges = new Set(edges.map((e) => e.id));
  const pins = (doc.layout?.pins ?? []).filter(
    (p) =>
      (p.nodeId && keepNodes.has(p.nodeId)) ||
      (p.edgeId && keepEdges.has(p.edgeId)) ||
      (p.groupId && keepGroups.has(p.groupId)),
  );
  return {
    ...doc,
    groups,
    nodes,
    edges,
    layout: { ...doc.layout, pins },
  };
}

/** Validate bounds: { x, y, width, height } with positive width/height. */
function validateBounds(bounds: unknown): { valid: boolean; message?: string } {
  if (bounds === undefined || bounds === null) return { valid: true };
  if (typeof bounds !== "object" || Array.isArray(bounds)) {
    return { valid: false, message: "bounds must be an object {x,y,width,height}" };
  }
  const b = bounds as Record<string, unknown>;
  for (const key of ["x", "y", "width", "height"] as const) {
    const v = b[key];
    if (v === undefined || v === null) continue; // partial bounds allowed
    if (typeof v !== "number" || !Number.isFinite(v)) {
      return { valid: false, message: `bounds.${key} must be a finite number` };
    }
  }
  if (b["width"] !== undefined && typeof b["width"] === "number" && b["width"] <= 0) {
    return { valid: false, message: "bounds.width must be > 0" };
  }
  if (b["height"] !== undefined && typeof b["height"] === "number" && b["height"] <= 0) {
    return { valid: false, message: "bounds.height must be > 0" };
  }
  return { valid: true };
}

both("post", "/diagrams/:id/export", async (req, res, next) => {
  try {
    const body = (req.body ?? {}) as ExportRequest;
    const format = typeof body.format === "string" ? body.format.toLowerCase() : undefined;

    if (!format || !FORMATS.has(format)) {
      res.status(400).json({
        error: {
          code: "invalid_request",
          message: `format must be one of ${[...FORMATS].join(", ")}`,
          details: [{ path: "/format", code: "invalid_enum", message: `unsupported format: ${String(body.format)}` }],
        },
      });
      return;
    }

    const boundsCheck = validateBounds(body.bounds);
    if (!boundsCheck.valid) {
      res.status(400).json({
        error: {
          code: "invalid_request",
          message: boundsCheck.message ?? "invalid bounds",
          details: [{ path: "/bounds", code: "invalid_bounds", message: boundsCheck.message ?? "" }],
        },
      });
      return;
    }

    const summary = await diagramsRepo.getDiagram(req.params.id!);
    if (!summary) {
      res.status(404).json({ error: { code: "not_found", message: `diagram ${req.params.id} not found` } });
      return;
    }

    // Resolve the requested document: explicit revision, else current revision.
    let document: DiagramDocument | undefined;
    if (body.revisionId) {
      document = await fetchDocumentById(body.revisionId, summary.id);
      if (!document) {
        res
          .status(404)
          .json({ error: { code: "not_found", message: `revision ${body.revisionId} not found for diagram ${summary.id}` } });
        return;
      }
    } else if (summary.latestRevisionId) {
      document = await fetchDocumentById(summary.latestRevisionId, summary.id);
    }

    if (!document) {
      res.status(409).json({
        error: { code: "no_revision", message: `diagram ${summary.id} has no saved revision to export` },
      });
      return;
    }

    const resolvedRevisionId = body.revisionId ?? summary.latestRevisionId ?? null;
    let exportDoc = document;
    let groupSlug = "";
    if (typeof body.groupId === "string" && body.groupId.trim() !== "") {
      const targetGroupId = body.groupId.trim();
      const targetGroup = document.groups.find((g) => g.id === targetGroupId);
      const scoped = scopeDocumentToGroup(document, targetGroupId);
      if (!scoped) {
        res.status(404).json({
          error: { code: "not_found", message: `group ${targetGroupId} not found in diagram ${summary.id}` },
        });
        return;
      }
      if (scoped.nodes.length === 0) {
        res.status(400).json({
          error: { code: "invalid_request", message: `group ${targetGroupId} has no nodes to export` },
        });
        return;
      }
      exportDoc = scoped;
      groupSlug = `-${sanitizeFilename(targetGroup?.label ?? targetGroupId)}`;
    }

    const baseName = `${sanitizeFilename(summary.name)}${groupSlug}`;

    if (format === "json") {
      res.setHeader("content-disposition", `attachment; filename="${baseName}.json"`);
      res.json({ diagramId: summary.id, revisionId: resolvedRevisionId, format, document: exportDoc });
      return;
    }

    if (format === "excalidraw") {
      const excalidraw = await renderDocumentToExcalidraw(exportDoc);
      res.setHeader("content-type", `${EXCALIDRAW_CONTENT_TYPE}; charset=utf-8`);
      res.setHeader("content-disposition", `attachment; filename="${baseName}.excalidraw"`);
      res.send(excalidraw);
      return;
    }

    if (format === "sql") {
      if (exportDoc.diagram.type !== "erd") {
        res.status(400).json({
          error: {
            code: "invalid_request",
            message: "SQL script export is only supported for ERD diagrams",
          },
        });
        return;
      }
      const rawDialect = typeof body.sqlDialect === "string" ? body.sqlDialect.toLowerCase() : "postgresql";
      const dialect: SqlDialect = SQL_DIALECTS.has(rawDialect as SqlDialect)
        ? (rawDialect as SqlDialect)
        : "postgresql";
      const { sql } = documentToSql(exportDoc, { dialect });
      res.setHeader("content-type", "application/sql; charset=utf-8");
      res.setHeader("content-disposition", `attachment; filename="${baseName}.sql"`);
      res.send(sql);
      return;
    }

    const includeLegend = body.includeLegend !== false;
    const svg = await renderDocumentToSvg(exportDoc, {
      includeLegend,
      view3d: body.view3d === true,
    });

    if (format === "svg") {
      res.setHeader("content-type", "image/svg+xml");
      res.setHeader("content-disposition", `attachment; filename="${baseName}.svg"`);
      res.send(svg);
      return;
    }

    const scale = typeof body.scale === "number" && SCALES.has(body.scale) ? body.scale : 3;
    const png = svgToPng(svg, { scale });

    if (format === "png") {
      res.setHeader("content-type", "image/png");
      res.setHeader("content-disposition", `attachment; filename="${baseName}.png"`);
      res.send(png);
      return;
    }

    // format === "pdf": embed the rasterized image on one page.
    const pdf = buildImagePdf({
      png,
      width: pngWidth(svg, scale),
      height: pngHeight(svg, scale),
    });
    res.setHeader("content-type", "application/pdf");
    res.setHeader("content-disposition", `attachment; filename="${baseName}.pdf"`);
    res.send(pdf);
  } catch (err) {
    if (err instanceof RenderError) {
      res.status(422).json({ error: { code: "render_failed", message: err.message } });
      return;
    }
    next(err);
  }
});

/**
 * Build a Content-Disposition filename from an untrusted diagram name.
 *
 * Node rejects non-ASCII characters in header values, so anything outside
 * printable ASCII is replaced; the remainder is bounded and cannot be empty.
 */
function sanitizeFilename(name: string): string {
  const ascii = name.replace(/[^\x20-\x7E]/g, "-");
  return ascii
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "") || "diagram";
}

/** revisionsRepo.listRevisions summaries drop document_json; fetch it directly. */
async function fetchDocumentById(revisionId: string, diagramId: string): Promise<DiagramDocument | undefined> {
  const { getPool } = await import("../db/pool.js");
  const { rows } = await getPool().query<{ document_json: DiagramDocument }>(
    "SELECT document_json FROM diagram_revisions WHERE id = $1 AND diagram_id = $2",
    [revisionId, diagramId],
  );
  return rows[0]?.document_json;
}

/** Extract the intrinsic SVG width (device px) for PDF page sizing. */
function pngWidth(svg: string, scale: number): number {
  const m = /<svg[^>]*\bwidth="([\d.]+)"/.exec(svg);
  return Math.max(1, Math.round((m ? Number.parseFloat(m[1]!) : 960) * scale));
}

function pngHeight(svg: string, scale: number): number {
  const m = /<svg[^>]*\bheight="([\d.]+)"/.exec(svg);
  return Math.max(1, Math.round((m ? Number.parseFloat(m[1]!) : 560) * scale));
}
