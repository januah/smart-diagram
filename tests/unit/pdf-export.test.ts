import { describe, expect, it } from "vitest";
import { inflateSync } from "node:zlib";
import { seedDocuments } from "@smart-diagram/shared";
import { renderDocumentToSvg } from "../../apps/api/src/exports/renderSvg.js";
import { svgToPng } from "../../apps/api/src/exports/rasterize.js";
import { buildImagePdf } from "../../apps/api/src/exports/pdf.js";

function extractPdfImage(pdf: Buffer): { width: number; height: number; filter: string; rgb: Buffer } {
  const headerText = pdf.toString("latin1");
  const wMatch = /\/Width (\d+)/.exec(headerText);
  const hMatch = /\/Height (\d+)/.exec(headerText);
  const fMatch = /\/Filter (\/\w+)/.exec(headerText);
  expect(wMatch).not.toBeNull();
  expect(hMatch).not.toBeNull();
  expect(fMatch).not.toBeNull();

  const streamMarker = Buffer.from("stream\n", "latin1");
  const endMarker = Buffer.from("\nendstream", "latin1");
  const start = pdf.indexOf(streamMarker) + streamMarker.length;
  const end = pdf.indexOf(endMarker, start);
  const compressed = pdf.subarray(start, end);
  const rgb = inflateSync(compressed);
  return {
    width: Number(wMatch![1]),
    height: Number(hMatch![1]),
    filter: fMatch![1]!,
    rgb,
  };
}

describe("PDF export (UX-15: decoded FlateDecode DeviceRGB stream)", () => {
  for (const id of ["d-vpc", "d-order-flow"] as const) {
    it(`produces a readable, non-blank PDF for ${id}`, async () => {
      const doc = structuredClone(seedDocuments[id]!);
      const svg = await renderDocumentToSvg(doc);
      const wMatch = /<svg[^>]*\bwidth="([\d.]+)"/.exec(svg);
      const hMatch = /<svg[^>]*\bheight="([\d.]+)"/.exec(svg);
      const width = Number.parseFloat(wMatch![1]!);
      const height = Number.parseFloat(hMatch![1]!);

      const png = svgToPng(svg, { scale: 1 });
      const pdf = buildImagePdf({ png, width: Math.round(width), height: Math.round(height) });
      const img = extractPdfImage(pdf);

      expect(img.filter).toBe("/FlateDecode");
      expect(img.width).toBeGreaterThan(50);
      expect(img.height).toBeGreaterThan(50);
      expect(img.rgb.length).toBe(img.width * img.height * 3);

      // Verify multiple non-white pixels exist in the diagram body (not blank/garbled).
      let nonWhite = 0;
      const distinct = new Set<string>();
      for (let i = 0; i < img.rgb.length; i += 3) {
        const r = img.rgb[i]!;
        const g = img.rgb[i + 1]!;
        const b = img.rgb[i + 2]!;
        if (r < 250 || g < 250 || b < 250) {
          nonWhite++;
          if (distinct.size < 20) distinct.add(`${r >> 4},${g >> 4},${b >> 4}`);
        }
      }
      expect(nonWhite).toBeGreaterThan(200);
      expect(distinct.size).toBeGreaterThanOrEqual(3);
    });
  }
});
