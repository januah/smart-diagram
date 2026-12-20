import { describe, expect, it } from "vitest";
import {
  DIAGRAM_TYPES,
  detectDiagramType,
  getTemplate,
  isUseCaseActor,
  readUseCaseElementType,
  readUseCaseRelation,
  templateCatalog,
  validateDiagramDocument,
  type ExcalidrawScene,
  type ExcalidrawTextElement,
} from "@smart-diagram/shared";
import { renderDocumentToSvg } from "../../apps/api/src/exports/renderSvg.js";
import { svgToPng } from "../../apps/api/src/exports/rasterize.js";
import { renderDocumentToExcalidraw } from "../../apps/api/src/exports/excalidraw.js";

describe("usecase diagram type", () => {
  it("is registered in DIAGRAM_TYPES and auto-detected from prompts", () => {
    expect(DIAGRAM_TYPES).toContain("usecase");
    expect(detectDiagramType("Create a UML use case diagram for an online banking app")).toBe("usecase");
    expect(detectDiagramType("Draw actors and use cases inside a system boundary")).toBe("usecase");
    expect(detectDiagramType("Show login with <<include>> verify OTP and <<extend>> flag fraud")).toBe("usecase");
    expect(detectDiagramType("Build an AWS VPC microservice architecture")).toBe("architecture");
  });

  it("provides a schema-valid usecase-online-banking template", () => {
    const entry = templateCatalog.find((t) => t.id === "usecase-online-banking");
    expect(entry).toBeDefined();
    expect(entry?.diagramType).toBe("usecase");

    const tpl = getTemplate("usecase-online-banking");
    const validation = validateDiagramDocument(tpl.document);
    expect(validation.valid).toBe(true);
    expect(tpl.document.groups.length).toBe(1);
    expect(tpl.document.groups[0]?.kind).toBe("boundary");
    expect(tpl.document.nodes.filter((n) => isUseCaseActor(n)).length).toBe(3);
    expect(tpl.document.nodes.filter((n) => !isUseCaseActor(n)).length).toBe(6);
    expect(tpl.document.layout.direction).toBe("LR");

    expect(readUseCaseElementType(tpl.document.nodes[0]?.variant)).toBe("actor");
    expect(readUseCaseRelation(tpl.document.edges.find((e) => e.label === "«include»")?.variant)).toBe("include");
    expect(readUseCaseRelation(tpl.document.edges.find((e) => e.label === "«extend»")?.variant)).toBe("extend");
  });

  it("renders UML stick-figure actors, oval use cases, boundary rect, and «include»/«extend» edges in SVG and PNG", async () => {
    const doc = getTemplate("usecase-online-banking").document;
    const svg = await renderDocumentToSvg(structuredClone(doc));

    expect(svg).toContain("<svg");
    expect(svg).toContain("Online Banking System");
    expect(svg).toContain("Customer");
    expect(svg).toContain("Support Agent");
    expect(svg).toContain("Payment Network");
    expect(svg).toContain("Transfer Funds");
    expect(svg).toContain("«include»");
    expect(svg).toContain("«extend»");
    expect(svg).toContain("Legend:");

    // Stick-figure heads (<circle>) and oval use cases (<ellipse>).
    expect((svg.match(/<ellipse /g) ?? []).length).toBe(6);
    expect((svg.match(/<circle /g) ?? []).length).toBeGreaterThanOrEqual(3);

    // High-res PNG export produces a valid PNG signature.
    const png = svgToPng(svg, { scale: 3 });
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(png.byteLength).toBeGreaterThan(2000);
  });

  it("exports ellipse shapes for use cases and stereotype labels in Excalidraw", async () => {
    const doc = getTemplate("usecase-online-banking").document;
    const json = await renderDocumentToExcalidraw(structuredClone(doc));
    const scene = JSON.parse(json) as ExcalidrawScene;

    const ellipses = scene.elements.filter((el) => el.type === "ellipse");
    expect(ellipses.length).toBe(6);

    const texts = scene.elements
      .filter((el): el is ExcalidrawTextElement => el.type === "text")
      .map((el) => el.text);
    expect(texts).toContain("«include»");
    expect(texts).toContain("«extend»");
    expect(texts.some((t) => t.includes("Actor: Customer"))).toBe(true);
  });
});
