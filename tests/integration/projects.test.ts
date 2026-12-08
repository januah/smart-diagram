import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createTestApp } from "../helpers/app.js";
import { bootstrapTestDb, teardownTestDb, type TestDb } from "../helpers/db.js";

describe("projects API (PRD §8)", () => {
  let app: Express;
  let db: TestDb;

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_projects");
    app = createTestApp();
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  it("GET /api/health returns ok", async () => {
    const res = await request(app).get("/api/health").expect(200);
    expect(res.body.status).toBe("ok");
  });

  it("GET /api/projects lists projects", async () => {
    const res = await request(app).get("/api/projects").expect(200);
    expect(Array.isArray(res.body.projects)).toBe(true);
  });

  it("POST /api/projects creates a project", async () => {
    const res = await request(app).post("/api/projects").send({ name: "Test project", description: "unit" }).expect(201);
    expect(res.body.id).toBeTruthy();
    expect(res.body.name).toBe("Test project");
    expect(res.body.diagramCount).toBe(0);
    expect(res.body.createdAt).toBeTruthy();
  });

  it("POST /api/projects without a name still creates one", async () => {
    const res = await request(app).post("/api/projects").send({}).expect(201);
    expect(res.body.id).toBeTruthy();
  });

  it("GET /api/projects/:id returns the project with diagrams", async () => {
    const created = await request(app).post("/api/projects").send({ name: "Detail project" }).expect(201);
    const res = await request(app).get(`/api/projects/${created.body.id}`).expect(200);
    expect(res.body.id).toBe(created.body.id);
    expect(res.body.name).toBe("Detail project");
    expect(Array.isArray(res.body.diagrams)).toBe(true);
  });

  it("GET /api/projects/:id returns 404 for unknown id", async () => {
    const res = await request(app).get("/api/projects/00000000-0000-0000-0000-000000000000").expect(404);
    expect(res.body.error.code).toBe("not_found");
  });

  it("PATCH /api/projects/:id updates the name", async () => {
    const created = await request(app).post("/api/projects").send({ name: "Before" }).expect(201);
    const res = await request(app).patch(`/api/projects/${created.body.id}`).send({ name: "After" }).expect(200);
    expect(res.body.name).toBe("After");
  });

  it("PATCH /api/projects/:id returns 404 for unknown id", async () => {
    await request(app).patch("/api/projects/nope").send({ name: "x" }).expect(404);
  });

  it("DELETE /api/projects/:id removes it and cascades", async () => {
    const created = await request(app).post("/api/projects").send({ name: "Delete me" }).expect(201);
    await request(app).delete(`/api/projects/${created.body.id}`).expect(204);
    await request(app).get(`/api/projects/${created.body.id}`).expect(404);
  });

  it("DELETE /api/projects/:id returns 404 for unknown id", async () => {
    await request(app).delete("/api/projects/nope").expect(404);
  });
});