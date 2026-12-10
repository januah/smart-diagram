/**
 * PNG rasterizer coverage for the elements the FR-11 renderers emit:
 * <line> (sequence lifelines/messages) and <circle> (BPMN events).
 *
 * The rasterizer is a pure pixel writer; these tests assert geometry lands on
 * the buffer (non-background pixels where the primitives were drawn).
 */
import { describe, expect, it } from "vitest";
import { PNG } from "pngjs";
import { svgToPng } from "../../apps/api/src/exports/rasterize.js";

const SVG = [
  `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="60" viewBox="0 0 100 60">`,
  `<rect width="100%" height="100%" fill="#FFFFFF"/>`,
  `<line x1="10" y1="10" x2="10" y2="50" stroke="#82909C" stroke-width="1" stroke-dasharray="4 4"/>`,
  `<line x1="10" y1="30" x2="90" y2="30" stroke="#000000" stroke-width="2"/>`,
  `<circle cx="90" cy="30" r="8" fill="#F3FBFA" stroke="#54B8AD" stroke-width="2"/>`,
  `</svg>`,
].join("\n");

function pixels(png: PNG): Uint8Array {
  return png.data;
}

describe("svgToPng — line and circle support", () => {
  it("renders <line> segments", () => {
    const buf = svgToPng(SVG, { scale: 1 });
    const png = PNG.sync.read(buf);
    expect(png.width).toBe(100);
    expect(png.height).toBe(60);

    const data = pixels(png);
    const at = (x: number, y: number): [number, number, number] => {
      const idx = (y * png.width + x) * 4;
      return [data[idx]!, data[idx + 1]!, data[idx + 2]!];
    };
    // vertical lifeline at x=10 (dashed → some pixels painted, some not)
    const verticalPainted = [12, 14, 16].filter((y) => at(10, y)[0] < 200).length;
    expect(verticalPainted).toBeGreaterThan(0);
    // horizontal message line at y=30 from x=10..90
    expect(at(50, 30)[0]).toBeLessThan(100);
  });

  it("renders <circle> fill and ring", () => {
    const buf = svgToPng(SVG, { scale: 1 });
    const png = PNG.sync.read(buf);
    const data = pixels(png);
    const at = (x: number, y: number): [number, number, number] => {
      const idx = (y * png.width + x) * 4;
      return [data[idx]!, data[idx + 1]!, data[idx + 2]!];
    };
    // circle centre filled with the region fill (#F3FBFA)
    expect(at(90, 30)).toEqual([0xF3, 0xFB, 0xFA]);
    // ring pixel on the radius (right edge of the circle, x≈98)
    const ring = at(98, 30);
    expect(ring[0]).toBeLessThan(150); // teal ring, not white
  });

  it("scales coordinates by the requested scale", () => {
    const buf = svgToPng(SVG, { scale: 2 });
    const png = PNG.sync.read(buf);
    expect(png.width).toBe(200);
    expect(png.height).toBe(120);
    const idx = (30 * 2 * png.width + 50 * 2) * 4;
    expect(png.data[idx]!).toBeLessThan(100); // horizontal line at (100, 60)
  });
});