import { describe, it, expect } from "vitest";
import { validateDocument } from "../../apps/api/src/validation.js";
import { checkSceneSemantics } from "@smart-diagram/shared";
import type { DiagramDocument, DocumentScene } from "@smart-diagram/shared";

function baseDocument(scenes?: DocumentScene[]): DiagramDocument {
  return {
    schemaVersion: 1,
    project: { id: "p1", name: "Test" },
    diagram: { id: "d1", type: "architecture", name: "Test" },
    groups: [],
    nodes: [
      { id: "n1", label: "API", kind: "service" },
      { id: "n2", label: "DB", kind: "database" },
    ],
    edges: [{ id: "e1", source: "n1", target: "n2" }],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
    ...(scenes ? { scenes } : {}),
  };
}

describe("scene validation (FR-14)", () => {
  it("accepts a document without scenes", () => {
    expect(validateDocument(baseDocument()).valid).toBe(true);
  });

  it("accepts a document with valid scenes", () => {
    const scenes: DocumentScene[] = [
      { id: "s1", caption: "focus api", targetIds: ["n1"], highlightEdgeIds: ["e1"], duration: 1000 },
      { id: "s2", caption: "focus db", targetIds: ["n2"], linkedDiagramId: "other-diagram" },
    ];
    expect(validateDocument(baseDocument(scenes)).valid).toBe(true);
  });

  it("rejects a dangling scene target", () => {
    const scenes: DocumentScene[] = [{ id: "s1", caption: "bad", targetIds: ["missing-node"] }];
    const result = validateDocument(baseDocument(scenes));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "scene_dangling_target")).toBe(true);
  });

  it("rejects a dangling scene edge highlight", () => {
    const scenes: DocumentScene[] = [{ id: "s1", caption: "bad", highlightEdgeIds: ["missing-edge"] }];
    const result = validateDocument(baseDocument(scenes));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "scene_dangling_edge")).toBe(true);
  });

  it("rejects duplicate scene ids", () => {
    const scenes: DocumentScene[] = [
      { id: "dup", caption: "a" },
      { id: "dup", caption: "b" },
    ];
    const result = validateDocument(baseDocument(scenes));
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "scene_duplicate_id")).toBe(true);
  });

  it("does not reject a linkedDiagramId that points at another diagram", () => {
    // Cross-diagram references cannot be resolved at validation time; the
    // playback UI resolves them at runtime.
    const scenes: DocumentScene[] = [{ id: "s1", caption: "drill", linkedDiagramId: "some-other-diagram" }];
    expect(validateDocument(baseDocument(scenes)).valid).toBe(true);
  });

  it("rejects a scene missing the required caption", () => {
    const scenes = [{ id: "s1" }] as unknown as DocumentScene[];
    expect(validateDocument(baseDocument(scenes)).valid).toBe(false);
  });

  it("checkSceneSemantics is safe on documents without scenes", () => {
    expect(checkSceneSemantics(baseDocument())).toHaveLength(0);
  });
});
