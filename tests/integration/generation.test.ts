import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createTestApp } from "../helpers/app.js";
import { bootstrapTestDb, cleanDatabase, teardownTestDb, type TestDb } from "../helpers/db.js";
import { generationRouter } from "../../apps/api/src/routes/generation.js";

/**
 * POST /api/v1/diagrams/:id/apply maps domain errors from the revisions repo to
 * contract statuses (404 unknown diagram, 409 stale baseRevisionId). The route
 * identifies those errors with `instanceof`, so this suite fails if that
 * mapping ever regresses to a string-name comparison.
 */
describe("generation apply route error mapping (PRD §8)", () => {
  let app: Express;
  let db: TestDb;

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_generation");
    await cleanDatabase(db.pool);
    app = createTestApp();
    // Routers register their own full paths (see apps/api/src/paths.ts), so
    // generationRouter is mounted at the app root here, as in server.ts.
    app.use(generationRouter);
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  const validDocument = (projectId: string, diagramId: string) => ({
    schemaVersion: 1,
    project: { id: projectId, name: "Test project" },
    diagram: { id: diagramId, type: "architecture", name: "Test diagram" },
    groups: [],
    nodes: [],
    edges: [],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
  });

  it("returns 404 when the diagram does not exist", async () => {
    const res = await request(app)
      .post("/api/v1/diagrams/00000000-0000-0000-0000-000000000000/apply")
      .send({ document: validDocument("p1", "d1") })
      .expect(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("returns 400 when the proposed document fails validation", async () => {
    const project = await request(app).post("/api/projects").send({ name: "Apply project" }).expect(201);
    const res = await request(app)
      .post(`/api/v1/diagrams/${project.body.id}/apply`)
      .send({ document: { schemaVersion: 1, nodes: "not-an-array" } })
      .expect(400);
    expect(res.body.error.code).toBe("validation_failed");
  });

  it("returns the same validation_failed code from the revisions route", async () => {
    // Both save-boundary routes must report the same error code so clients can
    // branch on one value (PRD §8 standard errors).
    const project = await request(app).post("/api/projects").send({ name: "Revisions project" }).expect(201);
    const diagram = await request(app)
      .post(`/api/projects/${project.body.id}/diagrams`)
      .send({ name: "d", type: "architecture" })
      .expect(201);
    const res = await request(app)
      .post(`/api/v1/diagrams/${diagram.body.id}/revisions`)
      .send({ document: { schemaVersion: 1, nodes: "not-an-array" } })
      .expect(400);
    expect(res.body.error.code).toBe("validation_failed");
  });

  it("returns 409 when baseRevisionId does not match the current revision", async () => {
    const project = await request(app).post("/api/projects").send({ name: "Stale project" }).expect(201);
    const diagram = await request(app)
      .post(`/api/projects/${project.body.id}/diagrams`)
      .send({ name: "d", type: "architecture" })
      .expect(201);
    const diagramId = diagram.body.id;

    // rev 1: no base, so the check is skipped and it becomes current.
    const first = await request(app)
      .post(`/api/diagrams/${diagramId}/revisions`)
      .send({ document: validDocument(project.body.id, diagramId) })
      .expect(201);
    const firstRevisionId = first.body.revision.id;

    // rev 2: based on rev 1, so it succeeds and becomes current.
    await request(app)
      .post(`/api/diagrams/${diagramId}/revisions`)
      .send({ document: validDocument(project.body.id, diagramId), baseRevisionId: firstRevisionId })
      .expect(201);

    // Writing again against the now-superseded rev 1 must be rejected, never
    // silently overwrite the newer revision.
    const res = await request(app)
      .post(`/api/v1/diagrams/${diagramId}/apply`)
      .send({ document: validDocument(project.body.id, diagramId), baseRevisionId: firstRevisionId })
      .expect(409);
    expect(res.body.error.code).toBe("stale_revision");
  });
});