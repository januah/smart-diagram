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
  findIcon,
  iconPathPoints,
  readCardinality,
  readElementType,
  readFields,
  readGatewayDirection,
  readSequenceKind,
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
const NODE_W = 120;
const NODE_H = 56;
const GROUP_HEADER = 28;
const GROUP_PADDING = 20;
const LAYOUT_TIMEOUT_MS = 30_000;

/** ERD geometry: entity tables are sized by their field list (FR-11). */
const ERD_ROW_H = 22;
const ERD_HEADER_H = 30;
const ERD_PAD = 12;
const ERD_MIN_W = 150;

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
      layoutOptions: {
        "org.eclipse.elk.padding": `[top=${GROUP_HEADER},left=${GROUP_PADDING},bottom=${GROUP_PADDING},right=${GROUP_PADDING}]`,
      },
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
    return {
      id: group.id,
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
      "org.eclipse.elk.spacing.nodeNode": "40",
      "org.eclipse.elk.spacing.edgeNode": "20",
    },
  };
}

interface Positioned {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentId?: string;
}

interface PositionedEdge {
  id: string;
  source?: string;
  target?: string;
  points: { x: number; y: number }[];
}

/**
 * Flatten ELK's hierarchical output into ROOT-ABSOLUTE coordinates.
 * Under `hierarchyHandling: INCLUDE_CHILDREN`, every child node/group AND every
 * edge section stored on a compound node uses coordinates relative to its parent.
 */
function flatten(
  graph: ElkNode,
  outNodes: Positioned[],
  outEdges: PositionedEdge[],
  parentOffsetX = 0,
  parentOffsetY = 0,
  parentId?: string,
): void {
  const isRoot = graph.id === "root";
  const absX = isRoot ? 0 : parentOffsetX + (graph.x ?? 0);
  const absY = isRoot ? 0 : parentOffsetY + (graph.y ?? 0);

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
  for (const edge of graph.edges ?? []) {
    const section = edge.sections?.[0];
    if (section) {
      outEdges.push({
        id: edge.id,
        source: edge.sources?.[0],
        target: edge.targets?.[0],
        points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint].map((p) => ({
          x: p.x + absX,
          y: p.y + absY,
        })),
      });
    }
  }
  const nextParentId = isRoot ? undefined : graph.id;
  for (const child of graph.children ?? []) {
    flatten(child, outNodes, outEdges, absX, absY, nextParentId);
  }
}

/**
 * Apply user layout pins (position x/y and size width/height) to the flattened
 * absolute-coordinate layout and re-anchor touching edge endpoints.
 *
 * React Flow stores pins relative to the node's parent group frame when
 * `parentId` is set, and root-relative when ungrouped.
 */
function applyServerPins(
  document: DiagramDocument,
  nodes: Positioned[],
  edges: PositionedEdge[],
): void {
  const pins = document.layout?.pins ?? [];
  if (pins.length === 0) return;

  const byNodeId = new Map(nodes.map((n) => [n.id, n]));
  const docEdgeById = new Map(document.edges.map((e) => [e.id, e]));
  const deltas = new Map<string, { dx: number; dy: number }>();

  for (const pin of pins) {
    if (!pin.nodeId) continue;
    const target = byNodeId.get(pin.nodeId);
    if (!target) continue;

    if (typeof pin.width === "number" && Number.isFinite(pin.width) && pin.width > 0) {
      target.width = pin.width;
    }
    if (typeof pin.height === "number" && Number.isFinite(pin.height) && pin.height > 0) {
      target.height = pin.height;
    }

    if (
      typeof pin.x === "number" &&
      Number.isFinite(pin.x) &&
      typeof pin.y === "number" &&
      Number.isFinite(pin.y)
    ) {
      const parent = target.parentId ? byNodeId.get(target.parentId) : undefined;
      const absPinX = parent ? parent.x + pin.x : pin.x;
      const absPinY = parent ? parent.y + pin.y : pin.y;
      const dx = absPinX - target.x;
      const dy = absPinY - target.y;
      target.x = absPinX;
      target.y = absPinY;
      deltas.set(target.id, { dx, dy });
    }
  }

  if (deltas.size === 0) return;

  for (const edge of edges) {
    if (edge.points.length === 0) continue;
    const docEdge = docEdgeById.get(edge.id);
    const srcId = edge.source ?? docEdge?.source;
    const tgtId = edge.target ?? docEdge?.target;
    const sDelta = srcId ? deltas.get(srcId) : undefined;
    const tDelta = tgtId ? deltas.get(tgtId) : undefined;
    if (sDelta) {
      const p0 = edge.points[0]!;
      edge.points[0] = { x: p0.x + sDelta.dx, y: p0.y + sDelta.dy };
    }
    if (tDelta) {
      const last = edge.points.length - 1;
      const pn = edge.points[last]!;
      edge.points[last] = { x: pn.x + tDelta.dx, y: pn.y + tDelta.dy };
    }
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

/** Orthogonal polyline path from ELK waypoints (mirrors the web renderer). */
function orthogonalPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return "";
  const [head, ...rest] = points;
  if (!head) return "";
  let d = `M ${head.x} ${head.y}`;
  let cursor = head;
  for (const p of rest) {
    if (p.x !== cursor.x && p.y !== cursor.y) {
      d += ` L ${p.x} ${cursor.y}`;
    }
    d += ` L ${p.x} ${p.y}`;
    cursor = p;
  }
  return d;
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

/** Render an edge label with a crisp white backing pill so strokes never obscure it. */
function renderEdgeLabel(parts: string[], label: string, x: number, y: number): void {
  const w = Math.max(label.length * 6.2 + 8, 22);
  parts.push(
    `<rect x="${x - w / 2}" y="${y - 10}" width="${w}" height="14" rx="3" fill="#FFFFFF" fill-opacity="0.92"/>`,
    `<text x="${x}" y="${y}" font-size="10" font-weight="500" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(label)}</text>`,
  );
}

/**
 * FR-15: emit an icon-library glyph as stroke-only line paths, translated and
 * scaled from the 24x24 design grid.
 */
function iconPaths(iconId: string, x: number, y: number, size: number, color: string): string {
  const def = findIcon(iconId);
  if (!def) return "";
  const scale = size / 24;
  const out: string[] = [];
  for (const sub of iconPathPoints(def.path)) {
    if (sub.length < 2) continue;
    const d = sub
      .map((p, i) => `${i === 0 ? "M" : "L"} ${(x + p.x * scale).toFixed(1)} ${(y + p.y * scale).toFixed(1)}`)
      .join(" ");
    out.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  return out.join("");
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
      renderEdgeLabel(parts, edge.label, mid.x, mid.y - 4);
    }
  }

  // Leaf nodes.
  for (const node of document.nodes) {
    const pos = nodeById.get(node.id);
    if (!pos) continue;
    const x = pos.x + offsetX;
    const y = pos.y + offsetY;
    const fill = node.color || TOKENS.nodeFill;
    const rx = node.shape === "pill" ? Math.round(pos.height / 2) : node.shape === "rectangle" ? 0 : 8;
    parts.push(
      `<rect x="${x}" y="${y}" width="${pos.width}" height="${pos.height}" rx="${rx}" fill="${fill}" stroke="${TOKENS.nodeBorder}" stroke-width="1"/>`,
    );
    const iconSize = 16;
    const hasIcon = Boolean(node.icon && findIcon(node.icon));
    const iconBoxW = hasIcon ? iconSize + 6 : 0;
    const labelX = x + pos.width / 2 + iconBoxW / 2;
    if (hasIcon) {
      parts.push(iconPaths(node.icon!, x + 10, y + pos.height / 2 - iconSize / 2, iconSize, TOKENS.textPrimary));
    }
    const lines = wrapLabel(node.label, pos.width - 20 - iconBoxW, 12);
    const lineHeight = 14;
    const startY = y + pos.height / 2 - ((lines.length - 1) * lineHeight) / 2 + 4;
    lines.forEach((line, i) => {
      parts.push(
        `<text x="${labelX}" y="${startY + i * lineHeight}" font-size="12" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(line)}</text>`,
      );
    });
    if (node.subtitle) {
      parts.push(
        `<text x="${labelX}" y="${startY + lines.length * lineHeight}" font-size="10" fill="${TOKENS.textSecondary}" text-anchor="middle">${escapeXml(node.subtitle)}</text>`,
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
  const width = Math.max(ERD_MIN_W, 170);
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
      renderEdgeLabel(parts, edge.label, mid.x, mid.y - 4);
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
    parts.push(
      `<rect x="${cx - 64}" y="${GROUP_PADDING}" width="128" height="${SEQ_TOP - GROUP_PADDING - 24}" rx="8" fill="${TOKENS.nodeFill}" stroke="${TOKENS.nodeBorder}"/>`,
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
      renderEdgeLabel(parts, label, (x1 + x2) / 2, y - 6);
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
      return { width: 140, height: 56 };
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
      renderEdgeLabel(parts, edge.label, mid.x, mid.y - 4);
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
  flatten(laidOut, nodes, edges);
  return { nodes, edges };
}

export const SVG_CONTENT_TYPE = "image/svg+xml";

export function isDiagramTypeValue(value: unknown): value is DiagramType {
  return typeof value === "string" && ["architecture", "flowchart", "erd", "sequence", "bpmn", "custom"].includes(value);
}
