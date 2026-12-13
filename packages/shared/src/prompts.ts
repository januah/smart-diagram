/**
 * Prompt construction for diagram generation (PRD §3.2, §6, §7).
 *
 * Shared between API and web clients. The web client uses these to build a
 * preview of what will be sent to the model before generation.
 *
 * Rules baked into every prompt:
 *  - The model emits ONLY the typed canonical JSON document (no coordinates,
 *    no HTML/SVG, no executable content). Geometry is the renderer's job.
 *  - The model must not fabricate service names, endpoints, CIDRs or
 *    constraints; unknown facts become entries in `assumptions` (PRD §3.2).
 *  - The JSON Schema of the canonical document is embedded verbatim.
 */

import {
  SCHEMA_VERSION,
  diagramDocumentSchema,
  type DiagramType,
} from "./diagram-schema.js";

/** The embedded schema (subset of diagramDocumentSchema the model must satisfy). */
export function schemaForPrompt(): unknown {
  return diagramDocumentSchema;
}

const CONTRACT = [
  "You are a diagram generation engine for a local diagramming application.",
  "",
  "OUTPUT CONTRACT (strict):",
  "1. Reply with ONLY a single JSON object — no markdown fences, no prose, no HTML/SVG, no comments, no executable content.",
  `2. The JSON object must conform exactly to this JSON Schema (schemaVersion must be ${SCHEMA_VERSION}):`,
  "",
  JSON.stringify(diagramDocumentSchema, null, 2),
  "",
  "3. Semantics only — never include pixel coordinates or layout geometry beyond `layout.direction`. The renderer computes geometry.",
  "4. Do NOT invent or fabricate service names, hostnames, endpoints, CIDR blocks, ports or constraints that the user did not provide.",
  "   Anything you must assume in order to produce a coherent diagram goes into the `assumptions` array as {\"text\": \"...\"}.",
  "5. Every id must be stable, unique and NOT derived from a mutable display name (ids are semantic keys).",
  "6. Group membership via node.groupId must reference an existing group id; edge source/target must reference existing node ids.",
  "7. Use the enum values exactly: node.kind, group.kind, diagram.type as defined in the schema.",
  "8. Type-specific semantics (diagram.type) MUST be encoded via the `variant` object:",
  "   - erd: every edge carries \"variant\": {\"cardinality\": \"1:1\" | \"1:N\" | \"N:M\"}; entity names are node labels.",
  "     Entity column lists go on the entity node: \"variant\": {\"fields\": [{\"name\": \"id\", \"type\": \"uuid\", \"key\": \"primary\"}, ...]};",
  "     key is \"primary\" | \"foreign\" for key columns, omitted for plain columns. Only include fields the user described or that follow from described relationships.",
  "   - sequence: participants are nodes; every message edge carries \"variant\": {\"sequenceKind\": \"request\" | \"reply\" | \"create\" | \"delete\"};",
  "     document order of edges is message order; set layout.direction to \"TB\".",
  "   - bpmn: every node carries \"variant\": {\"elementType\": \"startEvent\" | \"endEvent\" | \"task\" | \"gateway\" | \"lane\"};",
  "     include at least one startEvent and one endEvent; pools/lanes are groups with kind \"lane\".",
  "     gateway nodes may add \"variant\": {\"gatewayDirection\": \"xor\" | \"and\" | \"or\" | \"eventBased\" | \"complex\"} to mark the branching semantics.",
  "   Unknown diagram.type values fall back to architecture semantics; do not invent new variant fields.",
  "9. Optional guided playback (FR-14): you MAY include a \"scenes\" array of ordered walk-through steps.",
  "   Each scene is {\"id\": string, \"caption\": string, \"targetIds\": [node ids], \"highlightEdgeIds\": [edge ids], \"duration\": integer ms}.",
  "   Scene targetIds must reference node ids in the same document; highlightEdgeIds must reference edge ids in the same document.",
  "   Only add scenes when the user's description implies a narrative order (e.g. \"show the request flow first\"); otherwise omit the field or use [].",
].join("\n");

export interface GeneratePromptInput {
  prompt: string;
  diagramType: DiagramType | string;
  /** Optional bounded context, e.g. the current canonical document when refining. */
  contextDocument?: unknown;
  /** Refine-specific instruction. */
  instruction?: string;
  /** Selected node/edge ids the user highlighted (refine). */
  selectedIds?: string[];
  /** Attachments included in this request. */
  attachments?: { filename: string; size: number }[];
}

export function systemPrompt(): string {
  return CONTRACT;
}

export function userPrompt(input: GeneratePromptInput): string {
  const parts: string[] = [];

  if (input.instruction) {
    parts.push(`Refine an existing diagram. Instruction: ${input.instruction}`);
  } else {
    parts.push(`Generate a ${input.diagramType} diagram from this description:`);
  }

  parts.push(`\n--- USER DESCRIPTION ---\n${input.prompt}\n--- END DESCRIPTION ---`);

  if (input.selectedIds && input.selectedIds.length > 0) {
    parts.push(
      `\nThe user selected these ids in the current diagram (refine around them): ${JSON.stringify(input.selectedIds)}`,
    );
  }

  if (input.contextDocument) {
    parts.push(
      "\n--- CURRENT CANONICAL DOCUMENT (reference; preserve its ids where unchanged) ---",
      JSON.stringify(input.contextDocument),
      "--- END CURRENT DOCUMENT ---",
    );
  }

  if (input.attachments && input.attachments.length > 0) {
    const attachmentInfo = input.attachments.map(a => `${a.filename} (${a.size} bytes)`).join(', ');
    parts.push(`\n--- ATTACHMENTS (included in request) ---\n${attachmentInfo}\n--- END ATTACHMENTS ---`);
  }

  if (!input.instruction) {
    parts.push(`\nProduce the diagram with diagram.type = "${String(input.diagramType)}".`);
  } else {
    parts.push("\nReturn the FULL updated canonical document (not a diff).");
  }

  parts.push("\nRemember: only the JSON object. No prose. No markdown.");
  return parts.join("\n");
}

export interface RepairPromptInput extends GeneratePromptInput {
  validationErrors: { path: string; code: string; message: string }[];
}

/**
 * One bounded repair attempt (PRD: re-prompt once with the validation errors).
 */
export function repairPrompt(input: RepairPromptInput): string {
  const base = userPrompt(input);
  const errs = input.validationErrors
    .slice(0, 20)
    .map((e) => `- path "${e.path}" (${e.code}): ${e.message}`)
    .join("\n");
  return [
    base,
    "",
    "--- VALIDATION FEEDBACK FROM PREVIOUS ATTEMPT ---",
    "Your previous reply failed schema validation with these errors:",
    errs,
    "Fix ALL of them and return the corrected JSON object only. Same output contract applies.",
    "--- END VALIDATION FEEDBACK ---",
  ].join("\n");
}

/** Minimal prompt used by the capability probe (PRD §6.1): tiny schema, tiny output. */
export const PROBE_SYSTEM = [
  "You are a strict JSON emitter. Reply with ONLY a JSON object, no prose, no markdown.",
  "Schema: {\"schemaVersion\": integer const 1, \"diagram\": {\"type\": string, \"name\": string}, \"nodes\": array of {\"id\": string, \"label\": string, \"kind\": string}, \"edges\": array, \"layout\": {\"pins\": array}, \"assumptions\": array of {\"text\": string}, \"warnings\": array, \"groups\": array, \"project\": {\"id\": string, \"name\": string}}",
].join("\n");

export const PROBE_USER =
  'Emit a JSON object with schemaVersion 1, project {"id":"probe","name":"probe"}, diagram {"id":"probe","type":"architecture","name":"probe"}, one node {"id":"n1","label":"probe","kind":"service"}, empty groups/edges/warnings, layout {"pins":[]}, empty assumptions.';

/**
 * UX-12: Build a prompt object for display in the preview modal.
 * Returns the full system prompt, user prompt, and metadata about what will be sent.
 */
export interface PromptPreview {
  systemPrompt: string;
  userPrompt: string;
  diagramType: string;
  selectedIds?: string[];
  hasContextDocument: boolean;
  attachmentCount: number;
  attachmentList: string[];
}

export function buildPromptPreview(input: GeneratePromptInput): PromptPreview {
  const attachmentList = input.attachments?.map(a => a.filename) ?? [];
  
  return {
    systemPrompt: systemPrompt(),
    userPrompt: userPrompt(input),
    diagramType: String(input.diagramType),
    selectedIds: input.selectedIds,
    hasContextDocument: Boolean(input.contextDocument),
    attachmentCount: attachmentList.length,
    attachmentList,
  };
}
