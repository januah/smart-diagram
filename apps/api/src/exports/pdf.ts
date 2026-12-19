/**
 * Minimal dependency-free PDF writer (PRD FR-08: PDF export).
 *
 * Decodes the rasterized diagram PNG via pngjs to raw white-composited 24-bit
 * RGB pixel bytes, compresses them with zlib (/Filter /FlateDecode), and embeds
 * them as a single image XObject on one page sized to the diagram.
 *
 * Output is PDF 1.4 with an uncompressed xref table (simplest correct form).
 */

import { deflateSync } from "node:zlib";
import { PNG } from "pngjs";
import { RenderError } from "./renderSvg.js";

export interface PdfImageOptions {
  /** PNG file bytes (as produced by rasterize.svgToPng). */
  png: Buffer;
  /** Intrinsic pixel dimensions of the PNG (validated against decoded PNG). */
  width: number;
  height: number;
  /** Page size in points (1/72 inch). Defaults to fitting the image 1:1 at
   *  96 dpi (CSS pixels -> points: * 72/96). */
  pageWidthPt?: number;
  pageHeightPt?: number;
}

/**
 * Flatten decoded RGBA pixels onto a white (#FFFFFF) background and return
 * tightly packed 24-bit RGB bytes (width * height * 3).
 */
function pngToFlattenedRgb(png: Buffer): { rgb: Buffer; width: number; height: number } {
  const decoded = PNG.sync.read(png);
  const { width, height, data } = decoded;
  if (width <= 0 || height <= 0) {
    throw new RenderError(`invalid decoded PNG dimensions: ${width}x${height}`);
  }
  const rgb = Buffer.allocUnsafe(width * height * 3);
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    const a = data[i + 3]! / 255;
    rgb[j] = Math.round(data[i]! * a + 255 * (1 - a));
    rgb[j + 1] = Math.round(data[i + 1]! * a + 255 * (1 - a));
    rgb[j + 2] = Math.round(data[i + 2]! * a + 255 * (1 - a));
  }
  return { rgb, width, height };
}

/** Embed an existing PNG file as the single image of a one-page PDF.
 *
 *  Throws RenderError on invalid dimensions, corrupt PNG data, or a non-PNG buffer.
 */
export function buildImagePdf(image: PdfImageOptions): Buffer {
  const { png, width, height } = image;
  if (!Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0) {
    throw new RenderError(`invalid image dimensions: ${width}x${height}`);
  }
  // PNG signature check — catches passing a raw RGBA buffer by mistake.
  const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (png.length < 8 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new RenderError("pdf export expects PNG file bytes, got a non-PNG buffer");
  }

  let rgbData: { rgb: Buffer; width: number; height: number };
  try {
    rgbData = pngToFlattenedRgb(png);
  } catch (err) {
    if (err instanceof RenderError) throw err;
    throw new RenderError(`failed to decode PNG for PDF export: ${err instanceof Error ? err.message : String(err)}`);
  }

  // Always match /Width and /Height to the decoded pixel buffer so readers
  // never interpret mismatched dimensions as a blank or skewed image.
  const imgWidth = rgbData.width;
  const imgHeight = rgbData.height;
  const compressed = deflateSync(rgbData.rgb);

  const pageWidthPt = image.pageWidthPt ?? (imgWidth * 72) / 96;
  const pageHeightPt = image.pageHeightPt ?? (imgHeight * 72) / 96;

  const objects: Buffer[] = [];
  const offsets: number[] = [0]; // offsets[n] = byte offset of object n (1-based)
  let cursor = 0;

  const push = (chunk: string | Buffer): void => {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk, "binary") : chunk;
    objects.push(bytes);
    cursor += bytes.length;
  };

  const startObject = (n: number): void => {
    offsets[n] = cursor;
    push(`${n} 0 obj\n`);
  };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

  // Object 1: image XObject containing zlib-compressed 24-bit DeviceRGB pixels.
  startObject(1);
  push(
    `<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${compressed.length} >>\nstream\n`,
  );
  push(compressed);
  push("\nendstream\nendobj\n");

  // Object 2: page contents — draw the image full-page.
  const content = `q ${pageWidthPt.toFixed(2)} 0 0 ${pageHeightPt.toFixed(2)} 0 0 cm /Im0 Do Q`;
  const contentBytes = Buffer.from(content, "binary");
  startObject(2);
  push(`<< /Length ${contentBytes.length} >>\nstream\n`);
  push(contentBytes);
  push("\nendstream\nendobj\n");

  // Object 3: page.
  startObject(3);
  push(
    `<< /Type /Page /Parent 4 0 R /MediaBox [0 0 ${pageWidthPt.toFixed(2)} ${pageHeightPt.toFixed(2)}] ` +
      `/Resources << /XObject << /Im0 1 0 R >> >> /Contents 2 0 R >>\nendobj\n`,
  );

  // Object 4: pages tree.
  startObject(4);
  push("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  // Object 5: catalog.
  startObject(5);
  push("<< /Type /Catalog /Pages 4 0 R >>\nendobj\n");

  // xref table.
  const xrefOffset = cursor;
  let xref = "xref\n0 6\n0000000000 65535 f \n";
  for (let n = 1; n <= 5; n++) {
    xref += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  }
  push(xref);
  push(`trailer\n<< /Size 6 /Root 5 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return Buffer.concat(objects);
}
