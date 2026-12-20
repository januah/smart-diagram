/**
 * Pure-JS rasterization of the deterministic SVG export (PRD FR-08: PNG
 * 1x/2x/3x). No headless browser, no native dependencies, no network access —
 * the SVG is parsed and drawn with 2d primitives into an RGBA buffer encoded by
 * pngjs. This keeps the API offline-capable (PRD AC-09) and dependency-light.
 *
 * Supported SVG subset (exactly what renderSvg.ts emits): <rect> (filled,
 * stroked, optional dash), <path> (M/L strokes, optional arrow marker),
 * <line> (straight stroked segments, optional dash), <circle> (filled/stroked
 * circles), <text> (anchor start/middle, font-size, weight, fill). Text is
 * drawn with a built-in 5x7 pixel font scaled to the requested font-size.
 */

import { PNG } from "pngjs";
import { Resvg } from "@resvg/resvg-js";
import { RenderError } from "./renderSvg.js";

export interface RasterOptions {
  scale: number; // 1, 2, 3
  background?: string;
}

interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(input: string | undefined): Color {
  if (!input || input === "none" || input === "transparent") return { r: 0, g: 0, b: 0, a: 0 };
  const hex = input.trim();
  if (hex.startsWith("#")) {
    const h = hex.slice(1);
    const expand = (s: string | undefined) => (s && s.length === 1 ? s + s : (s ?? ""));
    if (h.length === 3) {
      return {
        r: parseInt(expand(h[0]) + expand(h[0]), 16),
        g: parseInt(expand(h[1]) + expand(h[1]), 16),
        b: parseInt(expand(h[2]) + expand(h[2]), 16),
        a: 255,
      };
    }
    if (h.length === 6) {
      return {
        r: parseInt(h.slice(0, 2), 16),
        g: parseInt(h.slice(2, 4), 16),
        b: parseInt(h.slice(4, 6), 16),
        a: 255,
      };
    }
  }
  return { r: 0, g: 0, b: 0, a: 255 };
}

interface Tag {
  name: string;
  attrs: Record<string, string>;
  text: string;
}

/** Minimal XML tokenizer for the subset renderSvg.ts emits. Captures element
 *  text content for <text> elements. */
function parseTags(svg: string): Tag[] {
  const tags: Tag[] = [];
  const tagRe = /<([a-zA-Z][\w:-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>|<\/([a-zA-Z][\w:-]+)\s*>/g;
  const openStack: Tag[] = [];
  let match: RegExpExecArray | null;
  while ((match = tagRe.exec(svg)) !== null) {
    if (match[4] !== undefined) {
      const name = match[4];
      const idx = openStack.map((t) => t.name).lastIndexOf(name);
      if (idx >= 0) {
        // Closing tag: attach accumulated text to the matching open tag.
        const opened = openStack[idx]!;
        const textStart = tagRe.lastIndex;
        openStack.length = idx;
        void textStart;
        // Text content is captured separately below via textRe; here we just
        // close the element.
        opened.text = "";
      }
      continue;
    }
    const name = match[1]!;
    const attrString = match[2] ?? "";
    const selfClosing = match[3] === "/";
    const attrs: Record<string, string> = {};
    const attrRe = /([\w:-]+)="([^"]*)"/g;
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(attrString)) !== null) {
      attrs[am[1]!] = am[2]!;
    }
    const tag: Tag = { name, attrs, text: "" };
    tags.push(tag);
    if (!selfClosing) openStack.push(tag);
  }

  // Capture text content for <text> elements.
  const textRe = /<text[^>]*>([\s\S]*?)<\/text>/g;
  let tm: RegExpExecArray | null;
  const textTags = tags.filter((t) => t.name === "text");
  let i = 0;
  while ((tm = textRe.exec(svg)) !== null && i < textTags.length) {
    textTags[i]!.text = decodeXml(tm[1] ?? "");
    i++;
  }
  return tags;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function attr(tag: Tag, name: string): string | undefined {
  return tag.attrs[name];
}

function num(tag: Tag, name: string, fallback = 0): number {
  const v = attr(tag, name);
  if (v === undefined) return fallback;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

function dashed(tag: Tag): boolean {
  return attr(tag, "stroke-dasharray") !== undefined;
}

/** Rasterize the SVG string to a crisp PNG buffer via resvg (supports full
 *  multi-color brand SVGs, gradients, fonts, and 3D polygons), falling back
 *  to the pure-JS rasterizer only if resvg fails. */
export function svgToPng(svg: string, options: RasterOptions): Buffer {
  const scale = options.scale;
  if (!Number.isInteger(scale) || scale < 1 || scale > 3) {
    throw new RenderError(`PNG scale must be an integer 1-3, got ${scale}`);
  }

  try {
    const resvg = new Resvg(svg, {
      background: options.background ?? "#FFFFFF",
      fitTo: { mode: "zoom", value: scale },
      font: {
        loadSystemFonts: true,
        defaultFontFamily: "Segoe UI",
      },
    });
    return Buffer.from(resvg.render().asPng());
  } catch {
    return svgToPngFallback(svg, { ...options, scale });
  }
}

function svgToPngFallback(svg: string, options: RasterOptions): Buffer {
  const scale = options.scale;

  const svgMatch = /<svg[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"/.exec(svg);
  const baseW = svgMatch ? Number.parseFloat(svgMatch[1]!) : 960;
  const baseH = svgMatch ? Number.parseFloat(svgMatch[2]!) : 560;
  const width = Math.max(1, Math.round(baseW * scale));
  const height = Math.max(1, Math.round(baseH * scale));

  const png = new PNG({ width, height });
  const bg = parseColor(options.background ?? "#FFFFFF");
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = bg.r;
    png.data[i + 1] = bg.g;
    png.data[i + 2] = bg.b;
    png.data[i + 3] = 255;
  }

  const tags = parseTags(svg);
  for (const tag of tags) {
    switch (tag.name) {
      case "rect":
        drawRect(png, tag, scale);
        break;
      case "path":
        drawPath(png, tag, scale);
        break;
      case "line":
        drawLine(png, tag, scale);
        break;
      case "circle":
        drawCircle(png, tag, scale);
        break;
      case "text":
        drawText(png, tag, scale);
        break;
      default:
        break;
    }
  }

  return PNG.sync.write(png);
}

function setPixel(png: PNG, x: number, y: number, color: Color): void {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= png.width || yi >= png.height) return;
  const idx = (yi * png.width + xi) * 4;
  if (color.a >= 255) {
    png.data[idx] = color.r;
    png.data[idx + 1] = color.g;
    png.data[idx + 2] = color.b;
    png.data[idx + 3] = 255;
    return;
  }
  const a = color.a / 255;
  png.data[idx] = Math.round(png.data[idx]! * (1 - a) + color.r * a);
  png.data[idx + 1] = Math.round(png.data[idx + 1]! * (1 - a) + color.g * a);
  png.data[idx + 2] = Math.round(png.data[idx + 2]! * (1 - a) + color.b * a);
  png.data[idx + 3] = 255;
}

function drawRect(png: PNG, tag: Tag, scale: number): void {
  const x = num(tag, "x") * scale;
  const y = num(tag, "y") * scale;
  const w = num(tag, "width") * scale;
  const h = num(tag, "height") * scale;
  const fill = parseColor(attr(tag, "fill"));
  const stroke = parseColor(attr(tag, "stroke"));
  const strokeWidth = num(tag, "stroke-width", 1) * scale;

  if (fill.a > 0) {
    for (let py = Math.floor(y); py < Math.ceil(y + h); py++) {
      for (let px = Math.floor(x); px < Math.ceil(x + w); px++) {
        setPixel(png, px, py, fill);
      }
    }
  }
  if (stroke.a > 0 && strokeWidth > 0) {
    strokeRectOutline(png, x, y, x + w, y + h, stroke, strokeWidth, dashed(tag));
  }
}

function strokeRectOutline(
  png: PNG,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Color,
  width: number,
  isDashed: boolean,
): void {
  thickLine(png, x0, y0, x1, y0, color, width, isDashed);
  thickLine(png, x1, y0, x1, y1, color, width, isDashed);
  thickLine(png, x1, y1, x0, y1, color, width, isDashed);
  thickLine(png, x0, y1, x0, y0, color, width, isDashed);
}

function thickLine(
  png: PNG,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: Color,
  width: number,
  isDashed: boolean,
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len === 0) return;
  const steps = Math.max(1, Math.ceil(len * 2));
  const r = Math.max(0.5, width / 2);
  const r2 = r * r;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (isDashed) {
      const period = 10;
      const pos = (t * len) % period;
      if (pos > 6) continue;
    }
    const cx = x0 + dx * t;
    const cy = y0 + dy * t;
    const px0 = Math.floor(cx - r);
    const px1 = Math.ceil(cx + r);
    const py0 = Math.floor(cy - r);
    const py1 = Math.ceil(cy + r);
    for (let py = py0; py <= py1; py++) {
      for (let px = px0; px <= px1; px++) {
        const ddx = px - cx;
        const ddy = py - cy;
        if (ddx * ddx + ddy * ddy <= r2) setPixel(png, px, py, color);
      }
    }
  }
}

function drawLine(png: PNG, tag: Tag, scale: number): void {
  const stroke = parseColor(attr(tag, "stroke"));
  if (stroke.a === 0) return;
  const strokeWidth = num(tag, "stroke-width", 1) * scale;
  thickLine(
    png,
    num(tag, "x1") * scale,
    num(tag, "y1") * scale,
    num(tag, "x2") * scale,
    num(tag, "y2") * scale,
    stroke,
    strokeWidth,
    dashed(tag),
  );
}

function drawCircle(png: PNG, tag: Tag, scale: number): void {
  const cx = num(tag, "cx") * scale;
  const cy = num(tag, "cy") * scale;
  const r = num(tag, "r") * scale;
  if (r <= 0) return;
  const fill = parseColor(attr(tag, "fill"));
  const stroke = parseColor(attr(tag, "stroke"));
  const strokeWidth = num(tag, "stroke-width", 1) * scale;

  if (fill.a > 0) {
    const r2 = r * r;
    const py0 = Math.floor(cy - r);
    const py1 = Math.ceil(cy + r);
    const px0 = Math.floor(cx - r);
    const px1 = Math.ceil(cx + r);
    for (let py = py0; py <= py1; py++) {
      for (let px = px0; px <= px1; px++) {
        const ddx = px - cx;
        const ddy = py - cy;
        if (ddx * ddx + ddy * ddy <= r2) setPixel(png, px, py, fill);
      }
    }
  }
  if (stroke.a > 0 && strokeWidth > 0) {
    // Draw the ring by testing every pixel whose distance is within half a
    // stroke width of the radius.
    const half = strokeWidth / 2;
    const outer = r + half;
    const inner = Math.max(0, r - half);
    const outer2 = outer * outer;
    const inner2 = inner * inner;
    const py0 = Math.floor(cy - outer);
    const py1 = Math.ceil(cy + outer);
    const px0 = Math.floor(cx - outer);
    const px1 = Math.ceil(cx + outer);
    for (let py = py0; py <= py1; py++) {
      for (let px = px0; px <= px1; px++) {
        const ddx = px - cx;
        const ddy = py - cy;
        const d2 = ddx * ddx + ddy * ddy;
        if (d2 <= outer2 && d2 >= inner2) setPixel(png, px, py, stroke);
      }
    }
  }
}

function drawPath(png: PNG, tag: Tag, scale: number): void {
  const d = attr(tag, "d");
  if (!d) return;
  const stroke = parseColor(attr(tag, "stroke"));
  if (stroke.a === 0) return;
  const strokeWidth = num(tag, "stroke-width", 1) * scale;
  const isDashed = dashed(tag);

  const cmds = d.match(/[ML]\s*[-\d.]+[,\s][-\d.]+/gi) ?? [];
  const points: { x: number; y: number }[] = [];
  for (const cmd of cmds) {
    const nums = cmd.match(/[-\d.]+/g) ?? [];
    if (nums.length >= 2) {
      points.push({ x: Number.parseFloat(nums[0]!) * scale, y: Number.parseFloat(nums[1]!) * scale });
    }
  }
  if (points.length === 0) return;

  for (let i = 0; i < points.length - 1; i++) {
    thickLine(png, points[i]!.x, points[i]!.y, points[i + 1]!.x, points[i + 1]!.y, stroke, strokeWidth, isDashed);
  }

  if (attr(tag, "marker-end")) {
    const last = points[points.length - 1]!;
    const prev = points.length > 1 ? points[points.length - 2]! : { x: last.x - 1, y: last.y };
    const angle = Math.atan2(last.y - prev.y, last.x - prev.x);
    drawArrowHead(png, last.x, last.y, angle, 7 * scale, stroke);
  }
}

function drawArrowHead(png: PNG, tipX: number, tipY: number, angle: number, size: number, color: Color): void {
  const backX = tipX - Math.cos(angle) * size;
  const backY = tipY - Math.sin(angle) * size;
  const wing = size * 0.5;
  const perpX = -Math.sin(angle) * wing;
  const perpY = Math.cos(angle) * wing;
  fillTriangle(png, tipX, tipY, backX + perpX, backY + perpY, backX - perpX, backY - perpY, color);
}

function fillTriangle(
  png: PNG,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: Color,
): void {
  const minX = Math.floor(Math.min(x0, x1, x2));
  const maxX = Math.ceil(Math.max(x0, x1, x2));
  const minY = Math.floor(Math.min(y0, y1, y2));
  const maxY = Math.ceil(Math.max(y0, y1, y2));
  for (let py = minY; py <= maxY; py++) {
    for (let px = minX; px <= maxX; px++) {
      if (pointInTriangle(px + 0.5, py + 0.5, x0, y0, x1, y1, x2, y2)) {
        setPixel(png, px, py, color);
      }
    }
  }
}

function pointInTriangle(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): boolean {
  const d1 = (px - x2) * (y0 - y2) - (x0 - x2) * (py - y2);
  const d2 = (px - x0) * (y1 - y0) - (x1 - x0) * (py - y0);
  const d3 = (px - x1) * (y2 - y1) - (x2 - x1) * (py - y1);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

/** 5x7 pixel font for labels (uppercase, lowercase, digits, common punctuation).
 *  Each glyph is 7 rows of 5 bits (MSB left). */
const FONT_5X7: Record<string, number[]> = {
  " ": [0, 0, 0, 0, 0, 0, 0],
  A: [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
  B: [0b11110, 0b10001, 0b11110, 0b10001, 0b10001, 0b10001, 0b11110],
  C: [0b01111, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b01111],
  D: [0b11110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b11110],
  E: [0b11111, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000, 0b11111],
  F: [0b11111, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000, 0b10000],
  G: [0b01111, 0b10000, 0b10000, 0b10111, 0b10001, 0b10001, 0b01111],
  H: [0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001, 0b10001],
  I: [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b11111],
  J: [0b00111, 0b00010, 0b00010, 0b00010, 0b00010, 0b10010, 0b01100],
  K: [0b10001, 0b10010, 0b11100, 0b10010, 0b10001, 0b10001, 0b10001],
  L: [0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111],
  M: [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
  N: [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
  O: [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  P: [0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000],
  Q: [0b01110, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b01101],
  R: [0b11110, 0b10001, 0b10001, 0b11110, 0b10010, 0b10001, 0b10001],
  S: [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  T: [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  U: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  V: [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
  W: [0b10001, 0b10001, 0b10101, 0b10101, 0b10101, 0b11011, 0b10001],
  X: [0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b01010, 0b10001],
  Y: [0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
  Z: [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111],
  a: [0, 0b01110, 0b00001, 0b01111, 0b10001, 0b10001, 0b01111],
  b: [0b10000, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b11110],
  c: [0, 0b01111, 0b10000, 0b10000, 0b10000, 0b10000, 0b01111],
  d: [0b00001, 0b00001, 0b01111, 0b10001, 0b10001, 0b10001, 0b01111],
  e: [0, 0b01110, 0b10001, 0b11111, 0b10000, 0b10000, 0b01111],
  f: [0b00110, 0b01001, 0b01000, 0b11100, 0b01000, 0b01000, 0b01000],
  g: [0, 0b01111, 0b10001, 0b10001, 0b01111, 0b00001, 0b01110],
  h: [0b10000, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b10001],
  i: [0b00100, 0, 0b01100, 0b00100, 0b00100, 0b00100, 0b01110],
  j: [0b00010, 0, 0b00110, 0b00010, 0b00010, 0b10010, 0b01100],
  k: [0b10000, 0b10000, 0b10010, 0b11100, 0b10010, 0b10001, 0b10001],
  l: [0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  m: [0, 0, 0b11010, 0b10101, 0b10101, 0b10101, 0b10101],
  n: [0, 0, 0b11110, 0b10001, 0b10001, 0b10001, 0b10001],
  o: [0, 0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
  p: [0, 0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000],
  q: [0, 0b01111, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001],
  r: [0, 0b01111, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000],
  s: [0, 0b01111, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
  t: [0b01000, 0b01000, 0b11110, 0b01000, 0b01000, 0b01001, 0b00110],
  u: [0, 0, 0b10001, 0b10001, 0b10001, 0b10011, 0b01101],
  v: [0, 0, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
  w: [0, 0, 0b10101, 0b10101, 0b10101, 0b11011, 0b10001],
  x: [0, 0, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001],
  y: [0, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110],
  z: [0, 0b11111, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111],
  "0": [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
  "1": [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
  "2": [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
  "3": [0b11111, 0b00010, 0b00100, 0b00010, 0b00001, 0b10001, 0b01110],
  "4": [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
  "5": [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
  "6": [0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110],
  "7": [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
  "8": [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
  "9": [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100],
  "-": [0, 0, 0, 0b11111, 0, 0, 0],
  ".": [0, 0, 0, 0, 0, 0b00100, 0b00100],
  ",": [0, 0, 0, 0, 0b00100, 0b00100, 0b01000],
  ":": [0, 0b00100, 0b00100, 0, 0b00100, 0b00100, 0],
  "/": [0b00001, 0b00010, 0b00100, 0b00100, 0b01000, 0b10000, 0b00000],
  "(": [0b00010, 0b00100, 0b01000, 0b01000, 0b01000, 0b00100, 0b00010],
  ")": [0b01000, 0b00100, 0b00010, 0b00010, 0b00010, 0b00100, 0b01000],
  "_": [0, 0, 0, 0, 0, 0, 0b11111],
  "+": [0, 0b00100, 0b00100, 0b11111, 0b00100, 0b00100, 0],
  "=": [0, 0, 0b11111, 0, 0b11111, 0, 0],
};

function glyphFor(ch: string): number[] | undefined {
  const direct = FONT_5X7[ch];
  if (direct) return direct;
  const lower = ch.toLowerCase();
  if (lower !== ch) {
    const alt = FONT_5X7[lower];
    if (alt) return alt;
  }
  return undefined;
}

function drawText(png: PNG, tag: Tag, scale: number): void {
  const text = tag.text;
  if (text === "") return;
  const color = parseColor(attr(tag, "fill"));
  if (color.a === 0) return;
  const fontSize = num(tag, "font-size", 12) * scale;
  const fontWeight = attr(tag, "font-weight") === "600" || attr(tag, "font-weight") === "bold" ? 1 : 0;
  const anchor = attr(tag, "text-anchor") ?? "start";
  const x = num(tag, "x") * scale;
  const y = num(tag, "y") * scale;

  // Pixel size per font unit: 5x7 glyph scaled so cap height ~ fontSize.
  const unit = fontSize / 7;
  const charWidth = 6 * unit; // 5 px glyph + 1 px gap
  const totalWidth = text.length * charWidth - unit;
  let startX = x;
  if (anchor === "middle") startX = x - totalWidth / 2;
  else if (anchor === "end") startX = x - totalWidth;

  for (let ci = 0; ci < text.length; ci++) {
    const ch = text[ci]!;
    const glyph = glyphFor(ch);
    if (!glyph) continue;
    const gx = startX + ci * charWidth;
    for (let row = 0; row < 7; row++) {
      const bits = glyph[row]!;
      for (let col = 0; col < 5; col++) {
        const bit = (bits >> (4 - col)) & 1;
        if (!bit) continue;
        const px = gx + col * unit;
        const py = y - fontSize + row * unit;
        // Paint a unit-sized block (with weight doubling for bold).
        const span = fontWeight ? unit * 2 : unit;
        for (let dy = 0; dy < span; dy++) {
          for (let dx = 0; dx < span; dx++) {
            setPixel(png, px + dx, py + dy, color);
          }
        }
      }
    }
  }
}
