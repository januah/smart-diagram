import { describe, it, expect } from "vitest";
import { isSafeFilename } from "../../apps/api/src/storage/attachmentFiles.js";

describe("isSafeFilename (path traversal prevention, PRD §9)", () => {
  it("accepts ordinary filenames", () => {
    expect(isSafeFilename("notes.txt")).toBe(true);
    expect(isSafeFilename("diagram v2.json")).toBe(true);
    expect(isSafeFilename("日本語-ファイル.md")).toBe(true);
  });

  it("rejects traversal and absolute paths", () => {
    expect(isSafeFilename("../evil.txt")).toBe(false);
    expect(isSafeFilename("a/../../etc/passwd")).toBe(false);
    expect(isSafeFilename("/etc/passwd")).toBe(false);
    expect(isSafeFilename("C:\\windows\\system32")).toBe(false);
    expect(isSafeFilename("..")).toBe(false);
    expect(isSafeFilename("...")).toBe(false);
    expect(isSafeFilename("")).toBe(false);
  });

  it("rejects control characters and overlong names", () => {
    expect(isSafeFilename("bad\u0001name.txt")).toBe(false);
    expect(isSafeFilename("a".repeat(256))).toBe(false);
  });
});