/**
 * FR-10 / AC-04: semantic diff between two canonical documents.
 *
 * The chat refine flow previews a proposal before applying it. The diff is
 * computed over *semantic* collections (nodes, edges, groups, scenes, pins),
 * keyed by stable ids — never over geometry or JSON text — so the preview
 * answers "what changes in the diagram" rather than "what changed in the file".
 *
 * Used by the editor preview UI (apply/reject) and by the FR-10 acceptance
 * checks (only requested elements change; reject restores the original).
 */

import type {
  DiagramDocument,
  DocumentEdge,
  DocumentGroup,
  DocumentNode,
  LayoutPin,
} from './diagram-schema.js';

/** One semantic entry change, keyed by the entity's stable id. */
export interface DiffEntry<T> {
  id: string;
  before?: T;
  after?: T;
}

export interface DocumentDiff {
  nodes: CollectionDiff<DocumentNode>;
  edges: CollectionDiff<DocumentEdge>;
  groups: CollectionDiff<DocumentGroup>;
  /** Layout pins keyed by "node:<id>" / "edge:<id>" / "group:<id>". */
  pins: CollectionDiff<LayoutPin>;
  /** True when scenes differ (FR-14); scene-level detail is not diffed. */
  scenesChanged: boolean;
  /** Counts for quick summary rendering. */
  counts: { added: number; removed: number; changed: number };
}

function keyOfPin(pin: LayoutPin): string {
  if (pin.nodeId) return `node:${pin.nodeId}`;
  if (pin.edgeId) return `edge:${pin.edgeId}`;
  if (pin.groupId) return `group:${pin.groupId}`;
  return 'unknown';
}

function indexById<T extends { id: string }>(items: T[] | undefined): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items ?? []) map.set(item.id, item);
  return map;
}

/** Stable JSON stringify: object keys sorted so diffs are order-insensitive. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, val) => {
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      const sorted: Record<string, unknown> = {};
      for (const k of Object.keys(val).sort()) sorted[k] = (val as Record<string, unknown>)[k];
      return sorted;
    }
    return val;
  });
}

interface CollectionDiff<T> {
  added: DiffEntry<T>[];
  removed: DiffEntry<T>[];
  changed: DiffEntry<T>[];
}

function diffCollections<T>(
  before: Map<string, T>,
  after: Map<string, T>,
): CollectionDiff<T> {
  const added: DiffEntry<T>[] = [];
  const removed: DiffEntry<T>[] = [];
  const changed: DiffEntry<T>[] = [];
  for (const [id, item] of after) {
    const prev = before.get(id);
    if (!prev) {
      added.push({ id, after: item });
    } else if (canonical(prev) !== canonical(item)) {
      changed.push({ id, before: prev, after: item });
    }
  }
  for (const [id, item] of before) {
    if (!after.has(id)) removed.push({ id, before: item });
  }
  added.sort((a, b) => a.id.localeCompare(b.id));
  removed.sort((a, b) => a.id.localeCompare(b.id));
  changed.sort((a, b) => a.id.localeCompare(b.id));
  return { added, removed, changed };
}

/**
 * Compute the semantic diff between two documents. `before` is the current
 * (stored) document, `after` is the proposal. Result collections are sorted by
 * id for stable rendering.
 */
export function computeDocumentDiff(before: DiagramDocument, after: DiagramDocument): DocumentDiff {
  const nodes = diffCollections(indexById(before.nodes), indexById(after.nodes));
  const edges = diffCollections(indexById(before.edges), indexById(after.edges));
  const groups = diffCollections(indexById(before.groups), indexById(after.groups));

  const beforePins = new Map((before.layout?.pins ?? []).map((p) => [keyOfPin(p), p]));
  const afterPins = new Map((after.layout?.pins ?? []).map((p) => [keyOfPin(p), p]));
  const pins = diffCollections(beforePins, afterPins);

  const scenesChanged = canonical(before.scenes ?? []) !== canonical(after.scenes ?? []);

  const counts = {
    added: nodes.added.length + edges.added.length + groups.added.length + pins.added.length,
    removed: nodes.removed.length + edges.removed.length + groups.removed.length + pins.removed.length,
    changed: nodes.changed.length + edges.changed.length + groups.changed.length + pins.changed.length,
  };

  return { nodes, edges, groups, pins, scenesChanged, counts };
}

/** Human-readable one-line summary of a diff, e.g. "+2 nodes, ~1 edge". */
export function summarizeDiff(diff: DocumentDiff): string {
  const parts: string[] = [];
  const fmt = (label: string, n: number) => {
    if (n > 0) parts.push(`${n} ${label}${n === 1 ? '' : 's'}`);
  };
  fmt('node', diff.nodes.added.length + diff.nodes.removed.length + diff.nodes.changed.length);
  fmt('edge', diff.edges.added.length + diff.edges.removed.length + diff.edges.changed.length);
  fmt('group', diff.groups.added.length + diff.groups.removed.length + diff.groups.changed.length);
  fmt('pin', diff.pins.added.length + diff.pins.removed.length + diff.pins.changed.length);
  if (diff.scenesChanged) parts.push('scenes');
  return parts.length === 0 ? 'no semantic changes' : parts.join(', ');
}
