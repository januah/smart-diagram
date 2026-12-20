import { randomUUID } from "node:crypto";
import type { ProjectSummary } from "@smart-diagram/shared";
import { getPool } from "./pool.js";

/** Projects repository (PRD §8: GET/POST /projects, GET/PATCH/DELETE /projects/:id). */

interface ProjectRow {
  id: string;
  name: string;
  description: string | null;
  context_notes: string | null;
  created_at: Date;
  updated_at: Date;
  diagram_count?: string | number;
}

function sanitizeContextNotes(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(/\0/g, "").trimEnd().slice(0, 8000);
}

function toSummary(row: ProjectRow): ProjectSummary {
  return {
    id: row.id,
    name: row.name,
    ...(row.description !== null ? { description: row.description } : {}),
    ...(row.context_notes ? { contextNotes: row.context_notes } : {}),
    diagramCount: Number(row.diagram_count ?? 0),
    updatedAt: row.updated_at.toISOString(),
    createdAt: row.created_at.toISOString(),
  };
}

export async function listProjects(archived = false): Promise<ProjectSummary[]> {
  const { rows } = await getPool().query<ProjectRow>(
    `SELECT p.id, p.name, p.description, p.context_notes, p.created_at, p.updated_at,
            (SELECT count(*) FROM diagrams d WHERE d.project_id = p.id) AS diagram_count
     FROM projects p
     WHERE (p.archived_at IS NOT NULL) = $1
     ORDER BY p.updated_at DESC`, [archived],
  );
  return rows.map(toSummary);
}

export async function getProject(id: string, includeArchived = false): Promise<ProjectSummary | undefined> {
  const { rows } = await getPool().query<ProjectRow>(
    `SELECT p.id, p.name, p.description, p.context_notes, p.created_at, p.updated_at,
            (SELECT count(*) FROM diagrams d WHERE d.project_id = p.id) AS diagram_count
     FROM projects p
     WHERE p.id = $1 AND ($2 OR p.archived_at IS NULL)`,
    [id, includeArchived],
  );
  return rows[0] ? toSummary(rows[0]) : undefined;
}

export async function createProject(input: {
  name?: unknown;
  description?: unknown;
  contextNotes?: unknown;
}): Promise<ProjectSummary> {
  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : "Untitled project";
  const description = typeof input.description === "string" ? input.description : null;
  const contextNotes = sanitizeContextNotes(input.contextNotes);
  const id = randomUUID();
  const { rows } = await getPool().query<ProjectRow>(
    `INSERT INTO projects (id, name, description, context_notes)
     VALUES ($1, $2, $3, $4)
     RETURNING id, name, description, context_notes, created_at, updated_at`,
    [id, name, description, contextNotes],
  );
  return toSummary({ ...rows[0]!, diagram_count: 0 });
}

export async function updateProject(
  id: string,
  input: { name?: unknown; description?: unknown; contextNotes?: unknown; archived?: boolean },
): Promise<ProjectSummary | undefined> {
  const existing = await getProject(id, input.archived === false);
  if (!existing) return undefined;
  const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : existing.name;
  const description = input.description === undefined ? existing.description ?? null : input.description;
  const contextNotes =
    input.contextNotes === undefined
      ? (existing.contextNotes ?? "")
      : sanitizeContextNotes(input.contextNotes);
  const { rows } = await getPool().query<ProjectRow>(
    `UPDATE projects
     SET name = $2,
         description = $3,
         context_notes = $4,
         updated_at = now(),
         archived_at = CASE WHEN $5::boolean THEN now() ELSE NULL END
     WHERE id = $1
     RETURNING id, name, description, context_notes, created_at, updated_at`,
    [id, name, description, contextNotes, input.archived === true],
  );
  return rows[0] ? { ...toSummary(rows[0]), diagramCount: existing.diagramCount } : undefined;
}

export async function deleteProject(id: string): Promise<boolean> {
  const res = await getPool().query("DELETE FROM projects WHERE id = $1", [id]);
  return (res.rowCount ?? 0) > 0;
}
