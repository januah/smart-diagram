/**
 * React hook: compute positioned layout geometry for a canonical diagram
 * document (ELK worker for architecture/flowchart/ERD/BPMN; deterministic
 * column layout for sequence diagrams so ordering is semantic per FR-11).
 */
import { useEffect, useRef, useState } from 'react';
import {
  computeSiblingPortOffsets,
  isUseCaseActor,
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

/** Layered diagram geometry mirroring apps/api/src/exports/renderSvg.ts. */
const LAYER_MARGIN_X = 32;
const LAYER_MARGIN_Y = 32;
const LAYER_PAD_X = 28;
const LAYER_HEADER_H = 40;
const LAYER_PAD_BOTTOM = 22;
const LAYER_GAP = 36;
const LAYER_NODE_W = 168;
const LAYER_NODE_H = 60;
const LAYER_NODE_GAP_X = 64;
const LAYER_NODE_GAP_Y = 24;
const LAYER_MAX_PER_ROW = 5;
const LAYER_MIN_BAND_W = 560;

/** UML Use Case diagram geometry mirroring apps/api/src/exports/renderSvg.ts. */
const UC_ACTOR_W = 116;
const UC_ACTOR_H = 104;
const UC_OVAL_W = 188;
const UC_OVAL_H = 64;
const UC_COL_GAP = 104;
const UC_ROW_GAP = 32;
const UC_BOUNDARY_PAD_X = 36;
const UC_BOUNDARY_PAD_TOP = 48;
const UC_BOUNDARY_PAD_BOTTOM = 32;
const UC_SIDE_GAP = 92;
const UC_MARGIN_X = 36;
const UC_MARGIN_Y = 32;

function clipToBoxPerimeter(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  box: Box2D,
): { x: number; y: number } {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = toX - fromX;
  const dy = toY - fromY;
  if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return { x: cx, y: cy };
  const hw = box.width / 2;
  const hh = box.height / 2;
  const sx = Math.abs(dx) > 0.001 ? hw / Math.abs(dx) : Infinity;
  const sy = Math.abs(dy) > 0.001 ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(sx, sy);
  return { x: cx + dx * t, y: cy + dy * t };
}

/**
 * Deterministic 3-column UML Use Case layout:
 * primary actors on the left, system boundary frame(s) with oval use cases
 * centered (semantically split into primary vs include/extend helper columns),
 * secondary/external actors on the right. Use cases carry `parentId`
 * pointing at their boundary group with parent-relative coordinates for React Flow.
 */
export function buildUseCaseLayout(document: DiagramDocument): LayoutResult {
  const docGroups = document.groups ?? [];
  const docNodes = document.nodes ?? [];
  const nodePinById = new Map<string, LayoutPin>();
  const groupPinById = new Map<string, LayoutPin>();
  for (const p of document.layout?.pins ?? []) {
    if (p.nodeId) nodePinById.set(p.nodeId, p);
    if (p.groupId) groupPinById.set(p.groupId, p);
  }

  const sizeFor = (id: string, defaultW: number, defaultH: number, isGroup = false) => {
    const pin = isGroup ? groupPinById.get(id) : nodePinById.get(id);
    return {
      width: typeof pin?.width === 'number' && Number.isFinite(pin.width) && pin.width > 0 ? pin.width : defaultW,
      height: typeof pin?.height === 'number' && Number.isFinite(pin.height) && pin.height > 0 ? pin.height : defaultH,
    };
  };

  const leftActors: DiagramDocument['nodes'] = [];
  const rightActors: DiagramDocument['nodes'] = [];
  const useCases: DiagramDocument['nodes'] = [];
  for (const n of docNodes) {
    if (isUseCaseActor(n)) {
      const side = n.variant && typeof n.variant === 'object' ? (n.variant as Record<string, unknown>).side : undefined;
      if (side === 'right' || (side !== 'left' && n.kind === 'external')) rightActors.push(n);
      else leftActors.push(n);
    } else {
      useCases.push(n);
    }
  }

  // Semantically split into 2 columns when > 4 use cases:
  // col 0 = primary actor-facing use cases; col 1 = «include» targets / «extend» sources not tied directly to left actors.
  const leftActorIds = new Set(leftActors.map((a) => a.id));
  const touchedByLeftActor = new Set<string>();
  const helperIds = new Set<string>();
  for (const e of document.edges ?? []) {
    if (leftActorIds.has(e.source)) touchedByLeftActor.add(e.target);
    if (leftActorIds.has(e.target)) touchedByLeftActor.add(e.source);
    const rel = e.variant && typeof e.variant === 'object' ? (e.variant as Record<string, unknown>).relation : undefined;
    if (rel === 'include') helperIds.add(e.target);
    if (rel === 'extend') helperIds.add(e.source);
  }

  let col0: DiagramDocument['nodes'] = [];
  let col1: DiagramDocument['nodes'] = [];
  if (useCases.length > 4) {
    for (const uc of useCases) {
      if (helperIds.has(uc.id) && !touchedByLeftActor.has(uc.id)) col1.push(uc);
      else col0.push(uc);
    }
    if (col0.length === 0 || col1.length === 0) {
      const mid = Math.ceil(useCases.length / 2);
      col0 = useCases.slice(0, mid);
      col1 = useCases.slice(mid);
    }
  } else {
    col0 = useCases;
  }

  const boundaryGroup = docGroups[0];
  const ucCols = col1.length > 0 ? 2 : 1;
  const col0H = col0.length * UC_OVAL_H + Math.max(0, col0.length - 1) * UC_ROW_GAP;
  const col1H = col1.length * UC_OVAL_H + Math.max(0, col1.length - 1) * UC_ROW_GAP;
  const innerW = ucCols * UC_OVAL_W + (ucCols - 1) * UC_COL_GAP;
  const innerH = Math.max(UC_OVAL_H, col0H, col1H);
  const defaultBoundaryW = Math.max(innerW + UC_BOUNDARY_PAD_X * 2, 280);
  const defaultBoundaryH = Math.max(innerH + UC_BOUNDARY_PAD_TOP + UC_BOUNDARY_PAD_BOTTOM, 180);
  const bSize = boundaryGroup ? sizeFor(boundaryGroup.id, defaultBoundaryW, defaultBoundaryH, true) : { width: defaultBoundaryW, height: defaultBoundaryH };

  const leftColX = UC_MARGIN_X;
  const boundaryX = leftActors.length > 0 ? leftColX + UC_ACTOR_W + UC_SIDE_GAP : UC_MARGIN_X;
  const rightColX = boundaryX + bSize.width + UC_SIDE_GAP;

  const leftTotalH = leftActors.length * UC_ACTOR_H + Math.max(0, leftActors.length - 1) * UC_ROW_GAP;
  const rightTotalH = rightActors.length * UC_ACTOR_H + Math.max(0, rightActors.length - 1) * UC_ROW_GAP;
  const stageH = Math.max(bSize.height, leftTotalH, rightTotalH);
  const boundaryTopY = UC_MARGIN_Y + (stageH - bSize.height) / 2;

  const groups: PositionedGroup[] = [];
  const nodes: PositionedNode[] = [];
  const groupAbsById = new Map<string, PositionedGroup>();

  if (boundaryGroup) {
    const gPin = groupPinById.get(boundaryGroup.id);
    const pg: PositionedGroup = {
      id: boundaryGroup.id,
      x: typeof gPin?.x === 'number' && Number.isFinite(gPin.x) ? gPin.x : boundaryX,
      y: typeof gPin?.y === 'number' && Number.isFinite(gPin.y) ? gPin.y : boundaryTopY,
      width: bSize.width,
      height: bSize.height,
    };
    groups.push(pg);
    groupAbsById.set(pg.id, pg);
  }

  docGroups.slice(1).forEach((g, idx) => {
    const gPin = groupPinById.get(g.id);
    const sz = sizeFor(g.id, 220, 80, true);
    const pg: PositionedGroup = {
      id: g.id,
      x: typeof gPin?.x === 'number' && Number.isFinite(gPin.x) ? gPin.x : boundaryX + idx * 20,
      y: typeof gPin?.y === 'number' && Number.isFinite(gPin.y) ? gPin.y : boundaryTopY + bSize.height + 24 + idx * 20,
      width: sz.width,
      height: sz.height,
    };
    groups.push(pg);
    groupAbsById.set(pg.id, pg);
  });

  const leftStartY = UC_MARGIN_Y + (stageH - leftTotalH) / 2;
  leftActors.forEach((actor, idx) => {
    const sz = sizeFor(actor.id, UC_ACTOR_W, UC_ACTOR_H);
    const pin = nodePinById.get(actor.id);
    nodes.push({
      id: actor.id,
      x: typeof pin?.x === 'number' && Number.isFinite(pin.x) ? pin.x : leftColX,
      y: typeof pin?.y === 'number' && Number.isFinite(pin.y) ? pin.y : leftStartY + idx * (UC_ACTOR_H + UC_ROW_GAP),
      width: sz.width,
      height: sz.height,
    });
  });

  const rightStartY = UC_MARGIN_Y + (stageH - rightTotalH) / 2;
  rightActors.forEach((actor, idx) => {
    const sz = sizeFor(actor.id, UC_ACTOR_W, UC_ACTOR_H);
    const pin = nodePinById.get(actor.id);
    nodes.push({
      id: actor.id,
      x: typeof pin?.x === 'number' && Number.isFinite(pin.x) ? pin.x : rightColX,
      y: typeof pin?.y === 'number' && Number.isFinite(pin.y) ? pin.y : rightStartY + idx * (UC_ACTOR_H + UC_ROW_GAP),
      width: sz.width,
      height: sz.height,
    });
  });

  const placeColumn = (list: DiagramDocument['nodes'], colIdx: number, totalH: number) => {
    const startY = UC_BOUNDARY_PAD_TOP + (innerH - totalH) / 2;
    list.forEach((uc, row) => {
      const sz = sizeFor(uc.id, UC_OVAL_W, UC_OVAL_H);
      const pin = nodePinById.get(uc.id);
      const parentId = uc.groupId && groupAbsById.has(uc.groupId) ? uc.groupId : boundaryGroup?.id;
      const relX = UC_BOUNDARY_PAD_X + colIdx * (UC_OVAL_W + UC_COL_GAP);
      const relY = startY + row * (UC_OVAL_H + UC_ROW_GAP);
      if (parentId) {
        nodes.push({
          id: uc.id,
          x: typeof pin?.x === 'number' && Number.isFinite(pin.x) ? pin.x : relX,
          y: typeof pin?.y === 'number' && Number.isFinite(pin.y) ? pin.y : relY,
          width: sz.width,
          height: sz.height,
          parentId,
        });
      } else {
        nodes.push({
          id: uc.id,
          x: typeof pin?.x === 'number' && Number.isFinite(pin.x) ? pin.x : boundaryX + relX,
          y: typeof pin?.y === 'number' && Number.isFinite(pin.y) ? pin.y : boundaryTopY + relY,
          width: sz.width,
          height: sz.height,
        });
      }
    });
  };
  placeColumn(col0, 0, col0H);
  if (col1.length > 0) placeColumn(col1, 1, col1H);

  // Compute root-absolute boxes for clean straight perimeter-to-perimeter routing.
  const absById = new Map<string, Box2D>();
  for (const n of nodes) {
    const parent = n.parentId ? groupAbsById.get(n.parentId) : undefined;
    absById.set(n.id, {
      x: n.x + (parent?.x ?? 0),
      y: n.y + (parent?.y ?? 0),
      width: n.width,
      height: n.height,
    });
  }

  const edges: PositionedEdgeRoute[] = [];
  for (const edge of document.edges ?? []) {
    const src = absById.get(edge.source);
    const tgt = absById.get(edge.target);
    if (!src || !tgt) continue;
    const scx = src.x + src.width / 2;
    const scy = src.y + src.height / 2;
    const tcx = tgt.x + tgt.width / 2;
    const tcy = tgt.y + tgt.height / 2;
    const start = clipToBoxPerimeter(scx, scy, tcx, tcy, src);
    const end = clipToBoxPerimeter(tcx, tcy, scx, scy, tgt);
    edges.push({ id: edge.id, source: edge.source, target: edge.target, points: [start, end] });
  }

  let maxX = 480;
  let maxY = 260;
  for (const g of groups) {
    maxX = Math.max(maxX, g.x + g.width + UC_MARGIN_X);
    maxY = Math.max(maxY, g.y + g.height + UC_MARGIN_Y);
  }
  for (const box of absById.values()) {
    maxX = Math.max(maxX, box.x + box.width + UC_MARGIN_X);
    maxY = Math.max(maxY, box.y + box.height + UC_MARGIN_Y);
  }

  return { nodes, groups, edges, width: maxX, height: maxY };
}

/**
 * Deterministic top-to-bottom layered architecture layout:
 * stacks every group as a uniform-width horizontal tier band with centered
 * rows of child nodes, places ungrouped nodes cleanly below the last tier,
 * honors user pins, and routes edges orthogonally between absolute boxes.
 */
export function buildLayeredLayout(document: DiagramDocument): LayoutResult {
  const groups = document.groups ?? [];
  const docNodes = document.nodes ?? [];
  const validGroupIds = new Set(groups.map((g) => g.id));

  const nodePinById = new Map<string, LayoutPin>();
  const groupPinById = new Map<string, LayoutPin>();
  for (const p of document.layout?.pins ?? []) {
    if (p.nodeId) nodePinById.set(p.nodeId, p);
    if (p.groupId) groupPinById.set(p.groupId, p);
  }

  const sizeForNode = (nodeId: string): { width: number; height: number } => {
    const pin = nodePinById.get(nodeId);
    const w = typeof pin?.width === 'number' && Number.isFinite(pin.width) && pin.width > 0 ? pin.width : LAYER_NODE_W;
    const h = typeof pin?.height === 'number' && Number.isFinite(pin.height) && pin.height > 0 ? pin.height : LAYER_NODE_H;
    return { width: w, height: h };
  };

  // Partition nodes by group; orphan groupIds fall through to ungrouped.
  const nodesByGroup = new Map<string, DiagramDocument['nodes']>();
  const ungrouped: DiagramDocument['nodes'] = [];
  for (const node of docNodes) {
    if (node.groupId && validGroupIds.has(node.groupId)) {
      const list = nodesByGroup.get(node.groupId) ?? [];
      list.push(node);
      nodesByGroup.set(node.groupId, list);
    } else {
      ungrouped.push(node);
    }
  }

  const splitRows = (list: DiagramDocument['nodes']): DiagramDocument['nodes'][] => {
    if (list.length === 0) return [];
    const rows: DiagramDocument['nodes'][] = [];
    for (let i = 0; i < list.length; i += LAYER_MAX_PER_ROW) {
      rows.push(list.slice(i, i + LAYER_MAX_PER_ROW));
    }
    return rows;
  };

  const rowWidth = (row: DiagramDocument['nodes']): number => {
    if (row.length === 0) return 0;
    const sum = row.reduce((acc, n) => acc + sizeForNode(n.id).width, 0);
    return sum + (row.length - 1) * LAYER_NODE_GAP_X;
  };

  // Pass 1: find uniform band width across all tiers and ungrouped nodes.
  let maxInnerW = 0;
  for (const g of groups) {
    for (const row of splitRows(nodesByGroup.get(g.id) ?? [])) {
      maxInnerW = Math.max(maxInnerW, rowWidth(row));
    }
  }
  for (const row of splitRows(ungrouped)) {
    maxInnerW = Math.max(maxInnerW, rowWidth(row));
  }
  const bandWidth = Math.max(LAYER_MIN_BAND_W, maxInnerW + LAYER_PAD_X * 2);

  // Pass 2: stack tiers top-to-bottom.
  const positionedGroups: PositionedGroup[] = [];
  const positionedNodes: PositionedNode[] = [];
  const absBoxes = new Map<string, Box2D>();
  let cursorY = LAYER_MARGIN_Y;

  for (const g of groups) {
    const children = nodesByGroup.get(g.id) ?? [];
    const rows = splitRows(children);
    const rowHeights = rows.map((row) => Math.max(...row.map((n) => sizeForNode(n.id).height)));
    const contentH =
      rows.length === 0
        ? LAYER_NODE_H * 0.75
        : rowHeights.reduce((a, b) => a + b, 0) + (rows.length - 1) * LAYER_NODE_GAP_Y;
    const baseBandH = LAYER_HEADER_H + contentH + LAYER_PAD_BOTTOM;

    const gPin = groupPinById.get(g.id);
    const gx = typeof gPin?.x === 'number' && Number.isFinite(gPin.x) ? gPin.x : LAYER_MARGIN_X;
    const gy = typeof gPin?.y === 'number' && Number.isFinite(gPin.y) ? gPin.y : cursorY;
    const gw = typeof gPin?.width === 'number' && Number.isFinite(gPin.width) && gPin.width > 0 ? gPin.width : bandWidth;
    const gh = typeof gPin?.height === 'number' && Number.isFinite(gPin.height) && gPin.height > 0 ? gPin.height : baseBandH;

    positionedGroups.push({ id: g.id, x: gx, y: gy, width: gw, height: gh });

    let rowY = LAYER_HEADER_H;
    rows.forEach((row, rIdx) => {
      const rw = rowWidth(row);
      const rh = rowHeights[rIdx]!;
      let rowX = Math.max(LAYER_PAD_X, (gw - rw) / 2);
      for (const n of row) {
        const size = sizeForNode(n.id);
        const nPin = nodePinById.get(n.id);
        const rx = typeof nPin?.x === 'number' && Number.isFinite(nPin.x) ? nPin.x : rowX;
        const ry = typeof nPin?.y === 'number' && Number.isFinite(nPin.y) ? nPin.y : rowY + (rh - size.height) / 2;
        positionedNodes.push({
          id: n.id,
          parentId: g.id,
          x: rx,
          y: ry,
          width: size.width,
          height: size.height,
        });
        absBoxes.set(n.id, { x: gx + rx, y: gy + ry, width: size.width, height: size.height });
        rowX += size.width + LAYER_NODE_GAP_X;
      }
      rowY += rh + LAYER_NODE_GAP_Y;
    });

    cursorY = Math.max(cursorY + baseBandH, gy + gh) + LAYER_GAP;
  }

  // Place ungrouped nodes cleanly below the last tier.
  if (ungrouped.length > 0) {
    const rows = splitRows(ungrouped);
    for (const row of rows) {
      const rw = rowWidth(row);
      const rh = Math.max(...row.map((n) => sizeForNode(n.id).height));
      let rowX = LAYER_MARGIN_X + Math.max(LAYER_PAD_X, (bandWidth - rw) / 2);
      for (const n of row) {
        const size = sizeForNode(n.id);
        const nPin = nodePinById.get(n.id);
        const ax = typeof nPin?.x === 'number' && Number.isFinite(nPin.x) ? nPin.x : rowX;
        const ay = typeof nPin?.y === 'number' && Number.isFinite(nPin.y) ? nPin.y : cursorY + (rh - size.height) / 2;
        positionedNodes.push({ id: n.id, x: ax, y: ay, width: size.width, height: size.height });
        absBoxes.set(n.id, { x: ax, y: ay, width: size.width, height: size.height });
        rowX += size.width + LAYER_NODE_GAP_X;
      }
      cursorY += rh + LAYER_NODE_GAP_Y;
    }
  }

  // Route edges orthogonally between absolute boxes.
  const portOffsets = computeSiblingPortOffsets(document.edges);
  const positionedEdges: PositionedEdgeRoute[] = [];
  for (const edge of document.edges) {
    const srcBox = absBoxes.get(edge.source);
    const tgtBox = absBoxes.get(edge.target);
    if (!srcBox || !tgtBox) continue;
    positionedEdges.push({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      points: routeOrthogonalConnection(srcBox, tgtBox, portOffsets.get(edge.id) ?? 0),
    });
  }

  const maxX = Math.max(
    bandWidth + LAYER_MARGIN_X * 2,
    ...positionedGroups.map((g) => g.x + g.width + LAYER_MARGIN_X),
    ...Array.from(absBoxes.values()).map((b) => b.x + b.width + LAYER_MARGIN_X),
  );
  const maxY = Math.max(
    cursorY + LAYER_MARGIN_Y,
    ...positionedGroups.map((g) => g.y + g.height + LAYER_MARGIN_Y),
    ...Array.from(absBoxes.values()).map((b) => b.y + b.height + LAYER_MARGIN_Y),
  );

  return {
    nodes: positionedNodes,
    groups: positionedGroups,
    edges: positionedEdges,
    width: maxX,
    height: maxY,
  };
}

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

    // Layered architecture diagrams use deterministic top-to-bottom tier bands.
    if (document.diagram?.type === 'layered') {
      setResult(buildLayeredLayout(document));
      return;
    }

    // UML Use Case diagrams use deterministic 3-column actor/boundary/use-case layout.
    if (document.diagram?.type === 'usecase') {
      setResult(buildUseCaseLayout(document));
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
