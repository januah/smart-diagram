/**
 * React hook: compute positioned layout geometry for a canonical diagram
 * document (ELK worker for architecture/flowchart/ERD/BPMN; deterministic
 * column layout for sequence diagrams so ordering is semantic per FR-11).
 */
import { useEffect, useRef, useState } from 'react';
import {
  computeSiblingPortOffsets,
  routeOrthogonalConnection,
  type Box2D,
  type DiagramDocument,
  type LayoutPin,
} from '@smart-diagram/shared';
import type { ElkNode } from 'elkjs/lib/elk.bundled.js';
import ElkWorker from '../workers/elk.worker?worker';
import { buildElkInput } from './buildElkInput';
import type { ElkLayoutResponse } from '../workers/elk.worker';

export interface PositionedNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Parent group id, if this node sits inside a group. */
  parentId?: string;
}

export interface PositionedGroup {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentId?: string;
}

export interface PositionedEdgeRoute {
  id: string;
  source: string;
  target: string;
  /** Orthogonal polyline points in flow coordinates. */
  points: { x: number; y: number }[];
  /** Sequence message row index (only set for sequence diagrams). */
  order?: number;
}

export interface LayoutResult {
  nodes: PositionedNode[];
  groups: PositionedGroup[];
  edges: PositionedEdgeRoute[];
  width: number;
  height: number;
}

const EMPTY: LayoutResult = { nodes: [], groups: [], edges: [], width: 0, height: 0 };

/** Sequence geometry constants mirroring apps/api/src/exports/renderSvg.ts. */
export const SEQ_LIFE_W = 230;
export const SEQ_HEADER_H = 56;
export const SEQ_TOP = 96;
export const SEQ_BOTTOM_PAD = 48;
export const SEQ_ROW_H = 50;
export const SEQ_MIN_LIFELINE_LEN = 220;
const SEQ_PAD = 32;

/**
 * Deterministic sequence-diagram column layout (FR-11 / UX-16).
 * Participants sit on a horizontal band; messages descend in document order
 * independent of graph topology.
 */
export function buildSequenceLayout(document: DiagramDocument): LayoutResult {
  const participants = document.nodes;
  const count = Math.max(participants.length, 1);
  const width = count * SEQ_LIFE_W + 2 * SEQ_PAD;
  const byId = new Map(participants.map((p, i) => [p.id, i]));
  const rowOffsets: number[] = [];
  let cursorY = SEQ_TOP + 34;
  document.edges.forEach((edge) => {
    rowOffsets.push(cursorY);
    cursorY += edge.source === edge.target ? SEQ_ROW_H + 24 : SEQ_ROW_H;
  });
  const messageSpan = Math.max(SEQ_MIN_LIFELINE_LEN, cursorY - SEQ_TOP + 32);
  const height = SEQ_TOP + messageSpan + SEQ_BOTTOM_PAD;
  const centerX = (idx: number): number => SEQ_PAD + idx * SEQ_LIFE_W + SEQ_LIFE_W / 2;

  const pinByNode = new Map<string, LayoutPin>();
  for (const p of document.layout?.pins ?? []) {
    if (p.nodeId) pinByNode.set(p.nodeId, p);
  }

  const nodes: PositionedNode[] = participants.map((p, i) => {
    const pin = pinByNode.get(p.id);
    const w = pin && typeof pin.width === 'number' && pin.width > 0 ? pin.width : 128;
    const h = pin && typeof pin.height === 'number' && pin.height > 0 ? pin.height : height - SEQ_PAD - SEQ_BOTTOM_PAD;
    const x = pin && typeof pin.x === 'number' && Number.isFinite(pin.x) ? pin.x : centerX(i) - w / 2;
    const y = pin && typeof pin.y === 'number' && Number.isFinite(pin.y) ? pin.y : SEQ_PAD;
    return { id: p.id, x, y, width: w, height: h };
  });
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const participantCenterX = (id: string, fallbackIdx: number): number => {
    const n = nodeById.get(id);
    return n ? n.x + n.width / 2 : centerX(fallbackIdx);
  };

  const totalBandTop = SEQ_TOP + 6;
  const totalBandH = Math.max(height - SEQ_BOTTOM_PAD - totalBandTop - 8, 48);
  const groupCount = document.groups.length;
  const groups: PositionedGroup[] = document.groups.map((g, gIdx) => {
    const members = participants
      .map((p, i) => (p.groupId === g.id ? i : -1))
      .filter((i) => i >= 0);
    const minIdx = members.length > 0 ? Math.min(...members) : 0;
    const maxIdx = members.length > 0 ? Math.max(...members) : count - 1;
    const fx = centerX(minIdx) - 82;
    const fw = centerX(maxIdx) + 82 - fx;
    if (groupCount <= 1) {
      return { id: g.id, x: fx, y: totalBandTop, width: fw, height: totalBandH };
    }
    const sliceH = Math.max(40, Math.floor((totalBandH - (groupCount - 1) * 8) / groupCount));
    const fy = totalBandTop + gIdx * (sliceH + 8);
    return { id: g.id, x: fx, y: fy, width: fw, height: sliceH };
  });

  const edges: PositionedEdgeRoute[] = [];
  document.edges.forEach((edge, order) => {
    const si = byId.get(edge.source);
    const ti = byId.get(edge.target);
    if (si === undefined || ti === undefined) return;
    const y = rowOffsets[order] ?? SEQ_TOP + 34 + order * SEQ_ROW_H;
    const x1 = participantCenterX(edge.source, si);
    const x2 = participantCenterX(edge.target, ti);
    const points =
      si === ti
        ? [
            { x: x1, y },
            { x: x1 + 48, y },
            { x: x1 + 48, y: y + 22 },
            { x: x1, y: y + 22 },
          ]
        : [
            { x: x1, y },
            { x: x2, y },
          ];
    edges.push({ id: edge.id, source: edge.source, target: edge.target, points, order });
  });

  return { nodes, groups, edges, width, height };
}

/**
 * Override ELK-computed positions AND dimensions with user pins (PRD FR-04).
 * Supports both node pins (`nodeId`) and group pins (`groupId`), applied
 * independently so size-only pins take effect even without `x`/`y` pins.
 * Edges touching any pinned node (or node inside a pinned group) are cleanly
 * rerouted with `routeOrthogonalConnection` using root-absolute boxes.
 */
export function applyPins(result: LayoutResult, pins: LayoutPin[]): void {
  if (pins.length === 0) return;

  const posByNodeId = new Map<string, { x: number; y: number }>();
  const sizeByNodeId = new Map<string, { width: number; height: number }>();
  const posByGroupId = new Map<string, { x: number; y: number }>();
  const sizeByGroupId = new Map<string, { width: number; height: number }>();

  for (const p of pins) {
    const hasPos =
      typeof p.x === 'number' &&
      Number.isFinite(p.x) &&
      typeof p.y === 'number' &&
      Number.isFinite(p.y);
    const hasSize =
      typeof p.width === 'number' &&
      Number.isFinite(p.width) &&
      p.width > 0 &&
      typeof p.height === 'number' &&
      Number.isFinite(p.height) &&
      p.height > 0;

    if (p.nodeId) {
      if (hasPos) posByNodeId.set(p.nodeId, { x: p.x!, y: p.y! });
      if (hasSize) sizeByNodeId.set(p.nodeId, { width: p.width!, height: p.height! });
    } else if (p.groupId) {
      if (hasPos) posByGroupId.set(p.groupId, { x: p.x!, y: p.y! });
      if (hasSize) sizeByGroupId.set(p.groupId, { width: p.width!, height: p.height! });
    }
  }

  const touchedGroups = new Set<string>();
  for (const g of result.groups) {
    const pos = posByGroupId.get(g.id);
    if (pos) {
      g.x = pos.x;
      g.y = pos.y;
      touchedGroups.add(g.id);
    }
    const size = sizeByGroupId.get(g.id);
    if (size) {
      g.width = size.width;
      g.height = size.height;
      touchedGroups.add(g.id);
    }
  }

  const touchedNodes = new Set<string>();
  for (const n of result.nodes) {
    const pos = posByNodeId.get(n.id);
    if (pos) {
      n.x = pos.x;
      n.y = pos.y;
      touchedNodes.add(n.id);
    }
    const size = sizeByNodeId.get(n.id);
    if (size) {
      n.width = size.width;
      n.height = size.height;
      touchedNodes.add(n.id);
    }
  }

  if (touchedNodes.size === 0 && touchedGroups.size === 0) return;

  // Build root-absolute bounding boxes for every group and node after applying pins.
  const groupById = new Map(result.groups.map((g) => [g.id, g]));
  const absGroupOffset = (groupId: string | undefined): { x: number; y: number; touched: boolean } => {
    let x = 0;
    let y = 0;
    let touched = false;
    let cursor = groupId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const g = groupById.get(cursor);
      if (!g) break;
      x += g.x;
      y += g.y;
      if (touchedGroups.has(g.id)) touched = true;
      cursor = g.parentId;
    }
    return { x, y, touched };
  };

  const absBoxes = new Map<string, Box2D>();
  for (const n of result.nodes) {
    const parent = absGroupOffset(n.parentId);
    absBoxes.set(n.id, {
      x: parent.x + n.x,
      y: parent.y + n.y,
      width: n.width,
      height: n.height,
    });
    if (parent.touched) touchedNodes.add(n.id);
  }

  if (touchedNodes.size === 0) return;

  const portOffsets = computeSiblingPortOffsets(result.edges);
  for (const edge of result.edges) {
    if (!touchedNodes.has(edge.source) && !touchedNodes.has(edge.target)) continue;
    const srcBox = absBoxes.get(edge.source);
    const tgtBox = absBoxes.get(edge.target);
    if (!srcBox || !tgtBox) continue;
    edge.points = routeOrthogonalConnection(srcBox, tgtBox, portOffsets.get(edge.id) ?? 0);
  }
}

function flatten(
  elkNode: ElkNode,
  parentId: string | undefined,
  out: LayoutResult,
  groupIds: Set<string>,
) {
  if (elkNode.x !== undefined && elkNode.y !== undefined && elkNode.id !== 'root') {
    const box = {
      x: elkNode.x,
      y: elkNode.y,
      width: elkNode.width ?? 0,
      height: elkNode.height ?? 0,
    };
    if (groupIds.has(elkNode.id)) {
      out.groups.push({ id: elkNode.id, parentId, ...box });
    } else {
      out.nodes.push({ id: elkNode.id, parentId, ...box });
    }
  }
  for (const child of elkNode.children ?? []) {
    flatten(child, elkNode.id === 'root' ? parentId : elkNode.id, out, groupIds);
  }
}

/**
 * Record the root-absolute (x, y) offset for every ELK node/group so edges with
 * an explicit `edge.container` resolve to the right coordinate frame.
 */
function collectAbsOffsets(
  elkNode: ElkNode,
  map: Map<string, { x: number; y: number }>,
  offsetX = 0,
  offsetY = 0,
) {
  const isRoot = elkNode.id === 'root';
  const absX = isRoot ? 0 : offsetX + (elkNode.x ?? 0);
  const absY = isRoot ? 0 : offsetY + (elkNode.y ?? 0);
  map.set(elkNode.id, { x: absX, y: absY });
  for (const child of elkNode.children ?? []) {
    collectAbsOffsets(child, map, absX, absY);
  }
}

/**
 * Extract ELK edges into ROOT-ABSOLUTE coordinates by honoring `edge.container`
 * (under `hierarchyHandling: INCLUDE_CHILDREN`, ELK leaves grouped edges on
 * `root.edges` while expressing their waypoints relative to `edge.container`).
 */
function extractEdges(
  elkNode: ElkNode,
  out: LayoutResult,
  absOffsets: Map<string, { x: number; y: number }>,
  offsetX = 0,
  offsetY = 0,
) {
  const isRoot = elkNode.id === 'root';
  const absX = isRoot ? 0 : offsetX + (elkNode.x ?? 0);
  const absY = isRoot ? 0 : offsetY + (elkNode.y ?? 0);
  for (const edge of elkNode.edges ?? []) {
    const section = edge.sections?.[0];
    if (section) {
      const containerId = (edge as { container?: string }).container;
      const base = (containerId ? absOffsets.get(containerId) : undefined) ?? { x: absX, y: absY };
      const points = [
        section.startPoint,
        ...(section.bendPoints ?? []),
        section.endPoint,
      ].map((p) => ({ x: p.x + base.x, y: p.y + base.y }));
      out.edges.push({
        id: edge.id,
        source: edge.sources[0],
        target: edge.targets[0],
        points,
      });
    }
  }
  for (const child of elkNode.children ?? []) {
    extractEdges(child, out, absOffsets, absX, absY);
  }
}

export function useElkLayout(document: DiagramDocument | null): LayoutResult {
  const [result, setResult] = useState<LayoutResult>(EMPTY);
  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!document || (document.nodes.length === 0 && document.groups.length === 0)) {
      setResult(EMPTY);
      return;
    }

    // FR-11 / UX-16: sequence diagrams use deterministic lifeline column layout.
    if (document.diagram?.type === 'sequence') {
      setResult(buildSequenceLayout(document));
      return;
    }

    const worker = new ElkWorker();
    workerRef.current = worker;
    const id = ++requestIdRef.current;

    const onMessage = (event: MessageEvent<ElkLayoutResponse>) => {
      const response = event.data;
      if (response.id !== id) return;
      if (response.type === 'error' || !response.graph) {
        console.error('ELK layout failed:', response.error);
        setResult(EMPTY);
        return;
      }
      const out: LayoutResult = { nodes: [], groups: [], edges: [], width: 0, height: 0 };
      const groupIds = new Set(document.groups.map((g) => g.id));
      const absOffsets = new Map<string, { x: number; y: number }>();
      collectAbsOffsets(response.graph, absOffsets);
      flatten(response.graph, undefined, out, groupIds);
      extractEdges(response.graph, out, absOffsets);
      out.width = response.graph.width ?? 0;
      out.height = response.graph.height ?? 0;
      applyPins(out, document.layout.pins);
      setResult(out);
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', (event: ErrorEvent) => {
      console.error('ELK worker error:', event.message);
      setResult(EMPTY);
    });

    const { root, options } = buildElkInput(document);
    worker.postMessage({ type: 'layout', id, graph: root, options });

    return () => {
      worker.removeEventListener('message', onMessage);
      worker.terminate();
      workerRef.current = null;
    };
  }, [document]);

  return result;
}
