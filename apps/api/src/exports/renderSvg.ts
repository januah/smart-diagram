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
import type { DiagramDocument, DiagramType } from "@smart-diagram/shared";
import type { ElkNode } from "elkjs/lib/elk-api";

/** elkjs 0.12 typings export the constructor as a default *interface*, not a
 *  constructable class, which NodeNext rejects. The runtime module is a plain
 *  CJS bundle whose default export IS the constructor, so require it directly
 *  and type it locally. */
interface ElkConstructor {
  new (): {
    layout<T>(graph: T, args?: { layoutOptions?: Record<string, string> }): Promise<T>;
  };
}
const require = createRequire(import.meta.url);
const Elk = require("elkjs/lib/elk-api") as unknown as ElkConstructor;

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

export class RenderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RenderError";
  }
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

function escapeXml(value: string): string {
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
 *  renderer's buildElkInput so server and browser geometry agree). */
function buildElkGraph(document: DiagramDocument): ElkNode {
  const groupById = new Map(document.groups.map((g) => [g.id, g]));

  const rootGroups = document.groups.filter((g) => !g.parentId || !groupById.has(g.parentId));

  const nodesByGroup = new Map<string, ElkNode[]>();
  const rootNodes: ElkNode[] = [];
  for (const node of document.nodes) {
    const elkNode: ElkNode = {
      id: node.id,
      width: NODE_W,
      height: NODE_H,
      labels: [{ id: `${node.id}-label`, text: node.label, width: NODE_W, height: NODE_H }],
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

/**
 * Render the document to a standalone SVG string. Throws RenderError when the
 * document has no nodes or ELK fails — callers map that to 422/500, never a
 * fake empty file.
 */
export async function renderDocumentToSvg(document: DiagramDocument): Promise<string> {
  if (!document.nodes || document.nodes.length === 0) {
    throw new RenderError("document has no nodes to render");
  }
  if (!Array.isArray(document.groups)) document.groups = [];
  if (!Array.isArray(document.edges)) document.edges = [];
  if (!document.layout || !Array.isArray(document.layout.pins)) {
    document.layout = { pins: [], direction: document.layout?.direction };
  }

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
  const docNodeById = new Map(document.nodes.map((n) => [n.id, n]));
  const docGroupById = new Map(document.groups.map((g) => [g.id, g]));

  const parts: string[] = [];
  parts.push(
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(width)}" height="${Math.round(height)}" viewBox="0 0 ${Math.round(width)} ${Math.round(height)}" font-family="${FONT}">`,
  );
  parts.push(`<rect width="100%" height="100%" fill="${TOKENS.canvasBg}"/>`);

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
    const lines = wrapLabel(node.label, pos.width - 20, 12);
    const lineHeight = 14;
    const startY = y + pos.height / 2 - ((lines.length - 1) * lineHeight) / 2 + 4;
    lines.forEach((line, i) => {
      parts.push(
        `<text x="${x + pos.width / 2}" y="${startY + i * lineHeight}" font-size="12" font-weight="600" fill="${TOKENS.textPrimary}" text-anchor="middle">${escapeXml(line)}</text>`,
      );
    });
    if (node.subtitle) {
      parts.push(
        `<text x="${x + pos.width / 2}" y="${startY + lines.length * lineHeight}" font-size="10" fill="${TOKENS.textSecondary}" text-anchor="middle">${escapeXml(node.subtitle)}</text>`,
      );
    }
  }

  parts.push("</svg>");
  return parts.join("\n");
}

/** Content type for the rendered SVG. */
export const SVG_CONTENT_TYPE = "image/svg+xml";

/** Diagram type guard reused by routes. */
export function isDiagramTypeValue(value: unknown): value is DiagramType {
  return typeof value === "string" && ["architecture", "flowchart", "erd", "sequence", "bpmn", "custom"].includes(value);
}
