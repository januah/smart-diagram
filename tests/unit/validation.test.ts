import { describe, it, expect } from "vitest";
import { validateDocument } from "../../apps/api/src/validation.js";
import type { DiagramDocument } from "@smart-diagram/shared";

function validDocument(): DiagramDocument {
  return {
    schemaVersion: 1,
    project: { id: "p1", name: "Test project" },
    diagram: { id: "d1", type: "architecture", name: "Test diagram" },
    groups: [{ id: "g1", label: "VPC", kind: "vpc" }],
    nodes: [
      { id: "n1", label: "API", kind: "service", groupId: "g1" },
      { id: "n2", label: "DB", kind: "database", groupId: "g1" },
    ],
    edges: [{ id: "e1", source: "n1", target: "n2", directed: true }],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
  };
}

describe("validateDocument", () => {
  it("accepts a valid canonical document", () => {
    const result = validateDocument(validDocument());
    expect(result.valid).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("rejects a document missing required top-level fields", () => {
    const doc = validDocument() as unknown as Record<string, unknown>;
    delete doc["nodes"];
    const result = validateDocument(doc);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
    // AJV reports the missing-property error at the parent path ("/").
    expect(result.errors.some((e) => e.message.includes("nodes"))).toBe(true);
  });

  it("rejects an unknown diagram type", () => {
    const doc = validDocument();
    (doc.diagram as { type: string }).type = "hologram";
    const result = validateDocument(doc);
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("rejects an unknown node kind", () => {
    const doc = validDocument();
    (doc.nodes[0] as { kind: string }).kind = "wizard";
    const result = validateDocument(doc);
    expect(result.valid).toBe(false);
  });

  it("rejects a wrong schemaVersion", () => {
    const doc = validDocument();
    (doc as { schemaVersion: number }).schemaVersion = 99;
    const result = validateDocument(doc);
    expect(result.valid).toBe(false);
  });

  it("rejects non-object input", () => {
    expect(validateDocument(null).valid).toBe(false);
    expect(validateDocument("nope").valid).toBe(false);
    expect(validateDocument([]).valid).toBe(false);
  });

  it("reports multiple errors with allErrors enabled", () => {
    const result = validateDocument({ schemaVersion: 1 });
    expect(result.valid).toBe(false);
    expect(result.errors.length).toBeGreaterThan(1);
  });
});