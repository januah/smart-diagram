import { createWriteStream } from "node:fs";
import { mkdir, rm, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { AttachmentSummary } from "@smart-diagram/shared";
import * as store from "./attachmentsStore.js";
import { getSettings, hasExplicitSetting } from "../ollama/settings-store.js";
import { env } from "../env.js";

/**
 * Attachment blob storage (PRD §9: treat uploads as untrusted, safe storage
 * names, path traversal prevention, size limits).
 *
 * Files live under DATA_DIR/attachments/<projectId>/<attachmentId>.<ext>,
 * where <attachmentId> is a server-generated UUID — the client filename is
 * only ever recorded as metadata, never used as a path component.
 */

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), "data");
const ALLOWED_MIME = new Set<string>([
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/svg+xml",
]);

export class UploadTooLargeError extends Error {
  readonly maxBytes: number;
  constructor(maxBytes: number) {
    super(`upload exceeds ${Math.ceil(maxBytes / (1024 * 1024))} MB limit`);
    this.name = "UploadTooLargeError";
    this.maxBytes = maxBytes;
  }
}

export class UnsupportedFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedFileError";
  }
}

export interface MultipartFile {
  originalFilename: string;
  mimeType: string;
  bytes: Buffer;
}

/**
 * Reject filenames that could escape the storage directory: empty names,
 * absolute paths, any path separator, drive letters, ".." segments, or
 * control characters. (PRD §9: prevent path traversal, generate safe names.)
 */
export function isSafeFilename(name: string): boolean {
  if (!name || name.length > 255) return false;
  if (name.includes("/") || name.includes("\\") || name.includes(":")) return false;
  if (name.includes("..")) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(name)) return false;
  return true;
}

/** UUID storage file name — the original filename never becomes a path part. */
function storageFileName(): string {
  return `${randomUUID()}.bin`;
}

function dataDir(): string {
  const dir = process.env.DATA_DIR?.trim();
  return dir && dir.length > 0 ? dir : DEFAULT_DATA_DIR;
}

function attachmentsRoot(): string {
  return path.join(dataDir(), "attachments");
}

/** Absolute path for a stored attachment. Asserts the resolved path stays
 *  inside the attachments root (defence in depth against traversal). */
export function attachmentPath(storageKey: string): string {
  const root = attachmentsRoot();
  const target = path.resolve(root, storageKey);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new UnsupportedFileError("storage key escapes the attachments directory");
  }
  return target;
}

export function maxUploadBytes(): number {
  const settings = getSettings();
  if (
    (hasExplicitSetting("maxUploadMb") || settings.maxUploadMb !== env.maxUploadMb) &&
    Number.isFinite(settings.maxUploadMb) &&
    settings.maxUploadMb > 0
  ) {
    return settings.maxUploadMb * 1024 * 1024;
  }
  const raw = process.env.MAX_UPLOAD_MB;
  const parsed = raw === undefined ? Number.NaN : Number.parseInt(raw, 10);
  const mb = Number.isFinite(parsed) && parsed > 0 ? parsed : (settings.maxUploadMb || 10);
  return mb * 1024 * 1024;
}

/**
 * busboy's `fileSize` limit truncates rather than errors on some stream
 * paths, so enforce the limit again on the collected bytes.
 */
export function assertWithinLimit(bytes: number, maxBytes: number): void {
  if (bytes > maxBytes) throw new UploadTooLargeError(maxBytes);
}

export async function saveAttachment(projectId: string, file: MultipartFile): Promise<AttachmentSummary> {
  if (!isSafeFilename(file.originalFilename)) {
    throw new UnsupportedFileError(`unsafe filename: ${JSON.stringify(file.originalFilename)}`);
  }
  if (!ALLOWED_MIME.has(file.mimeType)) {
    throw new UnsupportedFileError(`unsupported mime type: ${file.mimeType}`);
  }
  assertWithinLimit(file.bytes.length, maxUploadBytes());

  const id = randomUUID();
  if (!isSafeFilename(projectId)) {
    throw new UnsupportedFileError(`unsafe project id: ${JSON.stringify(projectId)}`);
  }
  const sha256 = createHash("sha256").update(file.bytes).digest("hex");
  const relKey = path.posix.join(projectId, storageFileName()); // POSIX separators inside the DB
  const target = attachmentPath(relKey);
  await mkdir(path.dirname(target), { recursive: true });
  await pipeline(Readable.from([file.bytes]), createWriteStream(target));

  return store.insertAttachment({
    id,
    projectId,
    filename: file.originalFilename,
    mimeType: file.mimeType,
    byteSize: file.bytes.length,
    sha256,
    storageKey: relKey,
  });
}

/** Remove the blob for a deleted attachment row; tolerates a missing file. */
export async function removeAttachmentFile(storageKey: string): Promise<void> {
  try {
    await unlink(attachmentPath(storageKey));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
}

/** Delete the blob directory for a project (project deletion cascade). */
export async function removeProjectAttachmentDir(projectId: string): Promise<void> {
  if (!isSafeFilename(projectId)) return; // projectId here is a UUID; defensive
  await rm(path.join(attachmentsRoot(), projectId), { recursive: true, force: true });
}

/** Total bytes stored for a project (used for the 50 MB/project batch limit). */
export async function projectAttachmentBytes(projectId: string): Promise<number> {
  const list = await store.listAttachments(projectId);
  return list.reduce((sum, a) => sum + a.byteSize, 0);
}

export async function fileExists(storageKey: string): Promise<boolean> {
  try {
    await stat(attachmentPath(storageKey));
    return true;
  } catch {
    return false;
  }
}
