import { describe, expect, it } from "vitest";
import {
  documentToExcalidraw,
  type DiagramDocument,
  type ExcalidrawLinearElement,
  type ExcalidrawScene,
  type ExcalidrawTextElement,
} from "@smart-diagram/shared";
import { renderDocumentToExcalidraw } from "../../apps/api/src/exports/excalidraw.js";

function parseScene(json: string): ExcalidrawScene {
  const scene = JSON.parse(json) as ExcalidrawScene;
  expect(scene.type).toBe("excalidraw");
  expect(scene.version).toBe(2);
  expect(Array.isArray(scene.elements)).toBe(true);
  expect(scene.appState.viewBackgroundColor).toBe("#FFFFFF");
  expect(scene.files).toEqual({});
  return scene;
}

describe("Excalidraw v2 export", () => {
  it("exports architecture diagrams with nested groups, bindings, edge styles, pins, and determinism", async () => {
    const doc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p-1", name: "Platform" },
      diagram: { id: "d-1", type: "architecture", name: "VPC" },
      groups: [
        { id: "g-region", label: "us-east-1", kind: "region" },
        { id: "g-vpc", label: "App VPC", kind: "vpc", parentId: "g-region" },
      ],
      nodes: [
        { id: "n-api", label: "API Service", subtitle: "Node 22", kind: "service", groupId: "g-vpc" },
        { id: "n-db", label: "Primary DB", kind: "database", groupId: "g-vpc" },
      ],
      edges: [
        { id: "e-sql", source: "n-api", target: "n-db", label: "SQL", style: "dashed", directed: true },
        { id: "e-peer", source: "n-db", target: "n-api", style: "solid", directed: false },
      ],
      layout: {
        direction: "LR",
        pins: [{ nodeId: "n-api", x: 320, y: 180 }],
      },
      warnings: [],
      assumptions: [],
    };

    const jsonA = await renderDocumentToExcalidraw(structuredClone(doc));
    const jsonB = await renderDocumentToExcalidraw(structuredClone(doc));
    expect(jsonA).toBe(jsonB);

    const scene = parseScene(jsonA);
    const byId = new Map(scene.elements.map((el) => [el.id, el]));

    // Groups exist and region paints before nested vpc.
    const regionIdx = scene.elements.findIndex((el) => el.id === "group:g-region");
    const vpcIdx = scene.elements.findIndex((el) => el.id === "group:g-vpc");
    expect(regionIdx).toBeGreaterThanOrEqual(0);
    expect(vpcIdx).toBeGreaterThan(regionIdx);

    // Pinned node moves relative to unpinned baseline.
    const unpinnedDoc = structuredClone(doc);
    unpinnedDoc.layout.pins = [];
    const unpinnedScene = parseScene(await renderDocumentToExcalidraw(unpinnedDoc));
    const apiPinned = byId.get("node:n-api")!;
    const apiUnpinned = unpinnedScene.elements.find((el) => el.id === "node:n-api")!;
    expect(apiPinned.x !== apiUnpinned.x || apiPinned.y !== apiUnpinned.y).toBe(true);

    // Bound text and arrow bindings exist.
    const apiText = byId.get("node:n-api:text") as ExcalidrawTextElement;
    expect(apiText.containerId).toBe("node:n-api");
    expect(apiText.text).toContain("API Service");
    expect(apiText.text).toContain("Node 22");
    expect(apiPinned.boundElements?.some((b) => b.id === "node:n-api:text" && b.type === "text")).toBe(true);
    expect(apiPinned.boundElements?.some((b) => b.id === "edge:e-sql" && b.type === "arrow")).toBe(true);

    const sqlArrow = byId.get("edge:e-sql") as ExcalidrawLinearElement;
    expect(sqlArrow.type).toBe("arrow");
    expect(sqlArrow.strokeStyle).toBe("dashed");
    expect(sqlArrow.endArrowhead).toBe("arrow");
    expect(sqlArrow.startBinding?.elementId).toBe("node:n-api");
    expect(sqlArrow.endBinding?.elementId).toBe("node:n-db");
    expect(sqlArrow.points[0]).toEqual([0, 0]);

    const sqlLabel = byId.get("edge:e-sql:text") as ExcalidrawTextElement;
    expect(sqlLabel.containerId).toBe("edge:e-sql");
    expect(sqlLabel.text).toBe("SQL");

    const peerArrow = byId.get("edge:e-peer") as ExcalidrawLinearElement;
    expect(peerArrow.endArrowhead).toBeNull();
  });

  it("exports sequence diagrams with participants, lifelines, fragments, replies, and self-calls", async () => {
    const doc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p-seq", name: "Payments" },
      diagram: { id: "d-seq", type: "sequence", name: "Checkout" },
      groups: [{ id: "g-auth", label: "Phase 1", kind: "boundary" }],
      nodes: [
        { id: "p-client", label: "Client", kind: "person", groupId: "g-auth" },
        { id: "p-api", label: "API", subtitle: "Edge", kind: "service", groupId: "g-auth" },
      ],
      edges: [
        { id: "m-1", source: "p-client", target: "p-api", label: "1. POST /pay", variant: { sequenceKind: "request" } },
        { id: "m-2", source: "p-api", target: "p-api", label: "2. Validate", variant: { sequenceKind: "request" } },
        { id: "m-3", source: "p-api", target: "p-client", label: "3. 200 OK", variant: { sequenceKind: "reply" } },
      ],
      layout: { direction: "TB", pins: [] },
      warnings: [],
      assumptions: [],
    };

    const scene = parseScene(await renderDocumentToExcalidraw(doc));
    const byId = new Map(scene.elements.map((el) => [el.id, el]));

    expect(byId.get("group:g-auth")?.type).toBe("rectangle");
    expect(byId.get("node:p-client")?.type).toBe("rectangle");
    expect(byId.get("lifeline:p-client")?.type).toBe("line");
    expect(byId.get("lifeline:p-client")?.strokeStyle).toBe("dashed");
    expect(byId.get("node-footer:p-api")?.type).toBe("rectangle");

    const m1 = byId.get("edge:m-1") as ExcalidrawLinearElement;
    const m2 = byId.get("edge:m-2") as ExcalidrawLinearElement;
    const m3 = byId.get("edge:m-3") as ExcalidrawLinearElement;
    expect(m1.strokeStyle).toBe("solid");
    expect(m1.y).toBeLessThan(m2.y);
    expect(m2.points.length).toBe(4);
    expect(m2.y).toBeLessThan(m3.y);
    expect(m3.strokeStyle).toBe("dashed");
    expect((byId.get("edge:m-3:text") as ExcalidrawTextElement).text).toBe("3. 200 OK");
  });

  it("exports ERD entities with fields and cardinality labels", async () => {
    const doc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p-erd", name: "Data" },
      diagram: { id: "d-erd", type: "erd", name: "Orders" },
      groups: [],
      nodes: [
        {
          id: "n-user",
          label: "users",
          kind: "database",
          variant: {
            fields: [
              { name: "id", type: "uuid", key: "primary" },
              { name: "email", type: "text" },
            ],
          },
        },
        {
          id: "n-order",
          label: "orders",
          kind: "database",
          variant: {
            fields: [{ name: "user_id", type: "uuid", key: "foreign" }],
          },
        },
      ],
      edges: [
        { id: "e-rel", source: "n-user", target: "n-order", label: "places", variant: { cardinality: "1:N" } },
      ],
      layout: { direction: "LR", pins: [] },
      warnings: [],
      assumptions: [],
    };

    const scene = parseScene(await renderDocumentToExcalidraw(doc));
    const userText = scene.elements.find((el) => el.id === "node:n-user:text") as ExcalidrawTextElement;
    expect(userText.text).toContain("users");
    expect(userText.text).toContain("[PK] id: uuid");
    expect(userText.text).toContain("email: text");

    const orderText = scene.elements.find((el) => el.id === "node:n-order:text") as ExcalidrawTextElement;
    expect(orderText.text).toContain("[FK] user_id: uuid");

    const edgeText = scene.elements.find((el) => el.id === "edge:e-rel:text") as ExcalidrawTextElement;
    expect(edgeText.text).toBe("places (1:N)");
  });

  it("exports BPMN start/end events as ellipses and gateways as diamonds", async () => {
    const doc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p-bpmn", name: "Ops" },
      diagram: { id: "d-bpmn", type: "bpmn", name: "Approval" },
      groups: [{ id: "g-lane", label: "Manager", kind: "lane" }],
      nodes: [
        { id: "n-start", label: "Start", kind: "other", groupId: "g-lane", variant: { elementType: "startEvent" } },
        { id: "n-gw", label: "Approved?", kind: "other", groupId: "g-lane", variant: { elementType: "gateway", gatewayDirection: "xor" } },
        { id: "n-end", label: "Done", kind: "other", groupId: "g-lane", variant: { elementType: "endEvent" } },
      ],
      edges: [
        { id: "e-1", source: "n-start", target: "n-gw" },
        { id: "e-2", source: "n-gw", target: "n-end", label: "Yes" },
      ],
      layout: { direction: "LR", pins: [] },
      warnings: [],
      assumptions: [],
    };

    const scene = parseScene(await renderDocumentToExcalidraw(doc));
    const byId = new Map(scene.elements.map((el) => [el.id, el]));
    expect(byId.get("node:n-start")?.type).toBe("ellipse");
    expect(byId.get("node:n-gw")?.type).toBe("diamond");
    expect((byId.get("node:n-gw:text") as ExcalidrawTextElement).text).toContain("✕");
    expect(byId.get("node:n-end")?.type).toBe("ellipse");
    expect(byId.get("node:n-end")?.strokeWidth).toBe(3);

    // Client fallback without ELK layout should also emit valid scene.
    const fallback = documentToExcalidraw(doc);
    expect(fallback.type).toBe("excalidraw");
    expect(fallback.version).toBe(2);
    expect(fallback.elements.length).toBeGreaterThan(5);
  });
});
