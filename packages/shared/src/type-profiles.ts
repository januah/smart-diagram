/**
 * Type-specific semantic profiles for the canonical document (PRD FR-11, §7).
 *
 * The canonical DiagramDocument stays the single envelope for every diagram
 * type; each type adds meaning through its `variant` field and a small set of
 * typed, additive rules (FR-11 / risk "Type adapters lose semantics"):
 *
 *  - erd:      nodes = entities (label = entity name); edges carry
 *              cardinality via `variant.cardinality` ("1:1" | "1:N" | "N:M").
 *  - sequence: nodes = participants; edge order encodes message order
 *              (layout.direction "TB" = vertical lifelines, message arrows
 *              left→right in document order); edge.variant.sequenceKind
 *              classifies fragments ("request" | "reply" | "create" | "delete").
 *  - bpmn:     nodes carry `variant.elementType`
 *              ("startEvent" | "endEvent" | "task" | "gateway" | "lane");
 *              groups of kind "lane" are pools/lanes.
 *
 * Rules are additive: they must never drop or contradict base-document
 * semantics (PRD: adapters must not silently drop semantics). Every rule is
 * checkable against the base schema, so a profile-valid document is also a
 * valid DiagramDocument.
 */

import type { DiagramDocument } from "./diagram-schema.js";
import type { ValidationResult } from "./types.js";

export const CARDINALITIES = ["1:1", "1:N", "N:M"] as const;
export type Cardinality = (typeof CARDINALITIES)[number];

export const SEQUENCE_KINDS = ["request", "reply", "create", "delete"] as const;
export type SequenceKind = (typeof SEQUENCE_KINDS)[number];

export const BPMN_ELEMENT_TYPES = [
  "startEvent",
  "endEvent",
  "task",
  "gateway",
  "lane",
] as const;
export type BpmnElementType = (typeof BPMN_ELEMENT_TYPES)[number];

export const GATEWAY_DIRECTIONS = ["xor", "and", "or", "eventBased", "complex"] as const;
export type GatewayDirection = (typeof GATEWAY_DIRECTIONS)[number];

export const USECASE_ELEMENT_TYPES = ["actor", "useCase"] as const;
export type UseCaseElementType = (typeof USECASE_ELEMENT_TYPES)[number];

export const USECASE_RELATIONS = [
  "association",
  "include",
  "extend",
  "generalization",
] as const;
export type UseCaseRelation = (typeof USECASE_RELATIONS)[number];

/** One ERD entity field/column (FR-11: renderers show fields, keys, cardinality). */
export interface EntityField {
  name: string;
  type?: string;
  /** "primary" | "foreign" | undefined (plain column). */
  key?: "primary" | "foreign";
}

export type TypeVariant =
  | { cardinality: Cardinality }
  | { sequenceKind: SequenceKind }
  | { elementType: BpmnElementType }
  | Record<string, unknown>;

/**
 * Narrow a node/edge `variant` to a known profile field. Returns undefined when
 * the field is absent or has the wrong type — renderers must treat an unknown
 * or missing variant as "no extra semantics", never as an error.
 */
export function readCardinality(variant: unknown): Cardinality | undefined {
  if (variant && typeof variant === "object") {
    const v = (variant as Record<string, unknown>).cardinality;
    if (typeof v === "string" && (CARDINALITIES as readonly string[]).includes(v)) {
      return v as Cardinality;
    }
  }
  return undefined;
}

export function readSequenceKind(variant: unknown): SequenceKind | undefined {
  if (variant && typeof variant === "object") {
    const v = (variant as Record<string, unknown>).sequenceKind;
    if (typeof v === "string" && (SEQUENCE_KINDS as readonly string[]).includes(v)) {
      return v as SequenceKind;
    }
  }
  return undefined;
}

export function readElementType(variant: unknown): BpmnElementType | undefined {
  if (variant && typeof variant === "object") {
    const v = (variant as Record<string, unknown>).elementType;
    if (typeof v === "string" && (BPMN_ELEMENT_TYPES as readonly string[]).includes(v)) {
      return v as BpmnElementType;
    }
  }
  return undefined;
}

export function readGatewayDirection(variant: unknown): GatewayDirection | undefined {
  if (variant && typeof variant === "object") {
    const v = (variant as Record<string, unknown>).gatewayDirection;
    if (typeof v === "string" && (GATEWAY_DIRECTIONS as readonly string[]).includes(v)) {
      return v as GatewayDirection;
    }
  }
  return undefined;
}

export function readUseCaseElementType(variant: unknown): UseCaseElementType | undefined {
  if (variant && typeof variant === "object") {
    const v = (variant as Record<string, unknown>).elementType;
    if (typeof v === "string" && (USECASE_ELEMENT_TYPES as readonly string[]).includes(v)) {
      return v as UseCaseElementType;
    }
  }
  return undefined;
}

export function readUseCaseRelation(variant: unknown): UseCaseRelation | undefined {
  if (variant && typeof variant === "object") {
    const v = (variant as Record<string, unknown>).relation;
    if (typeof v === "string" && (USECASE_RELATIONS as readonly string[]).includes(v)) {
      return v as UseCaseRelation;
    }
  }
  return undefined;
}

export function isUseCaseActor(node: { kind?: string; groupId?: string; variant?: unknown }): boolean {
  const el = readUseCaseElementType(node.variant);
  if (el === "actor") return true;
  if (el === "useCase") return false;
  return node.kind === "person" || !node.groupId;
}

/** Read an ERD entity's column list. Non-arrays and malformed entries are
 *  dropped; renderers must never crash on missing/foreign variant shapes. */
export function readFields(variant: unknown): EntityField[] {
  if (!variant || typeof variant !== "object") return [];
  const raw = (variant as Record<string, unknown>).fields;
  if (!Array.isArray(raw)) return [];
  const fields: EntityField[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.name !== "string" || e.name === "") continue;
    const field: EntityField = { name: e.name };
    if (typeof e.type === "string") field.type = e.type;
    if (e.key === "primary" || e.key === "foreign") field.key = e.key;
    fields.push(field);
  }
  return fields;
}

export interface TypeSemanticCheck {
  valid: boolean;
  errors: ValidationResult["errors"];
}

/* ------------------------------------------------------------------ */
/* FR-13 interactive semantics                                         */
/* ------------------------------------------------------------------ */

/**
 * Read a node's linked sub-diagram reference (FR-13 drill-down). The link lives
 * in `variant.linkedDiagramId`; models also emit the human-readable form
 * (`variant.linkedDiagram`), so both spellings are accepted. Nodes with neither
 * are not drill-down targets.
 */
export function readLinkedDiagramRef(variant: unknown): string | undefined {
  if (variant && typeof variant === "object") {
    const v = variant as Record<string, unknown>;
    for (const key of ["linkedDiagramId", "linkedDiagram"]) {
      const value = v[key];
      if (typeof value === "string" && value.trim() !== "") return value.trim();
    }
  }
  return undefined;
}

/**
 * Resolve a node's linked-diagram reference to a real diagram id (FR-13
 * drill-down). A model cannot be trusted to emit an id that exists, so the
 * reference is matched against known ids and, failing that, case-insensitively
 * against known names. Returns undefined when nothing matches — the caller then
 * surfaces a broken-link warning instead of navigating somewhere dead.
 */
export function resolveLinkedDiagram(
  variant: unknown,
  diagrams: readonly { id: string; name?: string }[],
): string | undefined {
  const ref = readLinkedDiagramRef(variant);
  if (!ref) return undefined;
  const byId = diagrams.find((d) => d.id === ref);
  if (byId) return byId.id;
  const needle = ref.toLowerCase();
  return diagrams.find((d) => d.name?.toLowerCase() === needle)?.id;
}

/**
 * Read the collapsed-group state for a document (FR-13 expand/collapse).
 * Stored on `view.state.collapsedGroups` as an array of group ids; readers
 * tolerate missing/malformed state as "nothing collapsed".
 */
export function readCollapsedGroups(view: unknown): string[] {
  if (!view || typeof view !== "object") return [];
  const state = (view as { state?: unknown }).state;
  if (!state || typeof state !== "object") return [];
  const raw = (state as Record<string, unknown>).collapsedGroups;
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === "string" && id.trim() !== "");
}

/**
 * Derive the *visible* document for the canvas from the stored document (FR-13
 * expand/collapse). A collapsed group hides its subtree: the group itself stays
 * visible as a summary frame, while descendant groups and nodes are removed and
 * edges touching hidden elements are dropped. Collapsing an ancestor collapses
 * its descendants. The stored document is never mutated — this returns a new
 * object, so undo/history keeps working on the full document.
 *
 * When `collapsed` is empty the input is returned unchanged (identity).
 */
export function collapseDocument(
  document: DiagramDocument,
  collapsed: readonly string[],
): DiagramDocument {
  const collapsedSet = new Set(collapsed.filter((id) => typeof id === "string" && id !== ""));
  if (collapsedSet.size === 0) return document;

  const groupById = new Map(document.groups.map((g) => [g.id, g]));

  // A group is hidden when it or any ancestor is collapsed.
  const hiddenGroups = new Set<string>();
  for (const g of document.groups) {
    let cursor: string | undefined = g.id;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      if (collapsedSet.has(cursor)) {
        hiddenGroups.add(g.id);
        break;
      }
      cursor = groupById.get(cursor)?.parentId;
    }
  }

  // A node is hidden when its group (or any ancestor group) is hidden.
  const nodeHidden = (node: { groupId?: string }): boolean => {
    let cursor: string | undefined = node.groupId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      if (hiddenGroups.has(cursor)) return true;
      cursor = groupById.get(cursor)?.parentId;
    }
    return false;
  };

  const visibleGroups = document.groups.filter((g) => !hiddenGroups.has(g.id));
  const visibleNodes = document.nodes.filter((n) => !nodeHidden(n));
  const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
  const visibleEdges = document.edges.filter(
    (e) => visibleNodeIds.has(e.source) && visibleNodeIds.has(e.target),
  );

  return { ...document, groups: visibleGroups, nodes: visibleNodes, edges: visibleEdges };
}

/**
 * Semantic (not schema) checks for type variants. Schema-validity is a separate,
 * prior gate; these checks encode the FR-11 invariants per diagram type:
 *
 *  - erd: every edge must carry a cardinality; unknown cardinalities are
 *    rejected (silent semantic loss is not allowed — PRD FR-16 principle).
 *  - sequence: every message edge must classify its sequenceKind; the layout
 *    direction hint must be a vertical orientation ("TB"/"TD"/"DOWN") so the
 *    renderer can draw lifelines.
 *  - bpmn: every node must declare an elementType; at least one startEvent and
 *    one endEvent must exist (a flow without endpoints has no valid semantics).
 */
export function checkTypeSemantics(document: DiagramDocument): TypeSemanticCheck {
  const errors: ValidationResult["errors"] = [];
  const type = document.diagram?.type;

  if (type === "erd") {
    document.edges.forEach((edge, i) => {
      if (!readCardinality(edge.variant)) {
        errors.push({
          path: `/edges/${edge.id ?? i}/variant`,
          code: "erd_cardinality_required",
          message: "ERD relationships must declare variant.cardinality (1:1 | 1:N | N:M)",
        });
      }
    });
  }

  if (type === "sequence") {
    document.edges.forEach((edge, i) => {
      if (!readSequenceKind(edge.variant)) {
        errors.push({
          path: `/edges/${edge.id ?? i}/variant`,
          code: "sequence_kind_required",
          message: "Sequence messages must declare variant.sequenceKind (request | reply | create | delete)",
        });
      }
    });
    const dir = (document.layout?.direction ?? "TB").toUpperCase();
    if (!["TB", "TD", "DOWN", "U", "UP"].includes(dir)) {
      errors.push({
        path: "/layout/direction",
        code: "sequence_direction",
        message: "Sequence diagrams lay out participants horizontally and messages downward; use layout.direction TB (or TD/DOWN)",
      });
    }
  }

  if (type === "bpmn") {
    const elementTypes = document.nodes.map((n) => readElementType(n.variant));
    document.nodes.forEach((node, i) => {
      if (!elementTypes[i]) {
        errors.push({
          path: `/nodes/${node.id ?? i}/variant`,
          code: "bpmn_element_type_required",
          message: "BPMN nodes must declare variant.elementType (startEvent | endEvent | task | gateway | lane)",
        });
      }
    });
    if (!elementTypes.includes("startEvent")) {
      errors.push({ path: "/nodes", code: "bpmn_start_event_required", message: "BPMN diagram has no startEvent node" });
    }
    if (!elementTypes.includes("endEvent")) {
      errors.push({ path: "/nodes", code: "bpmn_end_event_required", message: "BPMN diagram has no endEvent node" });
    }
  }

  // FR-14 guided playback: scene references must resolve within the document.
  // A dangling scene target/edge reference is a semantic error even though the
  // shape is schema-valid (PRD §7: "Validate ... dangling scene references").
  errors.push(...checkSceneSemantics(document));

  return { valid: errors.length === 0, errors };
}

/**
 * FR-14 scene reference integrity. Scenes are optional, but when present they
 * must not reference elements that do not exist in the same document:
 *  - duplicate scene ids;
 *  - `targetIds` that name a missing node;
 *  - `highlightEdgeIds` that name a missing edge.
 * `linkedDiagramId` points at *another* diagram, so it cannot be resolved here
 * and is intentionally not checked (the playback UI resolves it at runtime).
 */
export function checkSceneSemantics(document: DiagramDocument): ValidationResult["errors"] {
  const errors: ValidationResult["errors"] = [];
  const scenes = document.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) return errors;

  const nodeIds = new Set(document.nodes.map((n) => n.id));
  const edgeIds = new Set(document.edges.map((e) => e.id));
  const seenSceneIds = new Set<string>();

  scenes.forEach((scene, i) => {
    const at = (field: string) => `/scenes/${scene.id ?? i}/${field}`;
    if (typeof scene.id === "string" && scene.id !== "") {
      if (seenSceneIds.has(scene.id)) {
        errors.push({ path: at("id"), code: "scene_duplicate_id", message: `Duplicate scene id "${scene.id}"` });
      }
      seenSceneIds.add(scene.id);
    }
    for (const targetId of scene.targetIds ?? []) {
      if (!nodeIds.has(targetId)) {
        errors.push({
          path: at("targetIds"),
          code: "scene_dangling_target",
          message: `Scene "${scene.id ?? i}" targets unknown node "${targetId}"`,
        });
      }
    }
    for (const edgeId of scene.highlightEdgeIds ?? []) {
      if (!edgeIds.has(edgeId)) {
        errors.push({
          path: at("highlightEdgeIds"),
          code: "scene_dangling_edge",
          message: `Scene "${scene.id ?? i}" highlights unknown edge "${edgeId}"`,
        });
      }
    }
  });

  return errors;
}