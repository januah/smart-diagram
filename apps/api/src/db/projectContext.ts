import {
  summarizeDiagramForProjectContext,
  type DiagramDocument,
  type ProjectContextPayload,
  type ProjectContextSiblingDiagram,
} from "@smart-diagram/shared";
import { getPool } from "./pool.js";
import * as projectsRepo from "./projectsRepo.js";

interface SiblingRow {
  id: string;
  name: string;
  type: string;
  document_json: DiagramDocument | null;
}

/**
 * Load bounded project-wide AI context (project description, editable context
 * brief, and compact summaries of up to 10 active sibling diagrams) in a single
 * parameterized JOIN query.
 */
export async function loadProjectContext(
  projectId: string,
  excludeDiagramId?: string,
): Promise<ProjectContextPayload | undefined> {
  const project = await projectsRepo.getProject(projectId);
  if (!project) return undefined;

  const { rows } = await getPool().query<SiblingRow>(
    `SELECT d.id, d.name, d.type, r.document_json
     FROM diagrams d
     LEFT JOIN diagram_revisions r ON r.id = d.current_revision_id
     WHERE d.project_id = $1
       AND ($2::text IS NULL OR d.id <> $2)
       AND d.status <> 'archived'
     ORDER BY d.updated_at DESC
     LIMIT 10`,
    [projectId, excludeDiagramId ?? null],
  );

  const siblingDiagrams: ProjectContextSiblingDiagram[] = rows.map((row) =>
    row.document_json
      ? summarizeDiagramForProjectContext(row.id, row.name, row.document_json)
      : { id: row.id, name: row.name, type: row.type, groups: [], nodes: [], keyFlows: [] },
  );

  return {
    projectId: project.id,
    projectName: project.name,
    ...(project.description ? { projectDescription: project.description } : {}),
    ...(project.contextNotes ? { contextNotes: project.contextNotes } : {}),
    siblingDiagrams,
  };
}
