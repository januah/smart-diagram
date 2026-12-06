import type { AttachmentSummary } from "@smart-diagram/shared";
import { getPool } from "../db/pool.js";

/**
 * Attachment persistence (PRD §7.1 `attachments` table: id, project_id,
 * filename, mime_type, byte_size, sha256, storage_key, extraction_status).
 *
 * The migration runner only picks up top-level `migrations/NNN_*.sql` files,
 * so the attachments table is created idempotently here rather than adding a
 * numbered migration that collides with other agents' scopes.
 */

export class AttachmentNotFoundError extends Error {
  constructor(message = "attachment not found") {
    super(message);
    this.name = "AttachmentNotFoundError";
  }
}

interface AttachmentRow {
  id: string;
  project_id: string;
  filename: string;
  mime_type: string;
  byte_size: string | number;
  created_at: Date;
}

let ensured: Promise<void> | null = null;

/** Idempotent CREATE TABLE for the attachments table (runs once per process). */
export function ensureAttachmentsSchema(): Promise<void> {
  if (!ensured) {
    ensured = (async () => {
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS attachments (
          id                 text PRIMARY KEY,
          project_id         text NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
          filename           text NOT NULL,
          mime_type          text NOT NULL,
          byte_size          bigint NOT NULL,
          sha256             text,
          storage_key        text NOT NULL,
          extraction_status  text NOT NULL DEFAULT 'pending',
          created_at         timestamptz NOT NULL DEFAULT now()
        )
      `);
      await getPool().query(
        "CREATE INDEX IF NOT EXISTS attachments_project_id_idx ON attachments (project_id)",
      );
    })().catch((err) => {
      ensured = null; // allow retry on next request
      throw err;
    });
  }
  return ensured;
}

function toSummary(row: AttachmentRow): AttachmentSummary {
  return {
    id: row.id,
    projectId: row.project_id,
    filename: row.filename,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    createdAt: row.created_at.toISOString(),
  };
}

export async function insertAttachment(input: {
  id: string;
  projectId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  sha256?: string;
  storageKey: string;
}): Promise<AttachmentSummary> {
  await ensureAttachmentsSchema();
  const { rows } = await getPool().query<AttachmentRow>(
    `INSERT INTO attachments (id, project_id, filename, mime_type, byte_size, sha256, storage_key)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, project_id, filename, mime_type, byte_size, created_at`,
    [input.id, input.projectId, input.filename, input.mimeType, input.byteSize, input.sha256 ?? null, input.storageKey],
  );
  return toSummary(rows[0]!);
}

export async function getAttachment(id: string): Promise<AttachmentSummary | undefined> {
  await ensureAttachmentsSchema();
  const { rows } = await getPool().query<AttachmentRow>(
    `SELECT id, project_id, filename, mime_type, byte_size, created_at
     FROM attachments WHERE id = $1`,
    [id],
  );
  return rows[0] ? toSummary(rows[0]) : undefined;
}

export async function getAttachmentStorageKey(id: string): Promise<string | undefined> {
  await ensureAttachmentsSchema();
  const { rows } = await getPool().query<{ storage_key: string }>(
    "SELECT storage_key FROM attachments WHERE id = $1",
    [id],
  );
  return rows[0]?.storage_key;
}

export async function listAttachments(projectId: string): Promise<AttachmentSummary[]> {
  await ensureAttachmentsSchema();
  const { rows } = await getPool().query<AttachmentRow>(
    `SELECT id, project_id, filename, mime_type, byte_size, created_at
     FROM attachments WHERE project_id = $1 ORDER BY created_at DESC`,
    [projectId],
  );
  return rows.map(toSummary);
}

/** Simple reference policy: the diagram documents do not yet carry attachment
 *  references, so deletion is unconditional. Returns the storage key that the
 *  caller must remove from disk (undefined when the row did not exist). */
export async function deleteAttachment(id: string): Promise<string | undefined> {
  await ensureAttachmentsSchema();
  const { rows } = await getPool().query<{ storage_key: string }>(
    "DELETE FROM attachments WHERE id = $1 RETURNING storage_key",
    [id],
  );
  return rows[0]?.storage_key;
}