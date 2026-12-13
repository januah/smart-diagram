import { randomUUID } from "node:crypto";
import type { DiagramDocument, RevisionSummary } from "@smart-diagram/shared";
import { getPool, withTransaction } from "./pool.js";
import { documentAttachmentIds } from "../validation.js";
import { recordReferences } from "./attachmentRefsRepo.js";

/**
 * Revisions repository (PRD §8): append-only revision history with optimistic
 * baseRevisionId checks (409 on stale).
 */

export class StaleRevisionError extends Error {
  constructor(message = "stale revision") {
    super(message);
    this.name = "StaleRevisionError";
  }
}

export class DiagramNotFoundError extends Error {
  constructor() {
    super("diagram not found");
    this.name = "DiagramNotFoundError";
  }
}

interface RevisionRow {
  id: string;
  diagram_id: string;
  revision_no: number;
  parent_revision_id: string | null;
  document_json: DiagramDocument;
  change_summary: string | null;
  source: string | null;
  created_at: Date;
}

function toSummary(row: RevisionRow): RevisionSummary {
  return {
    id: row.id,
    diagramId: row.diagram_id,
    revisionNo: row.revision_no,
    changeSummary: row.change_summary ?? undefined,
    createdAt: row.created_at.toISOString(),
  };
}

/**
 * Parse a route `:rev` parameter into a per-diagram revision number
 * (1-based). Accepts a numeric string; non-numeric values return undefined so
 * callers can 404.
 */
export function parseRevisionNo(raw: string): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export async function listRevisions(diagramId: string): Promise<RevisionSummary[]> {
  const { rows } = await getPool().query<RevisionRow>(
    `SELECT id, diagram_id, revision_no, parent_revision_id, document_json, change_summary, source, created_at
     FROM diagram_revisions
     WHERE diagram_id = $1
     ORDER BY revision_no DESC`,
    [diagramId],
  );
  return rows.map(toSummary);
}

/** Look up a revision by its UUID id (any diagram). */
export async function getRevisionById(revisionId: string): Promise<RevisionSummary | undefined> {
  const { rows } = await getPool().query<RevisionRow>(
    `SELECT id, diagram_id, revision_no, parent_revision_id, document_json, change_summary, source, created_at
     FROM diagram_revisions
     WHERE id = $1`,
    [revisionId],
  );
  if (!rows[0]) return undefined;
  return { ...toSummary(rows[0]), document: rows[0].document_json };
}

export async function getRevision(diagramId: string, revisionNo: number): Promise<RevisionSummary | undefined> {
  const { rows } = await getPool().query<RevisionRow>(
    `SELECT id, diagram_id, revision_no, parent_revision_id, document_json, change_summary, source, created_at
     FROM diagram_revisions
     WHERE diagram_id = $1 AND revision_no = $2`,
    [diagramId, revisionNo],
  );
  if (!rows[0]) return undefined;
  return { ...toSummary(rows[0]), document: rows[0].document_json };
}

/**
 * Append a new revision. baseRevisionId: undefined skips the check; otherwise
 * must equal the diagram's current revision (throws StaleRevisionError).
 */
export async function createRevision(
  diagramId: string,
  document: DiagramDocument,
  opts: { baseRevisionId?: string | null; changeSummary?: string; source?: string } = {},
): Promise<RevisionSummary> {
  return withTransaction(async (client) => {
    const diag = await client.query<{ id: string; current_revision_id: string | null }>(
      "SELECT id, current_revision_id FROM diagrams WHERE id = $1 FOR UPDATE",
      [diagramId],
    );
    if ((diag.rowCount ?? 0) === 0) throw new DiagramNotFoundError();

    const current = diag.rows[0]?.current_revision_id ?? null;
    if (opts.baseRevisionId !== undefined && opts.baseRevisionId !== current) {
      throw new StaleRevisionError();
    }

    const next = await client.query<{ next_no: number }>(
      `SELECT coalesce(max(revision_no), 0) + 1 AS next_no
       FROM diagram_revisions WHERE diagram_id = $1`,
      [diagramId],
    );
    const revisionNo = next.rows[0]?.next_no ?? 1;
    const id = randomUUID();

    const parentRow = current
      ? await client.query<{ id: string }>(
          "SELECT id FROM diagram_revisions WHERE id = $1 AND diagram_id = $2",
          [current, diagramId],
        )
      : { rows: [] as { id: string }[] };
    const parentRevisionId = parentRow.rows[0]?.id ?? null;

    await client.query(
      `INSERT INTO diagram_revisions
         (id, diagram_id, revision_no, parent_revision_id, document_json, change_summary, source)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
      [
        id,
        diagramId,
        revisionNo,
        parentRevisionId,
        JSON.stringify(document),
        opts.changeSummary ?? null,
        opts.source ?? null,
      ],
    );

    await client.query(
      `UPDATE diagrams
       SET current_revision_id = $2, type = $3, status = 'validated', updated_at = now()
       WHERE id = $1`,
      [diagramId, id, document.diagram.type],
    );

    // Attachment reference policy (PRD §8): record which attachments this
    // revision was generated from, so DELETE /attachments/:id can 409 while a
    // revision still references the attachment. Uses the same transaction as
    // the revision insert so a rollback cannot leave dangling references.
    const attachmentIds = documentAttachmentIds(document);
    if (attachmentIds.length > 0) {
      await recordReferences(attachmentIds, diagramId, id, client);
    }

    return { id, diagramId, createdAt: new Date().toISOString() };
  });
}
