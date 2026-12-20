import { describe, expect, it } from "vitest";
import {
  buildPromptPreview,
  formatProjectContextBlock,
  hasMeaningfulProjectContext,
  summarizeDiagramForProjectContext,
  userPrompt,
  type DiagramDocument,
  type ProjectContextPayload,
} from "@smart-diagram/shared";

const SIBLING_DOC: DiagramDocument = {
  schemaVersion: 1,
  project: { id: "p-1", name: "Fleet Platform" },
  diagram: { id: "d-1", name: "Core Telemetry", type: "layered" },
  groups: [
    { id: "g1", label: "Ingestion", kind: "lane" },
    { id: "g2", label: "Storage", kind: "lane" },
  ],
  nodes: [
    { id: "n1", label: "Telemetry API", subtitle: "Node.js", kind: "service", groupId: "g1" },
    { id: "n2", label: "State Cache", subtitle: "Redis", kind: "database", groupId: "g2" },
  ],
  edges: [{ id: "e1", source: "n1", target: "n2", label: "write latest", directed: true }],
  layout: { pins: [], direction: "TB" },
  warnings: [],
  assumptions: [{ text: "Multi-region failover deferred." }],
};

describe("shared project-wide AI context", () => {
  it("omits PROJECT CONTEXT completely when absent or empty", () => {
    const base = userPrompt({ prompt: "Draw auth flow", diagramType: "sequence" });
    expect(base).not.toContain("--- PROJECT CONTEXT");

    const emptyCtx: ProjectContextPayload = {
      projectId: "p-1",
      projectName: "Empty",
      siblingDiagrams: [],
    };
    expect(hasMeaningfulProjectContext(emptyCtx)).toBe(false);
    expect(userPrompt({ prompt: "Draw auth flow", diagramType: "sequence", projectContext: emptyCtx })).toBe(base);

    const preview = buildPromptPreview({ prompt: "Draw auth flow", diagramType: "sequence", projectContext: emptyCtx });
    expect(preview.hasProjectContext).toBe(false);
    expect(preview.projectContextSiblingCount).toBe(0);
    expect(preview.hasProjectNotes).toBe(false);
  });

  it("summarizes sibling diagrams and injects bounded project context block into prompts and preview", () => {
    const sib = summarizeDiagramForProjectContext("d-1", "Core Telemetry", SIBLING_DOC);
    expect(sib.name).toBe("Core Telemetry");
    expect(sib.groups).toEqual(["Ingestion", "Storage"]);
    expect(sib.nodes).toHaveLength(2);
    expect(sib.nodes[1]!.technology).toBe("Redis");
    expect(sib.keyFlows).toEqual(["Telemetry API -> State Cache (write latest)"]);

    const ctx: ProjectContextPayload = {
      projectId: "p-1",
      projectName: "Fleet Platform",
      projectDescription: "Real-time vehicle tracking",
      contextNotes: "Use AWS ap-southeast-1 and PostgreSQL 16.",
      siblingDiagrams: [sib],
    };
    expect(hasMeaningfulProjectContext(ctx)).toBe(true);

    const text = userPrompt({ prompt: "Add billing service", diagramType: "architecture", projectContext: ctx });
    expect(text).toContain("--- PROJECT CONTEXT");
    expect(text).toContain("Use AWS ap-southeast-1 and PostgreSQL 16.");
    expect(text).toContain('Diagram: "Core Telemetry" (layered)');
    expect(text).toContain("Telemetry API -> State Cache (write latest)");
    expect(text).toContain("--- END PROJECT CONTEXT ---");

    const preview = buildPromptPreview({
      prompt: "Add billing service",
      diagramType: "architecture",
      projectContext: ctx,
    });
    expect(preview.hasProjectContext).toBe(true);
    expect(preview.projectContextSiblingCount).toBe(1);
    expect(preview.projectContextDiagramNames).toEqual(["Core Telemetry"]);
    expect(preview.hasProjectNotes).toBe(true);
    expect(preview.projectContextChars).toBeGreaterThan(100);
  });

  it("truncates oversized project context cleanly at maxChars", () => {
    const hugeCtx: ProjectContextPayload = {
      projectId: "p-1",
      projectName: "Huge",
      contextNotes: "A".repeat(20_000),
      siblingDiagrams: [],
    };
    const block = formatProjectContextBlock(hugeCtx, 600);
    expect(block.length).toBeLessThanOrEqual(600);
    expect(block).toContain("… (truncated)");
    expect(block.endsWith("--- END PROJECT CONTEXT ---")).toBe(true);
  });
});
