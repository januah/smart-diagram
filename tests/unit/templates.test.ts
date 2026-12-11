/**
 * FR-15 template catalog + icon library integrity tests.
 *
 * Templates are canonical documents, so every skeleton must survive the same
 * boundary validation the API enforces (schema + type semantics). Ids must be
 * unique within each template, every edge/group reference must resolve, and
 * the search helpers must behave.
 */
import { describe, it, expect } from "vitest";
import { validateDocument } from "../../apps/api/src/validation.js";
import {
  applyTemplate,
  getTemplate,
  searchIcons,
  searchTemplates,
  templateCatalog,
  ICON_LIBRARY,
  ICON_CATEGORIES,
  TEMPLATE_CATEGORIES,
  type DiagramDocument,
} from "@smart-diagram/shared";

describe("template catalog (FR-15)", () => {
  it("covers every PRD category", () => {
    const categories = new Set(templateCatalog.map((t) => t.category));
    for (const category of TEMPLATE_CATEGORIES) {
      expect(categories.has(category)).toBe(true);
    }
  });

  it("exposes all seven PRD template families", () => {
    // PRD FR-15: AWS, Azure, GCP, generic architecture, microservices,
    // workflows and database schemas.
    expect(templateCatalog.length).toBeGreaterThanOrEqual(7);
    const ids = templateCatalog.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("every template document passes schema + semantic validation", () => {
    for (const summary of templateCatalog) {
      const def = getTemplate(summary.id);
      const result = validateDocument(def.document);
      expect(result.valid, `${summary.id}: ${JSON.stringify(result.errors)}`).toBe(true);
    }
  });

  it("every template has unique node/group/edge ids and resolvable references", () => {
    for (const summary of templateCatalog) {
      const doc = getTemplate(summary.id).document;
      const nodeIds = doc.nodes.map((n) => n.id);
      const groupIds = doc.groups.map((g) => g.id);
      expect(new Set(nodeIds).size, `${summary.id} node ids`).toBe(nodeIds.length);
      expect(new Set(groupIds).size, `${summary.id} group ids`).toBe(groupIds.length);

      const knownGroups = new Set(groupIds);
      const knownNodes = new Set(nodeIds);
      for (const n of doc.nodes) {
        if (n.groupId) expect(knownGroups.has(n.groupId), `${summary.id} node ${n.id} group`).toBe(true);
      }
      for (const g of doc.groups) {
        if (g.parentId) expect(knownGroups.has(g.parentId), `${summary.id} group ${g.id} parent`).toBe(true);
      }
      for (const e of doc.edges) {
        expect(knownNodes.has(e.source), `${summary.id} edge ${e.id} source`).toBe(true);
        expect(knownNodes.has(e.target), `${summary.id} edge ${e.id} target`).toBe(true);
      }
    }
  });

  it("node icons resolve against the icon library", () => {
    const iconIds = new Set(ICON_LIBRARY.map((i) => i.id));
    for (const summary of templateCatalog) {
      const doc = getTemplate(summary.id).document;
      for (const n of doc.nodes) {
        if (n.icon) expect(iconIds.has(n.icon), `${summary.id} node ${n.id} icon ${n.icon}`).toBe(true);
      }
    }
  });

  it("searchTemplates matches name, keywords and category", () => {
    expect(searchTemplates("").length).toBe(templateCatalog.length);
    expect(searchTemplates("aws").some((t) => t.id === "aws-multi-az")).toBe(true);
    expect(searchTemplates("erd").some((t) => t.diagramType === "erd")).toBe(true);
    expect(searchTemplates("hub-and-spoke").some((t) => t.id === "azure-hub-spoke")).toBe(true);
    expect(searchTemplates("zzz-no-match").length).toBe(0);
    expect(searchTemplates("", "workflow").every((t) => t.category === "workflow")).toBe(true);
  });

  it("getTemplate throws on unknown ids", () => {
    expect(() => getTemplate("does-not-exist")).toThrow();
  });

  it("applyTemplate stamps the target project and diagram id", () => {
    const doc: DiagramDocument = applyTemplate("generic-three-tier", {
      projectId: "p-x",
      diagramId: "d-y",
      name: "My architecture",
    });
    expect(doc.project.id).toBe("p-x");
    expect(doc.diagram.id).toBe("d-y");
    expect(doc.diagram.name).toBe("My architecture");
    // Template name is the default when none is given.
    const defaulted = applyTemplate("generic-three-tier", { projectId: "p-x", diagramId: "d-y" });
    expect(defaulted.diagram.name).toBe("Generic three-tier architecture");
    // The stamped document is still schema-valid.
    expect(validateDocument(doc).valid).toBe(true);
  });
});

describe("icon library (FR-15)", () => {
  it("has unique ids and valid categories", () => {
    const ids = ICON_LIBRARY.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const i of ICON_LIBRARY) {
      expect(ICON_CATEGORIES).toContain(i.category);
      expect(i.path.length).toBeGreaterThan(0);
    }
  });

  it("searchIcons matches id, label and keywords", () => {
    expect(searchIcons("").length).toBe(ICON_LIBRARY.length);
    expect(searchIcons("database").some((i) => i.id === "data:database")).toBe(true);
    expect(searchIcons("serverless")).not.toHaveLength(0);
    expect(searchIcons("zzz-no-match").length).toBe(0);
    expect(searchIcons("", "security").every((i) => i.category === "security")).toBe(true);
  });
});
