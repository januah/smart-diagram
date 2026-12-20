import { Router, type RequestHandler } from "express";
import {
  buildTechStackEnrichPrompts,
  extractTechStackSummary,
  mergeAiTechStackEnrichment,
  techStackAiResponseSchema,
  type DiagramDocument,
  type TechStackRow,
  type TechStackSummary,
} from "@smart-diagram/shared";
import * as diagramsRepo from "../db/diagramsRepo.js";
import { getPool } from "../db/pool.js";
import { buildTechStackWorkbook } from "../exports/techStackExcel.js";
import { chat } from "../ollama/client.js";
import { stripThinkBlock } from "../ollama/openaiCompat.js";
import { getSettings } from "../ollama/settings-store.js";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";
import { validateDocument } from "../validation.js";

export const techStackRouter = Router();

function both(method: "get" | "post" | "patch" | "delete", suffix: string, handler: RequestHandler): void {
  techStackRouter[method](`${API_PREFIX}${suffix}`, handler);
  techStackRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

function sanitizeFilename(name: string): string {
  const ascii = name.replace(/[^\x20-\x7E]/g, "-");
  return (
    ascii
      .replace(/[\\/:*?"<>|\s]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64)
      .replace(/-+$/g, "") || "diagram"
  );
}

async function fetchDocumentById(revisionId: string, diagramId: string): Promise<DiagramDocument | undefined> {
  const { rows } = await getPool().query<{ document_json: DiagramDocument }>(
    "SELECT document_json FROM diagram_revisions WHERE id = $1 AND diagram_id = $2",
    [revisionId, diagramId],
  );
  return rows[0]?.document_json;
}

function parseJsonResponse(raw: string): unknown {
  const cleaned = stripThinkBlock(raw).trim();
  const fence = cleaned.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fence?.[1]?.trim() ?? cleaned;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("AI response did not contain valid JSON");
  }
}

async function resolveDiagramDocument(
  diagramId: string,
  body: { document?: unknown; revisionId?: unknown },
): Promise<
  | { ok: true; doc: DiagramDocument; diagramName: string }
  | { ok: false; status: number; code: string; message: string }
> {
  const summary = await diagramsRepo.getDiagram(diagramId);
  if (!summary) {
    return { ok: false, status: 404, code: "not_found", message: `diagram ${diagramId} not found` };
  }

  if (body.document !== undefined && body.document !== null) {
    const check = validateDocument(body.document);
    if (check.valid) {
      return { ok: true, doc: body.document as DiagramDocument, diagramName: summary.name };
    }
  }

  const revId =
    typeof body.revisionId === "string" && body.revisionId.trim() !== ""
      ? body.revisionId.trim()
      : summary.latestRevisionId;

  if (!revId) {
    return { ok: false, status: 409, code: "no_revision", message: `diagram ${summary.id} has no saved revision` };
  }

  const doc = await fetchDocumentById(revId, summary.id);
  if (!doc) {
    return {
      ok: false,
      status: 404,
      code: "not_found",
      message: `revision ${revId} not found for diagram ${summary.id}`,
    };
  }
  return { ok: true, doc, diagramName: summary.name };
}

async function enrichWithAi(
  doc: DiagramDocument,
  baseline: TechStackSummary,
  requestedModel?: string,
): Promise<TechStackSummary & { fallbackReason?: string }> {
  const settings = getSettings();
  const model = (requestedModel && requestedModel.trim()) || settings.activeModel;
  if (!model) {
    return {
      ...baseline,
      fallbackReason: "No active AI model configured — showing structured extract.",
    };
  }
  try {
    const prompts = buildTechStackEnrichPrompts(doc, baseline, settings.aiRole);
    const result = await chat({
      model,
      messages: [
        { role: "system", content: prompts.system },
        { role: "user", content: prompts.user },
      ],
      format: techStackAiResponseSchema,
      temperature: 0.2,
      numPredict: 4096,
      timeoutMs: Math.min((settings.timeoutSeconds ?? 120) * 1000, 120_000),
      settingsOllamaUrl: settings.ollamaUrl,
    });
    const parsed = parseJsonResponse(result.content);
    return mergeAiTechStackEnrichment(baseline, parsed, model);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[tech-stack] AI enrichment fell back to deterministic extract: ${message}`);
    return {
      ...baseline,
      fallbackReason: `AI enrichment unavailable (${message}) — showing structured extract.`,
    };
  }
}

function normalizeIncomingSummary(
  diagramId: string,
  diagramName: string,
  diagramType: string,
  raw: unknown,
): TechStackSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.summaryParagraph !== "string" || !Array.isArray(obj.rows)) return null;

  const str = (v: unknown, max = 4000): string => (typeof v === "string" ? v.slice(0, max) : "");
  const rows: TechStackRow[] = obj.rows.slice(0, 500).map((item, idx) => {
    const r = item && typeof item === "object" && !Array.isArray(item) ? (item as Record<string, unknown>) : {};
    return {
      id: str(r.id, 120) || `row-${idx + 1}`,
      layer: str(r.layer, 500),
      component: str(r.component, 500),
      technology: str(r.technology, 1000),
      categoryProvider: str(r.categoryProvider, 500),
      explanation: str(r.explanation, 4000),
      integratesWith: str(r.integratesWith, 2000),
      notes: str(r.notes, 2000),
    };
  });

  return {
    diagramId,
    diagramName: str(obj.diagramName, 200) || diagramName,
    diagramType: str(obj.diagramType, 64) || diagramType,
    generatedAt: str(obj.generatedAt, 64) || new Date().toISOString(),
    generatedBy: obj.generatedBy === "ai" ? "ai" : "deterministic",
    ...(typeof obj.model === "string" && obj.model.trim() ? { model: obj.model.trim().slice(0, 120) } : {}),
    summaryParagraph: obj.summaryParagraph.slice(0, 8000),
    rows,
  };
}

both("post", "/diagrams/:id/tech-stack", async (req, res) => {
  const diagramId = req.params.id!;
  const body = (req.body ?? {}) as {
    mode?: unknown;
    revisionId?: unknown;
    document?: unknown;
    model?: unknown;
  };
  const resolved = await resolveDiagramDocument(diagramId, body);
  if (!resolved.ok) {
    res.status(resolved.status).json({ error: { code: resolved.code, message: resolved.message } });
    return;
  }

  const baseline = extractTechStackSummary(resolved.doc);
  if (body.mode === "ai") {
    const model = typeof body.model === "string" ? body.model : undefined;
    const enriched = await enrichWithAi(resolved.doc, baseline, model);
    res.json(enriched);
    return;
  }
  res.json(baseline);
});

both("post", "/diagrams/:id/tech-stack/export", async (req, res) => {
  const diagramId = req.params.id!;
  const body = (req.body ?? {}) as {
    summary?: unknown;
    mode?: unknown;
    revisionId?: unknown;
    document?: unknown;
    model?: unknown;
  };
  const diagram = await diagramsRepo.getDiagram(diagramId);
  if (!diagram) {
    res.status(404).json({ error: { code: "not_found", message: `diagram ${diagramId} not found` } });
    return;
  }

  let finalSummary = normalizeIncomingSummary(diagramId, diagram.name, diagram.type, body.summary);
  if (!finalSummary) {
    const resolved = await resolveDiagramDocument(diagramId, body);
    if (!resolved.ok) {
      res.status(resolved.status).json({ error: { code: resolved.code, message: resolved.message } });
      return;
    }
    const baseline = extractTechStackSummary(resolved.doc);
    finalSummary =
      body.mode === "ai"
        ? await enrichWithAi(resolved.doc, baseline, typeof body.model === "string" ? body.model : undefined)
        : baseline;
  }

  const buffer = await buildTechStackWorkbook(finalSummary);
  const fileBase = sanitizeFilename(finalSummary.diagramName || diagram.name);
  res.setHeader(
    "content-type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  res.setHeader("content-disposition", `attachment; filename="${fileBase}-tech-stack.xlsx"`);
  res.send(buffer);
});
