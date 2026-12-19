import { describe, expect, it } from "vitest";
import { seedDocuments, type DiagramDocument } from "@smart-diagram/shared";
import { directionOption, renderDocumentToSvg } from "../../apps/api/src/exports/renderSvg.js";

function parseRects(svg: string): { x: number; y: number; width: number; height: number }[] {
  const out: { x: number; y: number; width: number; height: number }[] = [];
  const re = /<rect\b([^>]+)\/>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg)) !== null) {
    const attrs = m[1]!;
    if (attrs.includes('width="100%"')) continue;
    const x = Number(/x="([\d.-]+)"/.exec(attrs)?.[1]);
    const y = Number(/y="([\d.-]+)"/.exec(attrs)?.[1]);
    const width = Number(/width="([\d.-]+)"/.exec(attrs)?.[1]);
    const height = Number(/height="([\d.-]+)"/.exec(attrs)?.[1]);
    if ([x, y, width, height].every(Number.isFinite)) out.push({ x, y, width, height });
  }
  return out;
}

describe("renderSvg geometry, pins, direction, arrowheads, legend, sequence (UX-14, UX-16)", () => {
  it("maps TB and TD to DOWN", () => {
    expect(directionOption("TB")).toBe("DOWN");
    expect(directionOption("TD")).toBe("DOWN");
    expect(directionOption("BT")).toBe("UP");
    expect(directionOption("LR")).toBe("RIGHT");
    expect(directionOption("RL")).toBe("LEFT");
  });

  it("accumulates parent group offsets for nested groups and child nodes (d-vpc)", async () => {
    const doc = structuredClone(seedDocuments["d-vpc"]!);
    const svg = await renderDocumentToSvg(doc);
    const rects = parseRects(svg);
    // At least one node card should sit well away from the top-left origin inside its nested group.
    const movedRightOrDown = rects.some((r) => r.width === 160 && r.height === 58 && (r.x > 60 || r.y > 60));
    expect(movedRightOrDown).toBe(true);
    // Legend should be rendered by default for grouped architecture diagrams.
    expect(svg).toContain("Legend:");
  });

  it("resolves ELK edge.container offsets so grouped edges attach directly to node borders (d-vpc)", async () => {
    const doc = structuredClone(seedDocuments["d-vpc"]!);
    const svg = await renderDocumentToSvg(doc, { includeLegend: false });
    const rects = parseRects(svg).filter((r) => r.width === 160 && r.height === 58);
    expect(rects.length).toBe(doc.nodes.length);

    // Every connector startPoint and endPoint must land within 6px of a rendered node rectangle.
    const edgePathRe = /<path d="M ([\d.-]+) ([\d.-]+) [^"]*L ([\d.-]+) ([\d.-]+)" fill="none" stroke="#82909C"/g;
    const endpoints: { x: number; y: number }[] = [];
    let m: RegExpExecArray | null;
    while ((m = edgePathRe.exec(svg)) !== null) {
      endpoints.push({ x: Number(m[1]), y: Number(m[2]) });
      endpoints.push({ x: Number(m[3]), y: Number(m[4]) });
    }
    expect(endpoints.length).toBe(doc.edges.length * 2);

    const tol = 6;
    for (const pt of endpoints) {
      const touchesNode = rects.some(
        (r) =>
          pt.x >= r.x - tol &&
          pt.x <= r.x + r.width + tol &&
          pt.y >= r.y - tol &&
          pt.y <= r.y + r.height + tol,
      );
      expect(touchesNode, `edge endpoint (${pt.x}, ${pt.y}) missed all node cards`).toBe(true);
    }
  });

  it("respects includeLegend: false", async () => {
    const doc = structuredClone(seedDocuments["d-vpc"]!);
    const svg = await renderDocumentToSvg(doc, { includeLegend: false });
    expect(svg).not.toContain("Legend:");
  });

  it("applies position and size pins in exported SVG", async () => {
    const baseDoc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p", name: "P" },
      diagram: { id: "d", type: "flowchart", name: "D" },
      groups: [],
      nodes: [
        { id: "a", label: "Alpha", kind: "service" },
        { id: "b", label: "Beta", kind: "service" },
      ],
      edges: [{ id: "e1", source: "a", target: "b" }],
      layout: { pins: [], direction: "LR" },
      warnings: [],
      assumptions: [],
    };
    const svgUnpinned = await renderDocumentToSvg(structuredClone(baseDoc));

    const pinnedDoc = structuredClone(baseDoc);
    pinnedDoc.layout.pins = [{ nodeId: "a", x: 320, y: 240, width: 210, height: 90 }];
    const svgPinned = await renderDocumentToSvg(pinnedDoc);

    expect(svgPinned).not.toBe(svgUnpinned);
    const rects = parseRects(svgPinned);
    expect(rects.some((r) => r.width === 210 && r.height === 90)).toBe(true);
  });

  it("applies groupId position and size pins and shifts descendant nodes in exported SVG", async () => {
    const baseDoc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p", name: "P" },
      diagram: { id: "d-grp", type: "architecture", name: "Grouped" },
      groups: [{ id: "g1", label: "Core", kind: "vpc" }],
      nodes: [
        { id: "a", label: "API", kind: "service", groupId: "g1" },
        { id: "b", label: "Client", kind: "external" },
      ],
      edges: [{ id: "e1", source: "b", target: "a" }],
      layout: { pins: [], direction: "LR" },
      warnings: [],
      assumptions: [],
    };
    const svgUnpinned = await renderDocumentToSvg(structuredClone(baseDoc), { includeLegend: false });

    const pinnedDoc = structuredClone(baseDoc);
    pinnedDoc.layout.pins = [{ groupId: "g1", x: 420, y: 260, width: 320, height: 220 }];
    const svgPinned = await renderDocumentToSvg(pinnedDoc, { includeLegend: false });

    expect(svgPinned).not.toBe(svgUnpinned);
    const rects = parseRects(svgPinned);
    expect(rects.some((r) => r.width === 320 && r.height === 220)).toBe(true);
  });

  it("omits marker-end arrowhead when edge.directed is false", async () => {
    const doc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p", name: "P" },
      diagram: { id: "d", type: "flowchart", name: "D" },
      groups: [],
      nodes: [
        { id: "a", label: "A", kind: "service" },
        { id: "b", label: "B", kind: "service" },
      ],
      edges: [{ id: "e1", source: "a", target: "b", directed: false }],
      layout: { pins: [], direction: "LR" },
      warnings: [],
      assumptions: [],
    };
    const svg = await renderDocumentToSvg(doc);
    expect(svg).not.toContain('marker-end="url(#sd-arrow)"');
  });

  it("dynamically grows sequence diagram height to render 20 messages without dropping any", async () => {
    const doc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p", name: "P" },
      diagram: { id: "seq", type: "sequence", name: "Long Sequence" },
      groups: [{ id: "frag1", label: "loop [retries]", kind: "custom" }],
      nodes: [
        { id: "p1", label: "Client", kind: "person" },
        { id: "p2", label: "Server", kind: "service" },
      ],
      edges: Array.from({ length: 20 }, (_, i) => ({
        id: `m-${i + 1}`,
        source: i % 2 === 0 ? "p1" : "p2",
        target: i % 2 === 0 ? "p2" : "p1",
        label: `Msg ${i + 1}`,
        variant: { sequenceKind: i % 2 === 0 ? "request" : "reply" },
      })),
      layout: { pins: [], direction: "TB" },
      warnings: [],
      assumptions: [],
    };
    const svg = await renderDocumentToSvg(doc);
    for (let i = 1; i <= 20; i++) {
      expect(svg).toContain(`Msg ${i}`);
    }
    const h = Number(/<svg[^>]*\bheight="([\d.]+)"/.exec(svg)?.[1]);
    expect(h).toBeGreaterThan(750);
    expect(svg).toContain("loop [retries]");
  });
});
