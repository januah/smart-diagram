import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createTestApp } from "../helpers/app.js";
import { bootstrapTestDb, cleanDatabase, teardownTestDb, type TestDb } from "../helpers/db.js";
import type { DiagramDocument } from "@smart-diagram/shared";

/**
 * Layout pins (PRD FR-04: user-pinned positions persist across re-layout).
 * The editor writes pins into document.layout.pins when a node is dragged;
 * this pins the server contract: pins survive a save -> read round-trip and
 * are stored verbatim in the revision document.
 */
describe("layout pins round-trip (PRD FR-04)", () => {
  let app: Express;
  let db: TestDb;

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_pins");
    await cleanDatabase(db.pool);
    app = createTestApp();
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  function baseDocument(projectId: string, diagramId: string): DiagramDocument {
    return {
      schemaVersion: 1,
      project: { id: projectId, name: "P" },
      diagram: { id: diagramId, type: "architecture", name: "D" },
      groups: [],
      nodes: [
        { id: "n-api", label: "API", kind: "service" },
        { id: "n-db", label: "Database", kind: "database" },
      ],
      edges: [{ id: "e-1", source: "n-api", target: "n-db", directed: true }],
      layout: { pins: [], direction: "LR" },
      warnings: [],
      assumptions: [],
    };
  }

  it("persists user pins through save and read", async () => {
    const project = await request(app).post("/api/v1/projects").send({ name: "Pin test" }).expect(201);
    const diagram = await request(app)
      .post(`/api/v1/projects/${project.body.id}/diagrams`)
      .send({ name: "d", type: "architecture" })
      .expect(201);
    const diagramId = diagram.body.id;

    const pins = [
      { nodeId: "n-api", x: 320, y: 120 },
      { nodeId: "n-db", x: 640, y: 40 },
    ];
    const saved = await request(app)
      .post(`/api/v1/diagrams/${diagramId}/revisions`)
      .send({ document: baseDocument(project.body.id, diagramId) })
      .expect(201);
    void saved;

    const withPins: DiagramDocument = {
      ...baseDocument(project.body.id, diagramId),
      layout: { pins, direction: "LR" },
    };
    await request(app)
      .post(`/api/v1/diagrams/${diagramId}/revisions`)
      .send({ document: withPins })
      .expect(201);

    const readBack = await request(app).get(`/api/v1/diagrams/${diagramId}/revisions/2`).expect(200);
    expect(readBack.body.document.layout.pins).toEqual(pins);
  });
});