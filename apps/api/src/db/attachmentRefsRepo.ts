import type { PoolClient } from "pg";
import { getPool } from "./pool.js";

/**
 * Attachment reference tracking (PRD §8: "Remove attachment subject to
 * reference policy"). Records which attachments a diagram revision was
 * generated from, so DELETE /attachments/:id can refuse (409) while a
 * revision still references the attachment.
 *
 * Writes are idempotent (ON CONFLICT DO NOTHING): a revision references an
 * attachment at most once. Rows disappear automatically via FK cascades when
 * the attachment or the revision is deleted.
 */

export async function recordReferences(
  attachmentIds: readonly string[],
  diagramId: string,
  revisionId: string,
  client?: PoolClient,
): Promise<void> {
  const ids = [...new Set(attachmentIds)];
  if (ids.length === 0) return;
  const pool = client ?? getPool();
  for (const attachmentId of ids) {
    await pool.query(
      `INSERT INTO attachment_references (attachment_id, diagram_id, revision_id)
       VALUES ($1, $2, $3)
       ON CONFLICT (attachment_id, revision_id) DO NOTHING`,
      [attachmentId, diagramId, revisionId],
    );
  }
}

/** Number of revision rows that reference the attachment (policy check). */
export async function countReferences(attachmentId: string): Promise<number> {
  const { rows } = await getPool().query<{ count: string }>(
    "SELECT count(*)::text AS count FROM attachment_references WHERE attachment_id = $1",
    [attachmentId],
  );
  return Number(rows[0]?.count ?? 0);
}

/** Diagram ids that reference the attachment (for error messages). */
export async function referencingDiagramIds(attachmentId: string, limit = 5): Promise<string[]> {
  const { rows } = await getPool().query<{ diagram_id: string }>(
    "SELECT DISTINCT diagram_id FROM attachment_references WHERE attachment_id = $1 LIMIT $2",
    [attachmentId, limit],
  );
  return rows.map((r) => r.diagram_id);
}
