import { Router, type RequestHandler } from "express";
import type { BackupEnvelope, ClearReport, RestoreReport } from "@smart-diagram/shared";
import {
  BackupFormatError,
  clearAllData,
  createBackup,
  restoreBackup,
} from "../storage/backupService.js";
import { removeProjectAttachmentDir } from "../storage/attachmentFiles.js";
import { getPool } from "../db/pool.js";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";

/**
 * Backup routes (PRD §8: "Provide export/import backup and clear/delete
 * controls"; §220: consistent backup + restore + validation).
 *
 *   GET   /api/v1/backup          -> download the backup envelope (.json)
 *   POST  /api/v1/backup/restore  -> import an envelope (idempotent, validated)
 *   DELETE /api/v1/backup/data    -> clear all user data (destructive)
 *
 * The clear endpoint refuses unless the request body carries
 * `{ confirm: "DELETE ALL DATA" }` — an accidental click cannot wipe the
 * database.
 */

export const backupRouter = Router();

/**
 * Routers here register each handler under both the PRD prefix (/api/v1) and
 * the legacy unprefixed path (/api). Express strips the mount prefix before a
 * router sees the URL, so full paths are required. See paths.ts.
 */
function both(method: "get" | "post" | "patch" | "delete", suffix: string, handler: RequestHandler): void {
  backupRouter[method](`${API_PREFIX}${suffix}`, handler);
  backupRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

both("get", "/backup", async (_req, res) => {
  const envelope = await createBackup();
  res.setHeader("content-type", "application/json");
  res.setHeader("content-disposition", `attachment; filename="smart-diagram-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify(envelope, null, 2));
});

both("post", "/backup/restore", async (req, res) => {
  const body = req.body as BackupEnvelope | undefined;
  if (body === undefined || body === null) {
    res.status(400).json({ error: { code: "invalid_request", message: "backup envelope body is required" } });
    return;
  }
  try {
    const report = await restoreBackup(body);
    res.json(report satisfies RestoreReport);
  } catch (err) {
    if (err instanceof BackupFormatError) {
      res.status(400).json({ error: { code: "invalid_backup", message: err.message } });
      return;
    }
    throw err;
  }
});

both("delete", "/backup/data", async (req, res) => {
  const body = req.body as { confirm?: unknown } | undefined;
  if (body?.confirm !== "DELETE ALL DATA") {
    res.status(400).json({
      error: {
        code: "confirmation_required",
        message: 'body must be { "confirm": "DELETE ALL DATA" }',
      },
    });
    return;
  }

  // Read the project ids BEFORE the delete: attachment blobs live on disk under
  // DATA_DIR/attachments/<projectId>, and once the rows are gone there is no
  // way to know which directories to remove.
  const { rows } = await getPool().query<{ id: string }>("SELECT id FROM projects");
  const report = await clearAllData();

  for (const row of rows) {
    await removeProjectAttachmentDir(row.id).catch(() => undefined);
  }

  res.json(report satisfies ClearReport);
});
