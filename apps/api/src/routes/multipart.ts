import type { Request } from "express";
import type { Busboy } from "busboy";
import BusboyModule from "busboy";

const Busboy: (opts: { headers: Record<string, string>; limits?: Record<string, number | undefined> }) => Busboy =
  BusboyModule as unknown as (opts: { headers: Record<string, string>; limits?: Record<string, number | undefined> }) => Busboy;
import {
  UnsupportedFileError,
  UploadTooLargeError,
  maxUploadBytes,
  type MultipartFile,
} from "../storage/attachmentFiles.js";

/**
 * Multipart request body reader (busboy). Collects at most `maxFiles` files
 * of at most `maxBytes` each; rejects the request as soon as a limit is hit.
 */

export class MultipartLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MultipartLimitError";
  }
}

export interface MultipartResult {
  files: MultipartFile[];
  /** First non-file field encountered, if any (e.g. a client-side tag). */
  fields: Record<string, string>;
}

export function readMultipart(req: Request, opts: { maxFiles?: number; maxBytes?: number } = {}): Promise<MultipartResult> {
  const maxFiles = opts.maxFiles ?? 1;
  // Read MAX_UPLOAD_MB at call time so per-request/test overrides apply.
  const maxBytes = opts.maxBytes ?? maxUploadBytes();

  return new Promise<MultipartResult>((resolve, reject) => {
    let settled = false;
    const files: MultipartFile[] = [];
    const fields: Record<string, string> = {};

    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      try {
        req.unpipe(busboy as unknown as NodeJS.WritableStream);
      } catch {
        // ignore
      }
      req.pause();
      reject(err);
    };

    const busboy = Busboy({
      headers: req.headers as Record<string, string>,
      // Leave headroom over maxBytes so busboy's own fileSize limit does not
      // truncate the stream before our explicit byte guard can reject it.
      limits: {
        fileSize: maxBytes + 64 * 1024,
        files: maxFiles,
        fields: 32,
        fieldNameSize: 200,
        headerPairs: 2000,
        parts: maxFiles + 8,
      },
    });

    busboy.on("file", (_fieldname: string, stream: NodeJS.ReadableStream & { destroy?: () => void }, info: { filename?: string; mimeType?: string; limitValidationError?: Error }) => {
      if (info.limitValidationError) {
        stream.resume(); // drain so the socket is not wedged
        fail(new UploadTooLargeError(maxBytes));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      stream.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) {
          stream.destroy?.();
          fail(new UploadTooLargeError(maxBytes));
          return;
        }
        chunks.push(chunk);
      });
      stream.on("error", (err: Error) => fail(err));
      stream.on("end", () => {
        if (settled) return;
        files.push({
          originalFilename: info.filename ?? "upload.bin",
          mimeType: info.mimeType ?? "application/octet-stream",
          bytes: Buffer.concat(chunks),
        });
        if (files.length >= maxFiles) {
          settled = true;
          req.resume(); // drain remaining parts
          resolve({ files, fields });
        }
      });
    });

    busboy.on("field", (name: string, value: string) => {
      fields[name] = value;
    });

    busboy.on("error", (err: Error) => fail(err));
    busboy.on("close", () => {
      // Completed cleanly only if we already settled via file end; otherwise
      // treat as an aborted upload.
      if (!settled && files.length > 0) {
        settled = true;
        resolve({ files, fields });
      } else if (!settled) {
        fail(new UnsupportedFileError("no multipart file received"));
      }
    });

    req.on("aborted", () => fail(new MultipartLimitError("upload aborted")));
    req.pipe(busboy as unknown as NodeJS.WritableStream);
  });
}