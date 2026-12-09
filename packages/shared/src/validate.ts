/**
 * Client-safe AJV validation for canonical diagram documents (PRD §7).
 *
 * The schema lives in diagram-schema.ts; this module compiles it once and
 * exposes the same ValidationResult shape the API returns, so the web UI can
 * validate edits locally with the identical rules the server enforces.
 */
import { Ajv, type ValidateFunction } from 'ajv';
import { diagramDocumentSchema, type DiagramDocument } from './diagram-schema.js';
import { checkTypeSemantics } from './type-profiles.js';
import type { ValidationResult } from './types.js';

let validator: ValidateFunction<DiagramDocument> | null = null;

function getValidator(): ValidateFunction<DiagramDocument> {
  if (!validator) {
    const ajv = new Ajv({ allErrors: true, strict: false });
    validator = ajv.compile(diagramDocumentSchema);
  }
  return validator;
}

/** Validate an unknown value against the canonical diagram schema. Mirrors the
 *  server boundary (apps/api/src/validation.ts): schema first, then the
 *  type-specific semantic checks (FR-11). */
export function validateDiagramDocument(body: unknown): ValidationResult {
  const validate = getValidator();
  const ok = validate(body);
  if (!ok) {
    const errors = (validate.errors ?? []).map((err) => ({
      path: err.instancePath || '/',
      code: err.keyword ?? 'invalid',
      message: err.message ?? 'invalid',
    }));
    return { valid: false, errors };
  }
  return checkTypeSemantics(body as DiagramDocument);
}