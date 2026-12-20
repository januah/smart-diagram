import { Router, type RequestHandler } from "express";
import { diagramsRepo, projectsRepo } from "../db/index.js";
import { loadProjectContext } from "../db/projectContext.js";
import { API_PREFIX, LEGACY_PREFIX } from "../paths.js";

export const projectsRouter = Router();

/**
 * Routers here register each handler under both the PRD prefix (/api/v1) and
 * the legacy unprefixed path (/api). Express strips the mount prefix before a
 * router sees the URL, so a router mounted at `/api/projects` could not also
 * serve `/api/v1/projects`; spelling out full paths avoids that. See paths.ts.
 */
function both(method: "get" | "post" | "patch" | "delete", suffix: string, handler: RequestHandler): void {
  projectsRouter[method](`${API_PREFIX}${suffix}`, handler);
  projectsRouter[method](`${LEGACY_PREFIX}${suffix}`, handler);
}

both("get", "/projects", async (_req, res) => {
  const projects = await projectsRepo.listProjects(_req.query.archived === "true");
  res.json({ projects });
});

both("post", "/projects", async (req, res) => {
  const project = await projectsRepo.createProject(req.body ?? {});
  res.status(201).json(project);
});

both("get", "/projects/:id/context", async (req, res) => {
  const excludeDiagramId =
    typeof req.query.excludeDiagramId === "string" && req.query.excludeDiagramId.trim() !== ""
      ? req.query.excludeDiagramId.trim()
      : undefined;
  const ctx = await loadProjectContext(req.params.id!, excludeDiagramId);
  if (!ctx) {
    res.status(404).json({ error: { code: "not_found", message: `project ${req.params.id} not found` } });
    return;
  }
  res.json(ctx);
});

both("get", "/projects/:id", async (req, res) => {
  const project = await projectsRepo.getProject(req.params.id!);
  if (!project) {
    res.status(404).json({ error: { code: "not_found", message: `project ${req.params.id} not found` } });
    return;
  }
  const diagrams = await diagramsRepo.listDiagrams(project.id);
  res.json({ ...project, diagrams });
});

both("patch", "/projects/:id", async (req, res) => {
  const project = await projectsRepo.updateProject(req.params.id!, req.body ?? {});
  if (!project) {
    res.status(404).json({ error: { code: "not_found", message: `project ${req.params.id} not found` } });
    return;
  }
  res.json(project);
});

both("delete", "/projects/:id", async (req, res) => {
  const ok = await projectsRepo.deleteProject(req.params.id!);
  if (!ok) {
    res.status(404).json({ error: { code: "not_found", message: `project ${req.params.id} not found` } });
    return;
  }
  res.status(204).end();
});
