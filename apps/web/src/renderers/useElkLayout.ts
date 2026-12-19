/**
 * React hook: compute positioned layout geometry for a canonical diagram
 * document (ELK worker for architecture/flowchart/ERD/BPMN; deterministic
 * column layout for sequence diagrams so ordering is semantic per FR-11).
 */
import { useEffect, useRef, useState } from 'react';
import type { DiagramDocument, LayoutPin } from '@smart-diagram/shared';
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
export const SEQ_LIFE_W = 160;
export const SEQ_HEADER_H = 56;
export const SEQ_TOP = 96;
export const SEQ_BOTTOM_PAD = 48;
export const SEQ_ROW_H = 36;
export const SEQ_MIN_LIFELINE_LEN = 220;
const SEQ_PAD = 20;

/**
 * Deterministic sequence-diagram column layout (FR-11 / UX-16).
 * Participants sit on a horizontal band; messages descend in document order
 * independent of graph topology.
 */
export function buildSequenceLayout(document: DiagramDocument): LayoutResult {
  const participants = document.nodes;
  const count = Math.max(participants.length, 1);
  const width = count * SEQ_LIFE_W + 2 * SEQ_PAD;
  const messageSpan = Math.max(SEQ_MIN_LIFELINE_LEN, document.edges.length * SEQ_ROW_H + 56);
  const height = SEQ_TOP + messageSpan + SEQ_BOTTOM_PAD;
  const centerX = (idx: number): number => SEQ_PAD + idx * SEQ_LIFE_W + SEQ_LIFE_W / 2;

  const byId = new Map(participants.map((p, i) => [p.id, i]));
  const nodes: PositionedNode[] = participants.map((p, i) => ({
    id: p.id,
    x: centerX(i) - 64,
    y: SEQ_PAD,
    width: 128,
    height: height - SEQ_PAD - SEQ_BOTTOM_PAD,
  }));

  const groups: PositionedGroup[] = document.groups.map((g) => {
    const members = participants
      .map((p, i) => (p.groupId === g.id ? i : -1))
      .filter((i) => i >= 0);
    const minIdx = members.length > 0 ? Math.min(...members) : 0;
    const maxIdx = members.length > 0 ? Math.max(...members) : count - 1;
    const fx = centerX(minIdx) - 70;
    const fw = centerX(maxIdx) + 70 - fx;
    const fy = SEQ_TOP + 6;
    const fh = Math.max(height - SEQ_BOTTOM_PAD - fy - 8, 48);
    return { id: g.id, x: fx, y: fy, width: fw, height: fh, parentId: g.parentId };
  });

  const edges: PositionedEdgeRoute[] = [];
  document.edges.forEach((edge, order) => {
    const si = byId.get(edge.source);
    const ti = byId.get(edge.target);
    if (si === undefined || ti === undefined) return;
    const y = SEQ_TOP + 28 + order * SEQ_ROW_H;
    const x1 = centerX(si);
    const x2 = centerX(ti);
    const points =
      si === ti
        ? [
            { x: x1, y },
            { x: x1 + 42, y },
            { x: x1 + 42, y: y + 18 },
            { x: x1, y: y + 18 },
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
 * Position pins (`x`, `y`) and resize pins (`width`, `height`) are applied
 * independently so size-only pins take effect even without `x`/`y` pins.
 */
export function applyPins(result: LayoutResult, pins: LayoutPin[]): void {
  if (pins.length === 0) return;

  const posById = new Map<string, { x: number; y: number }>();
  const sizeById = new Map<string, { width: number; height: number }>();

  for (const p of pins) {
    if (!p.nodeId) continue;
    if (
      typeof p.x === 'number' &&
      Number.isFinite(p.x) &&
      typeof p.y === 'number' &&
      Number.isFinite(p.y)
    ) {
      posById.set(p.nodeId, { x: p.x, y: p.y });
    }
    if (
      typeof p.width === 'number' &&
      Number.isFinite(p.width) &&
      p.width > 0 &&
      typeof p.height === 'number' &&
      Number.isFinite(p.height) &&
      p.height > 0
    ) {
      sizeById.set(p.nodeId, { width: p.width, height: p.height });
    }
  }

  if (posById.size === 0 && sizeById.size === 0) return;

  const deltas = new Map<string, { dx: number; dy: number }>();
  for (const n of result.nodes) {
    const pos = posById.get(n.id);
    if (pos) {
      deltas.set(n.id, { dx: pos.x - n.x, dy: pos.y - n.y });
      n.x = pos.x;
      n.y = pos.y;
    }
    const size = sizeById.get(n.id);
    if (size) {
      n.width = size.width;
      n.height = size.height;
    }
  }

  if (deltas.size === 0) return;

  // Re-anchor edge endpoints touching moved nodes by their delta so connectors
  // stay attached to the moved node without collapsing to top-left origin.
  for (const edge of result.edges) {
    const points = edge.points;
    if (points.length === 0) continue;
    const sDelta = deltas.get(edge.source);
    const tDelta = deltas.get(edge.target);
    if (sDelta) {
      points[0] = { x: points[0].x + sDelta.dx, y: points[0].y + sDelta.dy };
    }
    if (tDelta) {
      const last = points.length - 1;
      points[last] = { x: points[last].x + tDelta.dx, y: points[last].y + tDelta.dy };
    }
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
 * Extract ELK edges into ROOT-ABSOLUTE coordinates by accumulating compound
 * parent offsets (matching apps/api/src/exports/renderSvg.ts).
 */
function extractEdges(
  elkNode: ElkNode,
  out: LayoutResult,
  offsetX = 0,
  offsetY = 0,
) {
  const isRoot = elkNode.id === 'root';
  const absX = isRoot ? 0 : offsetX + (elkNode.x ?? 0);
  const absY = isRoot ? 0 : offsetY + (elkNode.y ?? 0);
  for (const edge of elkNode.edges ?? []) {
    const section = edge.sections?.[0];
    if (section) {
      const points = [
        section.startPoint,
        ...(section.bendPoints ?? []),
        section.endPoint,
      ].map((p) => ({ x: p.x + absX, y: p.y + absY }));
      out.edges.push({
        id: edge.id,
        source: edge.sources[0],
        target: edge.targets[0],
        points,
      });
    }
  }
  for (const child of elkNode.children ?? []) {
    extractEdges(child, out, absX, absY);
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
      flatten(response.graph, undefined, out, groupIds);
      extractEdges(response.graph, out);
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
