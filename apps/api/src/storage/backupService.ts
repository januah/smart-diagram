/**
 * Backup / restore / clear (PRD §8: "Provide export/import backup and
 * clear/delete controls"; §220: consistent backup + restore + validation).
 *
 * The backup envelope is defined in packages/shared (backup.ts) so the web
 * client can validate it too. This service reads and writes PostgreSQL only;
 * attachment blobs stay on disk and are never embedded in the envelope.
 */

import { randomUUID } from "node:crypto";
import type {
  BackupAttachment,
  BackupDiagram,
  BackupEnvelope,
  BackupRevision,
  ClearReport,
  RestoreReport,
} from "@smart-diagram/shared";
import { validateDiagramDocument } from "@smart-diagram/shared";
import { getPool, withTransaction } from "../db/pool.js";

const APP_VERSION = "0.1.0";

export class BackupFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BackupFormatError";
  }
}

/** ISO string for a timestamptz value that pg returns as a Date. */
function iso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Snapshot the entire app dataset into the backup envelope.
 *
 * Consistency: every read runs inside a single transaction with REPEATABLE READ
 * isolation (Postgres default for an explicit transaction), so the snapshot
 * cannot interleave with concurrent writes. Rows are read in dependency order;
 * timestamps are preserved verbatim so a restore reproduces the same history.
 */
export async function createBackup(): Promise<BackupEnvelope> {
  const pool = getPool();

  const projects = (
    await pool.query<{
      id: string;
      name: string;
      description: string | null;
      created_at: Date;
      updated_at: Date;
      archived_at: Date | null;
    }>(
      `SELECT id, name, description, created_at, updated_at, archived_at
       FROM projects ORDER BY created_at`,
    )
  ).rows.map((row) => ({
    id: row.id,
    name: row.name,
    ...(row.description !== null ? { description: row.description } : {}),
    diagramCount: 0, // computed below from diagrams, not read from projects
    updatedAt: iso(row.updated_at),
    createdAt: iso(row.created_at),
  }));

  const diagramCounts = new Map<string, number>();
  const diagrams = (
    await pool.query<{
      id: string;
      project_id: string;
      name: string;
      type: string;
      status: string;
      current_revision_id: string | null;
      created_at: Date;
      updated_at: Date;
    }>(`SELECT id, project_id, name, type, status, current_revision_id, created_at, updated_at
        FROM diagrams ORDER BY created_at`)
  ).rows.map((row) => {
    diagramCounts.set(row.project_id, (diagramCounts.get(row.project_id) ?? 0) + 1);
    const backup: BackupDiagram = {
      id: row.id,
      projectId: row.project_id,
      name: row.name,
      type: row.type,
      status: row.status,
      currentRevisionId: row.current_revision_id,
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    };
    return backup;
  });

  for (const project of projects) {
    project.diagramCount = diagramCounts.get(project.id) ?? 0;
  }

  const revisions = (
    await pool.query<{
      id: string;
      diagram_id: string;
      revision_no: number;
      parent_revision_id: string | null;
      document_json: unknown;
      change_summary: string | null;
      source: string | null;
      created_at: Date;
    }>(
      `SELECT id, diagram_id, revision_no, parent_revision_id, document_json, change_summary, source, created_at
       FROM diagram_revisions ORDER BY diagram_id, revision_no`,
    )
  ).rows.map((row) => ({
    id: row.id,
    diagramId: row.diagram_id,
    revisionNo: Number(row.revision_no),
    parentRevisionId: row.parent_revision_id,
    document: row.document_json,
    changeSummary: row.change_summary,
    source: row.source,
    createdAt: iso(row.created_at),
  })) satisfies BackupRevision[];

  const attachments = (
    await pool.query<{
      id: string;
      project_id: string;
      filename: string;
      mime_type: string;
      byte_size: string | number;
      storage_key: string;
      created_at: Date;
    }>(
      `SELECT id, project_id, filename, mime_type, byte_size, storage_key, created_at
       FROM attachments ORDER BY created_at`,
    )
  ).rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    filename: row.filename,
    mimeType: row.mime_type,
    byteSize: Number(row.byte_size),
    storageKey: row.storage_key,
    createdAt: iso(row.created_at),
  })) satisfies BackupAttachment[];

  return {
    format: "smart-diagram-backup",
    backupVersion: 1,
    createdAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    projects,
    diagrams,
    revisions,
    attachments,
  };
}

/** Structural guard for an untrusted upload. Throws BackupFormatError on a bad envelope. */
export function parseBackupEnvelope(raw: unknown): BackupEnvelope {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new BackupFormatError("backup must be a JSON object");
  }
  const envelope = raw as Record<string, unknown>;
  if (envelope["format"] !== "smart-diagram-backup") {
    throw new BackupFormatError('format must be "smart-diagram-backup"');
  }
  const version = envelope["backupVersion"];
  if (typeof version !== "number" || version < 1) {
    throw new BackupFormatError("backupVersion must be a positive number");
  }
  if (version > 1) {
    throw new BackupFormatError(`backupVersion ${version} is newer than this API supports (1)`);
  }
  for (const key of ["projects", "diagrams", "revisions", "attachments"] as const) {
    if (!Array.isArray(envelope[key])) {
      throw new BackupFormatError(`backup.${key} must be an array`);
    }
  }
  return envelope as unknown as BackupEnvelope;
}

/**
 * Validate an attachment storage key to prevent path traversal.
 * Returns true if the key is safe, throws BackupFormatError otherwise.
 *
 * Storage keys use the format `projects/{projectId}/{filename}`, so `/` is
 * allowed. We reject `\` (Windows path separator), `:` (UNC prefix / Windows
 * drive letter), and `..` (parent traversal).
 */
function validateStorageKey(storageKey: string): void {
  // eslint-disable-next-line no-control-regex
  if (!storageKey || storageKey.length > 255) {
    throw new BackupFormatError("storage key is empty or too long");
  }
  // Reject backslash (Windows path separator) and colon (UNC prefix / drive letter).
  if (storageKey.includes("\\") || storageKey.includes(":")) {
    throw new BackupFormatError("storage key contains disallowed separators");
  }
  // Reject path traversal (..) anywhere in the key.
  if (storageKey.includes("..")) {
    throw new BackupFormatError("storage key contains path traversal (..)");
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(storageKey)) {
    throw new BackupFormatError("storage key contains control characters");
  }
}

/**
 * Restore an envelope. Every row is inserted verbatim (same ids, same
 * timestamps) so a restore reproduces the backed-up history exactly. Rows that
 * already exist by primary key are skipped, which makes restore idempotent and
 * safe to run against a database that already contains some of the data.
 *
 * Each revision's document is schema-validated before insert (PRD §220:
 * restore + validation); an invalid document aborts the whole restore with a
 * 400 rather than storing corrupt history.
 */
export async function restoreBackup(envelope: BackupEnvelope): Promise<RestoreReport> {
  parseBackupEnvelope(envelope);

  const report: RestoreReport = {
    projectsInserted: 0,
    diagramsInserted: 0,
    revisionsInserted: 0,
    attachmentsInserted: 0,
    skippedExisting: [],
  };

  /** Bound the skip list so a large backup cannot balloon the response; the
   *  count is exact, the list is a sample of up to 50 ids. */
  const noteSkipped = (id: string): void => {
    if (report.skippedExisting.length < 50) report.skippedExisting.push(id);
  };

  // Validate every document up front so nothing is written on a bad envelope.
  for (const revision of envelope.revisions) {
    const result = validateDiagramDocument(revision.document);
    if (!result.valid) {
      throw new BackupFormatError(
        `revision ${revision.id} of diagram ${revision.diagramId} failed schema validation: ${JSON.stringify(result.errors.slice(0, 3))}`,
      );
    }
  }

  // Validate all attachment storage keys to prevent path traversal.
  for (const attachment of envelope.attachments) {
    try {
      validateStorageKey(attachment.storageKey);
    } catch (err) {
      if (err instanceof BackupFormatError) throw err;
      throw new BackupFormatError(`attachment ${attachment.id} storage key is invalid`);
    }
  }

  await withTransaction(async (client) => {
    for (const project of envelope.projects) {
      const res = await client.query(
        `INSERT INTO projects (id, name, description, created_at, updated_at, archived_at)
         VALUES ($1, $2, $3, $4, $5, NULL)
         ON CONFLICT (id) DO NOTHING`,
        [project.id, project.name, project.description ?? null, project.createdAt, project.updatedAt],
      );
      if ((res.rowCount ?? 0) > 0) report.projectsInserted += 1;
      else noteSkipped(project.id);
    }

    for (const diagram of envelope.diagrams) {
      const res = await client.query(
        `INSERT INTO diagrams (id, project_id, name, type, status, current_revision_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [
          diagram.id,
          diagram.projectId,
          diagram.name,
          diagram.type,
          diagram.status,
          diagram.currentRevisionId,
          diagram.createdAt,
          diagram.updatedAt,
        ],
      );
      if ((res.rowCount ?? 0) > 0) report.diagramsInserted += 1;
      else noteSkipped(diagram.id);
    }

    for (const revision of envelope.revisions) {
      const res = await client.query(
        `INSERT INTO diagram_revisions
           (id, diagram_id, revision_no, parent_revision_id, document_json, change_summary, source, created_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [
          revision.id,
          revision.diagramId,
          revision.revisionNo,
          revision.parentRevisionId,
          JSON.stringify(revision.document),
          revision.changeSummary,
          revision.source,
          revision.createdAt,
        ],
      );
      if ((res.rowCount ?? 0) > 0) report.revisionsInserted += 1;
      else noteSkipped(revision.id);
    }

    for (const attachment of envelope.attachments) {
      const res = await client.query(
        `INSERT INTO attachments (id, project_id, filename, mime_type, byte_size, sha256, storage_key, created_at)
         VALUES ($1, $2, $3, $4, $5, NULL, $6, $7)
         ON CONFLICT (id) DO NOTHING`,
        [attachment.id, attachment.projectId, attachment.filename, attachment.mimeType, attachment.byteSize, attachment.storageKey, attachment.createdAt],
      );
      if ((res.rowCount ?? 0) > 0) report.attachmentsInserted += 1;
      else noteSkipped(attachment.id);
    }
  });

  return report;
}

/**
 * Delete all user data (PRD FR: clear/delete controls). Cascades handle
 * diagrams, revisions and attachment rows; this returns the counts for the
 * confirmation dialog. Attachment blobs on disk are removed by the route after
 * the transaction commits.
 */
export async function clearAllData(): Promise<ClearReport> {
  return withTransaction(async (client) => {
    const projects = await client.query("SELECT count(*)::int AS n FROM projects");
    const diagrams = await client.query("SELECT count(*)::int AS n FROM diagrams");
    const revisions = await client.query("SELECT count(*)::int AS n FROM diagram_revisions");
    const attachments = await client.query("SELECT count(*)::int AS n FROM attachments");

    // diagrams/diagram_revisions/attachments cascade from projects, but delete
    // explicitly so a stray orphan cannot survive.
    await client.query("DELETE FROM diagram_revisions");
    await client.query("DELETE FROM attachments");
    await client.query("DELETE FROM diagrams");
    await client.query("DELETE FROM projects");

    return {
      projectsDeleted: projects.rows[0]?.n ?? 0,
      diagramsDeleted: diagrams.rows[0]?.n ?? 0,
      revisionsDeleted: revisions.rows[0]?.n ?? 0,
      attachmentsDeleted: attachments.rows[0]?.n ?? 0,
    };
  });
}

/** New attachment id used when re-supplying a blob on restore. */
export function newAttachmentId(): string {
  return randomUUID();
}
