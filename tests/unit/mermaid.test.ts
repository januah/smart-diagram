import { describe, expect, it } from "vitest";
import {
  documentToMermaid,
  mermaidToDocument,
  type ImportContext,
} from "@smart-diagram/shared";
import { validateDiagramDocument } from "@smart-diagram/shared";
import type { DiagramDocument } from "@smart-diagram/shared";

const ctx: ImportContext = {
  projectId: "p1",
  projectName: "Test project",
  diagramId: "d1",
  diagramName: "Imported",
};

function baseDocument(overrides?: Partial<DiagramDocument>): DiagramDocument {
  return {
    schemaVersion: 1,
    project: { id: "p1", name: "Test project" },
    diagram: { id: "d1", type: "architecture", name: "Test diagram" },
    groups: [
      { id: "vpc", label: "VPC", kind: "vpc" },
      { id: "subnet", label: "Subnet", kind: "subnet", parentId: "vpc" },
    ],
    nodes: [
      { id: "api", label: "API", kind: "service", groupId: "subnet" },
      { id: "db", label: "DB", kind: "database", groupId: "vpc" },
      { id: "client", label: 'Client "web"', kind: "external" },
    ],
    edges: [
      { id: "e1", source: "client", target: "api", label: "https", directed: true },
      { id: "e2", source: "api", target: "db", style: "dashed", directed: true },
      { id: "e3", source: "db", target: "api", directed: false },
    ],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
    ...overrides,
  };
}

describe("documentToMermaid (export)", () => {
  it("emits a flowchart with nodes, subgraphs and labeled edges", () => {
    const { text, warnings } = documentToMermaid(baseDocument());
    expect(text.startsWith("flowchart LR")).toBe(true);
    expect(text).toContain("subgraph vpc");
    expect(text).toContain("subgraph subnet");
    // Mermaid escapes a literal double quote as &quot; inside a quoted label,
    // and the database shape is `id[(label)]`.
    expect(text).toContain('client["Client &quot;web&quot;"]');
    expect(text).toContain("db[(DB)]");
    // Edge labels sit between the arrow and the target.
    expect(text).toContain('client --> |"https"| api');
    expect(text).toContain("api -.-> db");
    expect(text).toContain("db --- api");
    // The base document carries no semantics the subset must drop, so export is
    // lossless for it; the loss-warning behaviour is covered separately below.
    expect(warnings).toHaveLength(0);
  });

  it("warns about semantics the flowchart subset cannot carry", () => {
    const doc = baseDocument();
    doc.nodes[0] = { ...doc.nodes[0]!, shape: "hexagon", color: "#fff", notes: "internal" };
    doc.edges[0] = { ...doc.edges[0]!, kind: "https" };
    const { warnings } = documentToMermaid(doc);
    expect(warnings.some((w) => w.includes("shape"))).toBe(true);
    expect(warnings.some((w) => w.includes("color"))).toBe(true);
    expect(warnings.some((w) => w.includes("notes"))).toBe(true);
    expect(warnings.some((w) => w.includes("edge.kind"))).toBe(true);
  });

  it("warns when the diagram type has no flowchart mapping", () => {
    const doc = baseDocument();
    doc.diagram = { ...doc.diagram, type: "sequence" };
    const { warnings } = documentToMermaid(doc);
    expect(warnings.some((w) => w.includes("sequence"))).toBe(true);
  });
});

describe("mermaidToDocument (import)", () => {
  it("parses a flowchart subset into a valid canonical document", () => {
    const text = [
      "flowchart TD",
      "  subgraph vpc [\"VPC\"]",
      "    subgraph subnet [Subnet]",
      "      api[API]",
      "      db[(DB)]",
      "    end",
      "  end",
      "  client[Client]",
      "  client -->|https| api",
      "  api -.-> db",
      "  db --- api",
    ].join("\n");
    const { document, warnings } = mermaidToDocument(text, ctx);
    const validation = validateDiagramDocument(document);
    expect(validation.valid).toBe(true);
    expect(document.diagram.type).toBe("flowchart");
    expect(document.layout.direction).toBe("TD");
    expect(document.groups.map((g) => g.id)).toEqual(["vpc", "subnet"]);
    expect(document.groups[1]!.parentId).toBe("vpc");
    const api = document.nodes.find((n) => n.id === "api");
    expect(api?.kind).toBe("service");
    expect(api?.groupId).toBe("subnet");
    const db = document.nodes.find((n) => n.id === "db");
    expect(db?.kind).toBe("database");
    const labeled = document.edges.find((e) => e.label === "https");
    expect(labeled).toBeDefined();
    expect(labeled?.directed).toBe(true);
    const dashed = document.edges.find((e) => e.style === "dashed");
    expect(dashed).toBeDefined();
    const undirected = document.edges.find((e) => e.directed === false);
    expect(undirected).toBeDefined();
    expect(warnings.length).toBe(0);
  });

  it("round-trips an exported document through import", () => {
    const original = baseDocument();
    const { text } = documentToMermaid(original);
    const { document } = mermaidToDocument(text, ctx);
    expect(validateDiagramDocument(document).valid).toBe(true);
    // Node ids and labels survive; edge endpoints survive.
    expect(document.nodes.map((n) => n.id).sort()).toEqual(
      original.nodes.map((n) => n.id).sort(),
    );
    for (const n of original.nodes) {
      const imported = document.nodes.find((x) => x.id === n.id);
      expect(imported?.label).toBe(n.label.replace(/"/g, '"'));
    }
    expect(document.edges.length).toBe(original.edges.length);
    // Group membership survives for nodes that had a groupId.
    const api = document.nodes.find((n) => n.id === "api");
    expect(api?.groupId).toBe("subnet");
  });

  it("refuses non-flowchart syntax with a clear error", () => {
    expect(() =>
      mermaidToDocument("sequenceDiagram\n  Alice->>Bob: hi", ctx),
    ).toThrowError(/flowchart subset/i);
  });

  it("warns on unsupported constructs instead of crashing", () => {
    const text = [
      "flowchart LR",
      "  a[A]",
      "  classDef foo fill:#f9f",
      "  style a fill:#fff",
      "  click a callback",
      "  a --> b",
    ].join("\n");
    const { document, warnings } = mermaidToDocument(text, ctx);
    expect(validateDiagramDocument(document).valid).toBe(true);
    expect(warnings.filter((w) => w.includes("unsupported"))).toHaveLength(3);
  });

  it("imports bare edge endpoints as implicit nodes with a warning", () => {
    const { document, warnings } = mermaidToDocument("flowchart TD\n  a --> b", ctx);
    expect(document.nodes.map((n) => n.id).sort()).toEqual(["a", "b"]);
    expect(warnings.some((w) => w.includes("edge endpoint"))).toBe(true);
  });

  it("handles quoted labels containing brackets", () => {
    const { document } = mermaidToDocument('flowchart TD\n  a["label with [brackets]"]', ctx);
    expect(document.nodes[0]!.label).toContain("[brackets]");
  });

  it("parses inline node declarations on edge lines (UX-07)", () => {
    const { document, warnings } = mermaidToDocument("flowchart TD\n  a[Draft] --> b[Done]", ctx);
    expect(document.nodes.length).toBe(2);
    expect(document.edges.length).toBe(1);
    expect(document.nodes.find((n) => n.id === "a")?.label).toBe("Draft");
    expect(document.nodes.find((n) => n.id === "b")?.label).toBe("Done");
    expect(warnings.filter((w) => w.includes("edge endpoint"))).toHaveLength(0);
  });

  it("preserves exact group memberships and sanitizes special IDs across round-trip (UX-17)", async () => {
    const { seedDocuments } = await import("@smart-diagram/shared");
    const vpc = seedDocuments["d-vpc"]!;
    const exportedVpc = documentToMermaid(vpc);
    const importedVpc = mermaidToDocument(exportedVpc.text, ctx);
    expect(validateDiagramDocument(importedVpc.document).valid).toBe(true);
    for (const n of vpc.nodes) {
      const round = importedVpc.document.nodes.find((x) => x.id === n.id);
      expect(round).toBeDefined();
      expect(round?.groupId).toBe(n.groupId);
    }

    const order = seedDocuments["d-order-flow"]!;
    const exportedOrder = documentToMermaid(order);
    const importedOrder = mermaidToDocument(exportedOrder.text, ctx);
    expect(validateDiagramDocument(importedOrder.document).valid).toBe(true);
    expect(importedOrder.document.nodes.length).toBe(order.nodes.length);
    expect(importedOrder.document.edges.length).toBe(order.edges.length);
  });
});