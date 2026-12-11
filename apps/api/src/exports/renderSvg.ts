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

/** elkjs's default export is the constructable ELK class, but its typings ship
 *  the constructor as a module default under NodeNext without esModuleInterop,
 *  which rejects `new (import "elkjs")`. Require the CJS bundle directly and
 *  type it locally; the ElkNode *type* comes from the package root (which does
 *  resolve under NodeNext). */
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
  textSecondary: "#6B7280",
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
const SEQ_LIFE_W = 150;
const SEQ_TOP = 96;
const SEQ_BOTTOM_PAD = 56;
const SEQ_ROW_H = 34;
const SEQ_LIFELINE_LEN = 380;

/** BPMN geometry. */
const BPMN_EVENT_R = 22;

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
  // N:M — crow's foot on both ends of the short stub.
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
function directionOption(direction?: string): string {
  switch (direction) {
    case "RL":
    case "L":
      return "LEFT";
    case "DL":
    case "D":
      return "DOWN";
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
    default:
      return { fill: TOKENS.regionFill, border: TOKENS.regionBorder, dashed: true };
  }
}

/** Build the ELK input graph from the canonical document (mirrors the web
 *  renderer's buildElkInput so server and browser geometry agree).
 *  `sizeNode` overrides per-node dimensions (ERD entity tables). */
function buildElkGraph(document: DiagramDocument, sizeNode?: (node: DiagramDocument["nodes"][number]) => { width: number; height: number }): ElkNode {
  const groupById = new Map(document.groups.map((g) => [g.id, g]));

  const rootGroups = document.groups.filter((g) => !g.parentId || !groupById.has(g.parentId));

  const nodesByGroup = new Map<string, ElkNode[]>();
  const rootNodes: ElkNode[] = [];
  for (const node of document.nodes) {
    const size = sizeNode ? sizeNode(node) : { width: NODE_W, height: NODE_H };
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
        "org.eclipse.elk.padding": `[top=${GROUP_HEADER + 8},left=${GROUP_PADDING},bottom=${GROUP_PADDING},right=${GROUP_PADDING}]`,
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
  points: { x: number; y: number }[];
}

function flatten(graph: ElkNode, outNodes: Positioned[], outEdges: PositionedEdge[]): void {
  if (graph.x !== undefined && graph.y !== undefined && graph.id !== "root") {
    outNodes.push({
      id: graph.id,
      x: graph.x,
      y: graph.y,
      width: graph.width ?? 0,
      height: graph.height ?? 0,
    });
  }
  for (const edge of graph.edges ?? []) {
    const section = edge.sections?.[0];
    if (section) {
      outEdges.push({
        id: edge.id,
        points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint],
      });
    }
  }
  for (const child of graph.children ?? []) {
    flatten(child, outNodes, outEdges);
  }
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

/**
 * FR-15: emit an icon-library glyph as stroke-only line paths, translated and
 * scaled from the 24x24 design grid. The rasterizer subset only understands M/L
 * strokes, so icons are drawn as polylines, never fills or curves. Returns ""
 * for unknown icon ids (stale references degrade silently, like the web canvas).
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

/** Wrap text into lines that fit an SVG text width (rough char-width estimate;
 *  Inter/Segoe averages ~0.55em per char at this size). */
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

/** Shared normalization so every renderer sees the same shape. */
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
 * Render the document to a standalone SVG string. Throws RenderError when the
 * document has no nodes or ELK fails — callers map that to 422/500, never a
 * fake empty file.
 *
 * Dispatch (FR-11): erd / sequence / bpmn get type-specific renderers; every
 * other type (architecture, flowchart, custom, unknown) uses the generic
 * layered renderer. Unknown/missing variants degrade to the base rendering —
 * type semantics are additive, never a hard requirement for drawing.
 */
export async function renderDocumentToSvg(document: DiagramDocument): Promise<string> {
  normalizeDocument(document);
  switch (document.diagram?.type) {
    case "erd":
      return renderErdDocument(document);
    case "sequence":
      return renderSequenceDocument(document);
    case "bpmn":
      return renderBpmnDocument(document);
    default:
      return renderGenericDocument(document);
  }
}

/** Generic layered renderer (architecture/flowchart/custom and the ERD-less
 *  fallback path). Uses ELK for geometry exactly as before. */
async function renderGenericDocument(document: DiagramDocument): Promise<string> {
  const graph = buildElkGraph(document);
  const elk = new Elk();

  const layoutPromise = elk.layout(graph, { layoutOptions: graph.layoutOptions });
  const timeoutPromise = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new RenderError("ELK layout timed out")), LAYOUT_TIMEOUT_MS);
    timer.unref?.();
    layoutPromise.finally(() => clearTimeout(timer));
  });

  let laidOut: ElkNode;
  try {
    laidOut = (await Promise.race([layoutPromise, timeoutPromise])) as ElkNode;
  } catch (err) {
    throw new RenderError(err instanceof Error ? err.message : String(err));
  }

  const nodes: Positioned[] = [];
  const edges: PositionedEdge[] = [];
  flatten(laidOut, nodes, edges);

  const width = Math.max(laidOut.width ?? 0, 1) + 2 * GROUP_PADDING;
  const height = Math.max(laidOut.height ?? 0, 1) + 2 * GROUP_PADDING;
  const offsetX = GROUP_PADDING - (laidOut.x ?? 0);
  const offsetY = GROUP_PADDING - (laidOut.y ?? 0);

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));

  // Arrowhead marker for edges.
  parts.push(
    `<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
      `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/></marker></defs>`,
  );

  // Groups first (painter's order: frames behind their contents).
  for (const group of document.groups) {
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
    const path = orthogonalPath(pts.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY })));
    const dash =
      edge.style === "dashed" ? ' stroke-dasharray="6 4"' : edge.style === "dotted" ? ' stroke-dasharray="2 3"' : "";
    parts.push(
      `<path d="${path}" fill="none" stroke="${TOKENS.connector}" stroke-width="1.5"${dash} marker-end="url(#sd-arrow)"/>`,
    );
    if (edge.label) {
      const mid = pts[Math.floor(pts.length / 2)];
      if (mid) {
        parts.push(
          `<text x="${mid.x + offsetX + 4}" y="${mid.y + offsetY - 4}" font-size="10" fill="${TOKENS.textSecondary}">${escapeXml(edge.label)}</text>`,
        );
      }
    }
  }

  // Leaf nodes.
  for (const node of document.nodes) {
    const pos = nodeById.get(node.id);
    if (!pos) continue;
    const x = pos.x + offsetX;
    const y = pos.y + offsetY;
    parts.push(
      `<rect x="${x}" y="${y}" width="${pos.width}" height="${pos.height}" rx="8" fill="${TOKENS.nodeFill}" stroke="${TOKENS.nodeBorder}" stroke-width="1"/>`,
    );
    // FR-15: an icon-bearing node draws its glyph left of the centred label
    // block; the label block shifts right to make room.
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

  parts.push("</svg>");
  return parts.join("\n");
}

/* ------------------------------------------------------------------ */
/* ERD renderer (FR-11 / AC-06): entity tables with fields, keys and  */
/* crow's-foot cardinality on relationship edges.                     */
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
): void {
  const { width } = erdNodeSize(node);
  const fields = readFields(node.variant);
  // The primary key merges into the header row; every other field is a row.
  // Without variant fields the entity name stands in for the single row.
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

async function renderErdDocument(document: DiagramDocument): Promise<string> {
  const graph = buildElkGraph(document, erdNodeSize);
  const laidOut = await runElkLayout(graph);
  const { nodes, edges } = collect(laidOut);
  const width = Math.max(laidOut.width ?? 0, 1) + 2 * GROUP_PADDING;
  const height = Math.max(laidOut.height ?? 0, 1) + 2 * GROUP_PADDING;
  const offsetX = GROUP_PADDING - (laidOut.x ?? 0);
  const offsetY = GROUP_PADDING - (laidOut.y ?? 0);
  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));
  parts.push(
    `<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
      `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/></marker></defs>`,
  );

  // Entity tables.
  for (const node of document.nodes) {
    const pos = nodeById.get(node.id);
    if (!pos) continue;
    renderErdEntity(parts, node, pos.x + offsetX, pos.y + offsetY);
  }

  // Relationship edges with crow's-foot cardinality glyphs at the target end.
  for (const edge of document.edges) {
    const pts = edges.find((e) => e.id === edge.id)?.points;
    if (!pts || pts.length === 0) continue;
    const shifted = pts.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY }));
    const path = orthogonalPath(shifted);
    parts.push(`<path d="${path}" fill="none" stroke="${TOKENS.connector}" stroke-width="1.5" marker-end="url(#sd-arrow)"/>`);
    const cardinality = readCardinality(edge.variant) ?? readCardinalityFromLabel(edge.label);
    if (cardinality) {
      const end = shifted[shifted.length - 1]!;
      parts.push(cardinalityGlyph(cardinality, end.x, end.y - 10));
    }
    const mid = shifted[Math.floor(shifted.length / 2)];
    if (mid && edge.label) {
      parts.push(
        `<text x="${mid.x + 4}" y="${mid.y - 4}" font-size="10" fill="${TOKENS.textSecondary}">${escapeXml(edge.label)}</text>`,
      );
    }
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/** Accept a cardinality spelled in the edge label ("1:N") when the variant is
 *  absent — legacy/fixture documents carry it only as a label. */
function readCardinalityFromLabel(label?: string): Cardinality | undefined {
  if (!label) return undefined;
  const trimmed = label.trim();
  if (trimmed === "1:1" || trimmed === "1:N" || trimmed === "N:M") return trimmed as Cardinality;
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Sequence renderer (FR-11 / AC-06): participant lifelines with       */
/* numbered message arrows in document order. No ELK — deterministic  */
/* column layout by participant order.                                 */
/* ------------------------------------------------------------------ */

function renderSequenceDocument(document: DiagramDocument): string {
  const participants = document.nodes;
  const count = Math.max(participants.length, 1);
  const width = count * SEQ_LIFE_W + 2 * GROUP_PADDING;
  const height = SEQ_TOP + Math.max(participants.length ? SEQ_LIFELINE_LEN : 0, SEQ_BOTTOM_PAD * 2);
  const centerX = (p: number): number => GROUP_PADDING + p * SEQ_LIFE_W + SEQ_LIFE_W / 2;

  const parts: string[] = [];
  parts.push(...svgOpen(width, height));
  parts.push(
    `<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
      `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/></marker></defs>`,
  );

  // Participant boxes + dashed lifelines.
  participants.forEach((p, i) => {
    const cx = centerX(i);
    parts.push(
      `<rect x="${cx - 60}" y="${GROUP_PADDING}" width="120" height="${SEQ_TOP - GROUP_PADDING - 24}" rx="8" fill="${TOKENS.nodeFill}" stroke="${TOKENS.nodeBorder}"/>`,
      `<text x="${cx}" y="${GROUP_PADDING + 26}" font-size="12" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(p.label)}</text>`,
    );
    if (p.subtitle) {
      parts.push(
        `<text x="${cx}" y="${GROUP_PADDING + 44}" font-size="10" fill="${TOKENS.textSecondary}" text-anchor="middle">${escapeXml(p.subtitle)}</text>`,
      );
    }
    parts.push(
      `<line x1="${cx}" y1="${SEQ_TOP}" x2="${cx}" y2="${height - SEQ_BOTTOM_PAD}" stroke="${TOKENS.connector}" stroke-width="1" stroke-dasharray="4 4"/>`,
    );
  });

  // Message arrows in document order (AC-06: ordering is semantic).
  const byId = new Map(participants.map((p, i) => [p.id, i]));
  document.edges.forEach((edge, order) => {
    const si = byId.get(edge.source);
    const ti = byId.get(edge.target);
    if (si === undefined || ti === undefined) return;
    const y = SEQ_TOP + 24 + order * SEQ_ROW_H;
    if (y > height - SEQ_BOTTOM_PAD) return; // guard: more messages than lifeline room
    const x1 = centerX(si);
    const x2 = centerX(ti);
    const kind = readSequenceKind(edge.variant);
    const dashed = kind === "reply" || edge.style === "dashed";
    const stroke = kind === "create" ? TOKENS.regionBorder : kind === "delete" ? TOKENS.sgBorder : TOKENS.connector;
    parts.push(
      `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${stroke}" stroke-width="1.5"${dashed ? ' stroke-dasharray="5 3"' : ""} marker-end="url(#sd-arrow)"/>`,
    );
    const label = edge.label ?? `${order + 1}. ${kind ?? "message"}`;
    const midX = (x1 + x2) / 2;
    parts.push(
      `<text x="${midX}" y="${y - 5}" font-size="10" fill="${TOKENS.textSecondary}" text-anchor="middle">${escapeXml(label)}</text>`,
    );
  });

  parts.push("</svg>");
  return parts.join("\n");
}

/* ------------------------------------------------------------------ */
/* BPMN renderer (FR-11 / AC-06): lanes as vertical bands, events as  */
/* circles, tasks rounded, gateways diamonds, ELK flow between them.  */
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

function renderBpmnDocument(document: DiagramDocument): Promise<string> {
  const graph = buildElkGraph(document, bpmnNodeSize);
  return runElkLayout(graph).then((laidOut) => {
    const { nodes } = collect(laidOut);
    const width = Math.max(laidOut.width ?? 0, 1) + 2 * GROUP_PADDING;
    const height = Math.max(laidOut.height ?? 0, 1) + 2 * GROUP_PADDING;
    const offsetX = GROUP_PADDING - (laidOut.x ?? 0);
    const offsetY = GROUP_PADDING - (laidOut.y ?? 0);
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    const parts: string[] = [];
    parts.push(...svgOpen(width, height));
    parts.push(
      `<defs><marker id="sd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
        `<path d="M0,0 L10,5 L0,10 z" fill="${TOKENS.connector}"/></marker></defs>`,
    );

    // Lane frames first (bands behind their contents).
    for (const group of document.groups) {
      const pos = nodeById.get(group.id);
      if (!pos) continue;
      parts.push(
        `<rect x="${pos.x + offsetX}" y="${pos.y + offsetY}" width="${pos.width}" height="${pos.height}" rx="6" fill="none" stroke="${TOKENS.sgBorder}" stroke-width="1.5" stroke-dasharray="6 4"/>`,
        `<text x="${pos.x + offsetX + 10}" y="${pos.y + offsetY + 17}" font-size="11" font-weight="600" fill="${TOKENS.textSecondary}">${escapeXml(group.label)}</text>`,
      );
    }

    // Edges (under nodes).
    const edges = collect(laidOut).edges;
    for (const edge of document.edges) {
      const pts = edges.find((e) => e.id === edge.id)?.points;
      if (!pts || pts.length === 0) continue;
      const path = orthogonalPath(pts.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY })));
      parts.push(`<path d="${path}" fill="none" stroke="${TOKENS.connector}" stroke-width="1.5" marker-end="url(#sd-arrow)"/>`);
      if (edge.label) {
        const mid = pts[Math.floor(pts.length / 2)];
        if (mid) {
          parts.push(
            `<text x="${mid.x + offsetX + 4}" y="${mid.y + offsetY - 4}" font-size="10" fill="${TOKENS.textSecondary}">${escapeXml(edge.label)}</text>`,
          );
        }
      }
    }

    // Flow elements by elementType.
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
          );
          break;
        case "endEvent":
          parts.push(
            `<circle cx="${cx}" cy="${cy}" r="${BPMN_EVENT_R}" fill="${TOKENS.nodeFill}" stroke="${TOKENS.sgBorder}" stroke-width="3"/>`,
          );
          break;
        case "gateway": {
          const r = 28;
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
          // task / lane / unknown → rounded task box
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

    parts.push("</svg>");
    return parts.join("\n");
  });
}

/** Run ELK with the standard timeout guard; throws RenderError on failure. */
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

/** Content type for the rendered SVG. */
export const SVG_CONTENT_TYPE = "image/svg+xml";

/** Diagram type guard reused by routes. */
export function isDiagramTypeValue(value: unknown): value is DiagramType {
  return typeof value === "string" && ["architecture", "flowchart", "erd", "sequence", "bpmn", "custom"].includes(value);
}
