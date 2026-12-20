/**
 * Deterministic server-side SVG renderer (PRD FR-08 / AC-05, §11 Phase 2).
 *
 * Renders a canonical DiagramDocument to a standalone SVG string with no DOM,
 * no external services and no network access. The geometry comes from the same
 * ELK layered layout the browser uses (elkjs, pure JS, no native deps); styling
 * uses the PRD §4.2 design tokens verbatim so exports match the editor.
 *
 * Editor-only chrome (selection handles) is never emitted here — exports are
 * clean by construction (PRD §4.2: selection excluded from exports).
 */

import { createRequire } from "node:module";
import type { ElkNode } from "elkjs";
import {
  DIAGRAM_TYPES,
  LAYERED_3D_PALETTE,
  buildLayered3DScene,
  computeSiblingPortOffsets,
  findIcon,
  inferBrandIcon,
  isUseCaseActor,
  readCardinality,
  readElementType,
  readFields,
  readGatewayDirection,
  readSequenceKind,
  readUseCaseRelation,
  resolveNodeIcon,
  routeOrthogonalConnection,
  type Cardinality,
  type DiagramDocument,
  type DiagramType,
} from "@smart-diagram/shared";

interface ElkInstance {
  layout<T>(graph: T, args?: { layoutOptions?: Record<string, string> }): Promise<T>;
}
interface ElkConstructor {
  new (): ElkInstance;
}
const require = createRequire(import.meta.url);
const Elk = require("elkjs") as unknown as ElkConstructor;

/** PRD §4.2 mandatory architecture preset. */
export const TOKENS = {
  canvasBg: "#FFFFFF",
  canvasGrid: "#F8FAFC",
  regionFill: "#F3FBFA",
  regionBorder: "#54B8AD",
  vpcFill: "#F4F0FF",
  vpcBorder: "#9476DF",
  subnetFill: "#E9F7F7",
  subnetBorder: "#48A7A9",
  sgBorder: "#D77A9D",
  nodeFill: "#FFFFFF",
  nodeBorder: "#D8DEE8",
  connector: "#82909C",
  textPrimary: "#1F2937",
  textSecondary: "#475569",
} as const;

const FONT = "'Inter', 'Segoe UI', system-ui, sans-serif";
const NODE_W = 160;
const NODE_H = 58;
const GROUP_HEADER = 32;
const GROUP_PADDING = 24;
const EMPTY_GROUP_W = 148;
const EMPTY_GROUP_H = 42;
const LAYOUT_TIMEOUT_MS = 30_000;

/** ERD geometry: entity tables are sized by their field list (FR-11). */
const ERD_ROW_H = 22;
const ERD_HEADER_H = 32;
const ERD_PAD = 12;
const ERD_MIN_W = 196;

/** Sequence geometry: participants on a horizontal band, messages downward. */
const SEQ_LIFE_W = 160;
const SEQ_TOP = 96;
const SEQ_BOTTOM_PAD = 56;
const SEQ_ROW_H = 36;
const SEQ_MIN_LIFELINE_LEN = 220;

/** BPMN geometry. */
const BPMN_EVENT_R = 22;

export interface RenderSvgOptions {
  /** Include the semantic legend derived from actually-used styles (default true). */
  includeLegend?: boolean;
  /** Render `layered` diagrams as 3D isometric stacked slabs (default false / 2D). */
  view3d?: boolean;
}

interface LegendItem {
  label: string;
  kind: "group" | "node" | "edge" | "event" | "gateway";
  fill?: string;
  stroke: string;
  dashed?: boolean;
  strokeWidth?: number;
}

function buildLegendItems(document: DiagramDocument): LegendItem[] {
  const items: LegendItem[] = [];
  const seen = new Set<string>();
  const push = (key: string, item: LegendItem): void => {
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };

  const type = document.diagram?.type;
  if (type === "sequence") {
    if (document.edges.some((e) => readSequenceKind(e.variant) === "request" || !readSequenceKind(e.variant))) {
      push("seq-req", { label: "Request", kind: "edge", stroke: TOKENS.connector });
    }
    if (document.edges.some((e) => readSequenceKind(e.variant) === "reply" || e.style === "dashed")) {
      push("seq-reply", { label: "Reply", kind: "edge", stroke: TOKENS.connector, dashed: true });
    }
    if (document.edges.some((e) => readSequenceKind(e.variant) === "create")) {
      push("seq-create", { label: "Create", kind: "edge", stroke: TOKENS.regionBorder });
    }
    if (document.edges.some((e) => readSequenceKind(e.variant) === "delete")) {
      push("seq-delete", { label: "Delete", kind: "edge", stroke: TOKENS.sgBorder });
    }
    if (document.groups.length > 0) {
      push("seq-frag", { label: "Fragment", kind: "group", fill: "none", stroke: TOKENS.vpcBorder, dashed: true });
    }
    return items;
  }

  if (type === "bpmn") {
    if (document.nodes.some((n) => readElementType(n.variant) === "startEvent")) {
      push("bpmn-start", { label: "Start event", kind: "event", fill: TOKENS.regionFill, stroke: TOKENS.regionBorder, strokeWidth: 2 });
    }
    if (document.nodes.some((n) => readElementType(n.variant) === "endEvent")) {
      push("bpmn-end", { label: "End event", kind: "event", fill: TOKENS.nodeFill, stroke: TOKENS.sgBorder, strokeWidth: 3 });
    }
    if (document.nodes.some((n) => readElementType(n.variant) === "gateway")) {
      push("bpmn-gw", { label: "Gateway", kind: "gateway", fill: TOKENS.vpcFill, stroke: TOKENS.vpcBorder });
    }
    if (document.groups.length > 0) {
      push("bpmn-lane", { label: "Lane", kind: "group", fill: "none", stroke: TOKENS.sgBorder, dashed: true });
    }
    return items;
  }

  if (type === "erd") {
    push("erd-entity", { label: "Entity (PK/FK)", kind: "group", fill: TOKENS.vpcFill, stroke: TOKENS.vpcBorder, dashed: false });
    push("erd-rel", { label: "Relationship", kind: "edge", stroke: TOKENS.connector });
    return items;
  }

  if (type === "layered") {
    push("layered-tier", { label: "Layer tier", kind: "group", fill: "#EFF6FF", stroke: "#3B82F6", dashed: false });
    push("layered-node", { label: "Component", kind: "node", fill: TOKENS.nodeFill, stroke: TOKENS.nodeBorder });
    push("layered-flow", { label: "Cross-layer flow", kind: "edge", stroke: TOKENS.connector });
    return items;
  }

  if (type === "usecase") {
    push("uc-actor", { label: "Actor", kind: "event", fill: TOKENS.regionFill, stroke: TOKENS.regionBorder, strokeWidth: 1.5 });
    push("uc-oval", { label: "Use Case", kind: "group", fill: TOKENS.vpcFill, stroke: TOKENS.vpcBorder, dashed: false });
    push("uc-boundary", { label: "System boundary", kind: "group", fill: "#F8FAFC", stroke: "#475569", dashed: false });
    if (document.edges.some((e) => readUseCaseRelation(e.variant) === "include" || readUseCaseRelation(e.variant) === "extend" || e.style === "dashed")) {
      push("uc-dep", { label: "«include» / «extend»", kind: "edge", stroke: TOKENS.connector, dashed: true });
    }
    return items;
  }

  const GROUP_LABELS: Record<string, string> = {
    region: "Region",
    vpc: "VPC",
    subnet: "Subnet",
    securityGroup: "Security group",
    availabilityZone: "Availability zone",
    network: "Network",
    cluster: "Cluster",
    lane: "Lane",
    boundary: "Boundary",
    custom: "Group",
  };

  for (const g of document.groups) {
    const s = groupStyle(g.kind);
    push(`g-${g.kind}`, {
      label: GROUP_LABELS[g.kind] ?? g.kind,
      kind: "group",
      fill: s.fill === "none" ? TOKENS.canvasBg : s.fill,
      stroke: s.border,
      dashed: s.dashed,
    });
  }
  if (document.nodes.length > 0 && document.groups.length > 0) {
    push("node-service", { label: "Component", kind: "node", fill: TOKENS.nodeFill, stroke: TOKENS.nodeBorder });
  }
  if (document.edges.some((e) => e.style === "dashed")) {
    push("edge-dashed", { label: "Dashed link", kind: "edge", stroke: TOKENS.connector, dashed: true });
  }
  if (document.edges.some((e) => e.directed === false)) {
    push("edge-undirected", { label: "Undirected link", kind: "edge", stroke: TOKENS.connector });
  }
  return items;
}

/** Draw the semantic legend in a reserved bottom bar using only rasterizer-safe primitives. */
function renderLegendBar(
  parts: string[],
  items: LegendItem[],
  canvasWidth: number,
  topY: number,
): number {
  if (items.length === 0) return 0;
  const padX = GROUP_PADDING;
  const barH = 34;
  const innerX = padX + 12;
  const y = topY + 6;
  const barW = Math.max(canvasWidth - padX * 2, 160);

  parts.push(
    `<rect x="${padX}" y="${y}" width="${barW}" height="${barH}" rx="6" fill="${TOKENS.canvasGrid}" stroke="${TOKENS.nodeBorder}" stroke-width="1"/>`,
    `<text x="${innerX}" y="${y + 21}" font-size="10" font-weight="700" fill="${TOKENS.textPrimary}">Legend:</text>`,
  );

  let cx = innerX + 52;
  for (const item of items) {
    const labelW = item.label.length * 6.2 + 28;
    if (cx + labelW > padX + barW - 8) break;
    if (item.kind === "edge") {
      parts.push(
        `<line x1="${cx}" y1="${y + 17}" x2="${cx + 18}" y2="${y + 17}" stroke="${item.stroke}" stroke-width="2"${item.dashed ? ' stroke-dasharray="4 3"' : ""}/>`,
      );
    } else if (item.kind === "event") {
      parts.push(
        `<circle cx="${cx + 8}" cy="${y + 17}" r="6" fill="${item.fill ?? TOKENS.nodeFill}" stroke="${item.stroke}" stroke-width="${item.strokeWidth ?? 2}"/>`,
      );
    } else if (item.kind === "gateway") {
      parts.push(
        `<path d="M ${cx + 8} ${y + 10} L ${cx + 15} ${y + 17} L ${cx + 8} ${y + 24} L ${cx + 1} ${y + 17} Z" fill="${item.fill ?? TOKENS.vpcFill}" stroke="${item.stroke}" stroke-width="1.5"/>`,
      );
    } else {
      parts.push(
        `<rect x="${cx}" y="${y + 11}" width="16" height="12" rx="3" fill="${item.fill ?? TOKENS.nodeFill}" stroke="${item.stroke}" stroke-width="1.5"${item.dashed ? ' stroke-dasharray="3 2"' : ""}/>`,
      );
    }
    parts.push(
      `<text x="${cx + 22}" y="${y + 21}" font-size="10" fill="${TOKENS.textSecondary}">${escapeXml(item.label)}</text>`,
    );
    cx += labelW;
  }

  return barH + 14;
}

/** Cardinality crow's-foot glyph drawn at the target end of an ERD edge. */
function cardinalityGlyph(cardinality: Cardinality, x: number, y: number): string {
  const g = TOKENS.textSecondary;
  if (cardinality === "1:1") {
    return (
      `<g stroke="${g}" stroke-width="1.5">` +
      `<line x1="${x}" y1="${y - 5}" x2="${x}" y2="${y + 5}"/>` +
      `<line x1="${x + 5}" y1="${y - 5}" x2="${x + 5}" y2="${y + 5}"/></g>`
    );
  }
  if (cardinality === "1:N") {
    return (
      `<g stroke="${g}" stroke-width="1.5">` +
      `<line x1="${x}" y1="${y - 5}" x2="${x}" y2="${y + 5}"/>` +
      `<path d="M ${x + 2} ${y} L ${x + 8} ${y - 5} M ${x + 2} ${y} L ${x + 8} ${y} M ${x + 2} ${y} L ${x + 8} ${y + 5}" fill="none"/></g>`
    );
  }
  return (
    `<g stroke="${g}" stroke-width="1.5">` +
    `<path d="M ${x - 8} ${y} L ${x - 2} ${y - 5} M ${x - 8} ${y} L ${x - 2} ${y} M ${x - 8} ${y} L ${x - 2} ${y + 5}" fill="none"/>` +
    `<path d="M ${x + 8} ${y} L ${x + 2} ${y - 5} M ${x + 8} ${y} L ${x + 2} ${y} M ${x + 8} ${y} L ${x + 2} ${y + 5}" fill="none"/></g>`
  );
}

export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenderError";
  }
}

/** Open a standalone SVG document shell; callers push content and close it. */
export function svgOpen(width: number, height: number): string[] {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width)}" height="${Math.round(height)}" viewBox="0 0 ${Math.round(width)} ${Math.round(height)}" font-family="${FONT}">`,
    `<rect width="100%" height="100%" fill="${TOKENS.canvasBg}"/>`,
  ];
}

/** Map a document layout direction hint to an ELK direction. */
export function directionOption(direction?: string): string {
  switch (direction?.toUpperCase()) {
    case "RL":
    case "L":
      return "LEFT";
    case "TB":
    case "TD":
    case "DL":
    case "D":
      return "DOWN";
    case "BT":
    case "UD":
    case "U":
      return "UP";
    default:
      return "RIGHT";
  }
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function groupStyle(kind: string): { fill: string; border: string; dashed: boolean } {
  switch (kind) {
    case "region":
      return { fill: TOKENS.regionFill, border: TOKENS.regionBorder, dashed: true };
    case "vpc":
      return { fill: TOKENS.vpcFill, border: TOKENS.vpcBorder, dashed: false };
    case "subnet":
      return { fill: TOKENS.subnetFill, border: TOKENS.subnetBorder, dashed: true };
    case "securityGroup":
      return { fill: "none", border: TOKENS.sgBorder, dashed: true };
    case "lane":
      return { fill: "none", border: TOKENS.sgBorder, dashed: true };
    default:
      return { fill: TOKENS.regionFill, border: TOKENS.regionBorder, dashed: true };
  }
}

/** Apply pinned width/height when sizing a leaf node before ELK runs. */
function applyPinnedSize(
  document: DiagramDocument,
  nodeId: string,
  base: { width: number; height: number },
): { width: number; height: number } {
  const pin = document.layout?.pins?.find((p) => p.nodeId === nodeId);
  const w = typeof pin?.width === "number" && Number.isFinite(pin.width) && pin.width > 0 ? pin.width : undefined;
  const h = typeof pin?.height === "number" && Number.isFinite(pin.height) && pin.height > 0 ? pin.height : undefined;
  return { width: w ?? base.width, height: h ?? base.height };
}

/** Build the ELK input graph from the canonical document. */
function buildElkGraph(
  document: DiagramDocument,
  sizeNode?: (node: DiagramDocument["nodes"][number]) => { width: number; height: number },
): ElkNode {
  const groupById = new Map(document.groups.map((g) => [g.id, g]));
  const rootGroups = document.groups.filter((g) => !g.parentId || !groupById.has(g.parentId));

  const nodesByGroup = new Map<string, ElkNode[]>();
  const rootNodes: ElkNode[] = [];
  for (const node of document.nodes) {
    const baseSize = sizeNode ? sizeNode(node) : { width: NODE_W, height: NODE_H };
    const size = applyPinnedSize(document, node.id, baseSize);
    const elkNode: ElkNode = {
      id: node.id,
      width: size.width,
      height: size.height,
      labels: [{ id: `${node.id}-label`, text: node.label, width: size.width, height: size.height }],
    };
    if (node.groupId && groupById.has(node.groupId)) {
      const list = nodesByGroup.get(node.groupId) ?? [];
      list.push(elkNode);
      nodesByGroup.set(node.groupId, list);
    } else {
      rootNodes.push(elkNode);
    }
  }

  const buildGroup = (groupId: string): ElkNode => {
    const group = groupById.get(groupId)!;
    const children = nodesByGroup.get(groupId) ?? [];
    const childGroups = document.groups.filter((g) => g.parentId === groupId);
    const isEmpty = children.length === 0 && childGroups.length === 0;
    return {
      id: group.id,
      ...(isEmpty ? { width: EMPTY_GROUP_W, height: EMPTY_GROUP_H } : {}),
      children: [...childGroups.map((cg) => buildGroup(cg.id)), ...children],
      labels: [{ id: `${group.id}-label`, text: group.label }],
      layoutOptions: {
        "org.eclipse.elk.padding": `[top=${GROUP_HEADER + 12},left=${GROUP_PADDING},bottom=${GROUP_PADDING},right=${GROUP_PADDING}]`,
      },
    };
  };

  const rootChildGroups = rootGroups.map((g) => buildGroup(g.id));

  return {
    id: "root",
    width: NODE_W,
    height: NODE_H,
    children: [...rootChildGroups, ...rootNodes],
    edges: document.edges.map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })),
    layoutOptions: {
      "org.eclipse.elk.algorithm": "layered",
      "org.eclipse.elk.direction": directionOption(document.layout.direction),
      "org.eclipse.elk.edgeRouting": "ORTHOGONAL",
      "org.eclipse.elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "org.eclipse.elk.spacing.nodeNode": "36",
      "org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers": "68",
      "org.eclipse.elk.layered.spacing.edgeNodeBetweenLayers": "26",
      "org.eclipse.elk.layered.spacing.edgeEdgeBetweenLayers": "18",
      "org.eclipse.elk.spacing.edgeNode": "24",
      "org.eclipse.elk.spacing.edgeEdge": "16",
      "org.eclipse.elk.spacing.componentComponent": "48",
      "org.eclipse.elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
    },
  };
}

export interface Positioned {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentId?: string;
}

export interface PositionedEdge {
  id: string;
  source?: string;
  target?: string;
  points: { x: number; y: number }[];
}

export interface ComputedDocumentLayout {
  nodes: Positioned[];
  edges: PositionedEdge[];
  offsetX: number;
  offsetY: number;
}

/**
 * Two-pass flatten of ELK's hierarchical output into ROOT-ABSOLUTE coordinates.
 * Pass 1 collects nodes/groups and records every element's absolute (x, y) offset.
 * Pass 2 extracts edges, honoring `edge.container` (under `INCLUDE_CHILDREN`,
 * ELK keeps grouped edges on `root.edges` with waypoints relative to `container`).
 */
function flattenNodesAndOffsets(
  graph: ElkNode,
  outNodes: Positioned[],
  absOffsets: Map<string, { x: number; y: number }>,
  parentOffsetX = 0,
  parentOffsetY = 0,
  parentId?: string,
): void {
  const isRoot = graph.id === "root";
  const absX = isRoot ? 0 : parentOffsetX + (graph.x ?? 0);
  const absY = isRoot ? 0 : parentOffsetY + (graph.y ?? 0);
  absOffsets.set(graph.id, { x: absX, y: absY });

  if (!isRoot && graph.x !== undefined && graph.y !== undefined) {
    outNodes.push({
      id: graph.id,
      x: absX,
      y: absY,
      width: graph.width ?? 0,
      height: graph.height ?? 0,
      ...(parentId ? { parentId } : {}),
    });
  }
  const nextParentId = isRoot ? undefined : graph.id;
  for (const child of graph.children ?? []) {
    flattenNodesAndOffsets(child, outNodes, absOffsets, absX, absY, nextParentId);
  }
}

function flattenEdges(
  graph: ElkNode,
  outEdges: PositionedEdge[],
  absOffsets: Map<string, { x: number; y: number }>,
): void {
  const nodeAbs = absOffsets.get(graph.id) ?? { x: 0, y: 0 };
  for (const edge of graph.edges ?? []) {
    const section = edge.sections?.[0];
    if (section) {
      const containerId = (edge as { container?: string }).container;
      const base = (containerId ? absOffsets.get(containerId) : undefined) ?? nodeAbs;
      outEdges.push({
        id: edge.id,
        source: edge.sources?.[0],
        target: edge.targets?.[0],
        points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((p) => ({
          x: p.x + base.x,
          y: p.y + base.y,
        })),
      });
    }
  }
  for (const child of graph.children ?? []) {
    flattenEdges(child, outEdges, absOffsets);
  }
}

/**
 * Apply user layout pins (position x/y and size width/height) for both nodes
 * and groups to the flattened absolute-coordinate layout, and cleanly reroute
 * touching edges using the shared orthogonal elbow router so exports match
 * the free-edited canvas.
 *
 * React Flow stores pins relative to the element's parent group frame when
 * `parentId` is set, and root-relative when ungrouped.
 */
function applyServerPins(
  document: DiagramDocument,
  nodes: Positioned[],
  edges: PositionedEdge[],
): void {
  const pins = document.layout?.pins ?? [];
  if (pins.length === 0) return;

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const docGroupIds = new Set(document.groups.map((g) => g.id));
  const docEdgeById = new Map(document.edges.map((e) => [e.id, e]));
  const touched = new Set<string>();

  // Shift descendants recursively when a group frame moves.
  const shiftDescendants = (groupId: string, dx: number, dy: number): void => {
    for (const item of nodes) {
      if (item.parentId === groupId) {
        item.x += dx;
        item.y += dy;
        touched.add(item.id);
        if (docGroupIds.has(item.id)) {
          shiftDescendants(item.id, dx, dy);
        }
      }
    }
  };

  // First apply group pins (parents before children so nested offsets compose cleanly).
  for (const pin of pins) {
    if (!pin.groupId) continue;
    const target = byId.get(pin.groupId);
    if (!target) continue;
    if (typeof pin.width === "number" && Number.isFinite(pin.width) && pin.width > 0) {
      target.width = pin.width;
      touched.add(target.id);
    }
    if (typeof pin.height === "number" && Number.isFinite(pin.height) && pin.height > 0) {
      target.height = pin.height;
      touched.add(target.id);
    }
    if (
      typeof pin.x === "number" &&
      Number.isFinite(pin.x) &&
      typeof pin.y === "number" &&
      Number.isFinite(pin.y)
    ) {
      const parent = target.parentId ? byId.get(target.parentId) : undefined;
      const absPinX = parent ? parent.x + pin.x : pin.x;
      const absPinY = parent ? parent.y + pin.y : pin.y;
      const dx = absPinX - target.x;
      const dy = absPinY - target.y;
      target.x = absPinX;
      target.y = absPinY;
      touched.add(target.id);
      shiftDescendants(target.id, dx, dy);
    }
  }

  // Then apply node pins (relative to their group's updated absolute origin).
  for (const pin of pins) {
    if (!pin.nodeId) continue;
    const target = byId.get(pin.nodeId);
    if (!target) continue;
    if (typeof pin.width === "number" && Number.isFinite(pin.width) && pin.width > 0) {
      target.width = pin.width;
      touched.add(target.id);
    }
    if (typeof pin.height === "number" && Number.isFinite(pin.height) && pin.height > 0) {
      target.height = pin.height;
      touched.add(target.id);
    }
    if (
      typeof pin.x === "number" &&
      Number.isFinite(pin.x) &&
      typeof pin.y === "number" &&
      Number.isFinite(pin.y)
    ) {
      const parent = target.parentId ? byId.get(target.parentId) : undefined;
      target.x = parent ? parent.x + pin.x : pin.x;
      target.y = parent ? parent.y + pin.y : pin.y;
      touched.add(target.id);
    }
  }

  if (touched.size === 0) return;

  const portOffsets = computeSiblingPortOffsets(document.edges);
  for (const edge of edges) {
    const docEdge = docEdgeById.get(edge.id);
    const srcId = edge.source ?? docEdge?.source;
    const tgtId = edge.target ?? docEdge?.target;
    if (!srcId || !tgtId) continue;
    if (!touched.has(srcId) && !touched.has(tgtId)) continue;
    const srcBox = byId.get(srcId);
    const tgtBox = byId.get(tgtId);
    if (!srcBox || !tgtBox) continue;
    edge.points = routeOrthogonalConnection(srcBox, tgtBox, portOffsets.get(edge.id) ?? 0);
  }
}

/** Compute bounding box encompassing all nodes, groups, and edge waypoints. */
function computeBounds(
  laidOut: ElkNode,
  nodes: Positioned[],
  edges: PositionedEdge[],
): { width: number; height: number; offsetX: number; offsetY: number } {
  let minX = laidOut.x ?? 0;
  let minY = laidOut.y ?? 0;
  let maxX = (laidOut.x ?? 0) + Math.max(laidOut.width ?? 0, 1);
  let maxY = (laidOut.y ?? 0) + Math.max(laidOut.height ?? 0, 1);

  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  for (const e of edges) {
    for (const p of e.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }

  return {
    width: Math.max(maxX - minX, 1) + 2 * GROUP_PADDING,
    height: Math.max(maxY - minY, 1) + 2 * GROUP_PADDING,
    offsetX: GROUP_PADDING - minX,
    offsetY: GROUP_PADDING - minY,
  };
}

/** Orthogonal polyline path from ELK waypoints with smooth rasterizer-safe [ML] corner bevels. */
function orthogonalPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return "";
  const expanded: { x: number; y: number }[] = [points[0]!];
  for (let i = 1; i < points.length; i++) {
    const prev = expanded[expanded.length - 1]!;
    const p = points[i]!;
    if (p.x !== prev.x && p.y !== prev.y) {
      expanded.push({ x: p.x, y: prev.y });
    }
    if (p.x !== expanded[expanded.length - 1]!.x || p.y !== expanded[expanded.length - 1]!.y) {
      expanded.push(p);
    }
  }
  if (expanded.length === 1) return `M ${expanded[0]!.x} ${expanded[0]!.y}`;
  if (expanded.length === 2) {
    return `M ${expanded[0]!.x} ${expanded[0]!.y} L ${expanded[1]!.x} ${expanded[1]!.y}`;
  }
  let d = `M ${expanded[0]!.x} ${expanded[0]!.y}`;
  for (let i = 1; i < expanded.length - 1; i++) {
    const prev = expanded[i - 1]!;
    const curr = expanded[i]!;
    const next = expanded[i + 1]!;
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const r = Math.min(6, len1 / 2, len2 / 2);
    if (r >= 2 && (dx1 !== 0 || dy1 !== 0) && (dx2 !== 0 || dy2 !== 0)) {
      const p1x = curr.x - (dx1 / len1) * r;
      const p1y = curr.y - (dy1 / len1) * r;
      const p2x = curr.x + (dx2 / len2) * r;
      const p2y = curr.y + (dy2 / len2) * r;
      const midX = (p1x + p2x) / 2 + (curr.x - (p1x + p2x) / 2) * 0.55;
      const midY = (p1y + p2y) / 2 + (curr.y - (p1y + p2y) / 2) * 0.55;
      d += ` L ${p1x.toFixed(1)} ${p1y.toFixed(1)} L ${midX.toFixed(1)} ${midY.toFixed(1)} L ${p2x.toFixed(1)} ${p2y.toFixed(1)}`;
    } else {
      d += ` L ${curr.x} ${curr.y}`;
    }
  }
  const last = expanded[expanded.length - 1]!;
  d += ` L ${last.x} ${last.y}`;
  return d;
}

/** Semantic pastel role styling matching web DiagramCanvas (Eraser-inspired). */
function nodeCardStyle(kind?: string, label?: string, subtitle?: string): {
  fill: string;
  border: string;
  dashed: boolean;
  iconBg: string;
  iconColor: string;
  defaultIcon: string;
} {
  const text = `${label ?? ""} ${subtitle ?? ""}`.toLowerCase();
  const inferIcon = (): string => {
    const brand = inferBrandIcon(kind, label, subtitle);
    if (brand) return brand;
    if (kind === "database") return "data:database";
    if (kind === "queue") return "data:queue";
    if (kind === "storage") return /\b(vault|kms|hsm|secret|key)\b/.test(text) ? "security:lock" : "data:object-storage";
    if (kind === "person") return "people:user";
    if (kind === "external") return /\b(gateway|gw|transit|dx|vpn|router)\b/.test(text) ? "network:gateway" : "network:globe";
    if (kind === "service") {
      if (/\b(alb|elb|nlb|load balanc|balancer)\b/.test(text)) return "compute:load-balancer";
      if (/\b(gateway|gw|nat|apigw|ingress|proxy)\b/.test(text)) return "network:gateway";
      if (/\b(auth|iam|oidc|oauth|identity|login)\b/.test(text)) return "security:identity";
      if (/\b(vault|kms|hsm|secret|encrypt)\b/.test(text)) return "security:lock";
      if (/\b(lambda|function|serverless|faas)\b/.test(text)) return "compute:serverless";
      if (/\b(cache|redis|memcached|elasticache)\b/.test(text)) return "data:cache";
      return "compute:server";
    }
    return "other:workflow";
  };
  switch (kind) {
    case "database":
      return { fill: "#FFFBEB", border: "#F59E0B", dashed: false, iconBg: "#FEF3C7", iconColor: "#D97706", defaultIcon: inferIcon() };
    case "queue":
      return { fill: "#ECFDF5", border: "#34D399", dashed: false, iconBg: "#D1FAE5", iconColor: "#059669", defaultIcon: inferIcon() };
    case "storage":
      return { fill: "#F0FDFA", border: "#2DD4BF", dashed: false, iconBg: "#CCFBF1", iconColor: "#0D9488", defaultIcon: inferIcon() };
    case "external":
      return { fill: "#F8FAFC", border: "#94A3B8", dashed: true, iconBg: "#F1F5F9", iconColor: "#475569", defaultIcon: inferIcon() };
    case "person":
      return { fill: "#EFF6FF", border: "#60A5FA", dashed: false, iconBg: "#DBEAFE", iconColor: "#2563EB", defaultIcon: inferIcon() };
    case "service":
      return { fill: "#FFFFFF", border: "#CBD5E1", dashed: false, iconBg: "#EFF6FF", iconColor: "#2563EB", defaultIcon: inferIcon() };
    default:
      return { fill: TOKENS.nodeFill, border: "#CBD5E1", dashed: false, iconBg: "#F1F5F9", iconColor: "#475569", defaultIcon: inferIcon() };
  }
}

/** Geometric midpoint along an orthogonal polyline (matches web DiagramCanvas). */
function polylineMidpoint(points: { x: number; y: number }[]): { x: number; y: number } {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0]!;
  let total = 0;
  const lengths: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const len = Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y);
    lengths.push(len);
    total += len;
  }
  const half = total / 2;
  let acc = 0;
  for (let i = 0; i < lengths.length; i++) {
    const seg = lengths[i]!;
    if (acc + seg >= half) {
      const t = seg > 0 ? (half - acc) / seg : 0;
      return {
        x: points[i]!.x + (points[i + 1]!.x - points[i]!.x) * t,
        y: points[i]!.y + (points[i + 1]!.y - points[i]!.y) * t,
      };
    }
    acc += seg;
  }
  return points[points.length - 1]!;
}

/** Render an edge label with a crisp white knockout pill centered on the connector. */
function renderEdgeLabel(parts: string[], label: string, x: number, y: number, above = false): void {
  const w = Math.max(label.length * 6.2 + 12, 24);
  const pillY = above ? y - 12 : y - 8;
  const textY = above ? y - 1 : y + 3;
  parts.push(
    `<rect x="${x - w / 2}" y="${pillY}" width="${w}" height="16" rx="4" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="0.8"/>`,
    `<text x="${x}" y="${textY}" font-size="10" font-weight="500" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(label)}</text>`,
  );
}

/**
 * FR-15: emit an icon-library glyph as stroke-only line paths, translated and
 * scaled from the 24x24 design grid.
 */
function iconPaths(iconId: string, x: number, y: number, size: number, color: string): string {
  const def = findIcon(iconId);
  if (!def) return "";
  if (def.svgContent) {
    const parts = (def.viewBox ?? "0 0 24 24").trim().split(/[\s,]+/).map(Number);
    const vw = parts[2] && parts[2] > 0 ? parts[2] : 24;
    const vh = parts[3] && parts[3] > 0 ? parts[3] : 24;
    const scale = Math.min(size / vw, size / vh);
    const tx = x + (size - vw * scale) / 2;
    const ty = y + (size - vh * scale) / 2;
    return `<g transform="translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) scale(${scale.toFixed(5)})">${def.svgContent}</g>`;
  }
  const scale = size / 24;
  return (
    `<g transform="translate(${x.toFixed(2)}, ${y.toFixed(2)}) scale(${scale.toFixed(5)})" ` +
    `fill="none" stroke="${color}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">` +
    `<path d="${def.path}"/></g>`
  );
}

/** Wrap text into lines that fit an SVG text width. */
function wrapLabel(label: string, maxWidth: number, fontSize: number): string[] {
  const maxChars = Math.max(8, Math.floor(maxWidth / (fontSize * 0.55)));
  if (label.length <= maxChars) return [label];
  const words = label.split(/\s+/);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      if (current !== "") lines.push(current);
      current = word.length > maxChars ? word.slice(0, maxChars - 1) + "…" : word;
    }
  }
  if (current !== "") lines.push(current);
  return lines.slice(0, 3);
}

function normalizeDocument(document: DiagramDocument): DiagramDocument {
  if (!document.nodes || document.nodes.length === 0) {
    throw new RenderError("document has no nodes to render");
  }
  if (!Array.isArray(document.groups)) document.groups = [];
  if (!Array.isArray(document.edges)) document.edges = [];
  if (!document.layout || !Array.isArray(document.layout.pins)) {
    document.layout = { pins: [], direction: document.layout?.direction };
  }
  return document;
}

/**
 * Compute normalized ELK layout geometry (with user pins applied) for reuse
 * across exporters such as Excalidraw.
 */
export async function computeDocumentLayout(document: DiagramDocument): Promise<ComputedDocumentLayout> {
  normalizeDocument(document);
  const type = document.diagram?.type;
  if (type === "layered") {
    return computeLayeredLayout(document);
  }
  if (type === "usecase") {
    return computeUseCaseLayout(document);
  }
  const sizeNode = type === "erd" ? erdNodeSize : type === "bpmn" ? bpmnNodeSize : undefined;
  const graph = buildElkGraph(document, sizeNode);
  const laidOut = await runElkLayout(graph);
  const { nodes, edges } = collect(laidOut);
  applyServerPins(document, nodes, edges);
  const bounds = computeBounds(laidOut, nodes, edges);
  return { nodes, edges, offsetX: bounds.offsetX, offsetY: bounds.offsetY };
}

/**
 * Render the document to a standalone SVG string.
 */
export async function renderDocumentToSvg(
  document: DiagramDocument,
  options: RenderSvgOptions = {},
): Promise<string> {
  normalizeDocument(document);
  const includeLegend = options.includeLegend !== false;
  switch (document.diagram?.type) {
    case "erd":
      return renderErdDocument(document, includeLegend);
    case "sequence":
      return renderSequenceDocument(document, includeLegend);
    case "bpmn":
      return renderBpmnDocument(document, includeLegend);
    case "layered":
      return options.view3d === true
        ? renderLayered3DSvg(document, includeLegend)
        : renderLayeredDocument(document, includeLegend);
    case "usecase":
      return renderUseCaseDocument(document, includeLegend);
    default:
      return renderGenericDocument(document, includeLegend);
  }
}

/** Order groups parent-before-child so nested frames paint behind descendants. */
function orderedGroups(groups: DiagramDocument["groups"]): DiagramDocument["groups"] {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const depth = (id: string, seen = new Set<string>()): number => {
    if (seen.has(id)) return 0;
    seen.add(id);
    const parent = byId.get(id)?.parentId;
    if (!parent || !byId.has(parent)) return 0;
    return 1 + depth(parent, seen);
  };
  return [...groups].sort((a, b) => depth(a.id) - depth(b.id));
}

async function renderGenericDocument(document: DiagramDocument, includeLegend: boolean): Promise<string> {
  const graph = buildElkGraph(document);
  const laidOut = await runElkLayout(graph);
  const { nodes, edges } = collect(laidOut);
  applyServerPins(document, nodes, edges);

  const bounds = computeBounds(laidOut, nodes, edges);
  const legendItems = includeLegend ? buildLegendItems(document) : [];
  const legendHeight = legendItems.length > 0 ? 48 : 0;
  const width = Math.max(bounds.width, legendItems.length > 0 ? 360 : 1);
  const height = bounds.height + legendHeight;
  const { offsetX, offsetY } = bounds;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));
  parts.push(
    `<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
      `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/></marker></defs>`,
  );

  // Groups in parent-first painter's order.
  for (const group of orderedGroups(document.groups)) {
    const pos = nodeById.get(group.id);
    if (!pos) continue;
    const style = groupStyle(group.kind);
    const x = pos.x + offsetX;
    const y = pos.y + offsetY;
    parts.push(
      `<rect x="${x}" y="${y}" width="${pos.width}" height="${pos.height}" rx="10" fill="${style.fill}" ` +
        `stroke="${style.border}" stroke-width="1.5"${style.dashed ? ' stroke-dasharray="6 4"' : ""}/>`,
    );
    parts.push(
      `<text x="${x + 12}" y="${y + 18}" font-size="12" font-weight="600" fill="${TOKENS.textPrimary}">${escapeXml(group.label)}</text>`,
    );
  }

  // Edges (under nodes).
  for (const edge of document.edges) {
    const pts = edges.find((e) => e.id === edge.id)?.points;
    if (!pts || pts.length === 0) continue;
    const shifted = pts.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY }));
    const path = orthogonalPath(shifted);
    const dash =
      edge.style === "dashed" ? ' stroke-dasharray="6 4"' : edge.style === "dotted" ? ' stroke-dasharray="2 3"' : "";
    const markerAttr = edge.directed === false ? "" : ' marker-end="url(#sd-arrow)"';
    parts.push(
      `<path d="${path}" fill="none" stroke="${TOKENS.connector}" stroke-width="1.5"${dash}${markerAttr}/>`,
    );
    if (edge.label) {
      const mid = polylineMidpoint(shifted);
      renderEdgeLabel(parts, edge.label, mid.x, mid.y);
    }
  }

  // Leaf nodes.
  for (const node of document.nodes) {
    const pos = nodeById.get(node.id);
    if (!pos) continue;
    const x = pos.x + offsetX;
    const y = pos.y + offsetY;
    const role = nodeCardStyle(node.kind, node.label, node.subtitle);
    const fill = node.color || role.fill;
    const rx = node.shape === "pill" ? Math.round(pos.height / 2) : node.shape === "rectangle" ? 0 : 8;
    const dashAttr = role.dashed ? ' stroke-dasharray="5 3"' : "";
    parts.push(
      `<rect x="${x}" y="${y}" width="${pos.width}" height="${pos.height}" rx="${rx}" fill="${fill}" stroke="${role.border}" stroke-width="1.25"${dashAttr}/>`,
    );
    const resolvedIcon = resolveNodeIcon(node.icon, node.kind, node.label, node.subtitle) ?? role.defaultIcon;
    const iconDef = findIcon(resolvedIcon);
    const isBrandIcon = Boolean(iconDef?.svgContent);
    const iconSize = isBrandIcon ? 20 : 15;
    const hasIcon = Boolean(resolvedIcon && iconDef);
    const badgeSize = isBrandIcon ? 28 : 24;
    const textLeft = hasIcon ? x + 10 + badgeSize + 8 : x + 12;
    if (hasIcon) {
      const badgeFill = isBrandIcon ? "#FFFFFF" : role.iconBg;
      const badgeStroke = isBrandIcon ? ' stroke="#CBD5E1" stroke-width="0.75"' : "";
      parts.push(
        `<rect x="${x + 10}" y="${y + pos.height / 2 - badgeSize / 2}" width="${badgeSize}" height="${badgeSize}" rx="6" fill="${badgeFill}"${badgeStroke}/>`,
        iconPaths(resolvedIcon, x + 10 + (badgeSize - iconSize) / 2, y + pos.height / 2 - iconSize / 2, iconSize, role.iconColor),
      );
    }
    const maxTextW = Math.max(40, pos.width - (textLeft - x) - 10);
    const lines = wrapLabel(node.label, maxTextW, 12);
    const lineHeight = 14;
    const totalTextH = lines.length * lineHeight + (node.subtitle ? 12 : 0);
    const startY = y + pos.height / 2 - totalTextH / 2 + 11;
    lines.forEach((line, i) => {
      parts.push(
        `<text x="${textLeft}" y="${startY + i * lineHeight}" font-size="12" font-weight="600" fill="${TOKENS.textPrimary}">${escapeXml(line)}</text>`,
      );
    });
    if (node.subtitle) {
      parts.push(
        `<text x="${textLeft}" y="${startY + lines.length * lineHeight}" font-size="10" fill="${TOKENS.textSecondary}">${escapeXml(node.subtitle)}</text>`,
      );
    }
  }

  if (legendItems.length > 0) {
    renderLegendBar(parts, legendItems, width, bounds.height);
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/* ------------------------------------------------------------------ */
/* ERD renderer (FR-11 / AC-06)                                       */
/* ------------------------------------------------------------------ */

function erdNodeSize(node: DiagramDocument["nodes"][number]): { width: number; height: number } {
  const fields = readFields(node.variant);
  const width = Math.max(ERD_MIN_W, 196);
  const height = ERD_HEADER_H + Math.max(fields.length, 1) * ERD_ROW_H + ERD_PAD;
  return { width, height };
}

function renderErdEntity(
  parts: string[],
  node: DiagramDocument["nodes"][number],
  x: number,
  y: number,
  width: number,
): void {
  const fields = readFields(node.variant);
  const primaryKey = fields.find((f) => f.key === "primary");
  const rows = primaryKey ? fields.filter((f) => f !== primaryKey) : fields;
  const headerText = primaryKey ? `PK ${primaryKey.name} — ${node.label}` : node.label;

  parts.push(
    `<rect x="${x}" y="${y}" width="${width}" height="${ERD_HEADER_H}" rx="8" fill="${TOKENS.vpcFill}" stroke="${TOKENS.vpcBorder}" stroke-width="1"/>`,
    `<rect x="${x}" y="${y + ERD_HEADER_H}" width="${width}" height="${Math.max(rows.length, 0) * ERD_ROW_H + ERD_PAD}" fill="${TOKENS.nodeFill}" stroke="${TOKENS.nodeBorder}" stroke-width="1"/>`,
    `<text x="${x + 12}" y="${y + 20}" font-size="12" font-weight="700" fill="${TOKENS.textPrimary}">${escapeXml(headerText)}</text>`,
  );
  rows.forEach((field, i) => {
    const ry = y + ERD_HEADER_H + i * ERD_ROW_H;
    const isFk = field.key === "foreign";
    const marker = isFk ? "FK " : "";
    const typeText = field.type ?? "";
    parts.push(
      `<text x="${x + 12}" y="${ry + 15}" font-size="11" fill="${isFk ? TOKENS.textPrimary : TOKENS.textSecondary}"${isFk ? ' font-weight="600"' : ""}>${escapeXml(marker + field.name)}</text>`,
    );
    if (typeText) {
      parts.push(
        `<text x="${x + width - 12}" y="${ry + 15}" font-size="10" fill="${TOKENS.textSecondary}" text-anchor="end">${escapeXml(typeText)}</text>`,
      );
    }
  });
}

async function renderErdDocument(document: DiagramDocument, includeLegend: boolean): Promise<string> {
  const graph = buildElkGraph(document, erdNodeSize);
  const laidOut = await runElkLayout(graph);
  const { nodes, edges } = collect(laidOut);
  applyServerPins(document, nodes, edges);

  const bounds = computeBounds(laidOut, nodes, edges);
  const legendItems = includeLegend ? buildLegendItems(document) : [];
  const legendHeight = legendItems.length > 0 ? 48 : 0;
  const width = Math.max(bounds.width, legendItems.length > 0 ? 320 : 1);
  const height = bounds.height + legendHeight;
  const { offsetX, offsetY } = bounds;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));
  parts.push(
    `<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
      `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/></marker></defs>`,
  );

  for (const node of document.nodes) {
    const pos = nodeById.get(node.id);
    if (!pos) continue;
    renderErdEntity(parts, node, pos.x + offsetX, pos.y + offsetY, pos.width);
  }

  for (const edge of document.edges) {
    const pts = edges.find((e) => e.id === edge.id)?.points;
    if (!pts || pts.length === 0) continue;
    const shifted = pts.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY }));
    const path = orthogonalPath(shifted);
    const markerAttr = edge.directed === false ? "" : ' marker-end="url(#sd-arrow)"';
    parts.push(`<path d="${path}" fill="none" stroke="${TOKENS.connector}" stroke-width="1.5"${markerAttr}/>`);
    const cardinality = readCardinality(edge.variant) ?? readCardinalityFromLabel(edge.label);
    if (cardinality) {
      const end = shifted[shifted.length - 1]!;
      parts.push(cardinalityGlyph(cardinality, end.x, end.y - 10));
    }
    if (edge.label) {
      const mid = polylineMidpoint(shifted);
      renderEdgeLabel(parts, edge.label, mid.x, mid.y);
    }
  }

  if (legendItems.length > 0) {
    renderLegendBar(parts, legendItems, width, bounds.height);
  }

  parts.push("</svg>");
  return parts.join("\n");
}

function readCardinalityFromLabel(label?: string): Cardinality | undefined {
  if (!label) return undefined;
  const trimmed = label.trim();
  if (trimmed === "1:1" || trimmed === "1:N" || trimmed === "N:M") return trimmed as Cardinality;
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Sequence renderer (FR-11 / AC-06): dynamic height, fragments,      */
/* self-message loopbacks, reply dashes, create/delete colors.        */
/* ------------------------------------------------------------------ */

function renderSequenceDocument(document: DiagramDocument, includeLegend: boolean): string {
  const participants = document.nodes;
  const count = Math.max(participants.length, 1);
  const contentWidth = count * SEQ_LIFE_W + 2 * GROUP_PADDING;
  // Scale lifeline height dynamically with edge count so messages are never dropped.
  const messageSpan = Math.max(SEQ_MIN_LIFELINE_LEN, document.edges.length * SEQ_ROW_H + 56);
  const bodyHeight = SEQ_TOP + messageSpan + SEQ_BOTTOM_PAD;
  const legendItems = includeLegend ? buildLegendItems(document) : [];
  const legendHeight = legendItems.length > 0 ? 48 : 0;
  const width = Math.max(contentWidth, legendItems.length > 0 ? 360 : 1);
  const height = bodyHeight + legendHeight;
  const centerX = (p: number): number => GROUP_PADDING + p * SEQ_LIFE_W + SEQ_LIFE_W / 2;

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));
  parts.push(
    `<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
      `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/></marker></defs>`,
  );

  // Fragment frames (groups) rendered behind lifelines/messages.
  const byId = new Map(participants.map((p, i) => [p.id, i]));
  for (const group of orderedGroups(document.groups)) {
    const memberIndices = participants
      .map((p, i) => (p.groupId === group.id ? i : -1))
      .filter((i) => i >= 0);
    const minIdx = memberIndices.length > 0 ? Math.min(...memberIndices) : 0;
    const maxIdx = memberIndices.length > 0 ? Math.max(...memberIndices) : count - 1;
    const fx = centerX(minIdx) - 68;
    const fw = centerX(maxIdx) + 68 - fx;
    const fy = SEQ_TOP + 6;
    const fh = Math.max(bodyHeight - SEQ_BOTTOM_PAD - fy - 8, 48);
    parts.push(
      `<rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="6" fill="${TOKENS.vpcFill}" fill-opacity="0.35" stroke="${TOKENS.vpcBorder}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
      `<text x="${fx + 8}" y="${fy + 14}" font-size="10" font-weight="700" fill="${TOKENS.vpcBorder}">${escapeXml(group.label)}</text>`,
    );
  }

  // Participant boxes + dashed lifelines.
  participants.forEach((p, i) => {
    const cx = centerX(i);
    const role = nodeCardStyle(p.kind, p.label);
    const fill = p.color || role.fill;
    parts.push(
      `<rect x="${cx - 64}" y="${GROUP_PADDING}" width="128" height="${SEQ_TOP - GROUP_PADDING - 24}" rx="8" fill="${fill}" stroke="${role.border}" stroke-width="1.25"${role.dashed ? ' stroke-dasharray="5 3"' : ""}/>`,
      `<text x="${cx}" y="${GROUP_PADDING + 24}" font-size="12" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(p.label)}</text>`,
    );
    if (p.subtitle) {
      parts.push(
        `<text x="${cx}" y="${GROUP_PADDING + 42}" font-size="10" fill="${TOKENS.textSecondary}" text-anchor="middle">${escapeXml(p.subtitle)}</text>`,
      );
    }
    parts.push(
      `<line x1="${cx}" y1="${SEQ_TOP}" x2="${cx}" y2="${bodyHeight - SEQ_BOTTOM_PAD}" stroke="${TOKENS.connector}" stroke-width="1" stroke-dasharray="4 4"/>`,
    );
  });

  // Message arrows in document order (never dropped).
  document.edges.forEach((edge, order) => {
    const si = byId.get(edge.source);
    const ti = byId.get(edge.target);
    if (si === undefined || ti === undefined) return;
    const y = SEQ_TOP + 28 + order * SEQ_ROW_H;
    const x1 = centerX(si);
    const x2 = centerX(ti);
    const kind = readSequenceKind(edge.variant);
    const dashed = kind === "reply" || edge.style === "dashed";
    const stroke = kind === "create" ? TOKENS.regionBorder : kind === "delete" ? TOKENS.sgBorder : TOKENS.connector;
    const markerAttr = edge.directed === false ? "" : ' marker-end="url(#sd-arrow)"';
    const label = edge.label ?? `${order + 1}. ${kind ?? "message"}`;

    if (si === ti) {
      const loopW = 40;
      const loopH = 18;
      parts.push(
        `<path d="M ${x1} ${y} L ${x1 + loopW} ${y} L ${x1 + loopW} ${y + loopH} L ${x1} ${y + loopH}" fill="none" stroke="${stroke}" stroke-width="1.5"${dashed ? ' stroke-dasharray="5 3"' : ""}${markerAttr}/>`,
        `<text x="${x1 + loopW + 6}" y="${y + 12}" font-size="10" fill="${TOKENS.textPrimary}">${escapeXml(label)}</text>`,
      );
    } else {
      parts.push(
        `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${stroke}" stroke-width="1.5"${dashed ? ' stroke-dasharray="5 3"' : ""}${markerAttr}/>`,
      );
      renderEdgeLabel(parts, label, (x1 + x2) / 2, y - 6, true);
    }
  });

  if (legendItems.length > 0) {
    renderLegendBar(parts, legendItems, width, bodyHeight);
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/* ------------------------------------------------------------------ */
/* BPMN renderer (FR-11 / AC-06)                                      */
/* ------------------------------------------------------------------ */

function bpmnNodeSize(node: DiagramDocument["nodes"][number]): { width: number; height: number } {
  const elementType = readElementType(node.variant);
  switch (elementType) {
    case "startEvent":
    case "endEvent":
      return { width: BPMN_EVENT_R * 2 + 8, height: BPMN_EVENT_R * 2 + 8 };
    case "gateway":
      return { width: 56, height: 56 };
    default:
      return { width: 156, height: 58 };
  }
}

async function renderBpmnDocument(document: DiagramDocument, includeLegend: boolean): Promise<string> {
  const graph = buildElkGraph(document, bpmnNodeSize);
  const laidOut = await runElkLayout(graph);
  const { nodes, edges } = collect(laidOut);
  applyServerPins(document, nodes, edges);

  const bounds = computeBounds(laidOut, nodes, edges);
  const legendItems = includeLegend ? buildLegendItems(document) : [];
  const legendHeight = legendItems.length > 0 ? 48 : 0;
  const width = Math.max(bounds.width, legendItems.length > 0 ? 360 : 1);
  const height = bounds.height + legendHeight;
  const { offsetX, offsetY } = bounds;
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));
  parts.push(
    `<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
      `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/></marker></defs>`,
  );

  for (const group of orderedGroups(document.groups)) {
    const pos = nodeById.get(group.id);
    if (!pos) continue;
    parts.push(
      `<rect x="${pos.x + offsetX}" y="${pos.y + offsetY}" width="${pos.width}" height="${pos.height}" rx="6" fill="none" stroke="${TOKENS.sgBorder}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
      `<text x="${pos.x + offsetX + 10}" y="${pos.y + offsetY + 18}" font-size="11" font-weight="600" fill="${TOKENS.textPrimary}">${escapeXml(group.label)}</text>`,
    );
  }

  for (const edge of document.edges) {
    const pts = edges.find((e) => e.id === edge.id)?.points;
    if (!pts || pts.length === 0) continue;
    const shifted = pts.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY }));
    const path = orthogonalPath(shifted);
    const markerAttr = edge.directed === false ? "" : ' marker-end="url(#sd-arrow)"';
    parts.push(`<path d="${path}" fill="none" stroke="${TOKENS.connector}" stroke-width="1.5"${markerAttr}/>`);
    if (edge.label) {
      const mid = polylineMidpoint(shifted);
      renderEdgeLabel(parts, edge.label, mid.x, mid.y);
    }
  }

  for (const node of document.nodes) {
    const pos = nodeById.get(node.id);
    if (!pos) continue;
    const x = pos.x + offsetX;
    const y = pos.y + offsetY;
    const elementType = readElementType(node.variant);
    const cx = x + pos.width / 2;
    const cy = y + pos.height / 2;
    switch (elementType) {
      case "startEvent":
        parts.push(
          `<circle cx="${cx}" cy="${cy}" r="${BPMN_EVENT_R}" fill="${TOKENS.regionFill}" stroke="${TOKENS.regionBorder}" stroke-width="2"/>`,
          `<text x="${cx}" y="${y + pos.height + 12}" font-size="10" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(node.label)}</text>`,
        );
        break;
      case "endEvent":
        parts.push(
          `<circle cx="${cx}" cy="${cy}" r="${BPMN_EVENT_R}" fill="${TOKENS.nodeFill}" stroke="${TOKENS.sgBorder}" stroke-width="3"/>`,
          `<text x="${cx}" y="${y + pos.height + 12}" font-size="10" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(node.label)}</text>`,
        );
        break;
      case "gateway": {
        const r = Math.min(pos.width, pos.height) / 2;
        const dir = readGatewayDirection(node.variant);
        const mark =
          dir === "xor" ? "✕" : dir === "and" ? "+" : dir === "or" ? "○" : dir === "eventBased" ? "⚡" : "◇";
        parts.push(
          `<path d="M ${cx} ${cy - r} L ${cx + r} ${cy} L ${cx} ${cy + r} L ${cx - r} ${cy} Z" fill="${TOKENS.vpcFill}" stroke="${TOKENS.vpcBorder}" stroke-width="1.5"/>` +
            `<text x="${cx}" y="${cy + 4}" font-size="12" font-weight="700" fill="${TOKENS.vpcBorder}" text-anchor="middle">${mark}</text>`,
        );
        break;
      }
      default: {
        parts.push(
          `<rect x="${x}" y="${y}" width="${pos.width}" height="${pos.height}" rx="10" fill="${TOKENS.nodeFill}" stroke="${TOKENS.nodeBorder}" stroke-width="1"/>`,
        );
        const lines = wrapLabel(node.label, pos.width - 20, 12);
        const lineHeight = 14;
        const startY = y + pos.height / 2 - ((lines.length - 1) * lineHeight) / 2 + 4;
        lines.forEach((line, i) => {
          parts.push(
            `<text x="${cx}" y="${startY + i * lineHeight}" font-size="12" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(line)}</text>`,
          );
        });
        break;
      }
    }
    if (node.subtitle && elementType !== "startEvent" && elementType !== "endEvent") {
      parts.push(
        `<text x="${cx}" y="${y + pos.height + 12}" font-size="10" fill="${TOKENS.textSecondary}" text-anchor="middle">${escapeXml(node.subtitle)}</text>`,
      );
    }
  }

  if (legendItems.length > 0) {
    renderLegendBar(parts, legendItems, width, bounds.height);
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/* ------------------------------------------------------------------ */
/* UML Use Case diagram renderer (actors + boundary + oval use cases) */
/* ------------------------------------------------------------------ */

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

function clipUcPoint(
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
  box: { x: number; y: number; width: number; height: number },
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

function computeUseCaseLayout(document: DiagramDocument): ComputedDocumentLayout {
  const nodes: Positioned[] = [];
  const edges: PositionedEdge[] = [];

  const leftActors: DiagramDocument["nodes"] = [];
  const rightActors: DiagramDocument["nodes"] = [];
  const useCases: DiagramDocument["nodes"] = [];

  for (const n of document.nodes) {
    if (isUseCaseActor(n)) {
      const side =
        n.variant && typeof n.variant === "object"
          ? (n.variant as Record<string, unknown>).side
          : undefined;
      if (side === "right" || (side !== "left" && n.kind === "external")) {
        rightActors.push(n);
      } else {
        leftActors.push(n);
      }
    } else {
      useCases.push(n);
    }
  }

  // Semantically split into 2 columns when > 4 use cases so «include»/«extend» stay clear of primary ovals.
  const leftActorIds = new Set(leftActors.map((a) => a.id));
  const touchedByLeftActor = new Set<string>();
  const helperIds = new Set<string>();
  for (const e of document.edges) {
    if (leftActorIds.has(e.source)) touchedByLeftActor.add(e.target);
    if (leftActorIds.has(e.target)) touchedByLeftActor.add(e.source);
    const rel = readUseCaseRelation(e.variant);
    if (rel === "include") helperIds.add(e.target);
    if (rel === "extend") helperIds.add(e.source);
  }

  let col0: DiagramDocument["nodes"] = [];
  let col1: DiagramDocument["nodes"] = [];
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

  const boundaryGroup = document.groups[0];
  const ucCols = col1.length > 0 ? 2 : 1;
  const col0H = col0.length * UC_OVAL_H + Math.max(0, col0.length - 1) * UC_ROW_GAP;
  const col1H = col1.length * UC_OVAL_H + Math.max(0, col1.length - 1) * UC_ROW_GAP;
  const innerW = ucCols * UC_OVAL_W + (ucCols - 1) * UC_COL_GAP;
  const innerH = Math.max(UC_OVAL_H, col0H, col1H);
  const boundaryW = Math.max(innerW + UC_BOUNDARY_PAD_X * 2, 280);
  const boundaryH = Math.max(innerH + UC_BOUNDARY_PAD_TOP + UC_BOUNDARY_PAD_BOTTOM, 180);

  const leftColX = UC_MARGIN_X;
  const boundaryX = leftActors.length > 0 ? leftColX + UC_ACTOR_W + UC_SIDE_GAP : UC_MARGIN_X;
  const boundaryY = UC_MARGIN_Y;
  const rightColX = boundaryX + boundaryW + UC_SIDE_GAP;

  const leftTotalH = leftActors.length * UC_ACTOR_H + Math.max(0, leftActors.length - 1) * UC_ROW_GAP;
  const rightTotalH = rightActors.length * UC_ACTOR_H + Math.max(0, rightActors.length - 1) * UC_ROW_GAP;
  const stageH = Math.max(boundaryH, leftTotalH, rightTotalH);

  const boundaryTopY = boundaryY + (stageH - boundaryH) / 2;

  if (boundaryGroup) {
    nodes.push({
      id: boundaryGroup.id,
      x: boundaryX,
      y: boundaryTopY,
      width: boundaryW,
      height: boundaryH,
    });
  }

  const leftStartY = boundaryY + (stageH - leftTotalH) / 2;
  leftActors.forEach((actor, idx) => {
    nodes.push({
      id: actor.id,
      x: leftColX,
      y: leftStartY + idx * (UC_ACTOR_H + UC_ROW_GAP),
      width: UC_ACTOR_W,
      height: UC_ACTOR_H,
    });
  });

  const rightStartY = boundaryY + (stageH - rightTotalH) / 2;
  rightActors.forEach((actor, idx) => {
    nodes.push({
      id: actor.id,
      x: rightColX,
      y: rightStartY + idx * (UC_ACTOR_H + UC_ROW_GAP),
      width: UC_ACTOR_W,
      height: UC_ACTOR_H,
    });
  });

  const placeColumn = (list: DiagramDocument["nodes"], colIdx: number, totalH: number) => {
    const startY = boundaryTopY + UC_BOUNDARY_PAD_TOP + (innerH - totalH) / 2;
    list.forEach((uc, row) => {
      nodes.push({
        id: uc.id,
        x: boundaryX + UC_BOUNDARY_PAD_X + colIdx * (UC_OVAL_W + UC_COL_GAP),
        y: startY + row * (UC_OVAL_H + UC_ROW_GAP),
        width: UC_OVAL_W,
        height: UC_OVAL_H,
      });
    });
  };
  placeColumn(col0, 0, col0H);
  if (col1.length > 0) placeColumn(col1, 1, col1H);

  // Any extra groups beyond the primary boundary fall neatly beside it.
  document.groups.slice(1).forEach((g, idx) => {
    nodes.push({
      id: g.id,
      x: boundaryX + idx * 20,
      y: boundaryTopY + boundaryH + 24 + idx * 20,
      width: 220,
      height: 80,
    });
  });

  applyServerPins(document, nodes, edges);

  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const edge of document.edges) {
    const src = byId.get(edge.source);
    const tgt = byId.get(edge.target);
    if (!src || !tgt) continue;
    const scx = src.x + src.width / 2;
    const scy = src.y + src.height / 2;
    const tcx = tgt.x + tgt.width / 2;
    const tcy = tgt.y + tgt.height / 2;
    const start = clipUcPoint(scx, scy, tcx, tcy, src);
    const end = clipUcPoint(tcx, tcy, scx, scy, tgt);
    edges.push({ id: edge.id, points: [start, end] });
  }

  let minX = Infinity;
  let minY = Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
  }
  const offsetX = Number.isFinite(minX) ? Math.max(0, UC_MARGIN_X - minX) : 0;
  const offsetY = Number.isFinite(minY) ? Math.max(0, UC_MARGIN_Y - minY) : 0;

  return { nodes, edges, offsetX, offsetY };
}

function renderUseCaseDocument(document: DiagramDocument, includeLegend: boolean): string {
  const { nodes, edges, offsetX, offsetY } = computeUseCaseLayout(document);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const legendItems = includeLegend ? buildLegendItems(document) : [];
  const legendHeight = legendItems.length > 0 ? 48 : 0;

  let maxX = 480;
  let maxY = 260;
  for (const n of nodes) {
    maxX = Math.max(maxX, n.x + n.width + offsetX);
    maxY = Math.max(maxY, n.y + n.height + offsetY);
  }
  const width = maxX + UC_MARGIN_X;
  const bodyHeight = maxY + UC_MARGIN_Y;
  const height = bodyHeight + legendHeight;

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));
  parts.push(
    `<defs>` +
      `<marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
        `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/>` +
      `</marker>` +
      `<marker id="sd-open-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">` +
        `<path d="M1,1 L9,5 L1,9" fill="none" stroke="${TOKENS.connector}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>` +
      `</marker>` +
      `<marker id="sd-gen-arrow" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="9" markerHeight="9" orient="auto-start-reverse">` +
        `<path d="M1,1 L11,6 L1,11 Z" fill="#FFFFFF" stroke="${TOKENS.connector}" stroke-width="1.5"/>` +
      `</marker>` +
    `</defs>`,
  );

  // 1. System boundary frame(s)
  for (const group of document.groups) {
    const pos = byId.get(group.id);
    if (!pos) continue;
    const x = pos.x + offsetX;
    const y = pos.y + offsetY;
    parts.push(
      `<rect x="${x}" y="${y}" width="${pos.width}" height="${pos.height}" rx="12" fill="#F8FAFC" stroke="#475569" stroke-width="1.6"/>`,
      `<text x="${x + pos.width / 2}" y="${y + 26}" font-size="13" font-weight="700" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(group.label)}</text>`,
    );
  }

  // 2. Relationships (associations, «include», «extend», generalization)
  for (const edge of document.edges) {
    const pts = edges.find((e) => e.id === edge.id)?.points;
    if (!pts || pts.length < 2) continue;
    const a = { x: pts[0]!.x + offsetX, y: pts[0]!.y + offsetY };
    const b = { x: pts[pts.length - 1]!.x + offsetX, y: pts[pts.length - 1]!.y + offsetY };
    const rel = readUseCaseRelation(edge.variant);
    const isDashed = rel === "include" || rel === "extend" || edge.style === "dashed";
    const dashAttr = isDashed ? ' stroke-dasharray="6 4"' : edge.style === "dotted" ? ' stroke-dasharray="2 3"' : "";
    let markerAttr = "";
    if (rel === "generalization") {
      markerAttr = ' marker-end="url(#sd-gen-arrow)"';
    } else if (rel === "include" || rel === "extend") {
      markerAttr = ' marker-end="url(#sd-open-arrow)"';
    } else if (rel !== "association" && edge.directed !== false) {
      markerAttr = ' marker-end="url(#sd-arrow)"';
    }
    parts.push(
      `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${TOKENS.connector}" stroke-width="1.5"${dashAttr}${markerAttr}/>`,
    );
    const defaultLabel = rel === "include" ? "«include»" : rel === "extend" ? "«extend»" : undefined;
    const label = edge.label || defaultLabel;
    if (label) {
      renderEdgeLabel(parts, label, (a.x + b.x) / 2, (a.y + b.y) / 2);
    }
  }

  // 3. Actors (stick figures) & Use Cases (ovals)
  for (const node of document.nodes) {
    const pos = byId.get(node.id);
    if (!pos) continue;
    const x = pos.x + offsetX;
    const y = pos.y + offsetY;
    const cx = x + pos.width / 2;
    if (isUseCaseActor(node)) {
      const headY = y + 14;
      const neckY = y + 25;
      const armY = y + 36;
      const hipY = y + 48;
      const footY = y + 66;
      const fill = node.color || TOKENS.regionFill;
      parts.push(
        `<g>`,
        `<circle cx="${cx}" cy="${headY}" r="11" fill="${fill}" stroke="${TOKENS.regionBorder}" stroke-width="2"/>`,
        `<path d="M ${cx} ${neckY} L ${cx} ${hipY} M ${cx - 18} ${armY} L ${cx + 18} ${armY} M ${cx} ${hipY} L ${cx - 14} ${footY} M ${cx} ${hipY} L ${cx + 14} ${footY}" fill="none" stroke="${TOKENS.regionBorder}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
        `<text x="${cx}" y="${y + 82}" font-size="11.5" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(node.label)}</text>`,
        ...(node.subtitle
          ? [`<text x="${cx}" y="${y + 94}" font-size="9.5" fill="${TOKENS.textSecondary}" text-anchor="middle">${escapeXml(node.subtitle)}</text>`]
          : []),
        `</g>`,
      );
    } else {
      const rx = pos.width / 2;
      const ry = pos.height / 2;
      const cy = y + ry;
      const fill = node.color || TOKENS.vpcFill;
      parts.push(
        `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="${TOKENS.vpcBorder}" stroke-width="1.6"/>`,
      );
      const lines = wrapLabel(node.label, pos.width - 34, 12);
      if (lines.length >= 2) {
        parts.push(
          `<text x="${cx}" y="${cy - 4}" font-size="11.5" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(lines[0]!)}</text>`,
          `<text x="${cx}" y="${cy + 11}" font-size="11.5" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(lines[1]!)}</text>`,
        );
      } else {
        const ly = node.subtitle ? cy - 3 : cy + 4;
        parts.push(
          `<text x="${cx}" y="${ly}" font-size="11.5" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(lines[0] ?? node.label)}</text>`,
        );
        if (node.subtitle) {
          parts.push(
            `<text x="${cx}" y="${ly + 14}" font-size="9.5" fill="${TOKENS.textSecondary}" text-anchor="middle">${escapeXml(node.subtitle)}</text>`,
          );
        }
      }
    }
  }

  if (legendItems.length > 0) {
    renderLegendBar(parts, legendItems, width, bodyHeight);
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/* ------------------------------------------------------------------ */
/* Layered diagram renderer (horizontal stacked tiers)                */
/* ------------------------------------------------------------------ */

const LAYERED_PALETTE = [
  { fill: "#EFF6FF", border: "#3B82F6" },
  { fill: "#F5F3FF", border: "#8B5CF6" },
  { fill: "#F0FDFA", border: "#14B8A6" },
  { fill: "#FFFBEB", border: "#F59E0B" },
  { fill: "#FFF1F2", border: "#F43F5E" },
  { fill: "#F8FAFC", border: "#64748B" },
] as const;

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

function computeLayeredLayout(document: DiagramDocument): ComputedDocumentLayout {
  const groups = document.groups ?? [];
  const docNodes = document.nodes ?? [];
  const validGroupIds = new Set(groups.map((g) => g.id));

  const sizeForNode = (nodeId: string): { width: number; height: number } =>
    applyPinnedSize(document, nodeId, { width: LAYER_NODE_W, height: LAYER_NODE_H });

  const nodesByGroup = new Map<string, DiagramDocument["nodes"]>();
  const ungrouped: DiagramDocument["nodes"] = [];
  for (const node of docNodes) {
    if (node.groupId && validGroupIds.has(node.groupId)) {
      const list = nodesByGroup.get(node.groupId) ?? [];
      list.push(node);
      nodesByGroup.set(node.groupId, list);
    } else {
      ungrouped.push(node);
    }
  }

  const splitRows = (list: DiagramDocument["nodes"]): DiagramDocument["nodes"][] => {
    if (list.length === 0) return [];
    const rows: DiagramDocument["nodes"][] = [];
    for (let i = 0; i < list.length; i += LAYER_MAX_PER_ROW) {
      rows.push(list.slice(i, i + LAYER_MAX_PER_ROW));
    }
    return rows;
  };

  const rowWidth = (row: DiagramDocument["nodes"]): number => {
    if (row.length === 0) return 0;
    const sum = row.reduce((acc, n) => acc + sizeForNode(n.id).width, 0);
    return sum + (row.length - 1) * LAYER_NODE_GAP_X;
  };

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

  const nodes: Positioned[] = [];
  let cursorY = LAYER_MARGIN_Y;

  for (const g of groups) {
    const children = nodesByGroup.get(g.id) ?? [];
    const rows = splitRows(children);
    const rowHeights = rows.map((row) => Math.max(...row.map((n) => sizeForNode(n.id).height)));
    const contentH =
      rows.length === 0
        ? LAYER_NODE_H * 0.75
        : rowHeights.reduce((a, b) => a + b, 0) + (rows.length - 1) * LAYER_NODE_GAP_Y;
    const bandH = LAYER_HEADER_H + contentH + LAYER_PAD_BOTTOM;

    nodes.push({ id: g.id, x: LAYER_MARGIN_X, y: cursorY, width: bandWidth, height: bandH });

    let rowY = cursorY + LAYER_HEADER_H;
    rows.forEach((row, rIdx) => {
      const rw = rowWidth(row);
      const rh = rowHeights[rIdx]!;
      let rowX = LAYER_MARGIN_X + Math.max(LAYER_PAD_X, (bandWidth - rw) / 2);
      for (const n of row) {
        const size = sizeForNode(n.id);
        nodes.push({
          id: n.id,
          parentId: g.id,
          x: rowX,
          y: rowY + (rh - size.height) / 2,
          width: size.width,
          height: size.height,
        });
        rowX += size.width + LAYER_NODE_GAP_X;
      }
      rowY += rh + LAYER_NODE_GAP_Y;
    });

    cursorY += bandH + LAYER_GAP;
  }

  if (ungrouped.length > 0) {
    for (const row of splitRows(ungrouped)) {
      const rw = rowWidth(row);
      const rh = Math.max(...row.map((n) => sizeForNode(n.id).height));
      let rowX = LAYER_MARGIN_X + Math.max(LAYER_PAD_X, (bandWidth - rw) / 2);
      for (const n of row) {
        const size = sizeForNode(n.id);
        nodes.push({
          id: n.id,
          x: rowX,
          y: cursorY + (rh - size.height) / 2,
          width: size.width,
          height: size.height,
        });
        rowX += size.width + LAYER_NODE_GAP_X;
      }
      cursorY += rh + LAYER_NODE_GAP_Y;
    }
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const portOffsets = computeSiblingPortOffsets(document.edges);
  const edges: PositionedEdge[] = [];
  for (const edge of document.edges) {
    const src = byId.get(edge.source);
    const tgt = byId.get(edge.target);
    if (!src || !tgt) continue;
    edges.push({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      points: routeOrthogonalConnection(
        { x: src.x, y: src.y, width: src.width, height: src.height },
        { x: tgt.x, y: tgt.y, width: tgt.width, height: tgt.height },
        portOffsets.get(edge.id) ?? 0,
      ),
    });
  }

  applyServerPins(document, nodes, edges);

  const minX = Math.min(...nodes.map((n) => n.x), ...edges.flatMap((e) => e.points.map((p) => p.x)));
  const minY = Math.min(...nodes.map((n) => n.y), ...edges.flatMap((e) => e.points.map((p) => p.y)));
  return {
    nodes,
    edges,
    offsetX: Number.isFinite(minX) ? LAYER_MARGIN_X - minX : 0,
    offsetY: Number.isFinite(minY) ? LAYER_MARGIN_Y - minY : 0,
  };
}

function renderLayeredDocument(document: DiagramDocument, includeLegend: boolean): string {
  const { nodes, edges, offsetX, offsetY } = computeLayeredLayout(document);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const maxX = Math.max(
    ...nodes.map((n) => n.x + n.width + offsetX),
    ...edges.flatMap((e) => e.points.map((p) => p.x + offsetX)),
    LAYER_MIN_BAND_W,
  );
  const maxY = Math.max(
    ...nodes.map((n) => n.y + n.height + offsetY),
    ...edges.flatMap((e) => e.points.map((p) => p.y + offsetY)),
    120,
  );

  const legendItems = includeLegend ? buildLegendItems(document) : [];
  const legendHeight = legendItems.length > 0 ? 48 : 0;
  const width = maxX + LAYER_MARGIN_X;
  const bodyHeight = maxY + LAYER_MARGIN_Y;
  const height = bodyHeight + legendHeight;

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));
  parts.push(
    `<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
      `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/></marker></defs>`,
  );

  // Stacked horizontal tier frames.
  document.groups.forEach((group, idx) => {
    const pos = nodeById.get(group.id);
    if (!pos) return;
    const pal = LAYERED_PALETTE[idx % LAYERED_PALETTE.length]!;
    const x = pos.x + offsetX;
    const y = pos.y + offsetY;
    parts.push(
      `<rect x="${x}" y="${y}" width="${pos.width}" height="${pos.height}" rx="10" fill="${pal.fill}" stroke="${pal.border}" stroke-width="1.5"/>`,
      `<text x="${x + 14}" y="${y + 23}" font-size="12" font-weight="700" fill="${TOKENS.textPrimary}">${escapeXml(group.label)}</text>`,
    );
  });

  // Cross-layer and intra-layer edges.
  for (const edge of document.edges) {
    const pts = edges.find((e) => e.id === edge.id)?.points;
    if (!pts || pts.length === 0) continue;
    const shifted = pts.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY }));
    const path = orthogonalPath(shifted);
    const dash = edge.style === "dashed" ? ' stroke-dasharray="5 3"' : edge.style === "dotted" ? ' stroke-dasharray="2 3"' : "";
    const markerAttr = edge.directed === false ? "" : ' marker-end="url(#sd-arrow)"';
    parts.push(`<path d="${path}" fill="none" stroke="${TOKENS.connector}" stroke-width="1.5"${dash}${markerAttr}/>`);
    if (edge.label) {
      const mid = polylineMidpoint(shifted);
      renderEdgeLabel(parts, edge.label, mid.x, mid.y);
    }
  }

  // Component cards inside each tier (and any ungrouped nodes).
  for (const node of document.nodes) {
    const pos = nodeById.get(node.id);
    if (!pos) continue;
    const x = pos.x + offsetX;
    const y = pos.y + offsetY;
    const role = nodeCardStyle(node.kind, node.label, node.subtitle);
    const fill = node.color || role.fill;
    const dash = role.dashed ? ' stroke-dasharray="5 3"' : "";
    parts.push(
      `<rect x="${x}" y="${y}" width="${pos.width}" height="${pos.height}" rx="8" fill="${fill}" stroke="${role.border}" stroke-width="1.25"${dash}/>`,
    );
    const iconId = resolveNodeIcon(node.icon, node.kind, node.label, node.subtitle) ?? role.defaultIcon;
    const iconDef = iconId ? findIcon(iconId) : undefined;
    const hasIcon = Boolean(iconId && iconDef);
    const isBrandIcon = Boolean(iconDef?.svgContent);
    if (hasIcon && iconId) {
      if (isBrandIcon) {
        parts.push(
          `<rect x="${x + 10}" y="${y + pos.height / 2 - 14}" width="28" height="28" rx="6" fill="#FFFFFF" stroke="#CBD5E1" stroke-width="0.75"/>`,
          iconPaths(iconId, x + 14, y + pos.height / 2 - 10, 20, role.iconColor),
        );
      } else {
        parts.push(iconPaths(iconId, x + 12, y + pos.height / 2 - 9, 18, role.iconColor));
      }
    }
    const textX = hasIcon ? x + (isBrandIcon ? 46 : 38) : x + pos.width / 2;
    const anchor = hasIcon ? "start" : "middle";
    const lines = wrapLabel(node.label, hasIcon ? pos.width - 50 : pos.width - 20, 12);
    const labelY = node.subtitle ? y + pos.height / 2 - 4 : y + pos.height / 2 + 4;
    parts.push(
      `<text x="${textX}" y="${labelY}" font-size="12" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="${anchor}">${escapeXml(lines[0] ?? node.label)}</text>`,
    );
    if (node.subtitle) {
      parts.push(
        `<text x="${textX}" y="${labelY + 15}" font-size="10" fill="${TOKENS.textSecondary}" text-anchor="${anchor}">${escapeXml(node.subtitle)}</text>`,
      );
    }
  }

  if (legendItems.length > 0) {
    renderLegendBar(parts, legendItems, width, bodyHeight);
  }

  parts.push("</svg>");
  return parts.join("\n");
}

function renderLayered3DSvg(document: DiagramDocument, includeLegend: boolean): string {
  const scene = buildLayered3DScene(document);
  const { minX, minY, width: bodyW, height: bodyH } = scene.bounds;
  const legendItems = includeLegend ? buildLegendItems(document) : [];
  const legendHeight = legendItems.length > 0 ? 48 : 0;
  const width = Math.max(bodyW, legendItems.length > 0 ? 380 : 1);
  const height = bodyH + legendHeight;
  const offsetX = -minX;
  const offsetY = -minY;

  const shiftPts = (pts: { x: number; y: number }[]) =>
    pts.map((p) => `${(p.x + offsetX).toFixed(2)},${(p.y + offsetY).toFixed(2)}`).join(" ");

  const shiftPath = (pts: { x: number; y: number }[]) =>
    pts
      .map((p, i) => `${i === 0 ? "M" : "L"} ${(p.x + offsetX).toFixed(2)} ${(p.y + offsetY).toFixed(2)}`)
      .join(" ");

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));

  const defs: string[] = [];
  LAYERED_3D_PALETTE.forEach((pal, idx) => {
    defs.push(
      `<linearGradient id="sd-3d-slab-${idx}" x1="0%" y1="0%" x2="100%" y2="100%">` +
        `<stop offset="0%" stop-color="${pal.top}" stop-opacity="0.94"/>` +
        `<stop offset="100%" stop-color="${pal.topEnd}" stop-opacity="0.92"/></linearGradient>`,
    );
  });
  parts.push(`<defs>${defs.join("")}</defs>`);

  const intraEdges = scene.edges.filter((e) => !e.isCrossLayer);
  const crossEdges = scene.edges.filter((e) => e.isCrossLayer);

  const pushEdge = (edge: (typeof scene.edges)[number]): void => {
    const dash =
      edge.style === "dashed"
        ? ' stroke-dasharray="6 4"'
        : edge.style === "dotted"
          ? ' stroke-dasharray="2 3"'
          : "";
    const d = shiftPath(edge.points);
    parts.push(
      `<path d="${d}" fill="none" stroke="${TOKENS.canvasBg}" stroke-opacity="0.72" stroke-width="3.8" stroke-linejoin="round" stroke-linecap="round"/>`,
      `<path d="${d}" fill="none" stroke="${TOKENS.connector}" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"${dash}/>`,
    );
    if (edge.startAnchor) {
      parts.push(
        `<circle cx="${(edge.startAnchor.x + offsetX).toFixed(2)}" cy="${(edge.startAnchor.y + offsetY).toFixed(2)}" r="3" fill="${TOKENS.canvasBg}" stroke="${TOKENS.connector}" stroke-width="1.5"/>`,
      );
    }
    if (edge.directed && edge.points.length > 0) {
      const last = edge.points[edge.points.length - 1]!;
      parts.push(
        `<g transform="translate(${(last.x + offsetX).toFixed(2)}, ${(last.y + offsetY).toFixed(2)}) rotate(${edge.endAngleDeg})">` +
          `<path d="M -9 -4 L 0 0 L -9 4 z" fill="${TOKENS.connector}"/></g>`,
      );
    }
    if (edge.label) {
      renderEdgeLabel(parts, edge.label, edge.midPoint.x + offsetX, edge.midPoint.y + offsetY);
    }
  };

  for (const tier of scene.tiers) {
    const pal = LAYERED_3D_PALETTE[tier.paletteIndex % LAYERED_3D_PALETTE.length]!;
    const badgeLabel = `${String(tier.displayNumber).padStart(2, "0")} · ${tier.label}`;
    const badgeW = Math.max(96, badgeLabel.length * 6.9 + 20);
    const tierNodeIds = new Set(tier.nodes.map((n) => n.id));
    const tierIntra = intraEdges.filter((e) => tierNodeIds.has(e.source) && tierNodeIds.has(e.target));

    parts.push(`<polygon points="${shiftPts(tier.shadowPoints)}" fill="#0F172A" fill-opacity="0.08"/>`);
    for (const w of tier.walls) {
      parts.push(
        `<polygon points="${shiftPts(w.points)}" fill="${w.kind === "front" ? pal.front : pal.side}" stroke="${pal.border}" stroke-opacity="0.72" stroke-width="1.1" stroke-linejoin="round"/>`,
      );
    }
    parts.push(
      `<polygon points="${shiftPts(tier.topPoints)}" fill="url(#sd-3d-slab-${tier.paletteIndex % LAYERED_3D_PALETTE.length})" stroke="${pal.border}" stroke-width="1.5" stroke-linejoin="round"/>`,
    );

    const ax = tier.calloutAnchor.x + offsetX;
    const ay = tier.calloutAnchor.y + offsetY;
    const ex = tier.calloutEdge.x + offsetX;
    const ey = tier.calloutEdge.y + offsetY;
    parts.push(
      `<line x1="${ax.toFixed(2)}" y1="${ay.toFixed(2)}" x2="${ex.toFixed(2)}" y2="${ey.toFixed(2)}" stroke="${pal.border}" stroke-width="1.2" stroke-dasharray="3 3"/>`,
      `<circle cx="${ex.toFixed(2)}" cy="${ey.toFixed(2)}" r="3" fill="${pal.border}"/>`,
      `<rect x="${(ax - badgeW).toFixed(2)}" y="${(ay - 13).toFixed(2)}" width="${badgeW.toFixed(2)}" height="26" rx="13" fill="${pal.badgeBg}" stroke="${pal.border}" stroke-width="1.2"/>`,
      `<text x="${(ax - badgeW / 2).toFixed(2)}" y="${(ay + 4).toFixed(2)}" font-size="11" font-weight="700" text-anchor="middle" fill="${pal.badgeText}">${escapeXml(badgeLabel)}</text>`,
    );

    for (const node of tier.nodes) {
      const role = nodeCardStyle(node.kind, node.label, node.subtitle);
      const iconId = resolveNodeIcon(node.icon, node.kind, node.label, node.subtitle) ?? role.defaultIcon;
      const iconDef = iconId ? findIcon(iconId) : undefined;
      const isBrandIcon = Boolean(iconDef?.svgContent);
      const [a, b, c, d, e, f] = node.topMatrix;
      const dash = node.dashed ? ' stroke-dasharray="5 3"' : "";
      parts.push(`<polygon points="${shiftPts(node.shadowPoints)}" fill="#0F172A" fill-opacity="0.11"/>`);
      for (const w of node.walls) {
        parts.push(
          `<polygon points="${shiftPts(w.points)}" fill="${w.kind === "front" ? node.frontFill : node.sideFill}" stroke="${node.borderColor}" stroke-width="1" stroke-linejoin="round"/>`,
        );
      }
      parts.push(
        `<polygon points="${shiftPts(node.topPoints)}" fill="${node.topFill}" stroke="${node.borderColor}" stroke-width="1.3" stroke-linejoin="round"${dash}/>`,
      );
      const tx = (e + offsetX).toFixed(2);
      const ty = (f + offsetY).toFixed(2);
      const hasSub = Boolean(node.subtitle);
      const labelShort = node.label.length > 18 ? `${node.label.slice(0, 17)}…` : node.label;
      parts.push(
        `<g transform="matrix(${a}, ${b}, ${c}, ${d}, ${tx}, ${ty})">` +
          `<rect x="9" y="${node.depthSize / 2 - 13}" width="26" height="26" rx="6" fill="${isBrandIcon ? "#FFFFFF" : node.iconBg}"${isBrandIcon ? ' stroke="#CBD5E1" stroke-width="0.8"' : ""}/>` +
          (iconId && iconDef
            ? iconPaths(
                iconId,
                isBrandIcon ? 12 : 15,
                isBrandIcon ? node.depthSize / 2 - 10 : node.depthSize / 2 - 7,
                isBrandIcon ? 20 : 14,
                node.iconColor,
              )
            : "") +
          `<text x="42" y="${hasSub ? node.depthSize / 2 - 2 : node.depthSize / 2 + 4}" font-size="11.5" font-weight="700" fill="#0F172A">${escapeXml(labelShort)}</text>` +
          (hasSub
            ? `<text x="42" y="${node.depthSize / 2 + 13}" font-size="9.6" font-weight="500" fill="#64748B">${escapeXml(
                node.subtitle!.length > 21 ? `${node.subtitle!.slice(0, 20)}…` : node.subtitle!,
              )}</text>`
            : "") +
          `</g>`,
      );
    }

    for (const edge of tierIntra) pushEdge(edge);
  }

  for (const edge of crossEdges) pushEdge(edge);

  if (legendItems.length > 0) {
    renderLegendBar(parts, legendItems, width, bodyH);
  }

  parts.push("</svg>");
  return parts.join("\n");
}

async function runElkLayout(graph: ElkNode): Promise<ElkNode> {
  const elk = new Elk();
  const layoutPromise = elk.layout(graph, { layoutOptions: graph.layoutOptions });
  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new RenderError("ELK layout timed out")), LAYOUT_TIMEOUT_MS);
    timer.unref?.();
    layoutPromise.finally(() => clearTimeout(timer));
  });
  try {
    return (await Promise.race([layoutPromise, timeoutPromise])) as ElkNode;
  } catch (err) {
    throw new RenderError(err instanceof Error ? err.message : String(err));
  }
}

function collect(laidOut: ElkNode): { nodes: Positioned[]; edges: PositionedEdge[] } {
  const nodes: Positioned[] = [];
  const edges: PositionedEdge[] = [];
  const absOffsets = new Map<string, { x: number; y: number }>();
  flattenNodesAndOffsets(laidOut, nodes, absOffsets);
  flattenEdges(laidOut, edges, absOffsets);
  return { nodes, edges };
}

export const SVG_CONTENT_TYPE = "image/svg+xml";

export function isDiagramTypeValue(value: unknown): value is DiagramType {
  return typeof value === "string" && (DIAGRAM_TYPES as readonly string[]).includes(value);
}
