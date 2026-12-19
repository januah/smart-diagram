import type { DiagramDocument } from '@smart-diagram/shared';

/**
 * Remap a model-generated document's group, node, and edge IDs to fresh unique
 * IDs so the proposal binds cleanly to the target diagram without carrying
 * template/model IDs or introducing dangling references (UX-09).
 */
export function remapProposalIds(
  doc: DiagramDocument,
  makeId: () => string = () => crypto.randomUUID(),
): DiagramDocument {
  const groupMap = new Map<string, string>();
  const nodeMap = new Map<string, string>();
  const edgeMap = new Map<string, string>();

  for (const g of doc.groups ?? []) {
    groupMap.set(g.id, makeId());
  }
  for (const n of doc.nodes) {
    nodeMap.set(n.id, makeId());
  }
  for (const e of doc.edges) {
    edgeMap.set(e.id, makeId());
  }

  const groups = (doc.groups ?? []).map((g) => ({
    ...g,
    id: groupMap.get(g.id)!,
    ...(g.parentId ? { parentId: groupMap.get(g.parentId) ?? g.parentId } : {}),
  }));

  const nodes = doc.nodes.map((n) => ({
    ...n,
    id: nodeMap.get(n.id)!,
    ...(n.groupId ? { groupId: groupMap.get(n.groupId) ?? n.groupId } : {}),
  }));

  const edges = doc.edges.map((e) => ({
    ...e,
    id: edgeMap.get(e.id)!,
    source: nodeMap.get(e.source) ?? e.source,
    target: nodeMap.get(e.target) ?? e.target,
  }));

  const pins = (doc.layout?.pins ?? []).map((p) => {
    const next = { ...p };
    if (p.nodeId !== undefined) next.nodeId = nodeMap.get(p.nodeId) ?? p.nodeId;
    if (p.edgeId !== undefined) next.edgeId = edgeMap.get(p.edgeId) ?? p.edgeId;
    if (p.groupId !== undefined) next.groupId = groupMap.get(p.groupId) ?? p.groupId;
    return next;
  });

  const scenes = doc.scenes?.map((s) => ({
    ...s,
    id: makeId(),
    ...(s.targetIds ? { targetIds: s.targetIds.map((id) => nodeMap.get(id) ?? id) } : {}),
    ...(s.highlightEdgeIds ? { highlightEdgeIds: s.highlightEdgeIds.map((id) => edgeMap.get(id) ?? id) } : {}),
  }));

  const warnings = (doc.warnings ?? []).map((w) => {
    const next = { ...w };
    if (w.nodeId !== undefined) next.nodeId = nodeMap.get(w.nodeId) ?? w.nodeId;
    if (w.edgeId !== undefined) next.edgeId = edgeMap.get(w.edgeId) ?? w.edgeId;
    if (w.groupId !== undefined) next.groupId = groupMap.get(w.groupId) ?? w.groupId;
    return next;
  });

  return {
    ...doc,
    groups,
    nodes,
    edges,
    warnings,
    ...(scenes !== undefined ? { scenes } : {}),
    layout: { ...doc.layout, pins },
  };
}
