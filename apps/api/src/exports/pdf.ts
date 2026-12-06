/**
 * Minimal dependency-free PDF writer (PRD FR-08: PDF export).
 *
 * Embeds the rasterized diagram (PNG pixels, FlateDecode) as a single image
 * XObject on one page sized to the diagram. No external PDF library, no
 * headless browser — the API stays offline-capable and dependency-light.
 *
 * Output is PDF 1.4 with an uncompressed xref table (simplest correct form).
 */

import zlib from "node:zlib";
import { RenderError } from "./renderSvg.js";

export interface PdfPageOptions {
  /** Image pixel dimensions. */
  imageWidth: number;
  imageHeight: number;
  /** Page size in points (1/72 inch). Defaults to fitting the image 1:1 at
   *  96 dpi (CSS pixels -> points: * 72/96). */
  pageWidthPt?: number;
  pageHeightPt?: number;
}

/** Convert RGBA pixel buffer to PDF-embeddable RGB (FlateDecode). */
function rgbFromRgba(rgba: Buffer, width: number, height: number): Buffer {
  const rgb = Buffer.allocUnsafe(width * height * 3);
  let src = 0;
  let dst = 0;
  for (let i = 0; i < width * height; i++) {
    rgb[dst++] = rgba[src]!;
    rgb[dst++] = rgba[src + 1]!;
    rgb[dst++] = rgba[src + 2]!;
    src += 4;
  }
  return rgb;
}

/**
 * Build a single-page PDF containing the given RGB image, scaled to fill the
 * page. Throws RenderError on invalid dimensions.
 */
export function buildImagePdf(image: Buffer, options: PdfPageOptions): Buffer {
  const { imageWidth, imageHeight } = options;
  if (!Number.isInteger(imageWidth) || imageWidth <= 0 || !Number.isInteger(imageHeight) || imageHeight <= 0) {
    throw new RenderError(`invalid image dimensions: ${imageWidth}x${imageHeight}`);
  }
  if (image.length !== imageWidth * imageHeight * 4) {
    throw new RenderError(`image buffer length ${image.length} does not match ${imageWidth}x${imageHeight} RGBA`);
  }

  // Default page: image at 96 dpi -> points.
  const pageWidthPt = options.pageWidthPt ?? (imageWidth * 72) / 96;
  const pageHeightPt = options.pageHeightPt ?? (imageHeight * 72) / 96;

  const rgb = rgbFromRgba(image, imageWidth, imageHeight);
  const compressed = zlib.deflateSync(rgb, { level: 9 });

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

  // Object 1: image XObject (RGB, FlateDecode).
  startObject(1);
  push(
    `<< /Type /XObject /Subtype /Image /Width ${imageWidth} /Height ${imageHeight} ` +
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

  return Buffer.concat(objects.map((o) => (typeof o === "string" ? Buffer.from(o, "binary") : o)));
}
