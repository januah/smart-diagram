import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { TECH_STACK_COLUMNS, type BackupEnvelope, type DiagramDocument } from "@smart-diagram/shared";
import { createTestApp } from "../helpers/app.js";
import { bootstrapTestDb, teardownTestDb, type TestDb } from "../helpers/db.js";

describe("tech stack export & shared project context API", () => {
  let app: Express;
  let db: TestDb;

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_techstack_ctx");
    app = createTestApp();
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  async function seedDiagram(projectId: string, projectName: string, name: string, type: DiagramDocument["diagram"]["type"] = "layered") {
    const diag = await request(app)
      .post(`/api/v1/projects/${projectId}/diagrams`)
      .send({ name, type })
      .expect(201);
    const doc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: projectId, name: projectName },
      diagram: { id: diag.body.id, name, type },
      groups: [{ id: "g-data", label: "Data Tier", kind: "lane" }],
      nodes: [
        { id: "n-api", label: "Order API", subtitle: "Node.js", kind: "service" },
        { id: "n-db", label: "Order DB", subtitle: "PostgreSQL", kind: "database", groupId: "g-data" },
      ],
      edges: [{ id: "e-1", source: "n-api", target: "n-db", label: "SQL", directed: true }],
      layout: { pins: [], direction: "TB" },
      warnings: [],
      assumptions: [],
    };
    await request(app).post(`/api/v1/diagrams/${diag.body.id}/revisions`).send({ document: doc }).expect(201);
    return { id: diag.body.id as string, doc };
  }

  it("POST /api/v1/diagrams/:id/tech-stack returns deterministic summary and /export emits valid .xlsx with paragraph first", async () => {
    const proj = await request(app).post("/api/v1/projects").send({ name: "Commerce" }).expect(201);
    const diag = await seedDiagram(proj.body.id, "Commerce", "Order System");

    const tsRes = await request(app)
      .post(`/api/v1/diagrams/${diag.id}/tech-stack`)
      .send({ mode: "deterministic" })
      .expect(200);
    expect(tsRes.body.generatedBy).toBe("deterministic");
    expect(tsRes.body.rows).toHaveLength(2);
    expect(tsRes.body.summaryParagraph).toContain("Order System");

    const customSummary = {
      ...tsRes.body,
      summaryParagraph: "Edited executive paragraph summarizing the Commerce Order System.",
    };
    const xlsxRes = await request(app)
      .post(`/api/v1/diagrams/${diag.id}/tech-stack/export`)
      .send({ summary: customSummary })
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      })
      .expect(200);

    expect(xlsxRes.headers["content-type"]).toContain(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(xlsxRes.headers["content-disposition"]).toContain("Order-System-tech-stack.xlsx");

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.body as ArrayBuffer);
    const ws = wb.getWorksheet("Tech Stack Summary");
    expect(ws).toBeDefined();
    expect(ws!.getCell("A5").value).toBe(
      "Edited executive paragraph summarizing the Commerce Order System.",
    );
    expect([1, 2, 3, 4, 5, 6, 7].map((c) => ws!.getRow(8).getCell(c).value)).toEqual([
      ...TECH_STACK_COLUMNS,
    ]);
    expect(ws!.getRow(9).getCell(2).value).toBe("Order DB");
    expect(ws!.getRow(10).getCell(2).value).toBe("Order API");
  });

  it("persists project contextNotes, serves /projects/:id/context with strict sibling scoping, and preserves notes in backup", async () => {
    const p1 = await request(app)
      .post("/api/v1/projects")
      .send({ name: "Alpha", description: "Main platform" })
      .expect(201);
    const p2 = await request(app).post("/api/v1/projects").send({ name: "Beta" }).expect(201);

    const patched = await request(app)
      .patch(`/api/v1/projects/${p1.body.id}`)
      .send({ contextNotes: "AWS ap-southeast-1, PostgreSQL 16, strict TLS." })
      .expect(200);
    expect(patched.body.contextNotes).toBe("AWS ap-southeast-1, PostgreSQL 16, strict TLS.");

    const d1 = await seedDiagram(p1.body.id, "Alpha", "Auth Architecture");
    const d2 = await seedDiagram(p1.body.id, "Alpha", "Billing Flow");
    await seedDiagram(p2.body.id, "Beta", "Other Project Secret");

    const dArch = await seedDiagram(p1.body.id, "Alpha", "Archived Diagram");
    await request(app).patch(`/api/v1/diagrams/${dArch.id}`).send({ status: "archived" }).expect(200);

    const ctxRes = await request(app)
      .get(`/api/v1/projects/${p1.body.id}/context?excludeDiagramId=${encodeURIComponent(d2.id)}`)
      .expect(200);
    expect(ctxRes.body.contextNotes).toBe("AWS ap-southeast-1, PostgreSQL 16, strict TLS.");
    expect(ctxRes.body.projectDescription).toBe("Main platform");
    expect(ctxRes.body.siblingDiagrams.map((s: { id: string }) => s.id)).toEqual([d1.id]);

    // Verify backup preserves contextNotes
    const backup = (await request(app).get("/api/v1/backup").expect(200)).body as BackupEnvelope;
    const backedProject = backup.projects.find((p) => p.id === p1.body.id);
    expect(backedProject?.contextNotes).toBe("AWS ap-southeast-1, PostgreSQL 16, strict TLS.");

    await request(app).delete("/api/v1/backup/data").send({ confirm: "DELETE ALL DATA" }).expect(200);
    await request(app).post("/api/v1/backup/restore").send(backup).expect(200);

    const restored = await request(app).get(`/api/v1/projects/${p1.body.id}`).expect(200);
    expect(restored.body.contextNotes).toBe("AWS ap-southeast-1, PostgreSQL 16, strict TLS.");
  });
});
