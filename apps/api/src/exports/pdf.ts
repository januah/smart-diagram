/**
 * Minimal dependency-free PDF writer (PRD FR-08: PDF export).
 *
 * Embeds the rasterized diagram PNG as a single image XObject on one page
 * sized to the diagram. No external PDF library, no headless browser — the API
 * stays offline-capable and dependency-light.
 *
 * The PNG stream is embedded as-is: a PNG's IDAT chunks are already zlib
 * streams with CRC checks, so no additional PDF filter is declared and the
 * bytes are passed through untransformed.
 *
 * Output is PDF 1.4 with an uncompressed xref table (simplest correct form).
 */

import { RenderError } from "./renderSvg.js";

export interface PdfImageOptions {
  /** PNG file bytes (as produced by rasterize.svgToPng). */
  png: Buffer;
  /** Intrinsic pixel dimensions of the PNG. */
  width: number;
  height: number;
  /** Page size in points (1/72 inch). Defaults to fitting the image 1:1 at
   *  96 dpi (CSS pixels -> points: * 72/96). */
  pageWidthPt?: number;
  pageHeightPt?: number;
}

/** Embed an existing PNG file as the single image of a one-page PDF.
 *
 *  The PNG bytes are embedded whole as a raw (unfiltered) image stream — a
 *  PNG's IDAT chunks are already zlib-compressed and CRC-checked, so decoding
 *  them back to RGBA just to re-deflate would be wasted work. Throws RenderError
 *  on invalid dimensions or a non-PNG buffer.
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

  const pageWidthPt = image.pageWidthPt ?? (width * 72) / 96;
  const pageHeightPt = image.pageHeightPt ?? (height * 72) / 96;

  const objects: (string | Buffer)[] = [];
  const offsets: number[] = [0]; // offsets[n] = byte offset of object n+1
  let cursor = 0;

  const push = (chunk: string | Buffer): void => {
    if (typeof chunk === "string") {
      const bytes = Buffer.from(chunk, "binary");
      objects.push(bytes);
      cursor += bytes.length;
    } else {
      objects.push(chunk);
      cursor += chunk.length;
    }
  };

  const startObject = (n: number): void => {
    offsets[n] = cursor;
    push(`${n} 0 obj\n`);
  };

  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");

  // Object 1: image XObject wrapping the PNG bytes as a raw stream.
  startObject(1);
  push(
    `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${png.length} >>\nstream\n`,
  );
  push(png);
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

  return Buffer.concat(objects.map((o) => (typeof o === "string" ? Buffer.from(o, "binary") : o)));
}
