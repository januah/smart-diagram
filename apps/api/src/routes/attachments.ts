import { Router, type RequestHandler } from "express";
import {
  UnsupportedFileError,
  UploadTooLargeError,
  isSafeFilename,
  maxUploadBytes,
  removeAttachmentFile,
  saveAttachment,
} from "../storage/attachmentFiles.js";
import * as store from "../storage/attachmentsStore.js";
import { attachmentRefsRepo, getPool } from "../db/index.js";
import { readMultipart } from "./multipart.js";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";

/**
 * Attachment routes (PRD §8): POST /projects/:id/attachments (multipart
 * upload), GET /projects/:id/attachments, DELETE /attachments/:id.
 *
 * Security (PRD §9): uploads are untrusted data — filenames are validated and
 * never used as path components, storage names are server-generated UUIDs,
 * size is limited by MAX_UPLOAD_MB, and MIME types are allow-listed.
 */

export const attachmentsRouter = Router();

const PROJECT_BATCH_LIMIT_MB = 50; // PRD §9 default per-project attachment batch

/**
 * Routers here register each handler under both the PRD prefix (/api/v1) and
 * the legacy unprefixed path (/api). Express strips the mount prefix before a
 * router sees the URL, so full paths are required. See paths.ts.
 */
function both(method: "get" | "post" | "patch" | "delete", suffix: string, handler: RequestHandler): void {
  attachmentsRouter[method](`${API_PREFIX}${suffix}`, handler);
  attachmentsRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

both("post", "/projects/:id/attachments", async (req, res, next) => {
  try {
    const projectId = req.params.id!;
    if (!(await projectExists(projectId))) {
      res.status(404).json({ error: { code: "not_found", message: `project ${projectId} not found` } });
      return;
    }
    if (!isSafeFilename(projectId)) {
      res.status(400).json({ error: { code: "invalid_request", message: "unsafe project id" } });
      return;
    }

    const contentType = req.headers["content-type"] ?? "";
    if (!contentType.includes("multipart/form-data")) {
      res.status(400).json({
        error: { code: "invalid_request", message: "expected multipart/form-data body" },
      });
      return;
    }

    const { files } = await readMultipart(req, { maxFiles: 1, maxBytes: maxUploadBytes() });
    // Defensive: busboy truncates oversized streams instead of always
    // erroring; re-check the collected size against the limit.
    if (files.length === 1 && files[0]!.bytes.length > maxUploadBytes()) {
      throw new UploadTooLargeError(maxUploadBytes());
    }
    if (files.length !== 1) {
      res.status(400).json({ error: { code: "invalid_request", message: "expected exactly one file" } });
      return;
    }
    const file = files[0]!;

    // Per-project batch limit (PRD §9: 50 MB default, adjustable via env).
    const batchLimit = PROJECT_BATCH_LIMIT_MB * 1024 * 1024;
    const current = await storeAttachmentBytes(projectId);
    if (current + file.bytes.length > batchLimit) {
      res.status(413).json({
        error: {
          code: "payload_too_large",
          message: `project attachment total would exceed ${PROJECT_BATCH_LIMIT_MB} MB`,
        },
      });
      return;
    }

    const attachment = await saveAttachment(projectId, file);
    res.status(201).json(attachment);
  } catch (err) {
    if (err instanceof UploadTooLargeError) {
      res.status(413).json({ error: { code: "payload_too_large", message: err.message } });
      return;
    }
    if (err instanceof UnsupportedFileError) {
      res.status(400).json({ error: { code: "invalid_request", message: err.message } });
      return;
    }
    next(err);
  }
});

both("get", "/projects/:id/attachments", async (req, res, next) => {
  try {
    const projectId = req.params.id!;
    if (!(await projectExists(projectId))) {
      res.status(404).json({ error: { code: "not_found", message: `project ${projectId} not found` } });
      return;
    }
    res.json({ attachments: await store.listAttachments(projectId) });
  } catch (err) {
    next(err);
  }
});

/**
 * Reference policy (PRD §8: "Remove attachment subject to reference policy").
 * A revision records its attachment references via document_json.attachmentIds
 * (recorded in attachment_references by the revisions repo). While any revision
 * references the attachment, DELETE returns 409 with the referencing diagram
 * ids so the client can decide (e.g. delete the diagram first).
 */
both("delete", "/attachments/:id", async (req, res, next) => {
  try {
    const id = req.params.id!;
    const referencing = await attachmentRefsRepo.countReferences(id);
    if (referencing > 0) {
      const diagramIds = await attachmentRefsRepo.referencingDiagramIds(id);
      res.status(409).json({
        error: {
          code: "attachment_in_use",
          message: `attachment ${id} is referenced by ${referencing} diagram revision(s)`,
          details: [{ path: "/attachmentId", code: "attachment_in_use", message: diagramIds.join(", ") }],
        },
      });
      return;
    }
    const storageKey = await store.deleteAttachment(id);
    if (storageKey === undefined) {
      res.status(404).json({ error: { code: "not_found", message: `attachment ${id} not found` } });
      return;
    }
    res.status(204).end();
    // Remove the blob after the response is sent; failures are logged, not
    // surfaced (the metadata row is already gone).
    setImmediate(() => {
      removeAttachmentFile(storageKey).catch((err: Error) =>
        console.error("[attachments] failed to remove blob:", err.message),
      );
    });
  } catch (err) {
    next(err);
  }
});

async function projectExists(id: string): Promise<boolean> {
  const { rows } = await getPool().query("SELECT 1 FROM projects WHERE id = $1", [id]);
  return (rows.length ?? 0) > 0;
}

async function storeAttachmentBytes(projectId: string): Promise<number> {
  const list = await store.listAttachments(projectId);
  return list.reduce((sum, a) => sum + a.byteSize, 0);
}

