import { describe, expect, it } from "vitest";
import { computeSiblingPortOffsets, routeOrthogonalConnection } from "@smart-diagram/shared";

describe("orthogonal-router", () => {
  it("routes Right -> Left when target is to the right of source", () => {
    const pts = routeOrthogonalConnection(
      { x: 0, y: 0, width: 160, height: 60 },
      { x: 260, y: 40, width: 160, height: 60 },
    );
    expect(pts[0]!.x).toBe(160);
    expect(pts[pts.length - 1]!.x).toBe(260);
    // Every segment should be axis-aligned (orthogonal)
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      expect(a.x === b.x || a.y === b.y).toBe(true);
    }
  });

  it("flips to Left -> Right when target is dragged left of source", () => {
    const pts = routeOrthogonalConnection(
      { x: 300, y: 0, width: 160, height: 60 },
      { x: 0, y: 20, width: 160, height: 60 },
    );
    expect(pts[0]!.x).toBe(300);
    expect(pts[pts.length - 1]!.x).toBe(160);
  });

  it("routes Bottom -> Top when target is directly below source", () => {
    const pts = routeOrthogonalConnection(
      { x: 0, y: 0, width: 160, height: 60 },
      { x: 20, y: 180, width: 160, height: 60 },
    );
    expect(pts[0]!.y).toBe(60);
    expect(pts[pts.length - 1]!.y).toBe(180);
  });

  it("flips to Top -> Bottom when target is directly above source", () => {
    const pts = routeOrthogonalConnection(
      { x: 0, y: 200, width: 160, height: 60 },
      { x: 10, y: 0, width: 160, height: 60 },
    );
    expect(pts[0]!.y).toBe(200);
    expect(pts[pts.length - 1]!.y).toBe(60);
  });

  it("detours cleanly outside the right side when boxes slightly overlap vertically", () => {
    const pts = routeOrthogonalConnection(
      { x: 0, y: 0, width: 160, height: 60 },
      { x: 20, y: 50, width: 160, height: 60 },
    );
    expect(pts.length).toBeGreaterThanOrEqual(4);
    expect(Math.max(...pts.map((p) => p.x))).toBeGreaterThan(180);
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      expect(a.x === b.x || a.y === b.y).toBe(true);
    }
  });

  it("fans out parallel edges symmetrically with computeSiblingPortOffsets", () => {
    const offsets = computeSiblingPortOffsets([
      { id: "e1", source: "a", target: "b" },
      { id: "e2", source: "b", target: "a" },
      { id: "e3", source: "a", target: "c" },
    ]);
    expect(offsets.get("e1")).toBe(-6);
    expect(offsets.get("e2")).toBe(6);
    expect(offsets.get("e3")).toBe(0);
  });
});
