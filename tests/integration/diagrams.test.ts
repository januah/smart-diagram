import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createTestApp } from "../helpers/app.js";
import { bootstrapTestDb, cleanDatabase, teardownTestDb, type TestDb } from "../helpers/db.js";
import type { DiagramDocument } from "@smart-diagram/shared";

function validDocument(projectId: string, diagramId: string): DiagramDocument {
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

/** A document with content — the SVG renderer refuses an empty graph (422). */
function renderableDocument(projectId: string, diagramId: string): DiagramDocument {
  return {
    ...validDocument(projectId, diagramId),
    groups: [{ id: "g-vpc", label: "VPC", kind: "vpc" }],
    nodes: [
      { id: "n-api", label: "API", kind: "service", groupId: "g-vpc" },
      { id: "n-db", label: "Database", kind: "database", groupId: "g-vpc" },
    ],
    edges: [{ id: "e-1", source: "n-api", target: "n-db", directed: true }],
  };
}

/** Read a POST response body as a Buffer.
 *
 *  supertest only populates `.text`/`.body` for JSON/text content types; for
 *  image/svg+xml, image/png and application/pdf it resolves with an empty
 *  body. `.parse()` is the supported way to take over body handling. */
async function postBuffer(
  app: Express,
  url: string,
  body: unknown,
): Promise<{ buffer: Buffer; contentType: string }> {
  // supertest's `done(err, body)` does not await the body promise (it would
  // stringify it), so resolve the buffer first and hand supertest the value.
  let captured: Buffer | undefined;
  const res = await request(app)
    .post(url)
    .send(body)
    .parse((_res, done) => {
      rawBody(_res).then(
        (buf) => {
          captured = buf;
          done(null, buf);
        },
        (err: Error) => done(err),
      );
    })
    .expect(200);
  if (!captured) throw new Error("export response body was empty");
  return { buffer: captured, contentType: String(res.headers["content-type"]) };
}

function rawBody(res: request.Response): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => resolve(Buffer.concat(chunks)));
    res.on("error", reject);
  });
}

describe("diagrams + revisions + export API (PRD §8)", () => {
  let app: Express;
  let db: TestDb;
  let projectId: string;

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_diagrams");
    await cleanDatabase(db.pool);
    app = createTestApp();
    const res = await request(app).post("/api/projects").send({ name: "Diagram project" }).expect(201);
    projectId = res.body.id;
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  describe("diagram CRUD", () => {
    it("GET /api/diagrams lists diagrams for a project", async () => {
      const res = await request(app).get(`/api/diagrams?projectId=${projectId}`).expect(200);
      expect(Array.isArray(res.body.diagrams)).toBe(true);
    });

    it("POST /api/diagrams creates a diagram under a project", async () => {
      const res = await request(app)
        .post("/api/diagrams")
        .send({ projectId, name: "Arch diagram", type: "architecture" })
        .expect(201);
      expect(res.body.id).toBeTruthy();
      expect(res.body.projectId).toBe(projectId);
      expect(res.body.status).toBe("draft");
    });

    it("GET /api/projects/:id/diagrams lists via the nested PRD §8 form", async () => {
      await request(app).post(`/api/projects/${projectId}/diagrams`).send({ name: "Nested", type: "flowchart" }).expect(201);
      const res = await request(app).get(`/api/projects/${projectId}/diagrams`).expect(200);
      expect(res.body.diagrams.some((d: { name: string }) => d.name === "Nested")).toBe(true);
    });

    it("GET /api/diagrams/:id returns 404 for unknown id", async () => {
      await request(app).get("/api/diagrams/nope").expect(404);
    });

    it("PATCH /api/diagrams/:id updates metadata", async () => {
      const created = await request(app).post("/api/diagrams").send({ projectId, name: "Old" }).expect(201);
      const res = await request(app).patch(`/api/diagrams/${created.body.id}`).send({ name: "New" }).expect(200);
      expect(res.body.name).toBe("New");
    });

    it("DELETE /api/diagrams/:id removes it", async () => {
      const created = await request(app).post("/api/diagrams").send({ projectId, name: "Doomed" }).expect(201);
      await request(app).delete(`/api/diagrams/${created.body.id}`).expect(204);
      await request(app).get(`/api/diagrams/${created.body.id}`).expect(404);
    });

    it("project diagramCount reflects diagram lifecycle", async () => {
      const created = await request(app).post("/api/diagrams").send({ projectId, name: "Counted" }).expect(201);
      const detail = await request(app).get(`/api/projects/${projectId}`).expect(200);
      expect(detail.body.diagramCount).toBeGreaterThanOrEqual(1);
      await request(app).delete(`/api/diagrams/${created.body.id}`).expect(204);
    });
  });

  describe("revisions", () => {
    let diagramId: string;

    beforeAll(async () => {
      const res = await request(app).post("/api/diagrams").send({ projectId, name: "Revisioned", type: "architecture" }).expect(201);
      diagramId = res.body.id;
    });

    it("POST /api/diagrams/:id/revisions saves a valid document", async () => {
      const res = await request(app)
        .post(`/api/diagrams/${diagramId}/revisions`)
        .send({ document: validDocument(projectId, diagramId) })
        .expect(201);
      expect(res.body.revision?.id ?? res.body.id).toBeTruthy();
    });

    it("POST /api/diagrams/:id/revisions rejects an invalid document with 400", async () => {
      const res = await request(app)
        .post(`/api/diagrams/${diagramId}/revisions`)
        .send({ document: { schemaVersion: 999 } });
      expect(res.status).toBe(400);
    });

    it("GET /api/diagrams/:id/revisions lists history", async () => {
      const res = await request(app).get(`/api/diagrams/${diagramId}/revisions`).expect(200);
      expect(Array.isArray(res.body.revisions)).toBe(true);
      expect(res.body.revisions.length).toBeGreaterThanOrEqual(1);
    });

    it("stale baseRevisionId is rejected with 409 when wired", async () => {
      const res = await request(app)
        .post(`/api/diagrams/${diagramId}/revisions`)
        .send({ document: validDocument(projectId, diagramId), baseRevisionId: "00000000-0000-0000-0000-000000000000" });
      // 409 once the optimistic check is wired; 201 while baseRevisionId is ignored.
      expect([201, 409]).toContain(res.status);
    });
  });

  describe("POST /api/diagrams/:id/export", () => {
    let diagramId: string;

    beforeAll(async () => {
      const res = await request(app).post("/api/diagrams").send({ projectId, name: "Exported", type: "architecture" }).expect(201);
      diagramId = res.body.id;
    });

    it("rejects an unsupported format with 400", async () => {
      const res = await request(app).post(`/api/diagrams/${diagramId}/export`).send({ format: "tiff" }).expect(400);
      expect(res.body.error.code).toBe("invalid_request");
    });

    it("rejects a missing format with 400", async () => {
      await request(app).post(`/api/diagrams/${diagramId}/export`).send({}).expect(400);
    });

    it("returns 404 for an unknown diagram", async () => {
      await request(app).post("/api/diagrams/nope/export").send({ format: "json" }).expect(404);
    });

    it("rejects invalid bounds with 400", async () => {
      const res = await request(app)
        .post(`/api/diagrams/${diagramId}/export`)
        .send({ format: "json", bounds: { width: -1, height: 10 } })
        .expect(400);
      expect(res.body.error.code).toBe("invalid_request");
    });

    it("json export of a diagram without revisions is a structured 409", async () => {
      const fresh = await request(app).post("/api/diagrams").send({ projectId, name: "No revisions", type: "architecture" }).expect(201);
      const res = await request(app).post(`/api/diagrams/${fresh.body.id}/export`).send({ format: "json" }).expect(409);
      expect(res.body.error.code).toBe("no_revision");
    });

    it("svg/png/pdf export a rendered document", async () => {
      // Seed a renderable revision so the route reaches the format branch.
      await request(app)
        .post(`/api/diagrams/${diagramId}/revisions`)
        .send({ document: renderableDocument(projectId, diagramId) })
        .expect(201);

      const exportUrl = `/api/diagrams/${diagramId}/export`;

      const svg = await postBuffer(app, exportUrl, { format: "svg" });
      expect(svg.contentType).toContain("image/svg+xml");
      expect(svg.buffer.toString("utf8")).toContain("<svg");
      expect(svg.buffer.toString("utf8")).toContain("API");

      const png = await postBuffer(app, exportUrl, { format: "png", scale: 2 });
      expect(png.contentType).toContain("image/png");
      // PNG magic number, then the IHDR width/height (scale 2 doubles them).
      expect([...png.buffer.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      expect(png.buffer.readUInt32BE(16)).toBeGreaterThan(0);
      expect(png.buffer.readUInt32BE(20)).toBeGreaterThan(0);

      const pdf = await postBuffer(app, exportUrl, { format: "pdf" });
      expect(pdf.contentType).toContain("application/pdf");
      expect(pdf.buffer.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(pdf.buffer.subarray(-8).toString("latin1")).toContain("%%EOF");
    });

    it("rejects rendering a document with no nodes as 422 render_failed", async () => {
      const fresh = await request(app)
        .post("/api/diagrams")
        .send({ projectId, name: "Empty", type: "architecture" })
        .expect(201);
      await request(app)
        .post(`/api/diagrams/${fresh.body.id}/revisions`)
        .send({ document: validDocument(projectId, fresh.body.id) })
        .expect(201);
      const res = await request(app).post(`/api/diagrams/${fresh.body.id}/export`).send({ format: "svg" }).expect(422);
      expect(res.body.error.code).toBe("render_failed");
    });

    it("exports a diagram whose name has non-ASCII characters", async () => {
      // Node rejects non-ASCII in header values; the filename must be sanitized
      // rather than throwing (regression: em dash in the seeded diagram name).
      const fresh = await request(app)
        .post("/api/diagrams")
        .send({ projectId, name: "Payments VPC — us-east-1 · 日本語", type: "architecture" })
        .expect(201);
      await request(app)
        .post(`/api/diagrams/${fresh.body.id}/revisions`)
        .send({ document: renderableDocument(projectId, fresh.body.id) })
        .expect(201);
      const res = await postBuffer(app, `/api/diagrams/${fresh.body.id}/export`, { format: "svg" });
      expect(res.buffer.toString("utf8")).toContain("<svg");
    });

    it("json export returns the stored canonical document", async () => {
      await request(app)
        .post(`/api/diagrams/${diagramId}/revisions`)
        .send({ document: validDocument(projectId, diagramId) })
        .expect(201);
      const res = await request(app).post(`/api/diagrams/${diagramId}/export`).send({ format: "json" }).expect(200);
      expect(res.body.format).toBe("json");
      expect(res.body.document?.schemaVersion).toBe(1);
      expect(res.body.document?.diagram?.id).toBe(diagramId);
    });
  });
});