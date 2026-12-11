/**
 * FR-15 templates + icon library API routes (PRD §8).
 *
 * GET /api/v1/templates (+ legacy /api/templates) — catalog summaries,
 * searchable by q and category; GET /templates/:id returns the document
 * skeleton; GET /icons returns the searchable icon library.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createTestApp } from "../helpers/app.js";
import { bootstrapTestDb, teardownTestDb, type TestDb } from "../helpers/db.js";

describe("templates API (FR-15)", () => {
  let app: Express;
  let db: TestDb;

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_templates");
    app = createTestApp();
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  it("GET /api/v1/templates lists the full catalog under both prefixes", async () => {
    const v1 = await request(app).get("/api/v1/templates").expect(200);
    const legacy = await request(app).get("/api/templates").expect(200);
    expect(Array.isArray(v1.body.templates)).toBe(true);
    expect(v1.body.templates.length).toBeGreaterThanOrEqual(7);
    expect(legacy.body.templates.length).toBe(v1.body.templates.length);
    const ids = v1.body.templates.map((t: { id: string }) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("GET /api/v1/templates?q= filters by keyword", async () => {
    const res = await request(app).get("/api/v1/templates?q=aws").expect(200);
    expect(res.body.templates.length).toBeGreaterThan(0);
    expect(res.body.templates.every((t: { category: string }) => t.category === "aws")).toBe(true);
  });

  it("GET /api/v1/templates?category= filters by category", async () => {
    const res = await request(app).get("/api/v1/templates?category=database").expect(200);
    expect(res.body.templates.length).toBeGreaterThan(0);
    expect(res.body.templates.every((t: { category: string }) => t.category === "database")).toBe(true);
  });

  it("GET /api/v1/templates/:id returns the document skeleton", async () => {
    const res = await request(app).get("/api/v1/templates/generic-three-tier").expect(200);
    expect(res.body.template.id).toBe("generic-three-tier");
    expect(res.body.template.document.diagram.type).toBe("architecture");
    expect(res.body.template.document.nodes.length).toBeGreaterThan(0);
  });

  it("GET /api/v1/templates/:id 404s for unknown ids", async () => {
    const res = await request(app).get("/api/v1/templates/no-such-template").expect(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("GET /api/v1/icons returns the searchable icon library", async () => {
    const all = await request(app).get("/api/v1/icons").expect(200);
    expect(Array.isArray(all.body.icons)).toBe(true);
    expect(all.body.icons.length).toBeGreaterThan(0);

    const search = await request(app).get("/api/v1/icons?q=database").expect(200);
    expect(search.body.icons.some((i: { id: string }) => i.id === "data:database")).toBe(true);

    const byCategory = await request(app).get("/api/v1/icons?category=security").expect(200);
    expect(byCategory.body.icons.length).toBeGreaterThan(0);
    expect(byCategory.body.icons.every((i: { category: string }) => i.category === "security")).toBe(true);
  });

  it("templates round-trip through the diagram lifecycle", async () => {
    // Create a project + diagram, save a template-backed document, read it back.
    const project = await request(app).post("/api/projects").send({ name: "Template target" }).expect(201);
    const diagram = await request(app)
      .post(`/api/projects/${project.body.id}/diagrams`)
      .send({ name: "From template", type: "architecture" })
      .expect(201);
    const tpl = await request(app).get("/api/v1/templates/aws-multi-az").expect(200);
    const document = { ...tpl.body.template.document };
    document.project = { id: project.body.id, name: "" };
    document.diagram = { ...document.diagram, id: diagram.body.id };
    const saved = await request(app)
      .post(`/api/diagrams/${diagram.body.id}/revisions`)
      .send({ document, changeSummary: "template test", source: "template" })
      .expect(201);
    expect(saved.body.revision.id).toBeTruthy();
    expect(saved.body.diagram.id).toBe(diagram.body.id);
    const readBack = await request(app).get(`/api/diagrams/${diagram.body.id}`).expect(200);
    expect(readBack.body.latestRevisionId).toBeTruthy();
  });
});
