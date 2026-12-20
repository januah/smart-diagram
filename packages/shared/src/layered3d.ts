/**
 * Pure-math 3D isometric stacked-slab projection engine for `layered` diagrams.
 *
 * Shared between the interactive web 3D canvas (`Layered3DCanvas.tsx`) and the
 * deterministic server SVG/PNG/PDF exporter (`renderSvg.ts`). Zero DOM or
 * WebGL dependencies — crisp vector output everywhere.
 *
 * Coordinate frame (right-handed Z-up):
 *   +X = left -> right across each slab
 *   +Y = back -> front across each slab depth
 *   +Z = bottom -> top across stacked tiers (groups[0] is highest Z)
 */

import type { DiagramDocument } from "./diagram-schema.js";
import type { Point2D } from "./orthogonal-router.js";

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface ProjectedPoint extends Point2D {
  depth: number;
}

export interface Layered3DCamera {
  /** Rotation around vertical Z axis in degrees. */
  yawDeg: number;
  /** Tilt angle from top-down (0°) toward horizon (90°) in degrees. */
  pitchDeg: number;
  /** Vertical spacing between adjacent tier decks in world units. */
  layerGapZ: number;
}

export const DEFAULT_LAYERED_3D_CAMERA: Layered3DCamera = {
  yawDeg: -26,
  pitchDeg: 54,
  layerGapZ: 176,
};

export const LAYERED_3D_PRESETS = {
  isometric: { yawDeg: -26, pitchDeg: 54 },
  front: { yawDeg: 0, pitchDeg: 50 },
  side: { yawDeg: -46, pitchDeg: 58 },
} as const;

export interface Layered3DTierPalette {
  top: string;
  topEnd: string;
  front: string;
  side: string;
  border: string;
  badgeBg: string;
  badgeText: string;
}

export const LAYERED_3D_PALETTE: readonly Layered3DTierPalette[] = [
  {
    top: "#EFF6FF",
    topEnd: "#DBEAFE",
    front: "#93C5FD",
    side: "#60A5FA",
    border: "#3B82F6",
    badgeBg: "#DBEAFE",
    badgeText: "#1E40AF",
  },
  {
    top: "#F5F3FF",
    topEnd: "#EDE9FE",
    front: "#C4B5FD",
    side: "#A78BFA",
    border: "#8B5CF6",
    badgeBg: "#EDE9FE",
    badgeText: "#5B21B6",
  },
  {
    top: "#F0FDFA",
    topEnd: "#CCFBF1",
    front: "#5EEAD4",
    side: "#2DD4BF",
    border: "#14B8A6",
    badgeBg: "#CCFBF1",
    badgeText: "#115E59",
  },
  {
    top: "#FFFBEB",
    topEnd: "#FEF3C7",
    front: "#FCD34D",
    side: "#FBBF24",
    border: "#F59E0B",
    badgeBg: "#FEF3C7",
    badgeText: "#92400E",
  },
  {
    top: "#FFF1F2",
    topEnd: "#FFE4E6",
    front: "#FDA4AF",
    side: "#FB7185",
    border: "#F43F5E",
    badgeBg: "#FFE4E6",
    badgeText: "#9F1239",
  },
  {
    top: "#F8FAFC",
    topEnd: "#E2E8F0",
    front: "#CBD5E1",
    side: "#94A3B8",
    border: "#64748B",
    badgeBg: "#E2E8F0",
    badgeText: "#334155",
  },
] as const;

export const LAYERED_3D_PALETTE_DARK: readonly Layered3DTierPalette[] = [
  {
    top: "#17253B",
    topEnd: "#132033",
    front: "#1E3A5F",
    side: "#162C4A",
    border: "#60A5FA",
    badgeBg: "#1E3A5F",
    badgeText: "#BFDBFE",
  },
  {
    top: "#241B3E",
    topEnd: "#1D1533",
    front: "#362561",
    side: "#2A1C4D",
    border: "#A78BFA",
    badgeBg: "#362561",
    badgeText: "#DDD6FE",
  },
  {
    top: "#102C2E",
    topEnd: "#0D2426",
    front: "#164E52",
    side: "#103D40",
    border: "#2DD4BF",
    badgeBg: "#164E52",
    badgeText: "#99F6E4",
  },
  {
    top: "#332611",
    topEnd: "#291E0D",
    front: "#593E14",
    side: "#45300F",
    border: "#FBBF24",
    badgeBg: "#593E14",
    badgeText: "#FDE68A",
  },
  {
    top: "#381822",
    topEnd: "#2D131B",
    front: "#612136",
    side: "#4C192A",
    border: "#FB7185",
    badgeBg: "#612136",
    badgeText: "#FECDD3",
  },
  {
    top: "#1E222B",
    topEnd: "#181B22",
    front: "#2F3542",
    side: "#242934",
    border: "#94A3B8",
    badgeBg: "#2F3542",
    badgeText: "#E2E8F0",
  },
] as const;

export interface Layered3DFace {
  kind: "front" | "side";
  points: Point2D[];
  depth: number;
}

export interface Layered3DNode {
  id: string;
  label: string;
  subtitle?: string;
  kind: string;
  icon?: string;
  color?: string;
  groupId?: string;
  tierIndex: number;
  width: number;
  depthSize: number;
  height: number;
  depth: number;
  shadowPoints: Point2D[];
  walls: Layered3DFace[];
  topPoints: Point2D[];
  /** SVG 2D affine matrix `matrix(a,b,c,d,e,f)` mapping (0..width, 0..depthSize) onto the 3D top face. */
  topMatrix: [number, number, number, number, number, number];
  topFill: string;
  frontFill: string;
  sideFill: string;
  borderColor: string;
  iconBg: string;
  iconColor: string;
  dashed: boolean;
}

export interface Layered3DTier {
  id: string;
  /** True for synthetic deck holding ungrouped nodes. */
  synthetic: boolean;
  index: number;
  /** 1-based display tier number (topmost tier = 1). */
  displayNumber: number;
  label: string;
  z: number;
  thickness: number;
  shadowPoints: Point2D[];
  walls: Layered3DFace[];
  topPoints: Point2D[];
  calloutAnchor: Point2D;
  calloutEdge: Point2D;
  paletteIndex: number;
  nodes: Layered3DNode[];
}

export interface Layered3DEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  style?: "solid" | "dashed" | "dotted";
  directed: boolean;
  isCrossLayer: boolean;
  points: Point2D[];
  /** Anchor dot rendered where a cross-layer shaft pierces or leaves the slab. */
  startAnchor?: Point2D;
  endAnchor?: Point2D;
  midPoint: Point2D;
  endAngleDeg: number;
}

export interface Layered3DScene {
  camera: Layered3DCamera;
  /** Bottom-to-top painter's order tiers (index 0 = lowest tier drawn first). */
  tiers: Layered3DTier[];
  edges: Layered3DEdge[];
  bounds: {
    minX: number;
    minY: number;
    width: number;
    height: number;
  };
}

const NODE_W = 152;
const NODE_D = 76;
const NODE_H = 26;
const NODE_GAP_X = 34;
const NODE_GAP_Y = 30;
const SLAB_PAD_X = 44;
const SLAB_PAD_Y = 38;
const SLAB_THICKNESS = 14;
const MAX_PER_ROW = 4;
const MIN_BAND_W = 460;
const MIN_BAND_D = 156;

const DEG = Math.PI / 180;

/**
 * Orthographic 3D projection: rotate around Z by `yawDeg`, tilt around X by `pitchDeg`.
 * Higher `+Z` projects to smaller screen `y` (higher up on screen).
 */
export function project3D(
  p: Point3D,
  cam: Pick<Layered3DCamera, "yawDeg" | "pitchDeg">,
): ProjectedPoint {
  const yaw = cam.yawDeg * DEG;
  const pitch = cam.pitchDeg * DEG;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const rx = p.x * cosY - p.y * sinY;
  const ry = p.x * sinY + p.y * cosY;
  const rz = p.z;

  return {
    x: round2(rx),
    y: round2(ry * cosP - rz * sinP),
    depth: ry * sinP + rz * cosP,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseHexColor(hex?: string): [number, number, number] | null {
  if (!hex) return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const raw = m[1]!;
  if (raw.length === 3) {
    return [
      parseInt(raw[0]! + raw[0]!, 16),
      parseInt(raw[1]! + raw[1]!, 16),
      parseInt(raw[2]! + raw[2]!, 16),
    ];
  }
  return [
    parseInt(raw.slice(0, 2), 16),
    parseInt(raw.slice(2, 4), 16),
    parseInt(raw.slice(4, 6), 16),
  ];
}

function shadeHex(hex: string, factor: number): string {
  const rgb = parseHexColor(hex);
  if (!rgb) return hex;
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const toHex = (v: number) => clamp(v).toString(16).padStart(2, "0");
  return `#${toHex(rgb[0] * factor)}${toHex(rgb[1] * factor)}${toHex(rgb[2] * factor)}`;
}

function nodeColors(kind: string, explicitColor?: string): {
  topFill: string;
  frontFill: string;
  sideFill: string;
  borderColor: string;
  iconBg: string;
  iconColor: string;
  dashed: boolean;
} {
  if (explicitColor && parseHexColor(explicitColor)) {
    return {
      topFill: explicitColor,
      frontFill: shadeHex(explicitColor, 0.84),
      sideFill: shadeHex(explicitColor, 0.72),
      borderColor: shadeHex(explicitColor, 0.62),
      iconBg: "rgba(15, 23, 42, 0.08)",
      iconColor: "#1E293B",
      dashed: false,
    };
  }
  switch (kind) {
    case "database":
      return {
        topFill: "#FFFBEB",
        frontFill: "#FDE68A",
        sideFill: "#FCD34D",
        borderColor: "#D97706",
        iconBg: "#FEF3C7",
        iconColor: "#B45309",
        dashed: false,
      };
    case "queue":
      return {
        topFill: "#ECFDF5",
        frontFill: "#A7F3D0",
        sideFill: "#6EE7B7",
        borderColor: "#059669",
        iconBg: "#D1FAE5",
        iconColor: "#047857",
        dashed: false,
      };
    case "storage":
      return {
        topFill: "#F0FDFA",
        frontFill: "#99F6E4",
        sideFill: "#5EEAD4",
        borderColor: "#0D9488",
        iconBg: "#CCFBF1",
        iconColor: "#0F766E",
        dashed: false,
      };
    case "person":
      return {
        topFill: "#EFF6FF",
        frontFill: "#BFDBFE",
        sideFill: "#93C5FD",
        borderColor: "#2563EB",
        iconBg: "#DBEAFE",
        iconColor: "#1D4ED8",
        dashed: false,
      };
    case "external":
      return {
        topFill: "#F8FAFC",
        frontFill: "#E2E8F0",
        sideFill: "#CBD5E1",
        borderColor: "#64748B",
        iconBg: "#E2E8F0",
        iconColor: "#475569",
        dashed: true,
      };
    default:
      return {
        topFill: "#FFFFFF",
        frontFill: "#E2E8F0",
        sideFill: "#CBD5E1",
        borderColor: "#475569",
        iconBg: "#EFF6FF",
        iconColor: "#2563EB",
        dashed: false,
      };
  }
}

function visibleBoxWalls(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  zBottom: number,
  zTop: number,
  cam: Layered3DCamera,
): Layered3DFace[] {
  const yaw = cam.yawDeg * DEG;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);

  const defs: {
    normal: [number, number];
    kind: "front" | "side";
    corners: Point3D[];
  }[] = [
    {
      // +Y face
      normal: [0, 1],
      kind: "front",
      corners: [
        { x: x0, y: y1, z: zTop },
        { x: x1, y: y1, z: zTop },
        { x: x1, y: y1, z: zBottom },
        { x: x0, y: y1, z: zBottom },
      ],
    },
    {
      // -Y face
      normal: [0, -1],
      kind: "front",
      corners: [
        { x: x1, y: y0, z: zTop },
        { x: x0, y: y0, z: zTop },
        { x: x0, y: y0, z: zBottom },
        { x: x1, y: y0, z: zBottom },
      ],
    },
    {
      // +X face
      normal: [1, 0],
      kind: "side",
      corners: [
        { x: x1, y: y1, z: zTop },
        { x: x1, y: y0, z: zTop },
        { x: x1, y: y0, z: zBottom },
        { x: x1, y: y1, z: zBottom },
      ],
    },
    {
      // -X face
      normal: [-1, 0],
      kind: "side",
      corners: [
        { x: x0, y: y0, z: zTop },
        { x: x0, y: y1, z: zTop },
        { x: x0, y: y1, z: zBottom },
        { x: x0, y: y0, z: zBottom },
      ],
    },
  ];

  const faces: Layered3DFace[] = [];
  for (const def of defs) {
    // Rotate normal by yaw; viewer looks from +ry toward -ry.
    const normalRy = def.normal[0] * sinY + def.normal[1] * cosY;
    if (normalRy <= 1e-4) continue;
    const projected = def.corners.map((c) => project3D(c, cam));
    const avgDepth = projected.reduce((acc, p) => acc + p.depth, 0) / projected.length;
    faces.push({
      kind: def.kind,
      points: projected.map((p) => ({ x: p.x, y: p.y })),
      depth: avgDepth,
    });
  }
  // Draw farther faces first.
  return faces.sort((a, b) => a.depth - b.depth);
}

/**
 * Compute the 2D SVG affine matrix mapping local card `(0..w, 0..d)` onto a
 * horizontal 3D plane at `z = topZ`, flipping 180° when orbiting behind so text
 * never mirrors or renders upside-down.
 */
function computeTopFaceMatrix(
  x0: number,
  y0: number,
  w: number,
  d: number,
  topZ: number,
  cam: Layered3DCamera,
): [number, number, number, number, number, number] {
  const s0 = project3D({ x: x0, y: y0, z: topZ }, cam);
  const s1 = project3D({ x: x0 + w, y: y0, z: topZ }, cam);
  const s2 = project3D({ x: x0, y: y0 + d, z: topZ }, cam);

  let ux = (s1.x - s0.x) / w;
  let uy = (s1.y - s0.y) / w;
  let vx = (s2.x - s0.x) / d;
  let vy = (s2.y - s0.y) / d;
  let ox = s0.x;
  let oy = s0.y;

  // Flip 180° on back-side orbit so labels remain left-to-right and upright.
  if (ux < 0 || (Math.abs(ux) < 1e-4 && uy < 0)) {
    const f0 = project3D({ x: x0 + w, y: y0 + d, z: topZ }, cam);
    const f1 = project3D({ x: x0, y: y0 + d, z: topZ }, cam);
    const f2 = project3D({ x: x0 + w, y: y0, z: topZ }, cam);
    ux = (f1.x - f0.x) / w;
    uy = (f1.y - f0.y) / w;
    vx = (f2.x - f0.x) / d;
    vy = (f2.y - f0.y) / d;
    ox = f0.x;
    oy = f0.y;
  }

  return [
    round4(ux),
    round4(uy),
    round4(vx),
    round4(vy),
    round2(ox),
    round2(oy),
  ];
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function splitRows<T>(items: T[], maxPerRow: number): T[][] {
  if (items.length === 0) return [];
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += maxPerRow) {
    rows.push(items.slice(i, i + maxPerRow));
  }
  return rows;
}

function polylineMidpoint(points: Point2D[]): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1) return points[0]!;
  let total = 0;
  const segLens: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    segLens.push(len);
    total += len;
  }
  if (total <= 1e-4) return points[0]!;
  let remain = total / 2;
  for (let i = 0; i < segLens.length; i++) {
    const seg = segLens[i]!;
    if (remain <= seg || i === segLens.length - 1) {
      const t = seg > 1e-4 ? remain / seg : 0;
      const a = points[i]!;
      const b = points[i + 1]!;
      return { x: round2(a.x + (b.x - a.x) * t), y: round2(a.y + (b.y - a.y) * t) };
    }
    remain -= seg;
  }
  return points[points.length - 1]!;
}

/**
 * Build a complete 3D isometric stacked-slab scene from a canonical `layered` document.
 */
export function buildLayered3DScene(
  document: DiagramDocument,
  cameraOverrides?: Partial<Layered3DCamera>,
): Layered3DScene {
  const camera: Layered3DCamera = {
    yawDeg: cameraOverrides?.yawDeg ?? DEFAULT_LAYERED_3D_CAMERA.yawDeg,
    pitchDeg: cameraOverrides?.pitchDeg ?? DEFAULT_LAYERED_3D_CAMERA.pitchDeg,
    layerGapZ: Math.max(70, Math.min(260, cameraOverrides?.layerGapZ ?? DEFAULT_LAYERED_3D_CAMERA.layerGapZ)),
  };

  const groups = document.groups ?? [];
  const docNodes = document.nodes ?? [];
  const docEdges = document.edges ?? [];
  const validGroupIds = new Set(groups.map((g) => g.id));

  const nodesByGroup = new Map<string, DiagramDocument["nodes"]>();
  const ungrouped: DiagramDocument["nodes"] = [];
  for (const n of docNodes) {
    if (n.groupId && validGroupIds.has(n.groupId)) {
      const list = nodesByGroup.get(n.groupId) ?? [];
      list.push(n);
      nodesByGroup.set(n.groupId, list);
    } else {
      ungrouped.push(n);
    }
  }

  interface TierSpec {
    id: string;
    label: string;
    synthetic: boolean;
    paletteIndex: number;
    displayNumber: number;
    z: number;
    nodes: DiagramDocument["nodes"];
    rows: DiagramDocument["nodes"][];
  }

  const tierSpecs: TierSpec[] = groups.map((g, idx) => {
    const members = nodesByGroup.get(g.id) ?? [];
    return {
      id: g.id,
      label: g.label,
      synthetic: false,
      paletteIndex: idx,
      displayNumber: idx + 1,
      // Group 0 sits at highest Z; last group sits at Z = 0.
      z: (groups.length - 1 - idx) * camera.layerGapZ,
      nodes: members,
      rows: splitRows(members, MAX_PER_ROW),
    };
  });

  if (ungrouped.length > 0) {
    tierSpecs.push({
      id: "__ungrouped__",
      label: groups.length > 0 ? "Additional" : "Components",
      synthetic: true,
      paletteIndex: groups.length,
      displayNumber: groups.length + 1,
      z: groups.length > 0 ? -camera.layerGapZ : 0,
      nodes: ungrouped,
      rows: splitRows(ungrouped, MAX_PER_ROW),
    });
  }

  // Uniform slab footprint centered around (0, 0).
  let maxCols = 1;
  let maxRows = 1;
  for (const spec of tierSpecs) {
    maxRows = Math.max(maxRows, spec.rows.length);
    for (const row of spec.rows) {
      maxCols = Math.max(maxCols, row.length);
    }
  }

  const bandW = Math.max(MIN_BAND_W, maxCols * NODE_W + (maxCols - 1) * NODE_GAP_X + SLAB_PAD_X * 2);
  const bandD = Math.max(MIN_BAND_D, maxRows * NODE_D + (maxRows - 1) * NODE_GAP_Y + SLAB_PAD_Y * 2);
  const xMin = -bandW / 2;
  const xMax = bandW / 2;
  const yMin = -bandD / 2;
  const yMax = bandD / 2;

  // Store 3D node geometry for edge routing.
  interface Node3DGeo {
    x0: number;
    y0: number;
    cx: number;
    cy: number;
    z: number;
    tierIndex: number;
  }
  const nodeGeoById = new Map<string, Node3DGeo>();

  // Build tiers in bottom-to-top painter's order (lowest Z drawn first).
  const orderedSpecs = [...tierSpecs].sort((a, b) => a.z - b.z);
  const tiers: Layered3DTier[] = orderedSpecs.map((spec) => {
    const slabBottom = spec.z - SLAB_THICKNESS;
    const shadowZ = slabBottom - 16;
    const shadowOffset = { x: 10, y: 14 };

    const shadowPoints = [
      { x: xMin + shadowOffset.x, y: yMin + shadowOffset.y, z: shadowZ },
      { x: xMax + shadowOffset.x, y: yMin + shadowOffset.y, z: shadowZ },
      { x: xMax + shadowOffset.x, y: yMax + shadowOffset.y, z: shadowZ },
      { x: xMin + shadowOffset.x, y: yMax + shadowOffset.y, z: shadowZ },
    ].map((c) => {
      const p = project3D(c, camera);
      return { x: p.x, y: p.y };
    });

    const topPoints = [
      { x: xMin, y: yMin, z: spec.z },
      { x: xMax, y: yMin, z: spec.z },
      { x: xMax, y: yMax, z: spec.z },
      { x: xMin, y: yMax, z: spec.z },
    ].map((c) => {
      const p = project3D(c, camera);
      return { x: p.x, y: p.y };
    });

    const walls = visibleBoxWalls(xMin, yMin, xMax, yMax, slabBottom, spec.z, camera);

    // Anchor upright callout cleanly to the leftmost projected edge corner.
    let leftCorner = topPoints[0]!;
    for (const pt of topPoints) {
      if (pt.x < leftCorner.x) leftCorner = pt;
    }
    const calloutEdge = { x: round2(leftCorner.x), y: round2(leftCorner.y) };
    const calloutAnchor = { x: round2(leftCorner.x - 28), y: round2(leftCorner.y) };

    // Lay out nodes centered on the slab deck.
    const rowCount = Math.max(spec.rows.length, 1);
    const totalRowsD = rowCount * NODE_D + (rowCount - 1) * NODE_GAP_Y;
    let rowY = -totalRowsD / 2;
    const nodes: Layered3DNode[] = [];

    for (const row of spec.rows) {
      const rw = row.length * NODE_W + (row.length - 1) * NODE_GAP_X;
      let colX = -rw / 2;
      for (const n of row) {
        const cx = colX + NODE_W / 2;
        const cy = rowY + NODE_D / 2;
        nodeGeoById.set(n.id, {
          x0: colX,
          y0: rowY,
          cx,
          cy,
          z: spec.z,
          tierIndex: spec.displayNumber - 1,
        });

        const nShadow = [
          { x: colX + 5, y: rowY + 6, z: spec.z + 0.4 },
          { x: colX + NODE_W + 5, y: rowY + 6, z: spec.z + 0.4 },
          { x: colX + NODE_W + 5, y: rowY + NODE_D + 6, z: spec.z + 0.4 },
          { x: colX + 5, y: rowY + NODE_D + 6, z: spec.z + 0.4 },
        ].map((c) => {
          const p = project3D(c, camera);
          return { x: p.x, y: p.y };
        });

        const nTop = [
          { x: colX, y: rowY, z: spec.z + NODE_H },
          { x: colX + NODE_W, y: rowY, z: spec.z + NODE_H },
          { x: colX + NODE_W, y: rowY + NODE_D, z: spec.z + NODE_H },
          { x: colX, y: rowY + NODE_D, z: spec.z + NODE_H },
        ].map((c) => {
          const p = project3D(c, camera);
          return { x: p.x, y: p.y };
        });

        const nWalls = visibleBoxWalls(
          colX,
          rowY,
          colX + NODE_W,
          rowY + NODE_D,
          spec.z,
          spec.z + NODE_H,
          camera,
        );
        const centerProj = project3D({ x: cx, y: cy, z: spec.z + NODE_H / 2 }, camera);
        const colors = nodeColors(n.kind, n.color);

        nodes.push({
          id: n.id,
          label: n.label,
          ...(n.subtitle ? { subtitle: n.subtitle } : {}),
          kind: n.kind,
          ...(n.icon ? { icon: n.icon } : {}),
          ...(n.color ? { color: n.color } : {}),
          ...(n.groupId ? { groupId: n.groupId } : {}),
          tierIndex: spec.displayNumber - 1,
          width: NODE_W,
          depthSize: NODE_D,
          height: NODE_H,
          depth: centerProj.depth,
          shadowPoints: nShadow,
          walls: nWalls,
          topPoints: nTop,
          topMatrix: computeTopFaceMatrix(colX, rowY, NODE_W, NODE_D, spec.z + NODE_H, camera),
          ...colors,
        });

        colX += NODE_W + NODE_GAP_X;
      }
      rowY += NODE_D + NODE_GAP_Y;
    }

    // Painter's order within the tier: farther blocks first.
    nodes.sort((a, b) => a.depth - b.depth);

    return {
      id: spec.id,
      synthetic: spec.synthetic,
      index: spec.displayNumber - 1,
      displayNumber: spec.displayNumber,
      label: spec.label,
      z: spec.z,
      thickness: SLAB_THICKNESS,
      shadowPoints,
      walls,
      topPoints,
      calloutAnchor,
      calloutEdge,
      paletteIndex: spec.paletteIndex,
      nodes,
    };
  });

  // Project edges in 3D.
  const edges: Layered3DEdge[] = [];
  for (const edge of docEdges) {
    const src = nodeGeoById.get(edge.source);
    const tgt = nodeGeoById.get(edge.target);
    if (!src || !tgt) continue;

    let worldPts: Point3D[];
    let isCrossLayer = false;
    let startWorld: Point3D | undefined;
    let endWorld: Point3D | undefined;

    if (Math.abs(src.z - tgt.z) < 1e-2) {
      // Same-layer flow across the slab deck; arc behind row if another node sits between endpoints.
      const ez = src.z + NODE_H * 0.55;
      const dx = tgt.cx - src.cx;
      const dy = tgt.cy - src.cy;
      const minX = Math.min(src.cx, tgt.cx);
      const maxX = Math.max(src.cx, tgt.cx);
      const blockedOnRow =
        Math.abs(dy) < 1 &&
        [...nodeGeoById.values()].some(
          (other) =>
            Math.abs(other.z - src.z) < 1e-2 &&
            Math.abs(other.cy - src.cy) < 1 &&
            other.cx > minX + 1 &&
            other.cx < maxX - 1,
        );
      if (blockedOnRow) {
        const bypassY = src.y0 - 20;
        worldPts = [
          { x: src.cx, y: src.y0, z: ez },
          { x: src.cx, y: bypassY, z: ez },
          { x: tgt.cx, y: bypassY, z: ez },
          { x: tgt.cx, y: tgt.y0, z: ez },
        ];
      } else if (Math.abs(dx) >= Math.abs(dy)) {
        const sign = dx >= 0 ? 1 : -1;
        const sx = src.cx + sign * (NODE_W / 2);
        const tx = tgt.cx - sign * (NODE_W / 2);
        if (Math.abs(dy) < 1) {
          worldPts = [
            { x: sx, y: src.cy, z: ez },
            { x: tx, y: tgt.cy, z: ez },
          ];
        } else {
          const midX = (sx + tx) / 2;
          worldPts = [
            { x: sx, y: src.cy, z: ez },
            { x: midX, y: src.cy, z: ez },
            { x: midX, y: tgt.cy, z: ez },
            { x: tx, y: tgt.cy, z: ez },
          ];
        }
      } else {
        const sign = dy >= 0 ? 1 : -1;
        const sy = src.cy + sign * (NODE_D / 2);
        const ty = tgt.cy - sign * (NODE_D / 2);
        const midY = (sy + ty) / 2;
        worldPts = [
          { x: src.cx, y: sy, z: ez },
          { x: src.cx, y: midY, z: ez },
          { x: tgt.cx, y: midY, z: ez },
          { x: tgt.cx, y: ty, z: ez },
        ];
      }
    } else {
      // True 3D cross-layer vertical shaft connecting adjacent/distant slabs.
      isCrossLayer = true;
      const goingDown = src.z > tgt.z;
      startWorld = goingDown
        ? { x: src.cx, y: src.cy, z: src.z - SLAB_THICKNESS }
        : { x: src.cx, y: src.cy, z: src.z + NODE_H };
      endWorld = goingDown
        ? { x: tgt.cx, y: tgt.cy, z: tgt.z + NODE_H }
        : { x: tgt.cx, y: tgt.cy, z: tgt.z - SLAB_THICKNESS };
      const zMid = (startWorld.z + endWorld.z) / 2;
      if (Math.hypot(tgt.cx - src.cx, tgt.cy - src.cy) < 1) {
        worldPts = [startWorld, endWorld];
      } else {
        worldPts = [
          startWorld,
          { x: startWorld.x, y: startWorld.y, z: zMid },
          { x: endWorld.x, y: endWorld.y, z: zMid },
          endWorld,
        ];
      }
    }

    const projectedPts = worldPts.map((wp) => {
      const p = project3D(wp, camera);
      return { x: p.x, y: p.y };
    });
    const last = projectedPts[projectedPts.length - 1]!;
    const prev = projectedPts[Math.max(0, projectedPts.length - 2)]!;
    const endAngleDeg = round2((Math.atan2(last.y - prev.y, last.x - prev.x) * 180) / Math.PI);
    // For cross-layer paths, anchor the label near the upper-middle of the open gap between slabs.
    const labelPt =
      isCrossLayer && projectedPts.length === 2
        ? {
            x: round2((projectedPts[0]!.x + projectedPts[1]!.x) / 2),
            y: round2(projectedPts[0]!.y + (projectedPts[1]!.y - projectedPts[0]!.y) * 0.44),
          }
        : isCrossLayer && projectedPts.length === 4
          ? {
              x: round2((projectedPts[1]!.x + projectedPts[2]!.x) / 2),
              y: round2((projectedPts[1]!.y + projectedPts[2]!.y) / 2),
            }
          : polylineMidpoint(projectedPts);

    edges.push({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      ...(edge.label ? { label: edge.label } : {}),
      ...(edge.style ? { style: edge.style } : {}),
      directed: edge.directed !== false,
      isCrossLayer,
      points: projectedPts,
      ...(startWorld
        ? {
            startAnchor: (() => {
              const p = project3D(startWorld, camera);
              return { x: p.x, y: p.y };
            })(),
          }
        : {}),
      ...(endWorld
        ? {
            endAnchor: (() => {
              const p = project3D(endWorld, camera);
              return { x: p.x, y: p.y };
            })(),
          }
        : {}),
      midPoint: labelPt,
      endAngleDeg,
    });
  }

  // Tight bounding box with room for left-hand tier callouts & top/bottom shadows.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const expand = (pt: Point2D, padLeft = 0, padRight = 0, padTop = 0, padBottom = 0) => {
    if (pt.x - padLeft < minX) minX = pt.x - padLeft;
    if (pt.x + padRight > maxX) maxX = pt.x + padRight;
    if (pt.y - padTop < minY) minY = pt.y - padTop;
    if (pt.y + padBottom > maxY) maxY = pt.y + padBottom;
  };

  for (const tier of tiers) {
    for (const pt of [...tier.shadowPoints, ...tier.topPoints, ...tier.walls.flatMap((w) => w.points)]) {
      expand(pt, 24, 24, 24, 24);
    }
    const calloutW = Math.max(96, tier.label.length * 7.2 + 54);
    expand(tier.calloutAnchor, calloutW, 12, 22, 22);
    for (const n of tier.nodes) {
      for (const pt of n.topPoints) {
        expand(pt, 16, 16, 18, 18);
      }
    }
  }
  for (const e of edges) {
    for (const pt of e.points) {
      expand(pt, 24, 24, 16, 16);
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -200;
    minY = -120;
    maxX = 200;
    maxY = 120;
  }

  const pad = 28;
  return {
    camera,
    tiers,
    edges,
    bounds: {
      minX: round2(minX - pad),
      minY: round2(minY - pad),
      width: round2(maxX - minX + pad * 2),
      height: round2(maxY - minY + pad * 2),
    },
  };
}
