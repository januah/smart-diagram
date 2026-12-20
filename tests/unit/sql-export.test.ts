import { describe, expect, it } from "vitest";
import { documentToSql, getTemplate, type DiagramDocument } from "@smart-diagram/shared";

const AEROPAY_ERD: DiagramDocument = {
  schemaVersion: 1,
  project: { id: "p-aero", name: "AeroPay" },
  diagram: { id: "d-aero", name: "AeroPay Core Data Model", type: "erd" },
  groups: [],
  nodes: [
    {
      id: "t-events",
      label: "Settlement Events",
      kind: "database",
      variant: {
        fields: [
          { name: "id", type: "uuid", key: "primary" },
          { name: "payout_id", type: "uuid", key: "foreign" },
          { name: "event_type", type: "varchar" },
          { name: "kafka_offset", type: "bigint" },
          { name: "reconciled_at", type: "timestamptz" },
        ],
      },
    },
    {
      id: "t-idem",
      label: "Idempotency Keys",
      kind: "database",
      variant: {
        fields: [
          { name: "key", type: "varchar", key: "primary" },
          { name: "payout_id", type: "uuid", key: "foreign" },
          { name: "status", type: "varchar" },
          { name: "reserved_at", type: "timestamptz" },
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
          { name: "source_currency", type: "char(3)" },
          { name: "target_currency", type: "char(3)" },
          { name: "amount", type: "numeric(12,2)" },
          { name: "status", type: "varchar" },
          { name: "created_at", type: "timestamptz" },
        ],
      },
    },
    {
      id: "t-customers",
      label: "Customers",
      kind: "database",
      variant: {
        fields: [
          { name: "id", type: "uuid", key: "primary" },
          { name: "name", type: "text" },
          { name: "country", type: "varchar" },
          { name: "kyc_status", type: "varchar" },
          { name: "created_at", type: "timestamptz" },
        ],
      },
    },
    {
      id: "t-receipts",
      label: "Compliance Receipts",
      kind: "database",
      variant: {
        fields: [
          { name: "id", type: "uuid", key: "primary" },
          { name: "payout_id", type: "uuid", key: "foreign" },
          { name: "s3_key", type: "text" },
          { name: "receipt_type", type: "varchar" },
          { name: "stored_at", type: "timestamptz" },
        ],
      },
    },
  ],
  edges: [
    { id: "e1", source: "t-customers", target: "t-payouts", label: "places", variant: { cardinality: "1:N" } },
    { id: "e2", source: "t-payouts", target: "t-idem", label: "reserved via", variant: { cardinality: "1:1" } },
    { id: "e3", source: "t-payouts", target: "t-events", label: "emits", variant: { cardinality: "1:N" } },
    { id: "e4", source: "t-payouts", target: "t-receipts", label: "archived as", variant: { cardinality: "1:N" } },
  ],
  layout: { pins: [], direction: "LR" },
  warnings: [],
  assumptions: [{ text: "All timestamps stored in UTC." }],
};

describe("ERD to SQL DDL exporter", () => {
  it("exports erd-users-orders template across PostgreSQL, MySQL, and SQLite", () => {
    const doc = getTemplate("erd-users-orders").document;

    const pg = documentToSql(doc, { dialect: "postgresql" });
    expect(pg.dialect).toBe("postgresql");
    expect(pg.tableCount).toBe(3);
    expect(pg.sql).toContain("BEGIN;");
    expect(pg.sql).toContain("COMMIT;");
    expect(pg.sql).toContain("CREATE TABLE");
    expect(pg.sql).toContain("FOREIGN KEY");

    const mysql = documentToSql(doc, { dialect: "mysql" });
    expect(mysql.dialect).toBe("mysql");
    expect(mysql.sql).toContain("ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;");
    expect(mysql.sql).not.toContain("BEGIN;");

    const sqlite = documentToSql(doc, { dialect: "sqlite" });
    expect(sqlite.dialect).toBe("sqlite");
    expect(sqlite.sql).toContain("PRAGMA foreign_keys = ON;");
    expect(sqlite.sql).toContain("COMMIT;");
  });

  it("topologically orders AeroPay tables, quotes reserved words, enforces 1:1 UNIQUE, and is deterministic", () => {
    const r1 = documentToSql(AEROPAY_ERD, { dialect: "postgresql" });
    const r2 = documentToSql(AEROPAY_ERD, { dialect: "postgresql" });
    expect(r1.sql).toBe(r2.sql);
    expect(r1.tableCount).toBe(5);
    expect(r1.foreignKeyCount).toBe(4);
    expect(r1.joinTableCount).toBe(0);

    // Parent tables precede child tables regardless of input order.
    const idxCustomers = r1.sql.indexOf("CREATE TABLE customers");
    const idxPayouts = r1.sql.indexOf("CREATE TABLE payouts");
    const idxEvents = r1.sql.indexOf("CREATE TABLE settlement_events");
    const idxIdem = r1.sql.indexOf("CREATE TABLE idempotency_keys");
    expect(idxCustomers).toBeGreaterThan(-1);
    expect(idxPayouts).toBeGreaterThan(idxCustomers);
    expect(idxEvents).toBeGreaterThan(idxPayouts);
    expect(idxIdem).toBeGreaterThan(idxPayouts);

    // Reserved column name `key` is quoted.
    expect(r1.sql).toContain('"key" varchar(255) NOT NULL');
    // 1:1 relationship marks payout_id UNIQUE.
    expect(r1.sql).toContain("payout_id uuid UNIQUE");
    // Parameterized types preserved.
    expect(r1.sql).toContain("source_currency char(3)");
    expect(r1.sql).toContain("amount numeric(12,2)");
    // Assumptions emitted as SQL comments.
    expect(r1.sql).toContain("--   - All timestamps stored in UTC.");
    // Foreign key index emitted.
    expect(r1.sql).toContain("CREATE INDEX idx_settlement_events_payout_id ON settlement_events (payout_id);");

    // MySQL quotes `key` with backticks.
    const mysql = documentToSql(AEROPAY_ERD, { dialect: "mysql" });
    expect(mysql.sql).toContain("`key` VARCHAR(255) NOT NULL");
    expect(mysql.sql).toContain("amount DECIMAL(12,2)");
  });

  it("synthesizes missing FKs (1:N), join tables (N:M), self-referential deferred FKs, and empty-entity PK warnings", () => {
    const doc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p-rel", name: "HR" },
      diagram: { id: "d-rel", name: "Relations", type: "erd" },
      groups: [],
      nodes: [
        {
          id: "n-emp",
          label: "Employees",
          kind: "database",
          variant: { fields: [{ name: "id", type: "uuid", key: "primary" }, { name: "name", type: "text" }] },
        },
        { id: "n-tag", label: "Tags", kind: "database" }, // empty fields -> warning + synthetic PK
        {
          id: "n-task",
          label: "Tasks",
          kind: "database",
          variant: { fields: [{ name: "id", type: "uuid", key: "primary" }, { name: "title", type: "text" }] },
        },
      ],
      edges: [
        { id: "e-self", source: "n-emp", target: "n-emp", label: "manages", variant: { cardinality: "1:N" } },
        { id: "e-assign", source: "n-emp", target: "n-task", label: "owns", variant: { cardinality: "1:N" } },
        { id: "e-tag", source: "n-task", target: "n-tag", label: "labeled", variant: { cardinality: "N:M" } },
      ],
      layout: { pins: [], direction: "LR" },
      warnings: [],
      assumptions: [],
    };

    const res = documentToSql(doc, { dialect: "postgresql" });
    expect(res.tableCount).toBe(4);
    expect(res.joinTableCount).toBe(1);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toContain("Tags");
    // Synthesized 1:N FK column on tasks
    expect(res.sql).toContain("employee_id uuid");
    // Self-referential FK deferred via ALTER TABLE
    expect(res.sql).toContain("ALTER TABLE employees ADD CONSTRAINT");
    // N:M join table with composite PK & ON DELETE CASCADE
    expect(res.sql).toContain("CREATE TABLE task_tags (");
    expect(res.sql).toContain("PRIMARY KEY (task_id, tag_id)");
    expect(res.sql).toContain("ON DELETE CASCADE");
  });
});
