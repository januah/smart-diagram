/**
 * Pure dynamic orthogonal elbow router shared between the web canvas
 * (live drag/resize rerouting at 60 FPS) and server SVG/PNG/PDF exports.
 */

export interface Box2D {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point2D {
  x: number;
  y: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return hi < lo ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
}

function dedupeCollinear(pts: Point2D[]): Point2D[] {
  const out: Point2D[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.x - p.x) < 0.5 && Math.abs(prev.y - p.y) < 0.5) continue;
    out.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
  }
  const clean: Point2D[] = [];
  for (const p of out) {
    if (clean.length >= 2) {
      const a = clean[clean.length - 2]!;
      const b = clean[clean.length - 1]!;
      const sameX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - p.x) < 0.5;
      const sameY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - p.y) < 0.5;
      if (sameX || sameY) {
        clean[clean.length - 1] = p;
        continue;
      }
    }
    clean.push(p);
  }
  return clean;
}

/**
 * Route an orthogonal 90° elbow connector between two root-absolute boxes.
 * Automatically flips exit/entry sides as nodes are dragged left, right,
 * above, or below each other.
 */
export function routeOrthogonalConnection(
  src: Box2D,
  tgt: Box2D,
  portOffset = 0,
): Point2D[] {
  const scx = src.x + src.width / 2;
  const scy = src.y + src.height / 2;
  const tcx = tgt.x + tgt.width / 2;
  const tcy = tgt.y + tgt.height / 2;

  const gapXRight = tgt.x - (src.x + src.width);
  const gapXLeft = src.x - (tgt.x + tgt.width);
  const gapYDown = tgt.y - (src.y + src.height);
  const gapYUp = src.y - (tgt.y + tgt.height);

  const maxGapY = Math.max(gapYDown, gapYUp);
  const dx = Math.abs(tcx - scx);
  const dy = Math.abs(tcy - scy);
  const pad = 10;

  // 1. Target to the right of source (Right -> Left)
  if (gapXRight >= 16 && (gapXRight >= maxGapY || dx >= dy * 0.7)) {
    const sy = clamp(scy + portOffset, src.y + pad, src.y + src.height - pad);
    const ty = clamp(tcy + portOffset, tgt.y + pad, tgt.y + tgt.height - pad);
    const sx = src.x + src.width;
    const tx = tgt.x;
    const midX = (sx + tx) / 2;
    return dedupeCollinear([
      { x: sx, y: sy },
      { x: midX, y: sy },
      { x: midX, y: ty },
      { x: tx, y: ty },
    ]);
  }

  // 2. Target to the left of source (Left -> Right)
  if (gapXLeft >= 16 && (gapXLeft >= maxGapY || dx >= dy * 0.7)) {
    const sy = clamp(scy + portOffset, src.y + pad, src.y + src.height - pad);
    const ty = clamp(tcy + portOffset, tgt.y + pad, tgt.y + tgt.height - pad);
    const sx = src.x;
    const tx = tgt.x + tgt.width;
    const midX = (sx + tx) / 2;
    return dedupeCollinear([
      { x: sx, y: sy },
      { x: midX, y: sy },
      { x: midX, y: ty },
      { x: tx, y: ty },
    ]);
  }

  // 3. Target below source (Bottom -> Top)
  if (gapYDown >= 12 || (gapYUp < 12 && tcy >= scy)) {
    const sx = clamp(scx + portOffset, src.x + pad, src.x + src.width - pad);
    const tx = clamp(tcx + portOffset, tgt.x + pad, tgt.x + tgt.width - pad);
    const sy = src.y + src.height;
    const ty = tgt.y;
    if (gapYDown >= 16) {
      const midY = (sy + ty) / 2;
      return dedupeCollinear([
        { x: sx, y: sy },
        { x: sx, y: midY },
        { x: tx, y: midY },
        { x: tx, y: ty },
      ]);
    }
    // Slight overlap detour cleanly outside the right side
    const detourX = Math.max(src.x + src.width, tgt.x + tgt.width) + 28;
    const syMid = src.y + src.height + 16;
    const tyMid = tgt.y - 16;
    return dedupeCollinear([
      { x: sx, y: sy },
      { x: sx, y: syMid },
      { x: detourX, y: syMid },
      { x: detourX, y: tyMid },
      { x: tx, y: tyMid },
      { x: tx, y: ty },
    ]);
  }

  // 4. Target above source (Top -> Bottom)
  const sx = clamp(scx + portOffset, src.x + pad, src.x + src.width - pad);
  const tx = clamp(tcx + portOffset, tgt.x + pad, tgt.x + tgt.width - pad);
  const sy = src.y;
  const ty = tgt.y + tgt.height;
  if (gapYUp >= 16) {
    const midY = (sy + ty) / 2;
    return dedupeCollinear([
      { x: sx, y: sy },
      { x: sx, y: midY },
      { x: tx, y: midY },
      { x: tx, y: ty },
    ]);
  }
  const detourX = Math.max(src.x + src.width, tgt.x + tgt.width) + 28;
  const syMid = src.y - 16;
  const tyMid = tgt.y + tgt.height + 16;
  return dedupeCollinear([
    { x: sx, y: sy },
    { x: sx, y: syMid },
    { x: detourX, y: syMid },
    { x: detourX, y: tyMid },
    { x: tx, y: tyMid },
    { x: tx, y: ty },
  ]);
}

/**
 * Compute symmetric vertical/horizontal port offsets so parallel edges between
 * the same pair of nodes fan out neatly instead of stacking on top of each other.
 */
export function computeSiblingPortOffsets(
  edges: readonly { id: string; source: string; target: string }[],
  spacing = 12,
): Map<string, number> {
  const groups = new Map<string, string[]>();
  for (const e of edges) {
    const pairKey = e.source < e.target ? `${e.source}::${e.target}` : `${e.target}::${e.source}`;
    const list = groups.get(pairKey) ?? [];
    list.push(e.id);
    groups.set(pairKey, list);
  }
  const offsets = new Map<string, number>();
  for (const ids of groups.values()) {
    if (ids.length <= 1) {
      offsets.set(ids[0]!, 0);
      continue;
    }
    const center = (ids.length - 1) / 2;
    ids.forEach((id, idx) => {
      offsets.set(id, (idx - center) * spacing);
    });
  }
  return offsets;
}
