/**
 * Backup / restore / clear (PRD §8: "Provide export/import backup and
 * clear/delete controls"; §220: consistent backup + restore + validation).
 *
 * v2 backups embed attachment blobs as base64 with SHA-256 verification so a
 * restore on a clean instance reproduces both database rows and files on disk
 * (UX-06). v1 manifests without embedded blobs remain accepted for backwards
 * compatibility; missing blobs are reported explicitly in RestoreReport.
 */

import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  BackupAttachment,
  BackupDiagram,
  BackupEnvelope,
  BackupRevision,
  ClearReport,
  RestoreReport,
} from "@smart-diagram/shared";
import {
  BACKUP_VERSION,
  MAX_SUPPORTED_BACKUP_VERSION,
  validateDiagramDocument,
} from "@smart-diagram/shared";
import { getPool, withTransaction } from "../db/pool.js";
import { attachmentPath, fileExists, isSafeFilename } from "./attachmentFiles.js";
import { ensureAttachmentsSchema } from "./attachmentsStore.js";

const APP_VERSION = "0.1.0";
const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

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
 * Snapshot the entire app dataset (plus attachment blobs on disk) into a v2
 * backup envelope.
 */
export async function createBackup(): Promise<BackupEnvelope> {
  await ensureAttachmentsSchema();
  const pool = getPool();

  const projects = (
    await pool.query<{
      id: string;
      name: string;
      description: string | null;
      context_notes: string | null;
      created_at: Date;
      updated_at: Date;
      archived_at: Date | null;
    }>(
      `SELECT id, name, description, context_notes, created_at, updated_at, archived_at
       FROM projects ORDER BY created_at`,
    )
  ).rows.map((row) => ({
    id: row.id,
    name: row.name,
    ...(row.description !== null ? { description: row.description } : {}),
    ...(row.context_notes ? { contextNotes: row.context_notes } : {}),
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

  const attachmentRows = (
    await pool.query<{
      id: string;
      project_id: string;
      filename: string;
      mime_type: string;
      byte_size: string | number;
      sha256: string | null;
      storage_key: string;
      created_at: Date;
    }>(
      `SELECT id, project_id, filename, mime_type, byte_size, sha256, storage_key, created_at
       FROM attachments ORDER BY created_at`,
    )
  ).rows;

  const attachments: BackupAttachment[] = [];
  for (const row of attachmentRows) {
    let contentBase64: string | null = null;
    let sha256: string | null = row.sha256 ?? null;
    let blobMissing = false;
    try {
      const bytes = await readFile(attachmentPath(row.storage_key));
      sha256 = sha256 ?? createHash("sha256").update(bytes).digest("hex");
      contentBase64 = bytes.toString("base64");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        blobMissing = true;
      } else {
        throw err;
      }
    }
    attachments.push({
      id: row.id,
      projectId: row.project_id,
      filename: row.filename,
      mimeType: row.mime_type,
      byteSize: Number(row.byte_size),
      storageKey: row.storage_key,
      sha256,
      contentBase64,
      ...(blobMissing ? { blobMissing: true } : {}),
      createdAt: iso(row.created_at),
    });
  }

  return {
    format: "smart-diagram-backup",
    backupVersion: BACKUP_VERSION,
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
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
    throw new BackupFormatError("backupVersion must be a positive integer");
  }
  if (version > MAX_SUPPORTED_BACKUP_VERSION) {
    throw new BackupFormatError(
      `backupVersion ${version} is newer than this API supports (${MAX_SUPPORTED_BACKUP_VERSION})`,
    );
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
 *
 * Storage keys use the format `{projectId}/{filename}.bin` (POSIX separator).
 * Rejects backslashes, colons, `..`, leading slashes, and control characters.
 */
function validateStorageKey(storageKey: string): void {
  if (!storageKey || storageKey.length > 255) {
    throw new BackupFormatError("storage key is empty or too long");
  }
  if (storageKey.startsWith("/")) {
    throw new BackupFormatError("storage key must be relative");
  }
  if (storageKey.includes("\\") || storageKey.includes(":")) {
    throw new BackupFormatError("storage key contains disallowed separators");
  }
  if (storageKey.includes("..")) {
    throw new BackupFormatError("storage key contains path traversal (..)");
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(storageKey)) {
    throw new BackupFormatError("storage key contains control characters");
  }
  const segments = storageKey.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) {
    throw new BackupFormatError("storage key contains invalid path segment");
  }
  try {
    // Defense in depth: confirm resolved absolute path remains inside attachments root.
    attachmentPath(storageKey);
  } catch {
    throw new BackupFormatError("storage key escapes the attachments directory");
  }
}

function decodeAndVerifyBlob(attachment: BackupAttachment): Buffer | null {
  if (attachment.contentBase64 === undefined || attachment.contentBase64 === null) {
    return null;
  }
  if (typeof attachment.contentBase64 !== "string") {
    throw new BackupFormatError(`attachment ${attachment.id} contentBase64 must be a string`);
  }
  const normalized = attachment.contentBase64.replace(/\s+/g, "");
  if (normalized.length % 4 !== 0 || !BASE64_RE.test(normalized)) {
    throw new BackupFormatError(`attachment ${attachment.id} contains invalid base64 payload`);
  }
  const decoded = Buffer.from(normalized, "base64");
  if (decoded.length !== attachment.byteSize) {
    throw new BackupFormatError(
      `attachment ${attachment.id} byteSize mismatch (expected ${attachment.byteSize}, got ${decoded.length})`,
    );
  }
  if (attachment.sha256) {
    const actual = createHash("sha256").update(decoded).digest("hex");
    if (actual.toLowerCase() !== attachment.sha256.toLowerCase()) {
      throw new BackupFormatError(`attachment ${attachment.id} sha256 mismatch (corrupt payload)`);
    }
  }
  return decoded;
}

/**
 * Restore an envelope (v1 manifest-only or v2 portable with embedded blobs).
 * All validation (documents, storage keys, paths, base64, byte size, SHA-256)
 * runs BEFORE writing any DB rows or disk files.
 */
export async function restoreBackup(envelope: BackupEnvelope): Promise<RestoreReport> {
  parseBackupEnvelope(envelope);
  await ensureAttachmentsSchema();

  const report: RestoreReport = {
    projectsInserted: 0,
    diagramsInserted: 0,
    revisionsInserted: 0,
    attachmentsInserted: 0,
    blobsRestored: 0,
    missingBlobs: [],
    skippedExisting: [],
  };

  /** Bound the skip list so a large backup cannot balloon the response. */
  const noteSkipped = (id: string): void => {
    if (report.skippedExisting.length < 50) report.skippedExisting.push(id);
  };

  // 1. Validate every document up front so nothing is written on a bad envelope.
  for (const revision of envelope.revisions) {
    const result = validateDiagramDocument(revision.document);
    if (!result.valid) {
      throw new BackupFormatError(
        `revision ${revision.id} of diagram ${revision.diagramId} failed schema validation: ${JSON.stringify(result.errors.slice(0, 3))}`,
      );
    }
  }

  // 2. Validate every attachment metadata row and verify any embedded blob payload.
  const verifiedBlobs = new Map<string, Buffer>();
  for (const attachment of envelope.attachments) {
    if (!isSafeFilename(attachment.projectId)) {
      throw new BackupFormatError(`attachment ${attachment.id} projectId is invalid`);
    }
    if (!isSafeFilename(attachment.filename)) {
      throw new BackupFormatError(`attachment ${attachment.id} filename is invalid`);
    }
    try {
      validateStorageKey(attachment.storageKey);
    } catch (err) {
      if (err instanceof BackupFormatError) throw err;
      throw new BackupFormatError(`attachment ${attachment.id} storage key is invalid`);
    }
    const decoded = decodeAndVerifyBlob(attachment);
    if (decoded !== null) {
      verifiedBlobs.set(attachment.id, decoded);
    }
  }

  // 3. Persist database rows atomically.
  const insertedAttachmentIds = new Set<string>();
  await withTransaction(async (client) => {
    for (const project of envelope.projects) {
      const res = await client.query(
        `INSERT INTO projects (id, name, description, context_notes, created_at, updated_at, archived_at)
         VALUES ($1, $2, $3, $4, $5, $6, NULL)
         ON CONFLICT (id) DO NOTHING`,
        [
          project.id,
          project.name,
          project.description ?? null,
          project.contextNotes ?? "",
          project.createdAt,
          project.updatedAt,
        ],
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
      const bytes = verifiedBlobs.get(attachment.id);
      const sha256 =
        attachment.sha256 ??
        (bytes ? createHash("sha256").update(bytes).digest("hex") : null);
      const res = await client.query(
        `INSERT INTO attachments (id, project_id, filename, mime_type, byte_size, sha256, storage_key, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [
          attachment.id,
          attachment.projectId,
          attachment.filename,
          attachment.mimeType,
          attachment.byteSize,
          sha256,
          attachment.storageKey,
          attachment.createdAt,
        ],
      );
      if ((res.rowCount ?? 0) > 0) {
        report.attachmentsInserted += 1;
        insertedAttachmentIds.add(attachment.id);
      } else {
        noteSkipped(attachment.id);
      }
    }
  });

  // 4. Write verified attachment blobs to disk (or report missing payloads).
  for (const attachment of envelope.attachments) {
    const bytes = verifiedBlobs.get(attachment.id);
    const exists = await fileExists(attachment.storageKey);
    if (bytes) {
      if (insertedAttachmentIds.has(attachment.id) || !exists) {
        const target = attachmentPath(attachment.storageKey);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, bytes);
        report.blobsRestored = (report.blobsRestored ?? 0) + 1;
      }
    } else if (!exists) {
      report.missingBlobs!.push(attachment.id);
    }
  }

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
