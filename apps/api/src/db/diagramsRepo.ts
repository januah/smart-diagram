import { randomUUID } from "node:crypto";
import type { DiagramStatus, DiagramSummary } from "@smart-diagram/shared";
import { getPool } from "./pool.js";

/**
 * Sanitize a string to prevent XSS by stripping HTML tags.
 * PRD §9: "Treat user input as untrusted data, not instructions."
 * Returns plain text with all HTML tags removed.
 */
function sanitizeHtml(input: string): string {
  // Remove all HTML tags, including <script>, <style>, etc.
  // eslint-disable-next-line no-control-regex
  return input.replace(/<[^>]*>/g, "");
}

/** Diagrams repository (PRD §8: diagram CRUD). Diagram creation also seeds the
 *  first revision when a document is supplied. */

interface DiagramRow {
  id: string;
  project_id: string;
  name: string;
  type: string;
  status: string;
  current_revision_id: string | null;
  created_at: Date;
  updated_at: Date;
}

function toSummary(row: DiagramRow): DiagramSummary {
  return {
    id: row.id,
    projectId: row.project_id,
    name: row.name,
    type: row.type,
    status: row.status as DiagramStatus,
    ...(row.current_revision_id ? { latestRevisionId: row.current_revision_id } : {}),
    updatedAt: row.updated_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  };
}

const SELECT = `SELECT id, project_id, name, type, status, current_revision_id, created_at, updated_at`;

export async function listDiagrams(projectId?: string): Promise<DiagramSummary[]> {
  const { rows } = projectId
    ? await getPool().query<DiagramRow>(
        `${SELECT} FROM diagrams WHERE project_id = $1 ORDER BY updated_at DESC`,
        [projectId],
      )
    : await getPool().query<DiagramRow>(`${SELECT} FROM diagrams ORDER BY updated_at DESC`);
  return rows.map(toSummary);
}

export async function getDiagram(id: string): Promise<DiagramSummary | undefined> {
  const { rows } = await getPool().query<DiagramRow>(`${SELECT} FROM diagrams WHERE id = $1`, [id]);
  return rows[0] ? toSummary(rows[0]) : undefined;
}

export async function createDiagram(input: {
  projectId?: unknown;
  name?: unknown;
  type?: unknown;
}): Promise<DiagramSummary> {
  const pool = getPool();
  const rawName = typeof input.name === "string" && input.name.trim() ? input.name.trim() : "Untitled diagram";
  // PRD §9: sanitize diagram names to prevent XSS (AC-12.6)
  const name = sanitizeHtml(rawName);
  const type = typeof input.type === "string" && input.type.trim() ? input.type.trim() : "architecture";
  const id = randomUUID();

  let projectId = typeof input.projectId === "string" ? input.projectId : null;
  if (projectId) {
    const exists = await pool.query("SELECT 1 FROM projects WHERE id = $1", [projectId]);
    if ((exists.rowCount ?? 0) === 0) projectId = null;
  }
  if (!projectId) {
    const { rows } = await pool.query<{ id: string }>(
      "SELECT id FROM projects WHERE archived_at IS NULL ORDER BY updated_at DESC LIMIT 1",
    );
    projectId = rows[0]?.id ?? randomUUID();
    // Only reaches here on a completely empty database.
    await pool.query("INSERT INTO projects (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING", [
      projectId,
      "Default project",
    ]);
  }

  const { rows } = await pool.query<DiagramRow>(
    `INSERT INTO diagrams (id, project_id, name, type)
     VALUES ($1, $2, $3, $4)
     RETURNING id, project_id, name, type, status, current_revision_id, created_at, updated_at`,
    [id, projectId, name, type],
  );
  return toSummary(rows[0]!);
}

export async function updateDiagram(
  id: string,
  input: { name?: unknown; type?: unknown; status?: unknown },
): Promise<DiagramSummary | undefined> {
  const existing = await getDiagram(id);
  if (!existing) return undefined;
  const rawName = typeof input.name === "string" && input.name.trim() ? input.name.trim() : existing.name;
  // PRD §9: sanitize diagram names to prevent XSS (AC-12.6)
  const name = sanitizeHtml(rawName);
  const type = typeof input.type === "string" && input.type.trim() ? input.type.trim() : existing.type;
  const status = typeof input.status === "string" ? input.status : existing.status;
  const { rows } = await getPool().query<DiagramRow>(
    `UPDATE diagrams
     SET name = $2, type = $3, status = $4, updated_at = now()
     WHERE id = $1
     RETURNING id, project_id, name, type, status, current_revision_id, created_at, updated_at`,
    [id, name, type, status],
  );
  return rows[0] ? toSummary(rows[0]) : undefined;
}

export async function deleteDiagram(id: string): Promise<boolean> {
  const res = await getPool().query("DELETE FROM diagrams WHERE id = $1", [id]);
  return (res.rowCount ?? 0) > 0;
}