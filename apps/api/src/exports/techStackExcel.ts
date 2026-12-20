/**
 * Styled Excel (.xlsx) exporter for per-diagram Tech Stack Summaries.
 *
 * Layout:
 *   Row 1 (A1:G1): Title banner
 *   Row 2 (A2:G2): Metadata strip (type, component count, timestamp, source)
 *   Row 3:         Spacer
 *   Row 4 (A4:G4): Section banner — Executive Tech Stack Summary
 *   Row 5 (A5:G5): Merged wrapped Paragraph Summary (FIRST)
 *   Row 6:         Spacer
 *   Row 7 (A7:G7): Section banner — Detailed Tech Stack Breakdown
 *   Row 8 (A8:G8): 7-column header bar with auto-filter
 *   Rows 9+:       Detailed component rows with zebra striping & wrapping
 */

import ExcelJS from "exceljs";
import { TECH_STACK_COLUMNS, type TechStackSummary } from "@smart-diagram/shared";

const COLUMN_WIDTHS = [22, 24, 26, 24, 52, 34, 28] as const;
const TOTAL_MERGED_WIDTH = COLUMN_WIDTHS.reduce((sum, w) => sum + w, 0);

/** Guard against Excel formula injection and strip NUL bytes. */
export function safeExcelText(value: string, maxLen = 4000): string {
  const clean = value.replace(/\0/g, "").slice(0, maxLen);
  if (/^[=+\-@\t\r]/.test(clean)) {
    return `'${clean}`;
  }
  return clean;
}

function estimateWrappedLines(text: string, colWidth: number): number {
  const charsPerLine = Math.max(10, Math.floor(colWidth * 1.05));
  let total = 0;
  for (const para of text.split(/\r?\n/)) {
    total += Math.max(1, Math.ceil(para.length / charsPerLine));
  }
  return Math.max(1, total);
}

function estimateRowHeight(
  cells: Array<{ text: string; colWidth: number }>,
  linePt = 15,
  paddingPt = 10,
  minPt = 28,
): number {
  let maxLines = 1;
  for (const cell of cells) {
    const lines = estimateWrappedLines(cell.text, cell.colWidth);
    if (lines > maxLines) maxLines = lines;
  }
  return Math.max(minPt, maxLines * linePt + paddingPt);
}

function thinBorder(color = "CBD5E1"): Partial<ExcelJS.Borders> {
  const side: ExcelJS.Border = { style: "thin", color: { argb: `FF${color}` } };
  return { top: side, left: side, bottom: side, right: side };
}

export async function buildTechStackWorkbook(summary: TechStackSummary): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Smart Diagram";
  workbook.created = new Date();

  const sheet = workbook.addWorksheet("Tech Stack Summary", {
    pageSetup: {
      orientation: "landscape",
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
    },
  });

  COLUMN_WIDTHS.forEach((width, i) => {
    sheet.getColumn(i + 1).width = width;
  });

  // Row 1 — Title banner
  sheet.mergeCells("A1:G1");
  const titleCell = sheet.getCell("A1");
  titleCell.value = safeExcelText(`Tech Stack Summary — ${summary.diagramName}`, 240);
  titleCell.font = { name: "Calibri", size: 15, bold: true, color: { argb: "FFFFFFFF" } };
  titleCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
  titleCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  sheet.getRow(1).height = 34;

  // Row 2 — Metadata strip
  const sourceLabel =
    summary.generatedBy === "ai"
      ? `AI-Enriched${summary.model ? ` (${summary.model})` : ""}`
      : "Structured Extract";
  const generatedLabel = summary.generatedAt.replace("T", " ").slice(0, 19) + " UTC";
  sheet.mergeCells("A2:G2");
  const metaCell = sheet.getCell("A2");
  metaCell.value = safeExcelText(
    `Type: ${summary.diagramType}   |   Components: ${summary.rows.length}   |   Source: ${sourceLabel}   |   Generated: ${generatedLabel}`,
    400,
  );
  metaCell.font = { name: "Calibri", size: 10, italic: true, color: { argb: "FF475569" } };
  metaCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } };
  metaCell.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  metaCell.border = { bottom: { style: "thin", color: { argb: "FFCBD5E1" } } };
  sheet.getRow(2).height = 22;

  // Row 3 — Spacer
  sheet.getRow(3).height = 10;

  // Row 4 — Executive summary section banner
  sheet.mergeCells("A4:G4");
  const summaryHeader = sheet.getCell("A4");
  summaryHeader.value = "EXECUTIVE TECH STACK SUMMARY";
  summaryHeader.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF1E3A8A" } };
  summaryHeader.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
  summaryHeader.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  summaryHeader.border = {
    top: { style: "thin", color: { argb: "FFBFDBFE" } },
    left: { style: "thin", color: { argb: "FFBFDBFE" } },
    right: { style: "thin", color: { argb: "FFBFDBFE" } },
    bottom: { style: "medium", color: { argb: "FF93C5FD" } },
  };
  sheet.getRow(4).height = 24;

  // Row 5 — Paragraph Summary (FIRST)
  const paragraphText = safeExcelText(summary.summaryParagraph, 8000);
  sheet.mergeCells("A5:G5");
  const paragraphCell = sheet.getCell("A5");
  paragraphCell.value = paragraphText;
  paragraphCell.font = { name: "Calibri", size: 10.5, color: { argb: "FF0F172A" } };
  paragraphCell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFFFF" } };
  paragraphCell.alignment = { vertical: "top", horizontal: "left", wrapText: true };
  paragraphCell.border = thinBorder("CBD5E1");
  sheet.getRow(5).height = estimateRowHeight(
    [{ text: paragraphText, colWidth: TOTAL_MERGED_WIDTH }],
    15.5,
    18,
    64,
  );

  // Row 6 — Spacer
  sheet.getRow(6).height = 14;

  // Row 7 — Detail table section banner
  sheet.mergeCells("A7:G7");
  const tableBanner = sheet.getCell("A7");
  tableBanner.value = "DETAILED TECH STACK BREAKDOWN";
  tableBanner.font = { name: "Calibri", size: 11, bold: true, color: { argb: "FF1E3A8A" } };
  tableBanner.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEFF6FF" } };
  tableBanner.alignment = { vertical: "middle", horizontal: "left", indent: 1 };
  tableBanner.border = {
    top: { style: "thin", color: { argb: "FFBFDBFE" } },
    left: { style: "thin", color: { argb: "FFBFDBFE" } },
    right: { style: "thin", color: { argb: "FFBFDBFE" } },
    bottom: { style: "medium", color: { argb: "FF93C5FD" } },
  };
  sheet.getRow(7).height = 24;

  // Row 8 — 7-column header bar
  const headerRow = sheet.getRow(8);
  TECH_STACK_COLUMNS.forEach((label, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = label;
    cell.font = { name: "Calibri", size: 10.5, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };
    cell.alignment = { vertical: "middle", horizontal: "left", wrapText: true };
    cell.border = thinBorder("334155");
  });
  headerRow.height = 26;

  // Rows 9+ — Tech stack detail rows
  summary.rows.forEach((row, i) => {
    const excelRow = sheet.getRow(9 + i);
    const fillColor = i % 2 === 0 ? "FFFFFFFF" : "FFF8FAFC";
    const values = [
      safeExcelText(row.layer, 500),
      safeExcelText(row.component, 500),
      safeExcelText(row.technology, 1000),
      safeExcelText(row.categoryProvider, 500),
      safeExcelText(row.explanation, 4000),
      safeExcelText(row.integratesWith, 2000),
      safeExcelText(row.notes, 2000),
    ];

    values.forEach((val, colIdx) => {
      const cell = excelRow.getCell(colIdx + 1);
      cell.value = val;
      cell.font = {
        name: "Calibri",
        size: 10,
        bold: colIdx === 1,
        color: { argb: colIdx === 1 ? "FF0F172A" : "FF1E293B" },
      };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fillColor } };
      cell.alignment = { vertical: "top", horizontal: "left", wrapText: true };
      cell.border = thinBorder("E2E8F0");
    });

    excelRow.height = estimateRowHeight(
      values.map((text, colIdx) => ({ text, colWidth: COLUMN_WIDTHS[colIdx]! })),
      14.5,
      10,
      28,
    );
  });

  sheet.autoFilter = {
    from: "A8",
    to: "G8",
  };

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
