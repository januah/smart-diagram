import type { ProjectSummary } from "./types.js";

/**
 * Backup envelope format (PRD §8: "Provide export/import backup and
 * clear/delete controls").
 *
 * A backup is a single JSON document: the projects table, every diagram row,
 * every revision (full append-only history) and the attachment metadata rows.
 * Attachment blobs are NOT embedded — the manifest records enough to re-upload
 * them (filename, mime type, byte size) and the restore endpoint rewrites
 * storage keys on import.
 *
 * The format is deliberately schema-versioned and forward-compatible: unknown
 * top-level fields must be ignored on read, and `backupVersion` bumps only on
 * breaking changes.
 */

export const BACKUP_FORMAT = "smart-diagram-backup" as const;
export const BACKUP_VERSION = 1;

/** One attachment blob referenced by a revision's document. */
export interface BackupAttachment {
  id: string;
  projectId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  storageKey: string;
  createdAt: string;
}

/** One revision row: the full append-only history entry. */
export interface BackupRevision {
  id: string;
  diagramId: string;
  revisionNo: number;
  parentRevisionId: string | null;
  /** The canonical diagram document, stored verbatim. */
  document: unknown;
  changeSummary: string | null;
  source: string | null;
  createdAt: string;
}

/** One diagram row. */
export interface BackupDiagram {
  id: string;
  projectId: string;
  name: string;
  type: string;
  status: string;
  currentRevisionId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** The backup envelope. */
export interface BackupEnvelope {
  /** Format discriminator — always "smart-diagram-backup". */
  format: typeof BACKUP_FORMAT;
  /** Envelope version; the only field that may change incompatibly. */
  backupVersion: number;
  /** ISO timestamp when the backup was taken. */
  createdAt: string;
  /** API version that produced the backup (informational). */
  appVersion: string;
  projects: ProjectSummary[];
  diagrams: BackupDiagram[];
  revisions: BackupRevision[];
  /** Attachment metadata manifest; blobs are re-supplied on restore. */
  attachments: BackupAttachment[];
}

/** Result of a restore import: what was inserted vs. skipped. */
export interface RestoreReport {
  projectsInserted: number;
  diagramsInserted: number;
  revisionsInserted: number;
  attachmentsInserted: number;
  /** Ids that already existed in the database and were left untouched. */
  skippedExisting: string[];
}

/** Result of the destructive clear operation. */
export interface ClearReport {
  projectsDeleted: number;
  diagramsDeleted: number;
  revisionsDeleted: number;
  attachmentsDeleted: number;
}
