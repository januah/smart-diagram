import { Ajv, type ValidateFunction } from "ajv";
import {
  diagramDocumentSchema,
  checkTypeSemantics,
  type DiagramDocument,
  type ValidationResult,
} from "@smart-diagram/shared";

const ajv = new Ajv({ allErrors: true, strict: false });
const validate: ValidateFunction<DiagramDocument> = ajv.compile(diagramDocumentSchema);

/**
 * Full validation boundary (PRD §7: schema + type-specific semantics). Schema
 * errors short-circuit: semantic checks only run on schema-valid documents so
 * their paths are meaningful.
 */
export function validateDocument(body: unknown): ValidationResult {
  const ok = validate(body);
  if (!ok) {
    const errors = (validate.errors ?? []).map((err) => ({
      path: err.instancePath || "/",
      code: err.keyword ?? "invalid",
      message: err.message ?? "invalid",
    }));
    return { valid: false, errors };
  }
  return checkTypeSemantics(body as DiagramDocument);
}

/** Extract attachmentIds from a validated document (PRD §8 reference policy).
 *  Returns an empty array for documents that carry no attachment references. */
export function documentAttachmentIds(document: unknown): string[] {
  const ids = (document as { attachmentIds?: unknown } | null)?.attachmentIds;
  if (!Array.isArray(ids)) return [];
  return ids.filter((id): id is string => typeof id === "string" && id.trim() !== "");
}
