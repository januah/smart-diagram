import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createTestApp } from "../helpers/app.js";
import { bootstrapTestDb, cleanDatabase, teardownTestDb, type TestDb } from "../helpers/db.js";

/**
 * The web API client (apps/web/src/api/client.ts) uses API_BASE='/api/v1' and
 * calls the PRD §8 top-level shapes: /models, /settings, /jobs/:id. These tests
 * pin that contract so a route rename cannot silently break the browser client.
 */
describe("PRD §8 client contract (web API_BASE = /api/v1)", () => {
  let app: Express;
  let db: TestDb;

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_client_contract");
    await cleanDatabase(db.pool);
    app = createTestApp();
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  it("serves /api/v1/health", async () => {
    await request(app).get("/api/v1/health").expect(200);
  });

  it("serves the project CRUD the client calls", async () => {
    const created = await request(app).post("/api/v1/projects").send({ name: "Client project" }).expect(201);
    expect(created.body.id).toBeTruthy();

    await request(app).get("/api/v1/projects").expect(200);
    await request(app).get(`/api/v1/projects/${created.body.id}`).expect(200);
    await request(app).patch(`/api/v1/projects/${created.body.id}`).send({ name: "Renamed" }).expect(200);
    await request(app).delete(`/api/v1/projects/${created.body.id}`).expect(204);
  });

  it("serves the diagram + revision + export paths the client calls", async () => {
    const project = await request(app).post("/api/v1/projects").send({ name: "Client diagrams" }).expect(201);
    const diagram = await request(app)
      .post(`/api/v1/projects/${project.body.id}/diagrams`)
      .send({ name: "d", type: "architecture" })
      .expect(201);
    const diagramId = diagram.body.id;

    await request(app).get(`/api/v1/diagrams?projectId=${project.body.id}`).expect(200);
    await request(app).get(`/api/v1/diagrams/${diagramId}`).expect(200);

    const saved = await request(app)
      .post(`/api/v1/diagrams/${diagramId}/revisions`)
      .send({ document: emptyDocument(project.body.id, diagramId) })
      .expect(201);
    const revisionId = saved.body.revision.id;

    await request(app).get(`/api/v1/diagrams/${diagramId}/revisions`).expect(200);
    await request(app).get(`/api/v1/diagrams/${diagramId}/revisions/1`).expect(200);
    await request(app).get(`/api/v1/diagrams/${diagramId}/revisions/${revisionId}`).expect(200);
    await request(app)
      .post(`/api/v1/diagrams/${diagramId}/restore`)
      .send({ revision: 1 })
      .expect(201);

    // generate/refine/apply are top-level /diagrams/:id/* per PRD §8.
    await request(app)
      .post(`/api/v1/diagrams/${diagramId}/apply`)
      .send({ document: emptyDocument(project.body.id, diagramId) })
      .expect(201);
  });

  it("serves /models and /settings at the top level", async () => {
    // /models proxies Ollama; 200 when reachable, 503 when not — either proves
    // the route exists (a missing route would be Express's 404).
    const models = await request(app).get("/api/v1/models");
    expect([200, 503]).toContain(models.status);

    await request(app).get("/api/v1/settings").expect(200);
    await request(app).patch("/api/v1/settings").send({ concurrency: 1 }).expect(200);
    await request(app).patch("/api/v1/settings").send({ concurrency: 999 }).expect(400);
  });

  it("serves the job status paths", async () => {
    // An unknown job id must be a structured 404, not Express's HTML 404.
    const res = await request(app).get("/api/v1/jobs/does-not-exist").expect(404);
    expect(res.body.error.code).toBe("not_found");
  });
});

function emptyDocument(projectId: string, diagramId: string) {
  return {
    schemaVersion: 1,
    project: { id: projectId, name: "Test project" },
    diagram: { id: diagramId, type: "architecture", name: "Test diagram" },
    groups: [],
    nodes: [],
    edges: [],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
  };
}