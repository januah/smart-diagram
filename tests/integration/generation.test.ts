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

/**
 * POST /generate and /refine must reject a job whose target diagram does not
 * exist. Without that guard the job is accepted (202) and fails later inside the
 * worker with a diagnostics code that blames the model, which sends the user
 * after the wrong cause (PRD §8: 404 for a missing resource).
 */
describe("generation job target validation (PRD §8)", () => {
  let app: Express;
  let db: TestDb;
  const missing = "00000000-0000-0000-0000-000000000000";

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_generation_targets");
    await cleanDatabase(db.pool);
    app = createTestApp();
    app.use(generationRouter);
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  it("returns 404 for generate on an unknown diagram", async () => {
    const res = await request(app)
      .post(`/api/v1/diagrams/${missing}/generate`)
      .send({ prompt: "draw an architecture" })
      .expect(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("returns 404 for refine on an unknown diagram", async () => {
    const res = await request(app)
      .post(`/api/v1/diagrams/${missing}/refine`)
      .send({ instruction: "rename the database node" })
      .expect(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("still returns 400 for an empty prompt before checking the diagram", async () => {
    // Input validation is the cheaper check and runs first; both are errors, but
    // the prompt case is a client bug worth naming precisely.
    const res = await request(app)
      .post(`/api/v1/diagrams/${missing}/generate`)
      .send({ prompt: "   " })
      .expect(400);
    expect(res.body.error.code).toBe("invalid_request");
  });

  it("accepts a job for a diagram that exists", async () => {
    const project = await request(app).post("/api/projects").send({ name: "Target project" }).expect(201);
    const diagram = await request(app)
      .post(`/api/projects/${project.body.id}/diagrams`)
      .send({ name: "d", type: "architecture" })
      .expect(201);
    const res = await request(app)
      .post(`/api/v1/diagrams/${diagram.body.id}/generate`)
      .send({ prompt: "draw an architecture" })
      .expect(202);
    expect(res.body.jobId).toBeTruthy();
    expect(res.body.diagramId).toBe(diagram.body.id);
  });
});