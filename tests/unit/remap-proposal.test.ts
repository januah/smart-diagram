import { describe, expect, it } from "vitest";
import { validateDiagramDocument, type DiagramDocument } from "@smart-diagram/shared";
import { remapProposalIds } from "../../apps/web/src/utils/remapProposalIds.js";

describe("remapProposalIds (UX-09)", () => {
  it("remaps groups, nested parentId, node groupId, edges, pins without empty strings, scenes, and warnings", () => {
    let counter = 0;
    const makeId = () => `id-${++counter}`;

    const doc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p1", name: "P" },
      diagram: { id: "d1", type: "architecture", name: "D" },
      groups: [
        { id: "g-region", label: "Region", kind: "region" },
        { id: "g-vpc", label: "VPC", kind: "vpc", parentId: "g-region" },
      ],
      nodes: [
        { id: "n1", label: "API", kind: "service", groupId: "g-vpc" },
        { id: "n2", label: "DB", kind: "database", groupId: "g-vpc" },
      ],
      edges: [{ id: "e1", source: "n1", target: "n2", label: "SQL" }],
      layout: {
        direction: "LR",
        pins: [
          { nodeId: "n1", x: 10, y: 20 },
          { groupId: "g-vpc", width: 300, height: 200 },
          { edgeId: "e1", x: 50, y: 60 },
        ],
      },
      warnings: [{ code: "warn", message: "Check", nodeId: "n1", edgeId: "e1", groupId: "g-vpc" }],
      assumptions: [],
      scenes: [
        { id: "s1", caption: "Intro", targetIds: ["n1", "n2"], highlightEdgeIds: ["e1"], duration: 2000 },
      ],
    };

    const out = remapProposalIds(doc, makeId);
    expect(validateDiagramDocument(out).valid).toBe(true);

    const groupIds = new Set(out.groups.map((g) => g.id));
    const nodeIds = new Set(out.nodes.map((n) => n.id));
    const edgeIds = new Set(out.edges.map((e) => e.id));

    expect(groupIds.has("g-region")).toBe(false);
    expect(groupIds.has("g-vpc")).toBe(false);
    expect(nodeIds.has("n1")).toBe(false);
    expect(edgeIds.has("e1")).toBe(false);

    // Nested parentId & node groupId point to new group IDs.
    const newRegion = out.groups.find((g) => g.label === "Region")!;
    const newVpc = out.groups.find((g) => g.label === "VPC")!;
    expect(newVpc.parentId).toBe(newRegion.id);
    expect(out.nodes.every((n) => n.groupId === newVpc.id)).toBe(true);

    // Pins preserve only defined keys (no empty "" injected).
    expect(out.layout.pins[0]?.nodeId).toBe(out.nodes[0]!.id);
    expect("groupId" in out.layout.pins[0]!).toBe(false);
    expect("edgeId" in out.layout.pins[0]!).toBe(false);
    expect(out.layout.pins[1]?.groupId).toBe(newVpc.id);
    expect(out.layout.pins[1]?.nodeId).toBeUndefined();
    expect(out.layout.pins[2]?.edgeId).toBe(out.edges[0]!.id);
    expect(out.layout.pins[2]?.nodeId).toBeUndefined();

    // Scenes & warnings point to new IDs.
    expect(out.scenes![0]!.id).not.toBe("s1");
    expect(out.scenes![0]!.targetIds).toEqual(out.nodes.map((n) => n.id));
    expect(out.scenes![0]!.highlightEdgeIds).toEqual([out.edges[0]!.id]);
    expect(out.warnings[0]!.nodeId).toBe(out.nodes[0]!.id);
    expect(out.warnings[0]!.edgeId).toBe(out.edges[0]!.id);
    expect(out.warnings[0]!.groupId).toBe(newVpc.id);
  });
});
