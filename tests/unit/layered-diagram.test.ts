import { describe, expect, it } from "vitest";
import {
  DIAGRAM_TYPES,
  buildLayered3DScene,
  detectDiagramType,
  getTemplate,
  templateCatalog,
  validateDiagramDocument,
  type ExcalidrawScene,
  type ExcalidrawTextElement,
} from "@smart-diagram/shared";
import { renderDocumentToSvg } from "../../apps/api/src/exports/renderSvg.js";
import { renderDocumentToExcalidraw } from "../../apps/api/src/exports/excalidraw.js";

describe("layered diagram type", () => {
  it("is registered in DIAGRAM_TYPES and auto-detected from prompts", () => {
    expect(DIAGRAM_TYPES).toContain("layered");
    expect(detectDiagramType("Create a layered architecture for an e-commerce app")).toBe("layered");
    expect(detectDiagramType("Design an N-tier web system with presentation layer and data layer")).toBe("layered");
    expect(detectDiagramType("Draw the OSI model layered diagram")).toBe("layered");
    expect(detectDiagramType("Build an AWS VPC microservice architecture")).toBe("architecture");
  });

  it("provides a schema-valid layered-n-tier template", () => {
    const entry = templateCatalog.find((t) => t.id === "layered-n-tier");
    expect(entry).toBeDefined();
    expect(entry?.diagramType).toBe("layered");

    const tpl = getTemplate("layered-n-tier");
    const validation = validateDiagramDocument(tpl.document);
    expect(validation.valid).toBe(true);
    expect(tpl.document.groups.length).toBe(4);
    expect(tpl.document.layout.direction).toBe("TB");
  });

  it("renders uniform-width stacked horizontal tier bands in SVG", async () => {
    const doc = getTemplate("layered-n-tier").document;
    const svg = await renderDocumentToSvg(structuredClone(doc));

    expect(svg).toContain("<svg");
    expect(svg).toContain("Presentation Layer");
    expect(svg).toContain("API &amp; Edge Layer");
    expect(svg).toContain("Application Layer");
    expect(svg).toContain("Data &amp; Infrastructure Layer");
    expect(svg).toContain("Legend:");

    // Parse the 4 tier <rect ... rx="10" ...> elements and verify uniform width and strictly increasing Y.
    const rectRe = /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" rx="10"/g;
    const bands: { x: number; y: number; width: number; height: number }[] = [];
    let m: RegExpExecArray | null;
    while ((m = rectRe.exec(svg)) !== null) {
      bands.push({
        x: Number(m[1]),
        y: Number(m[2]),
        width: Number(m[3]),
        height: Number(m[4]),
      });
    }
    expect(bands.length).toBe(4);
    for (let i = 1; i < bands.length; i++) {
      expect(bands[i]!.width).toBe(bands[0]!.width);
      expect(bands[i]!.x).toBe(bands[0]!.x);
      expect(bands[i]!.y).toBeGreaterThan(bands[i - 1]!.y + bands[i - 1]!.height - 1);
    }
  });

  it("exports layered diagrams to valid Excalidraw v2 with stacked tier rectangles and bound arrows", async () => {
    const doc = getTemplate("layered-n-tier").document;
    const json = await renderDocumentToExcalidraw(structuredClone(doc));
    const scene = JSON.parse(json) as ExcalidrawScene;

    expect(scene.type).toBe("excalidraw");
    expect(scene.version).toBe(2);

    const g0 = scene.elements.find((el) => el.id === "group:tier-presentation")!;
    const g1 = scene.elements.find((el) => el.id === "group:tier-api")!;
    const g2 = scene.elements.find((el) => el.id === "group:tier-app")!;
    const g3 = scene.elements.find((el) => el.id === "group:tier-data")!;

    expect(g0 && g1 && g2 && g3).toBeTruthy();
    expect(g0.width).toBe(g1.width);
    expect(g1.width).toBe(g2.width);
    expect(g2.width).toBe(g3.width);
    expect(g0.y).toBeLessThan(g1.y);
    expect(g1.y).toBeLessThan(g2.y);
    expect(g2.y).toBeLessThan(g3.y);

    const apiGwText = scene.elements.find((el) => el.id === "node:api-gw:text") as ExcalidrawTextElement;
    expect(apiGwText.containerId).toBe("node:api-gw");
    expect(apiGwText.text).toContain("API Gateway");

    const arrows = scene.elements.filter((el) => el.type === "arrow");
    expect(arrows.length).toBe(doc.edges.length);
  });

  it("projects layered diagrams into stacked 3D isometric slabs with unmirrored back-side text", () => {
    const doc = getTemplate("layered-n-tier").document;
    const iso = buildLayered3DScene(doc);

    expect(iso.tiers.length).toBe(4);
    // Painter's order is bottom -> top (increasing Z, decreasing screen Y).
    for (let i = 1; i < iso.tiers.length; i++) {
      expect(iso.tiers[i]!.z).toBeGreaterThan(iso.tiers[i - 1]!.z);
      const prevTopY = iso.tiers[i - 1]!.topPoints[0]!.y;
      const curTopY = iso.tiers[i]!.topPoints[0]!.y;
      expect(curTopY).toBeLessThan(prevTopY);
    }

    // Cross-layer edges exist with vertical anchors.
    const crossEdges = iso.edges.filter((e) => e.isCrossLayer);
    expect(crossEdges.length).toBeGreaterThan(0);
    expect(crossEdges[0]!.startAnchor).toBeDefined();
    expect(crossEdges[0]!.endAnchor).toBeDefined();

    // Visible wall culling and unmirrored 180-degree orbit text matrix (ux >= 0).
    const back = buildLayered3DScene(doc, { yawDeg: 180, pitchDeg: 54 });
    expect(back.tiers[0]!.walls.length).toBeGreaterThan(0);
    for (const node of back.tiers[0]!.nodes) {
      expect(node.topMatrix[0]).toBeGreaterThanOrEqual(0);
    }
  });

  it("supports optional 3D isometric SVG export while keeping 2D as default", async () => {
    const doc = getTemplate("layered-n-tier").document;
    const svg2d = await renderDocumentToSvg(structuredClone(doc));
    const svg3d = await renderDocumentToSvg(structuredClone(doc), { view3d: true });

    expect(svg2d).not.toContain("<polygon");
    expect(svg3d).toContain("<polygon");
    expect(svg3d).toContain("sd-3d-slab-");
    expect(svg3d).toContain("01 · Presentation Layer");
    expect(svg3d).toContain("Legend:");
    expect(svg3d).not.toBe(svg2d);
  });
});
