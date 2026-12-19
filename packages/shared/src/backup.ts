import type { ProjectSummary } from "./types.js";

/**
 * Backup envelope format (PRD §8: "Provide export/import backup and
 * clear/delete controls").
 *
 * v2 embeds attachment file payloads as base64 strings with SHA-256 digests so
 * backups are portable across clean instances and devices (UX-06). v1 manifests
 * without embedded payloads remain accepted on restore for backwards
 * compatibility, and missing blobs are reported explicitly in RestoreReport.
 */

export const BACKUP_FORMAT = "smart-diagram-backup" as const;
export const BACKUP_VERSION = 2;
export const MAX_SUPPORTED_BACKUP_VERSION = 2;

/** One attachment record (plus optional embedded blob payload in v2). */
export interface BackupAttachment {
  id: string;
  projectId: string;
  filename: string;
  mimeType: string;
  byteSize: number;
  storageKey: string;
  sha256?: string | null;
  /** Base64-encoded file bytes (present in v2 backups when the file exists on disk). */
  contentBase64?: string | null;
  /** True when the file was already missing on disk at backup time. */
  blobMissing?: boolean;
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
  /** Envelope version (1 = manifest only, 2 = portable with embedded blobs). */
  backupVersion: number;
  /** ISO timestamp when the backup was taken. */
  createdAt: string;
  /** API version that produced the backup (informational). */
  appVersion: string;
  projects: ProjectSummary[];
  diagrams: BackupDiagram[];
  revisions: BackupRevision[];
  /** Attachment manifest and (in v2) base64-encoded file payloads. */
  attachments: BackupAttachment[];
}

/** Result of a restore import: what was inserted vs. skipped. */
export interface RestoreReport {
  projectsInserted: number;
  diagramsInserted: number;
  revisionsInserted: number;
  attachmentsInserted: number;
  /** Number of attachment file payloads restored to disk. */
  blobsRestored?: number;
  /** Attachment ids whose file payload was absent from the backup and missing on disk. */
  missingBlobs?: string[];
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
