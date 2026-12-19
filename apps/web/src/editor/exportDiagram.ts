/**
 * Client-side diagram export (PRD FR-08, AC-05).
 *
 * Exports the canvas SVG as SVG, PNG (1x/2x/3x) or PDF with no external
 * dependencies: the SVG is serialized with its computed styles inlined as a
 * <style> block, then rasterized via <canvas> for PNG or embedded in a
 * minimal PDF document for print. Editor-only UI (selection handles) is
 * stripped per PRD §4.2 (selection excluded from exports).
 *
 * TODO (Phase 2): server-side export endpoint (PRD §8 POST /diagrams/:id/export)
 * will produce identical output from actual graph geometry, not the viewport.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Classes that mark editor-only chrome which must not appear in exports. */
const EDITOR_ONLY_CLASS = 'sd-node-selected';

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on next tick so the download has started.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeFilename(name: string): string {
  return name.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'diagram';
}

/**
 * Clone the on-screen SVG and inline every computed style so the serialized
 * file renders identically outside the app (fills, strokes, fonts, dashes).
 */
function serializeSvg(svg: SVGSVGElement): { markup: string; width: number; height: number } {
  const clone = svg.cloneNode(true) as SVGSVGElement;

  // Strip editor-only chrome (selection handles use .sd-node-selected on the card).
  clone.querySelectorAll(`.${EDITOR_ONLY_CLASS}`).forEach((el) => {
    // Remove sibling selection handles: they follow the card rect inside the same <g>.
    const group = el.closest('g');
    group?.querySelectorAll('rect[stroke="#2563eb"]').forEach((h) => h.remove());
    el.classList.remove(EDITOR_ONLY_CLASS);
  });

  const PROPS = [
    'fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap',
    'font-family', 'font-size', 'font-weight', 'opacity', 'fill-opacity',
  ] as const;
  const sourceEls = svg.querySelectorAll('*');
  const cloneEls = clone.querySelectorAll('*');
  sourceEls.forEach((src, i) => {
    const dst = cloneEls[i];
    if (!(dst instanceof Element)) return;
    const computed = getComputedStyle(src);
    const decls: string[] = [];
    for (const prop of PROPS) {
      const value = computed.getPropertyValue(prop);
      if (value) decls.push(`${prop}:${value}`);
    }
    if (decls.length) dst.setAttribute('style', decls.join(';'));
  });

  // Ensure an explicit size and white background for rasterization.
  const viewBox = svg.viewBox.baseVal;
  const width = viewBox && viewBox.width ? viewBox.width : svg.clientWidth || 960;
  const height = viewBox && viewBox.height ? viewBox.height : svg.clientHeight || 560;
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.setAttribute('xmlns', SVG_NS);

  const bg = document.createElementNS(SVG_NS, 'rect');
  bg.setAttribute('width', String(width));
  bg.setAttribute('height', String(height));
  bg.setAttribute('fill', '#ffffff');
  clone.insertBefore(bg, clone.firstChild);

  const markup = new XMLSerializer().serializeToString(clone);
  return { markup: `<?xml version="1.0" encoding="UTF-8"?>\n${markup}`, width, height };
}

export function exportSvg(svg: SVGSVGElement, filename: string) {
  const { markup } = serializeSvg(svg);
  download(new Blob([markup], { type: 'image/svg+xml;charset=utf-8' }), `${sanitizeFilename(filename)}.svg`);
}

function svgToCanvas(markup: string, width: number, height: number, scale: number): Promise<HTMLCanvasElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('Canvas 2D context unavailable'));
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to rasterize SVG'));
    };
    img.src = url;
  });
}

export async function exportPng(svg: SVGSVGElement, filename: string, scale = 2) {
  const { markup, width, height } = serializeSvg(svg);
  const canvas = await svgToCanvas(markup, width, height, scale);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('PNG encoding failed');
  download(blob, `${sanitizeFilename(filename)}@${scale}x.png`);
}

/**
 * Minimal PDF writer (no dependencies): embeds the rasterized diagram as a
 * DCTDecode (JPEG) XObject on a single page sized to the diagram.
 */
function buildPdf(
  jpegBytes: Uint8Array,
  imageWidthPx: number,
  imageHeightPx: number,
  pdfWidthPt: number,
  pdfHeightPt: number,
): Blob {
  // Objects: 1 Catalog, 2 Pages, 3 Page, 4 XObject image, 5 Contents stream.
  const enc = new TextEncoder();
  const parts: (string | Uint8Array)[] = [];
  const offsets: number[] = [0]; // offsets[n] = byte offset of object n+1 (1-based)
  let cursor = 0;

  const push = (chunk: string | Uint8Array) => {
    if (typeof chunk === 'string') {
      const bytes = enc.encode(chunk);
      parts.push(bytes);
      cursor += bytes.length;
    } else {
      parts.push(chunk);
      cursor += chunk.length;
    }
  };

  push('%PDF-1.4\n');

  const startObject = (n: number) => {
    offsets[n] = cursor;
    push(`${n} 0 obj\n`);
  };

  // Object 1: image XObject (JPEG DCTDecode)
  startObject(1);
  push(`<< /Type /XObject /Subtype /Image /Width ${Math.round(imageWidthPx)} /Height ${Math.round(imageHeightPx)} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`);
  push(jpegBytes);
  push('\nendstream\nendobj\n');

  // Object 2: page contents stream drawing the image full-page
  const content = `q ${pdfWidthPt.toFixed(2)} 0 0 ${pdfHeightPt.toFixed(2)} 0 0 cm /Im0 Do Q`;
  const contentBytes = enc.encode(content);
  startObject(2);
  push(`<< /Length ${contentBytes.length} >>\nstream\n`);
  push(contentBytes);
  push('\nendstream\nendobj\n');

  // Object 3: page
  startObject(3);
  push(`<< /Type /Page /Parent 4 0 R /MediaBox [0 0 ${pdfWidthPt.toFixed(2)} ${pdfHeightPt.toFixed(2)}] /Resources << /XObject << /Im0 1 0 R >> >> /Contents 2 0 R >>\nendobj\n`);

  // Object 4: pages tree
  startObject(4);
  push(`<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`);

  // Object 5: catalog
  startObject(5);
  push(`<< /Type /Catalog /Pages 4 0 R >>\nendobj\n`);

  // xref table
  const xrefOffset = cursor;
  let xref = `xref\n0 6\n0000000000 65535 f \n`;
  for (let n = 1; n <= 5; n++) {
    xref += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  }
  push(xref);
  push(`trailer\n<< /Size 6 /Root 5 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const merged = new Uint8Array(cursor);
  let pos = 0;
  for (const part of parts) {
    const bytes = typeof part === 'string' ? enc.encode(part) : part;
    merged.set(bytes, pos);
    pos += bytes.length;
  }
  return new Blob([merged], { type: 'application/pdf' });
}

export async function exportPdf(svg: SVGSVGElement, filename: string) {
  const { markup, width, height } = serializeSvg(svg);
  // Rasterize at 2x for print quality, then JPEG-encode for compact PDF embedding.
  const canvas = await svgToCanvas(markup, width, height, 2);
  const jpegDataUri = canvas.toDataURL('image/jpeg', 0.92);
  const base64 = jpegDataUri.split(',')[1];
  const binary = atob(base64);
  const jpegBytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) jpegBytes[i] = binary.charCodeAt(i);

  // PDF points: 72/inch. Fit diagram into A4 landscape with 24pt margins.
  const marginPt = 24;
  const maxW = 842 - marginPt * 2; // A4 landscape width
  const maxH = 595 - marginPt * 2;
  const ratio = Math.min(maxW / width, maxH / height);
  const pdfWidthPt = width * ratio;
  const pdfHeightPt = height * ratio;

  download(
    buildPdf(jpegBytes, canvas.width, canvas.height, pdfWidthPt, pdfHeightPt),
    `${sanitizeFilename(filename)}.pdf`,
  );
}
