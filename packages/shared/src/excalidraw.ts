/**
 * Excalidraw v2 scene serializer (`*.excalidraw`).
 *
 * Emits a standalone Excalidraw v2 JSON document that opens directly in
 * excalidraw.com / VS Code Excalidraw / self-hosted Excalidraw with native
 * editable shapes, bound labels, and connected arrows.
 *
 * Geometry is supplied by the caller (e.g. the server ELK layout with user pins
 * applied) for architecture/flowchart/ERD/BPMN/custom diagrams. When omitted,
 * a deterministic grid fallback is computed so client-only exports still work.
 * Sequence diagrams always compute deterministic lifeline geometry directly.
 */

import type { DiagramDocument, DocumentEdge, DocumentGroup, DocumentNode } from "./diagram-schema.js";
import {
  isUseCaseActor,
  readCardinality,
  readElementType,
  readFields,
  readGatewayDirection,
  readSequenceKind,
  readUseCaseRelation,
} from "./type-profiles.js";

export interface ExcalidrawLayoutBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentId?: string;
}

export interface ExcalidrawLayoutEdge {
  id: string;
  source?: string;
  target?: string;
  points: { x: number; y: number }[];
}

export interface ExcalidrawLayoutInput {
  nodes: ExcalidrawLayoutBox[];
  edges: ExcalidrawLayoutEdge[];
  offsetX?: number;
  offsetY?: number;
}

export interface ExcalidrawBoundElement {
  id: string;
  type: "text" | "arrow";
}

export interface ExcalidrawBinding {
  elementId: string;
  focus: number;
  gap: number;
}

export type ExcalidrawStrokeStyle = "solid" | "dashed" | "dotted";
export type ExcalidrawArrowhead = "arrow" | "bar" | "dot" | "triangle" | null;

export interface ExcalidrawBaseElement {
  id: string;
  type: "rectangle" | "diamond" | "ellipse" | "text" | "line" | "arrow";
  x: number;
  y: number;
  width: number;
  height: number;
  angle: 0;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: "solid";
  strokeWidth: number;
  strokeStyle: ExcalidrawStrokeStyle;
  roughness: 1;
  opacity: number;
  groupIds: string[];
  frameId: null;
  roundness: { type: number } | null;
  seed: number;
  version: 1;
  versionNonce: number;
  isDeleted: false;
  boundElements: ExcalidrawBoundElement[] | null;
  updated: 1;
  link: null;
  locked: false;
}

export interface ExcalidrawShapeElement extends ExcalidrawBaseElement {
  type: "rectangle" | "diamond" | "ellipse";
}

export interface ExcalidrawTextElement extends ExcalidrawBaseElement {
  type: "text";
  text: string;
  fontSize: number;
  fontFamily: 2;
  textAlign: "left" | "center" | "right";
  verticalAlign: "top" | "middle";
  containerId: string | null;
  originalText: string;
  autoResize: true;
  lineHeight: 1.25;
}

export interface ExcalidrawLinearElement extends ExcalidrawBaseElement {
  type: "line" | "arrow";
  points: [number, number][];
  lastCommittedPoint: null;
  startBinding: ExcalidrawBinding | null;
  endBinding: ExcalidrawBinding | null;
  startArrowhead: ExcalidrawArrowhead;
  endArrowhead: ExcalidrawArrowhead;
}

export type ExcalidrawElement =
  | ExcalidrawShapeElement
  | ExcalidrawTextElement
  | ExcalidrawLinearElement;

export interface ExcalidrawScene {
  type: "excalidraw";
  version: 2;
  source: string;
  elements: ExcalidrawElement[];
  appState: {
    gridSize: number;
    viewBackgroundColor: string;
  };
  files: Record<string, never>;
}

const TOKENS = {
  canvasBg: "#FFFFFF",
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

const FONT_SIZE_NODE = 15;
const FONT_SIZE_LABEL = 12;
const FONT_SIZE_GROUP = 13;
const FONT_SIZE_ERD = 12;

const DEFAULT_NODE_W = 160;
const DEFAULT_NODE_H = 58;
const SEQ_LIFE_W = 200;
const SEQ_HEADER_W = 156;
const SEQ_HEADER_H = 56;
const SEQ_TOP = 96;
const SEQ_ROW_H = 44;
const SEQ_BOTTOM_PAD = 40;
const SEQ_MARGIN_X = 48;
const SEQ_MARGIN_Y = 32;

/** Deterministic positive 31-bit FNV-1a hash for Excalidraw seeds/nonces. */
function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 2147483647 || 1;
}

function roundCoord(value: number): number {
  return Math.round(value * 100) / 100;
}

function baseProps(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  opts: {
    strokeColor: string;
    backgroundColor: string;
    strokeWidth?: number;
    strokeStyle?: ExcalidrawStrokeStyle;
    opacity?: number;
    roundness?: { type: number } | null;
    boundElements?: ExcalidrawBoundElement[] | null;
  },
): Omit<ExcalidrawBaseElement, "type"> {
  return {
    id,
    x: roundCoord(x),
    y: roundCoord(y),
    width: roundCoord(Math.max(0, width)),
    height: roundCoord(Math.max(0, height)),
    angle: 0,
    strokeColor: opts.strokeColor,
    backgroundColor: opts.backgroundColor,
    fillStyle: "solid",
    strokeWidth: opts.strokeWidth ?? 1.5,
    strokeStyle: opts.strokeStyle ?? "solid",
    roughness: 1,
    opacity: opts.opacity ?? 100,
    groupIds: [],
    frameId: null,
    roundness: opts.roundness === undefined ? null : opts.roundness,
    seed: fnv1a32(id),
    version: 1,
    versionNonce: fnv1a32(`${id}:nonce`),
    isDeleted: false,
    boundElements: opts.boundElements ?? null,
    updated: 1,
    link: null,
    locked: false,
  };
}

function makeShape(
  type: "rectangle" | "diamond" | "ellipse",
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  opts: Parameters<typeof baseProps>[5],
): ExcalidrawShapeElement {
  return {
    type,
    ...baseProps(id, x, y, width, height, opts),
  };
}

function estimateTextSize(text: string, fontSize: number): { width: number; height: number } {
  const lines = text.split("\n");
  const maxLen = lines.reduce((m, line) => Math.max(m, line.length), 1);
  const width = Math.max(12, maxLen * fontSize * 0.58);
  const height = Math.max(fontSize * 1.25, lines.length * fontSize * 1.25);
  return { width: roundCoord(width), height: roundCoord(height) };
}

function makeText(
  id: string,
  text: string,
  x: number,
  y: number,
  opts: {
    fontSize?: number;
    strokeColor?: string;
    textAlign?: "left" | "center" | "right";
    verticalAlign?: "top" | "middle";
    containerId?: string | null;
    width?: number;
    height?: number;
  } = {},
): ExcalidrawTextElement {
  const fontSize = opts.fontSize ?? FONT_SIZE_NODE;
  const est = estimateTextSize(text, fontSize);
  return {
    type: "text",
    ...baseProps(id, x, y, opts.width ?? est.width, opts.height ?? est.height, {
      strokeColor: opts.strokeColor ?? TOKENS.textPrimary,
      backgroundColor: "transparent",
      strokeWidth: 1,
      strokeStyle: "solid",
      roundness: null,
      boundElements: null,
    }),
    text,
    originalText: text,
    fontSize,
    fontFamily: 2,
    textAlign: opts.textAlign ?? "center",
    verticalAlign: opts.verticalAlign ?? "middle",
    containerId: opts.containerId ?? null,
    autoResize: true,
    lineHeight: 1.25,
  };
}

function makeLinear(
  type: "line" | "arrow",
  id: string,
  absPoints: { x: number; y: number }[],
  opts: {
    strokeColor: string;
    strokeWidth?: number;
    strokeStyle?: ExcalidrawStrokeStyle;
    startBinding?: ExcalidrawBinding | null;
    endBinding?: ExcalidrawBinding | null;
    startArrowhead?: ExcalidrawArrowhead;
    endArrowhead?: ExcalidrawArrowhead;
    boundElements?: ExcalidrawBoundElement[] | null;
  },
): ExcalidrawLinearElement {
  const origin = absPoints[0] ?? { x: 0, y: 0 };
  const relPoints: [number, number][] = absPoints.map((p) => [
    roundCoord(p.x - origin.x),
    roundCoord(p.y - origin.y),
  ]);
  if (relPoints.length === 1) {
    relPoints.push([0, 0]);
  }
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  for (const [px, py] of relPoints) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  return {
    type,
    ...baseProps(id, origin.x, origin.y, maxX - minX, maxY - minY, {
      strokeColor: opts.strokeColor,
      backgroundColor: "transparent",
      strokeWidth: opts.strokeWidth ?? 1.5,
      strokeStyle: opts.strokeStyle ?? "solid",
      roundness: null,
      boundElements: opts.boundElements ?? null,
    }),
    points: relPoints,
    lastCommittedPoint: null,
    startBinding: opts.startBinding ?? null,
    endBinding: opts.endBinding ?? null,
    startArrowhead: opts.startArrowhead ?? null,
    endArrowhead: opts.endArrowhead === undefined ? (type === "arrow" ? "arrow" : null) : opts.endArrowhead,
  };
}

function appendBoundElement(el: ExcalidrawBaseElement, ref: ExcalidrawBoundElement): void {
  if (!el.boundElements) {
    el.boundElements = [ref];
    return;
  }
  if (!el.boundElements.some((b) => b.id === ref.id && b.type === ref.type)) {
    el.boundElements.push(ref);
  }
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
    case "lane":
      return { fill: "transparent", border: TOKENS.sgBorder, dashed: true };
    default:
      return { fill: TOKENS.regionFill, border: TOKENS.regionBorder, dashed: true };
  }
}

function nodeCardColors(kind: string | undefined, explicitColor?: string): { fill: string; border: string } {
  if (explicitColor) {
    return { fill: explicitColor, border: TOKENS.nodeBorder };
  }
  switch (kind) {
    case "database":
      return { fill: "#FFFBEB", border: "#F59E0B" };
    case "queue":
      return { fill: "#ECFDF5", border: "#10B981" };
    case "external":
      return { fill: "#F8FAFC", border: "#94A3B8" };
    case "storage":
      return { fill: "#F5F3FF", border: "#8B5CF6" };
    case "person":
      return { fill: "#EFF6FF", border: "#3B82F6" };
    default:
      return { fill: TOKENS.nodeFill, border: TOKENS.nodeBorder };
  }
}

function orderedGroups(groups: DocumentGroup[]): DocumentGroup[] {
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

function edgeStrokeStyle(edge: DocumentEdge): ExcalidrawStrokeStyle {
  if (edge.style === "dashed") return "dashed";
  if (edge.style === "dotted") return "dotted";
  return "solid";
}

function formatErdText(node: DocumentNode): string {
  const fields = readFields(node.variant);
  if (fields.length === 0) {
    return node.subtitle ? `${node.label}\n${node.subtitle}` : node.label;
  }
  const rows = fields.map((f) => {
    const tag = f.key === "primary" ? "[PK] " : f.key === "foreign" ? "[FK] " : "";
    return `${tag}${f.name}${f.type ? `: ${f.type}` : ""}`;
  });
  return [node.label, "───", ...rows].join("\n");
}

function gatewayText(node: DocumentNode): string {
  const dir = readGatewayDirection(node.variant);
  const symbol =
    dir === "xor" ? "✕" : dir === "and" ? "+" : dir === "or" ? "○" : dir === "eventBased" ? "⚡" : undefined;
  if (symbol) return node.label ? `${symbol}\n${node.label}` : symbol;
  return node.label;
}

function isDiamondNode(node: DocumentNode): boolean {
  const elementType = readElementType(node.variant);
  return (
    elementType === "gateway" ||
    node.shape === "diamond" ||
    (node.kind as string) === "decision"
  );
}

function buildFallbackLayout(document: DiagramDocument): {
  boxes: Map<string, ExcalidrawLayoutBox>;
  edges: Map<string, ExcalidrawLayoutEdge>;
} {
  const boxes = new Map<string, ExcalidrawLayoutBox>();
  const edges = new Map<string, ExcalidrawLayoutEdge>();
  const groups = document.groups ?? [];
  const nodes = document.nodes ?? [];
  const colGap = 220;
  const rowGap = 110;
  const cols = Math.max(1, Math.ceil(Math.sqrt(nodes.length)));

  nodes.forEach((node, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const fields = document.diagram?.type === "erd" ? readFields(node.variant) : [];
    const height = fields.length > 0 ? 44 + (fields.length + 1) * 18 : DEFAULT_NODE_H;
    boxes.set(node.id, {
      id: node.id,
      x: 64 + col * colGap,
      y: 64 + row * rowGap,
      width: DEFAULT_NODE_W,
      height,
      ...(node.groupId ? { parentId: node.groupId } : {}),
    });
  });

  // Compute simple bounding boxes for groups bottom-up.
  const orderedRev = orderedGroups(groups).reverse();
  for (const g of orderedRev) {
    const memberBoxes: ExcalidrawLayoutBox[] = [];
    for (const n of nodes) {
      if (n.groupId === g.id) {
        const b = boxes.get(n.id);
        if (b) memberBoxes.push(b);
      }
    }
    for (const cg of groups) {
      if (cg.parentId === g.id) {
        const b = boxes.get(cg.id);
        if (b) memberBoxes.push(b);
      }
    }
    if (memberBoxes.length === 0) continue;
    const minX = Math.min(...memberBoxes.map((b) => b.x)) - 24;
    const minY = Math.min(...memberBoxes.map((b) => b.y)) - 38;
    const maxX = Math.max(...memberBoxes.map((b) => b.x + b.width)) + 24;
    const maxY = Math.max(...memberBoxes.map((b) => b.y + b.height)) + 24;
    boxes.set(g.id, {
      id: g.id,
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      ...(g.parentId ? { parentId: g.parentId } : {}),
    });
  }

  for (const edge of document.edges ?? []) {
    const src = boxes.get(edge.source);
    const tgt = boxes.get(edge.target);
    if (!src || !tgt) continue;
    edges.set(edge.id, {
      id: edge.id,
      source: edge.source,
      target: edge.target,
      points: [
        { x: src.x + src.width / 2, y: src.y + src.height / 2 },
        { x: tgt.x + tgt.width / 2, y: tgt.y + tgt.height / 2 },
      ],
    });
  }

  return { boxes, edges };
}

function buildSequenceElements(document: DiagramDocument): ExcalidrawElement[] {
  const elements: ExcalidrawElement[] = [];
  const participants = document.nodes ?? [];
  const edges = document.edges ?? [];
  const groups = document.groups ?? [];
  const indexById = new Map<string, number>();
  participants.forEach((p, idx) => indexById.set(p.id, idx));

  const centerX = (idx: number): number => SEQ_MARGIN_X + idx * SEQ_LIFE_W + SEQ_LIFE_W / 2;

  // Compute message Y positions with extra room for self-calls.
  const messageYs: number[] = [];
  let cursorY = SEQ_MARGIN_Y + SEQ_TOP + 24;
  for (const edge of edges) {
    messageYs.push(cursorY);
    const isSelf = edge.source === edge.target;
    cursorY += isSelf ? SEQ_ROW_H + 18 : SEQ_ROW_H;
  }
  const lifelineEndY = Math.max(cursorY + SEQ_BOTTOM_PAD - 20, SEQ_MARGIN_Y + SEQ_TOP + 180);

  // Fragment / group frames drawn behind participants & messages.
  for (let gi = 0; gi < groups.length; gi++) {
    const group = groups[gi]!;
    const memberIndices = participants
      .map((p, i) => (p.groupId === group.id ? i : -1))
      .filter((i) => i >= 0);
    const minIdx = memberIndices.length > 0 ? Math.min(...memberIndices) : 0;
    const maxIdx = memberIndices.length > 0 ? Math.max(...memberIndices) : Math.max(0, participants.length - 1);
    const fx = centerX(minIdx) - SEQ_HEADER_W / 2 - 14;
    const fw = centerX(maxIdx) + SEQ_HEADER_W / 2 + 14 - fx;
    const sliceOffset = groups.length > 1 ? gi * 14 : 0;
    const fy = SEQ_MARGIN_Y + SEQ_TOP + 4 + sliceOffset;
    const fh = Math.max(lifelineEndY - fy - 14, 56);
    const frameId = `group:${group.id}`;
    elements.push(
      makeShape("rectangle", frameId, fx, fy, fw, fh, {
        strokeColor: TOKENS.vpcBorder,
        backgroundColor: TOKENS.vpcFill,
        strokeWidth: 1.5,
        strokeStyle: "dashed",
        opacity: 45,
        roundness: { type: 3 },
      }),
      makeText(`${frameId}:label`, group.label, fx + 10, fy + 6, {
        fontSize: FONT_SIZE_GROUP,
        strokeColor: TOKENS.vpcBorder,
        textAlign: "left",
        verticalAlign: "top",
      }),
    );
  }

  // Participant header boxes, dashed vertical lifelines, and bottom repeat boxes.
  participants.forEach((p, idx) => {
    const cx = centerX(idx);
    const hx = cx - SEQ_HEADER_W / 2;
    const hy = SEQ_MARGIN_Y;
    const colors = nodeCardColors(p.kind, p.color);
    const labelText = p.subtitle ? `${p.label}\n${p.subtitle}` : p.label;

    const headerId = `node:${p.id}`;
    const headerTextId = `${headerId}:text`;
    const headerShape = makeShape("rectangle", headerId, hx, hy, SEQ_HEADER_W, SEQ_HEADER_H, {
      strokeColor: colors.border,
      backgroundColor: colors.fill,
      strokeWidth: 1.5,
      roundness: { type: 3 },
      boundElements: [{ id: headerTextId, type: "text" }],
    });
    const headerText = makeText(headerTextId, labelText, hx + 8, hy + 8, {
      fontSize: FONT_SIZE_LABEL,
      containerId: headerId,
      width: SEQ_HEADER_W - 16,
      height: SEQ_HEADER_H - 16,
    });

    const lifeline = makeLinear(
      "line",
      `lifeline:${p.id}`,
      [
        { x: cx, y: hy + SEQ_HEADER_H },
        { x: cx, y: lifelineEndY },
      ],
      {
        strokeColor: TOKENS.connector,
        strokeWidth: 1.25,
        strokeStyle: "dashed",
        startArrowhead: null,
        endArrowhead: null,
      },
    );

    const footerId = `node-footer:${p.id}`;
    const footerTextId = `${footerId}:text`;
    const footerH = 34;
    const footerShape = makeShape("rectangle", footerId, hx, lifelineEndY, SEQ_HEADER_W, footerH, {
      strokeColor: colors.border,
      backgroundColor: colors.fill,
      strokeWidth: 1.5,
      roundness: { type: 3 },
      boundElements: [{ id: footerTextId, type: "text" }],
    });
    const footerText = makeText(footerTextId, p.label, hx + 8, lifelineEndY + 4, {
      fontSize: FONT_SIZE_LABEL,
      containerId: footerId,
      width: SEQ_HEADER_W - 16,
      height: footerH - 8,
    });

    elements.push(lifeline, headerShape, headerText, footerShape, footerText);
  });

  // Message arrows in document order.
  edges.forEach((edge, idx) => {
    const si = indexById.get(edge.source);
    const ti = indexById.get(edge.target);
    if (si === undefined || ti === undefined) return;
    const y = messageYs[idx]!;
    const x1 = centerX(si);
    const x2 = centerX(ti);
    const kind = readSequenceKind(edge.variant);
    const isDashed = kind === "reply" || edge.style === "dashed";
    const strokeStyle: ExcalidrawStrokeStyle = isDashed ? "dashed" : edgeStrokeStyle(edge);
    const strokeColor =
      kind === "create"
        ? TOKENS.regionBorder
        : kind === "delete"
          ? TOKENS.sgBorder
          : TOKENS.connector;
    const arrowId = `edge:${edge.id}`;
    const label = edge.label ?? `${idx + 1}. ${kind ?? "message"}`;
    const textId = `${arrowId}:text`;

    const absPoints =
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

    const arrow = makeLinear("arrow", arrowId, absPoints, {
      strokeColor,
      strokeWidth: 1.5,
      strokeStyle,
      endArrowhead: edge.directed === false ? null : "arrow",
      boundElements: label ? [{ id: textId, type: "text" }] : null,
    });
    elements.push(arrow);

    if (label) {
      const est = estimateTextSize(label, FONT_SIZE_LABEL);
      const midX = si === ti ? x1 + 48 : (x1 + x2) / 2;
      const midY = si === ti ? y + 11 : y;
      elements.push(
        makeText(textId, label, midX - est.width / 2, midY - est.height / 2, {
          fontSize: FONT_SIZE_LABEL,
          strokeColor: TOKENS.textPrimary,
          containerId: arrowId,
          width: est.width,
          height: est.height,
        }),
      );
    }
  });

  return elements;
}

const LAYERED_PALETTE = [
  { fill: "#EFF6FF", border: "#3B82F6" },
  { fill: "#F5F3FF", border: "#8B5CF6" },
  { fill: "#F0FDFA", border: "#14B8A6" },
  { fill: "#FFFBEB", border: "#F59E0B" },
  { fill: "#FFF1F2", border: "#F43F5E" },
  { fill: "#F8FAFC", border: "#64748B" },
] as const;

function buildGeneralElements(
  document: DiagramDocument,
  layout?: ExcalidrawLayoutInput,
): ExcalidrawElement[] {
  const elements: ExcalidrawElement[] = [];
  const groups = document.groups ?? [];
  const nodes = document.nodes ?? [];
  const edges = document.edges ?? [];
  const isErd = document.diagram?.type === "erd";
  const isUseCase = document.diagram?.type === "usecase";

  const offsetX = layout?.offsetX ?? 0;
  const offsetY = layout?.offsetY ?? 0;
  const boxById = new Map<string, ExcalidrawLayoutBox>();
  const edgeById = new Map<string, ExcalidrawLayoutEdge>();

  if (layout) {
    for (const b of layout.nodes) {
      boxById.set(b.id, {
        ...b,
        x: b.x + offsetX,
        y: b.y + offsetY,
      });
    }
    for (const e of layout.edges) {
      edgeById.set(e.id, {
        ...e,
        points: e.points.map((p) => ({ x: p.x + offsetX, y: p.y + offsetY })),
      });
    }
  } else {
    const fb = buildFallbackLayout(document);
    fb.boxes.forEach((v, k) => boxById.set(k, v));
    fb.edges.forEach((v, k) => edgeById.set(k, v));
  }

  // 1. Groups (parent before child so nested frames paint behind children).
  const isLayered = document.diagram?.type === "layered";
  orderedGroups(groups).forEach((group, groupIdx) => {
    const box = boxById.get(group.id);
    if (!box) return;
    const style = isLayered
      ? {
          fill: LAYERED_PALETTE[groupIdx % LAYERED_PALETTE.length]!.fill,
          border: LAYERED_PALETTE[groupIdx % LAYERED_PALETTE.length]!.border,
          dashed: false,
        }
      : groupStyle(group.kind);
    const groupId = `group:${group.id}`;
    elements.push(
      makeShape("rectangle", groupId, box.x, box.y, box.width, box.height, {
        strokeColor: style.border,
        backgroundColor: style.fill,
        strokeWidth: 1.5,
        strokeStyle: style.dashed ? "dashed" : "solid",
        opacity: 85,
        roundness: { type: 3 },
      }),
      makeText(`${groupId}:label`, group.label, box.x + 12, box.y + 8, {
        fontSize: FONT_SIZE_GROUP,
        strokeColor: TOKENS.textPrimary,
        textAlign: "left",
        verticalAlign: "top",
      }),
    );
  });

  // 2. Nodes — keep references so arrows can register boundElements on endpoints.
  const shapeByNodeId = new Map<string, ExcalidrawShapeElement>();
  const textElements: ExcalidrawTextElement[] = [];

  for (const node of nodes) {
    const box = boxById.get(node.id);
    if (!box) continue;
    const shapeId = `node:${node.id}`;
    const elementType = readElementType(node.variant);

    if (elementType === "startEvent" || elementType === "endEvent") {
      const isEnd = elementType === "endEvent";
      const shape = makeShape("ellipse", shapeId, box.x, box.y, box.width, box.height, {
        strokeColor: isEnd ? TOKENS.sgBorder : TOKENS.regionBorder,
        backgroundColor: node.color ?? (isEnd ? TOKENS.nodeFill : TOKENS.regionFill),
        strokeWidth: isEnd ? 3 : 2,
        roundness: null,
      });
      shapeByNodeId.set(node.id, shape);
      elements.push(shape);
      const est = estimateTextSize(node.label, FONT_SIZE_LABEL);
      textElements.push(
        makeText(`${shapeId}:text`, node.label, box.x + box.width / 2 - est.width / 2, box.y + box.height + 6, {
          fontSize: FONT_SIZE_LABEL,
          strokeColor: TOKENS.textPrimary,
          containerId: null,
          width: est.width,
          height: est.height,
        }),
      );
      continue;
    }

    if (isDiamondNode(node)) {
      const textId = `${shapeId}:text`;
      const shape = makeShape("diamond", shapeId, box.x, box.y, box.width, box.height, {
        strokeColor: TOKENS.vpcBorder,
        backgroundColor: node.color ?? TOKENS.vpcFill,
        strokeWidth: 1.5,
        roundness: null,
        boundElements: [{ id: textId, type: "text" }],
      });
      shapeByNodeId.set(node.id, shape);
      elements.push(shape);
      const content = elementType === "gateway" ? gatewayText(node) : node.label;
      textElements.push(
        makeText(textId, content, box.x + 8, box.y + 8, {
          fontSize: FONT_SIZE_LABEL,
          strokeColor: TOKENS.textPrimary,
          containerId: shapeId,
          width: Math.max(12, box.width - 16),
          height: Math.max(16, box.height - 16),
        }),
      );
      continue;
    }

    const textId = `${shapeId}:text`;
    if (isErd) {
      const shape = makeShape("rectangle", shapeId, box.x, box.y, box.width, box.height, {
        strokeColor: TOKENS.vpcBorder,
        backgroundColor: node.color ?? TOKENS.nodeFill,
        strokeWidth: 1.5,
        roundness: { type: 3 },
        boundElements: [{ id: textId, type: "text" }],
      });
      shapeByNodeId.set(node.id, shape);
      elements.push(shape);
      textElements.push(
        makeText(textId, formatErdText(node), box.x + 10, box.y + 8, {
          fontSize: FONT_SIZE_ERD,
          strokeColor: TOKENS.textPrimary,
          textAlign: "left",
          verticalAlign: "top",
          containerId: shapeId,
          width: Math.max(16, box.width - 20),
          height: Math.max(16, box.height - 16),
        }),
      );
      continue;
    }

    const colors = nodeCardColors(node.kind, node.color);
    if (isUseCase) {
      if (isUseCaseActor(node)) {
        const shape = makeShape("rectangle", shapeId, box.x, box.y, box.width, box.height, {
          strokeColor: TOKENS.regionBorder,
          backgroundColor: node.color ?? TOKENS.regionFill,
          strokeWidth: 1.5,
          roundness: { type: 3 },
          boundElements: [{ id: textId, type: "text" }],
        });
        shapeByNodeId.set(node.id, shape);
        elements.push(shape);
        const content = node.subtitle ? `Actor: ${node.label}\n${node.subtitle}` : `Actor: ${node.label}`;
        textElements.push(
          makeText(textId, content, box.x + 6, box.y + 8, {
            fontSize: FONT_SIZE_LABEL,
            strokeColor: TOKENS.textPrimary,
            containerId: shapeId,
            width: Math.max(16, box.width - 12),
            height: Math.max(16, box.height - 16),
          }),
        );
        continue;
      }
      const shape = makeShape("ellipse", shapeId, box.x, box.y, box.width, box.height, {
        strokeColor: TOKENS.vpcBorder,
        backgroundColor: node.color ?? TOKENS.vpcFill,
        strokeWidth: 1.5,
        roundness: null,
        boundElements: [{ id: textId, type: "text" }],
      });
      shapeByNodeId.set(node.id, shape);
      elements.push(shape);
      const content = node.subtitle ? `${node.label}\n${node.subtitle}` : node.label;
      textElements.push(
        makeText(textId, content, box.x + 12, box.y + 8, {
          fontSize: FONT_SIZE_NODE,
          strokeColor: TOKENS.textPrimary,
          containerId: shapeId,
          width: Math.max(16, box.width - 24),
          height: Math.max(16, box.height - 16),
        }),
      );
      continue;
    }

    const shape = makeShape("rectangle", shapeId, box.x, box.y, box.width, box.height, {
      strokeColor: colors.border,
      backgroundColor: colors.fill,
      strokeWidth: 1.5,
      roundness: { type: 3 },
      boundElements: [{ id: textId, type: "text" }],
    });
    shapeByNodeId.set(node.id, shape);
    elements.push(shape);
    const content = node.subtitle ? `${node.label}\n${node.subtitle}` : node.label;
    textElements.push(
      makeText(textId, content, box.x + 8, box.y + 6, {
        fontSize: FONT_SIZE_NODE,
        strokeColor: TOKENS.textPrimary,
        containerId: shapeId,
        width: Math.max(16, box.width - 16),
        height: Math.max(16, box.height - 12),
      }),
    );
  }

  elements.push(...textElements);

  // 3. Edges as bound Excalidraw arrows.
  for (const edge of edges) {
    const pos = edgeById.get(edge.id);
    const srcBox = boxById.get(edge.source);
    const tgtBox = boxById.get(edge.target);
    const points =
      pos && pos.points.length >= 2
        ? pos.points
        : srcBox && tgtBox
          ? [
              { x: srcBox.x + srcBox.width / 2, y: srcBox.y + srcBox.height / 2 },
              { x: tgtBox.x + tgtBox.width / 2, y: tgtBox.y + tgtBox.height / 2 },
            ]
          : null;
    if (!points) continue;

    const arrowId = `edge:${edge.id}`;
    const srcShape = shapeByNodeId.get(edge.source);
    const tgtShape = shapeByNodeId.get(edge.target);
    const cardinality = isErd ? readCardinality(edge.variant) : undefined;
    const ucRel = isUseCase ? readUseCaseRelation(edge.variant) : undefined;
    const defaultUcLabel = ucRel === "include" ? "«include»" : ucRel === "extend" ? "«extend»" : undefined;
    const label =
      edge.label && cardinality
        ? `${edge.label} (${cardinality})`
        : edge.label ?? cardinality ?? defaultUcLabel;
    const textId = `${arrowId}:text`;
    const isUcDashed = ucRel === "include" || ucRel === "extend";
    const isUcUndirected = ucRel === "association" || edge.directed === false;

    const arrow = makeLinear("arrow", arrowId, points, {
      strokeColor: TOKENS.connector,
      strokeWidth: 1.5,
      strokeStyle: isUcDashed ? "dashed" : edgeStrokeStyle(edge),
      startBinding: srcShape ? { elementId: srcShape.id, focus: 0, gap: 4 } : null,
      endBinding: tgtShape ? { elementId: tgtShape.id, focus: 0, gap: 4 } : null,
      startArrowhead: null,
      endArrowhead: isUcUndirected ? null : ucRel === "generalization" ? "triangle" : "arrow",
      boundElements: label ? [{ id: textId, type: "text" }] : null,
    });

    if (srcShape) appendBoundElement(srcShape, { id: arrowId, type: "arrow" });
    if (tgtShape) appendBoundElement(tgtShape, { id: arrowId, type: "arrow" });
    elements.push(arrow);

    if (label) {
      const midIdx = Math.floor(points.length / 2);
      const a = points[Math.max(0, midIdx - 1)]!;
      const b = points[midIdx]!;
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      const est = estimateTextSize(label, FONT_SIZE_LABEL);
      elements.push(
        makeText(textId, label, midX - est.width / 2, midY - est.height / 2, {
          fontSize: FONT_SIZE_LABEL,
          strokeColor: TOKENS.textPrimary,
          containerId: arrowId,
          width: est.width,
          height: est.height,
        }),
      );
    }
  }

  return elements;
}

/**
 * Convert a canonical DiagramDocument into a valid Excalidraw v2 scene.
 */
export function documentToExcalidraw(
  document: DiagramDocument,
  layout?: ExcalidrawLayoutInput,
): ExcalidrawScene {
  const elements =
    document.diagram?.type === "sequence"
      ? buildSequenceElements(document)
      : buildGeneralElements(document, layout);

  return {
    type: "excalidraw",
    version: 2,
    source: "smart-diagram",
    elements,
    appState: {
      gridSize: 20,
      viewBackgroundColor: TOKENS.canvasBg,
    },
    files: {},
  };
}
