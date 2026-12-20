import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import type { DiagramDocument } from "@smart-diagram/shared";
import { createTestApp } from "../helpers/app.js";
import { bootstrapTestDb, teardownTestDb, type TestDb } from "../helpers/db.js";

describe("POST /api/v1/diagrams/:id/export — SQL script format", () => {
  let app: Express;
  let db: TestDb;

  beforeAll(async () => {
    db = await bootstrapTestDb("smart_diagram_test_sql_export");
    app = createTestApp();
  });

  afterAll(async () => {
    await teardownTestDb(db.pool);
  });

  it("exports an ERD as valid executable PostgreSQL DDL (verified against real Postgres 16)", async () => {
    const proj = await request(app).post("/api/v1/projects").send({ name: "AeroPay" }).expect(201);
    const diag = await request(app)
      .post(`/api/v1/projects/${proj.body.id}/diagrams`)
      .send({ name: "AeroPay Core Data Model", type: "erd" })
      .expect(201);

    const erdDoc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: proj.body.id, name: "AeroPay" },
      diagram: { id: diag.body.id, name: "AeroPay Core Data Model", type: "erd" },
      groups: [],
      nodes: [
        {
          id: "t-customers",
          label: "Customers",
          kind: "database",
          variant: {
            fields: [
              { name: "id", type: "uuid", key: "primary" },
              { name: "name", type: "text" },
              { name: "created_at", type: "timestamptz" },
            ],
          },
        },
        {
          id: "t-payouts",
          label: "Payouts",
          kind: "database",
          variant: {
            fields: [
              { name: "id", type: "uuid", key: "primary" },
              { name: "customer_id", type: "uuid", key: "foreign" },
              { name: "currency", type: "char(3)" },
              { name: "amount", type: "numeric(12,2)" },
            ],
          },
        },
        {
          id: "t-idem",
          label: "Idempotency Keys",
          kind: "database",
          variant: {
            fields: [
              { name: "key", type: "varchar(128)", key: "primary" },
              { name: "payout_id", type: "uuid", key: "foreign" },
            ],
          },
        },
        {
          id: "t-tags",
          label: "Tags",
          kind: "database",
          variant: {
            fields: [
              { name: "id", type: "uuid", key: "primary" },
              { name: "label", type: "varchar(64)" },
            ],
          },
        },
        {
          id: "t-self",
          label: "Categories",
          kind: "database",
          variant: {
            fields: [
              { name: "id", type: "uuid", key: "primary" },
              { name: "name", type: "text" },
            ],
          },
        },
      ],
      edges: [
        { id: "e1", source: "t-customers", target: "t-payouts", label: "places", variant: { cardinality: "1:N" } },
        { id: "e2", source: "t-payouts", target: "t-idem", label: "reserved", variant: { cardinality: "1:1" } },
        { id: "e3", source: "t-payouts", target: "t-tags", label: "tagged", variant: { cardinality: "N:M" } },
        { id: "e4", source: "t-self", target: "t-self", label: "parent", variant: { cardinality: "1:N" } },
      ],
      layout: { pins: [], direction: "LR" },
      warnings: [],
      assumptions: [],
    };

    await request(app).post(`/api/v1/diagrams/${diag.body.id}/revisions`).send({ document: erdDoc }).expect(201);

    const res = await request(app)
      .post(`/api/v1/diagrams/${diag.body.id}/export`)
      .send({ format: "sql", sqlDialect: "postgresql" })
      .expect(200);

    expect(res.headers["content-type"]).toContain("application/sql");
    expect(res.headers["content-disposition"]).toContain("AeroPay-Core-Data-Model.sql");
    const sqlText = res.text;

    // Strip wrapping BEGIN/COMMIT so we can execute cleanly inside an isolated schema transaction.
    const bodySql = sqlText.replace(/^\s*(BEGIN|COMMIT);\s*$/gm, "");
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("CREATE SCHEMA test_erd_exec");
      await client.query("SET LOCAL search_path TO test_erd_exec");
      await client.query(bodySql);

      const { rows } = await client.query<{ tablename: string }>(
        "SELECT tablename FROM pg_tables WHERE schemaname = 'test_erd_exec' ORDER BY tablename",
      );
      expect(rows.map((r) => r.tablename)).toEqual([
        "categories",
        "customers",
        "idempotency_keys",
        "payout_tags",
        "payouts",
        "tags",
      ]);
      await client.query("ROLLBACK");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }

    // MySQL & SQLite variants also succeed with 200.
    const mysqlRes = await request(app)
      .post(`/api/v1/diagrams/${diag.body.id}/export`)
      .send({ format: "sql", sqlDialect: "mysql" })
      .expect(200);
    expect(mysqlRes.text).toContain("ENGINE=InnoDB");

    const sqliteRes = await request(app)
      .post(`/api/v1/diagrams/${diag.body.id}/export`)
      .send({ format: "sql", sqlDialect: "sqlite" })
      .expect(200);
    expect(sqliteRes.text).toContain("PRAGMA foreign_keys = ON;");
  });

  it("rejects SQL export on non-ERD diagrams with 400 invalid_request", async () => {
    const proj = await request(app).post("/api/v1/projects").send({ name: "ArchProj" }).expect(201);
    const diag = await request(app)
      .post(`/api/v1/projects/${proj.body.id}/diagrams`)
      .send({ name: "System Arch", type: "architecture" })
      .expect(201);
    await request(app)
      .post(`/api/v1/diagrams/${diag.body.id}/revisions`)
      .send({
        document: {
          schemaVersion: 1,
          project: { id: proj.body.id, name: "ArchProj" },
          diagram: { id: diag.body.id, name: "System Arch", type: "architecture" },
          groups: [],
          nodes: [{ id: "n1", label: "API", kind: "service" }],
          edges: [],
          layout: { pins: [], direction: "LR" },
          warnings: [],
          assumptions: [],
        },
      })
      .expect(201);

    const res = await request(app)
      .post(`/api/v1/diagrams/${diag.body.id}/export`)
      .send({ format: "sql" })
      .expect(400);
    expect(res.body.error.code).toBe("invalid_request");
  });
});
