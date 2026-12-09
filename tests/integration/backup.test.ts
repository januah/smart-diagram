import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { BackupEnvelope } from "@smart-diagram/shared";
import { createTestApp } from "../helpers/app.js";
import { bootstrapTestDb, teardownTestDb, type TestDb } from "../helpers/db.js";

describe("backup API (PRD §8: export/import backup and clear/delete controls)", () => {
  let app: Express;
  let db: TestDb;

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_backup");
    app = createTestApp();
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  /** Seed one project with one diagram and one revision through the public API,
   *  so the backup has real content to snapshot. */
  async function seedOneProject(): Promise<{ projectId: string; diagramId: string; revisionId: string }> {
    const project = await request(app).post("/api/projects").send({ name: "Backup test project" }).expect(201);
    const diagram = await request(app)
      .post(`/api/projects/${project.body.id}/diagrams`)
      .send({ name: "Backup test diagram", type: "architecture" })
      .expect(201);
    const revision = await request(app)
      .post(`/api/diagrams/${diagram.body.id}/revisions`)
      .send({
        document: {
          schemaVersion: 1,
          project: { id: project.body.id, name: "Backup test project" },
          diagram: { id: diagram.body.id, type: "architecture", name: "Backup test diagram" },
          groups: [],
          nodes: [],
          edges: [],
          layout: { pins: [], direction: "LR" },
          warnings: [],
          assumptions: [],
        },
      })
      .expect(201);
    return { projectId: project.body.id, diagramId: diagram.body.id, revisionId: revision.body.revision.id };
  }

  it("GET /api/v1/backup returns a valid envelope", async () => {
    const seeded = await seedOneProject();
    const res = await request(app).get("/api/v1/backup").expect(200);
    const envelope = res.body as BackupEnvelope;
    expect(envelope.format).toBe("smart-diagram-backup");
    expect(envelope.backupVersion).toBe(1);
    expect(envelope.projects.some((p) => p.id === seeded.projectId)).toBe(true);
    expect(envelope.diagrams.some((d) => d.id === seeded.diagramId)).toBe(true);
    expect(envelope.revisions.some((r) => r.id === seeded.revisionId)).toBe(true);
  });

  it("POST /api/v1/backup/restore is idempotent", async () => {
    const first = await request(app).get("/api/v1/backup").expect(200);
    const envelope = first.body as BackupEnvelope;

    const restore = await request(app).post("/api/v1/backup/restore").send(envelope).expect(200);
    expect(restore.body.revisionsInserted).toBe(0); // everything already exists
    expect(restore.body.skippedExisting.length).toBeGreaterThan(0);

    // A second restore of the same envelope must not duplicate anything.
    const second = await request(app).post("/api/v1/backup/restore").send(envelope).expect(200);
    expect(second.body.revisionsInserted).toBe(0);
  });

  it("POST /api/v1/backup/restore rejects a malformed envelope", async () => {
    const res = await request(app).post("/api/v1/backup/restore").send({ format: "nope" }).expect(400);
    expect(res.body.error.code).toBe("invalid_backup");
  });

  it("POST /api/v1/backup/restore rejects a revision document that fails schema validation", async () => {
    const first = await request(app).get("/api/v1/backup").expect(200);
    const envelope = first.body as BackupEnvelope;
    // Corrupt one revision document so the restore's validation step fails.
    const tampered = JSON.parse(JSON.stringify(envelope)) as BackupEnvelope;
    tampered.revisions[0]!.document = { schemaVersion: 1, project: {}, diagram: {} };
    const res = await request(app).post("/api/v1/backup/restore").send(tampered).expect(400);
    expect(res.body.error.code).toBe("invalid_backup");
    expect(res.body.error.message).toContain("schema validation");
  });

  it("DELETE /api/v1/backup/data requires the confirmation phrase", async () => {
    await request(app).delete("/api/v1/backup/data").send({}).expect(400);
    await request(app).delete("/api/v1/backup/data").send({ confirm: "yes" }).expect(400);
  });

  it("DELETE /api/v1/backup/data clears everything when confirmed", async () => {
    const seeded = await seedOneProject();
    const res = await request(app)
      .delete("/api/v1/backup/data")
      .send({ confirm: "DELETE ALL DATA" })
      .expect(200);
    expect(res.body.projectsDeleted).toBeGreaterThanOrEqual(1);
    expect(res.body.diagramsDeleted).toBeGreaterThanOrEqual(1);
    expect(res.body.revisionsDeleted).toBeGreaterThanOrEqual(1);

    // The database is now empty: the seeded project is gone.
    const after = await request(app).get(`/api/projects/${seeded.projectId}`).expect(404);
    expect(after.body.error.code).toBe("not_found");
  });
});
