import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import {
  TECH_STACK_COLUMNS,
  extractTechStackSummary,
  mergeAiTechStackEnrichment,
  type DiagramDocument,
} from "@smart-diagram/shared";
import { buildTechStackWorkbook, safeExcelText } from "../../apps/api/src/exports/techStackExcel.js";

const FLEET_DOC: DiagramDocument = {
  schemaVersion: 1,
  project: { id: "p-fleet", name: "Fleet Management" },
  diagram: { id: "d-fleet", name: "Live Fleet Tracking", type: "layered" },
  groups: [
    { id: "g-client", label: "Client Layer", kind: "lane" },
    { id: "g-api", label: "API Layer", kind: "lane" },
    { id: "g-data", label: "Data Layer", kind: "lane" },
  ],
  nodes: [
    { id: "n-maps", label: "Dispatch Map UI", subtitle: "Google Maps JS SDK", kind: "service", groupId: "g-client" },
    { id: "n-gw", label: "Ingestion API", subtitle: "Node.js WebSocket", kind: "service", groupId: "g-api" },
    { id: "n-kafka", label: "Telemetry Stream", subtitle: "Kafka", kind: "queue", groupId: "g-api" },
    { id: "n-redis", label: "Hot State Cache", subtitle: "Redis", kind: "database", groupId: "g-data" },
    { id: "n-pg", label: "Fleet DB", subtitle: "PostgreSQL", kind: "database", groupId: "g-data" },
  ],
  edges: [
    { id: "e1", source: "n-maps", target: "n-gw", label: "WSS telemetry", directed: true, style: "solid" },
    { id: "e2", source: "n-gw", target: "n-kafka", label: "publish", directed: true, style: "solid" },
    { id: "e3", source: "n-kafka", target: "n-redis", label: "latest pos", directed: true, style: "solid" },
    { id: "e4", source: "n-kafka", target: "n-pg", label: "persist", directed: true, style: "solid" },
  ],
  layout: { pins: [], direction: "TB" },
  warnings: [],
  assumptions: [{ text: "GPS pings arrive every 5 seconds." }],
};

describe("tech stack summary extractor", () => {
  it("extracts ordered rows, providers, integration strings, and executive paragraph", () => {
    const summary = extractTechStackSummary(FLEET_DOC);

    expect(summary.generatedBy).toBe("deterministic");
    expect(summary.rows).toHaveLength(5);
    expect(summary.rows[0]!.component).toBe("Dispatch Map UI");
    expect(summary.rows[0]!.layer).toBe("Client Layer");
    expect(summary.rows[0]!.categoryProvider).toContain("Google Maps Platform");
    expect(summary.rows[0]!.integratesWith).toContain("→ Ingestion API (WSS telemetry)");

    expect(summary.rows[2]!.categoryProvider).toContain("Open Source / Infra");
    expect(summary.rows[3]!.technology).toContain("Redis");
    expect(summary.rows[4]!.technology).toContain("PostgreSQL");

    expect(summary.summaryParagraph).toContain('Live Fleet Tracking');
    expect(summary.summaryParagraph).toContain("5 components");
    expect(summary.summaryParagraph).toContain("Client Layer, API Layer, Data Layer");
    expect(summary.summaryParagraph).toContain("Google Maps Platform");
    expect(summary.summaryParagraph).toContain("GPS pings arrive every 5 seconds.");
  });

  it("extracts ERD column keys into explanation and notes", () => {
    const erdDoc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p-db", name: "Orders" },
      diagram: { id: "d-erd", name: "Order Schema", type: "erd" },
      groups: [],
      nodes: [
        {
          id: "t-orders",
          label: "orders",
          kind: "database",
          variant: {
            fields: [
              { name: "id", type: "uuid", key: "primary" },
              { name: "customer_id", type: "uuid", key: "foreign" },
              { name: "total", type: "numeric" },
            ],
          },
        },
      ],
      edges: [],
      layout: { pins: [], direction: "LR" },
      warnings: [],
      assumptions: [],
    };
    const summary = extractTechStackSummary(erdDoc);
    expect(summary.rows[0]!.layer).toBe("Core / Top-Level");
    expect(summary.rows[0]!.explanation).toContain("Defines 3 column(s)");
    expect(summary.rows[0]!.notes).toContain("PK: id");
    expect(summary.rows[0]!.notes).toContain("FK: customer_id");
  });

  it("extracts AWS provider labels for AWS nodes", () => {
    const awsDoc: DiagramDocument = {
      schemaVersion: 1,
      project: { id: "p-aws", name: "Cloud" },
      diagram: { id: "d-aws", name: "AWS App", type: "architecture" },
      groups: [{ id: "vpc", label: "VPC", kind: "vpc" }],
      nodes: [
        { id: "n-lam", label: "Checkout Worker", subtitle: "AWS Lambda", kind: "service", groupId: "vpc" },
        { id: "n-s3", label: "Receipts", subtitle: "Amazon S3", kind: "storage", groupId: "vpc" },
      ],
      edges: [{ id: "e1", source: "n-lam", target: "n-s3", label: "write PDF", directed: true }],
      layout: { pins: [], direction: "LR" },
      warnings: [],
      assumptions: [],
    };
    const summary = extractTechStackSummary(awsDoc);
    expect(summary.rows[0]!.categoryProvider).toContain("AWS");
    expect(summary.rows[1]!.categoryProvider).toContain("AWS");
    expect(summary.summaryParagraph).toContain("AWS");
  });

  it("merges valid AI enrichment while keeping structural fields authoritative", () => {
    const baseline = extractTechStackSummary(FLEET_DOC);
    const enriched = mergeAiTechStackEnrichment(
      baseline,
      {
        summaryParagraph: "A rich AI executive summary paragraph covering all layers.",
        rows: [
          {
            id: "n-maps",
            layer: "SPOOFED",
            component: "SPOOFED",
            technology: "Google Maps JavaScript API v3",
            categoryProvider: "External Visualization · Google Maps Platform",
            explanation: "Renders live vehicle positions and route polylines for dispatchers.",
            notes: "Requires API key restricted by referrer.",
          },
        ],
      },
      "test-model",
    );

    expect(enriched.generatedBy).toBe("ai");
    expect(enriched.model).toBe("test-model");
    expect(enriched.summaryParagraph).toBe("A rich AI executive summary paragraph covering all layers.");
    expect(enriched.rows[0]!.layer).toBe("Client Layer");
    expect(enriched.rows[0]!.component).toBe("Dispatch Map UI");
    expect(enriched.rows[0]!.technology).toBe("Google Maps JavaScript API v3");
    expect(enriched.rows[0]!.notes).toBe("Requires API key restricted by referrer.");
    // Untouched rows fall back cleanly to baseline.
    expect(enriched.rows[1]!.explanation).toBe(baseline.rows[1]!.explanation);
  });

  it("falls back cleanly on malformed AI output", () => {
    const baseline = extractTechStackSummary(FLEET_DOC);
    expect(mergeAiTechStackEnrichment(baseline, "not-an-object")).toEqual(baseline);
    expect(mergeAiTechStackEnrichment(baseline, null)).toEqual(baseline);
  });
});

describe("tech stack Excel (.xlsx) builder", () => {
  it("writes Paragraph Summary first, blank spacer row, then exact 7-column table", async () => {
    const summary = extractTechStackSummary(FLEET_DOC);
    summary.rows[0]!.notes = "=CMD|' /C calc'!A0";

    const buf = await buildTechStackWorkbook(summary);
    expect(buf.length).toBeGreaterThan(2000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);

    const ws = wb.getWorksheet("Tech Stack Summary");
    expect(ws).toBeDefined();

    // Row 1: Title banner
    expect(String(ws!.getCell("A1").value)).toContain("Tech Stack Summary — Live Fleet Tracking");
    // Row 4–5: Paragraph Summary FIRST
    expect(ws!.getCell("A4").value).toBe("EXECUTIVE TECH STACK SUMMARY");
    expect(String(ws!.getCell("A5").value)).toBe(summary.summaryParagraph);
    expect(ws!.getCell("A5").alignment?.wrapText).toBe(true);
    // Row 7–8: Table banner and 7 headers underneath
    expect(ws!.getCell("A7").value).toBe("DETAILED TECH STACK BREAKDOWN");
    const headers = [1, 2, 3, 4, 5, 6, 7].map((c) => ws!.getRow(8).getCell(c).value);
    expect(headers).toEqual([...TECH_STACK_COLUMNS]);

    // Rows 9+: Data rows
    expect(ws!.getRow(9).getCell(1).value).toBe("Client Layer");
    expect(ws!.getRow(9).getCell(2).value).toBe("Dispatch Map UI");
    // Formula injection defense
    expect(ws!.getRow(9).getCell(7).value).toBe("'=CMD|' /C calc'!A0");
    expect(safeExcelText("=1+1")).toBe("'=1+1");
    expect(ws!.getRow(13).getCell(2).value).toBe("Fleet DB");
  });
});
