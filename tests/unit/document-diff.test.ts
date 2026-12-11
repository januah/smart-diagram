/**
 * FR-10 / AC-04: semantic document diff tests.
 *
 * The diff powers the chat-refine preview: it must report added/removed/changed
 * nodes, edges, groups and pins by stable id, be order-insensitive, and let the
 * UI answer "what changes semantically" rather than "what changed in the JSON".
 */
import { describe, it, expect } from "vitest";
import { computeDocumentDiff, summarizeDiff } from "@smart-diagram/shared";
import type { DiagramDocument } from "@smart-diagram/shared";

function baseDoc(): DiagramDocument {
  return {
    schemaVersion: 1,
    project: { id: "p1", name: "P" },
    diagram: { id: "d1", type: "architecture", name: "D" },
    groups: [{ id: "g1", label: "VPC", kind: "vpc" }],
    nodes: [
      { id: "n1", label: "API", kind: "service", groupId: "g1" },
      { id: "n2", label: "DB", kind: "database", groupId: "g1" },
    ],
    edges: [{ id: "e1", source: "n1", target: "n2" }],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
  };
}

describe("computeDocumentDiff (FR-10)", () => {
  it("reports no changes for an identical document", () => {
    const doc = baseDoc();
    const diff = computeDocumentDiff(doc, structuredClone(doc));
    expect(diff.counts).toEqual({ added: 0, removed: 0, changed: 0 });
    expect(diff.scenesChanged).toBe(false);
    expect(summarizeDiff(diff)).toBe("no semantic changes");
  });

  it("detects added nodes", () => {
    const before = baseDoc();
    const after = baseDoc();
    after.nodes.push({ id: "n3", label: "Cache", kind: "storage" });
    const diff = computeDocumentDiff(before, after);
    expect(diff.nodes.added).toHaveLength(1);
    expect(diff.nodes.added[0]!.id).toBe("n3");
    expect(diff.counts.added).toBe(1);
    expect(summarizeDiff(diff)).toContain("1 node");
  });

  it("detects removed nodes", () => {
    const before = baseDoc();
    const after = baseDoc();
    after.nodes = after.nodes.filter((n) => n.id !== "n2");
    const diff = computeDocumentDiff(before, after);
    expect(diff.nodes.removed).toHaveLength(1);
    expect(diff.nodes.removed[0]!.id).toBe("n2");
    expect(diff.counts.removed).toBe(1);
  });

  it("detects changed nodes (relabel)", () => {
    const before = baseDoc();
    const after = baseDoc();
    after.nodes[0]!.label = "Payments API";
    const diff = computeDocumentDiff(before, after);
    expect(diff.nodes.changed).toHaveLength(1);
    expect(diff.nodes.changed[0]!.id).toBe("n1");
    expect(diff.nodes.changed[0]!.before?.label).toBe("API");
    expect(diff.nodes.changed[0]!.after?.label).toBe("Payments API");
    expect(diff.counts.changed).toBe(1);
  });

  it("detects added and removed edges", () => {
    const before = baseDoc();
    const after = baseDoc();
    after.edges.push({ id: "e2", source: "n2", target: "n1" });
    after.edges = after.edges.filter((e) => e.id !== "e1");
    const diff = computeDocumentDiff(before, after);
    expect(diff.edges.added).toHaveLength(1);
    expect(diff.edges.removed).toHaveLength(1);
    expect(diff.edges.added[0]!.id).toBe("e2");
    expect(diff.edges.removed[0]!.id).toBe("e1");
  });

  it("detects group changes", () => {
    const before = baseDoc();
    const after = baseDoc();
    after.groups.push({ id: "g2", label: "Subnet", kind: "subnet", parentId: "g1" });
    const diff = computeDocumentDiff(before, after);
    expect(diff.groups.added).toHaveLength(1);
    expect(diff.groups.added[0]!.id).toBe("g2");
  });

  it("detects pin changes", () => {
    const before = baseDoc();
    const after = baseDoc();
    after.layout.pins = [{ nodeId: "n1", x: 10, y: 20 }];
    const diff = computeDocumentDiff(before, after);
    expect(diff.pins.added).toHaveLength(1);
    expect(diff.pins.added[0]!.id).toBe("node:n1");
  });

  it("flags scene changes", () => {
    const before = baseDoc();
    const after = baseDoc();
    after.scenes = [{ id: "s1", caption: "intro", focus: ["n1"] }];
    const diff = computeDocumentDiff(before, after);
    expect(diff.scenesChanged).toBe(true);
    expect(summarizeDiff(diff)).toContain("scenes");
  });

  it("is insensitive to array order", () => {
    const before = baseDoc();
    const after = baseDoc();
    after.nodes = [...after.nodes].reverse();
    after.edges = [...after.edges].reverse();
    const diff = computeDocumentDiff(before, after);
    expect(diff.counts).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it("ignore key order within objects", () => {
    const before = baseDoc();
    const after = baseDoc();
    after.nodes[0] = { kind: "service", id: "n1", label: "API", groupId: "g1" };
    const diff = computeDocumentDiff(before, after);
    expect(diff.counts).toEqual({ added: 0, removed: 0, changed: 0 });
  });

  it("handles empty-vs-populated documents", () => {
    const empty = baseDoc();
    empty.nodes = [];
    empty.edges = [];
    empty.groups = [];
    const full = baseDoc();
    const diff = computeDocumentDiff(empty, full);
    expect(diff.counts.added).toBe(full.nodes.length + full.edges.length + full.groups.length);
    const reverse = computeDocumentDiff(full, empty);
    expect(reverse.counts.removed).toBe(full.nodes.length + full.edges.length + full.groups.length);
  });
});
