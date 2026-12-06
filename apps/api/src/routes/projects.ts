import { Router } from "express";
import { diagramsRepo, projectsRepo } from "../db/index.js";

export const projectsRouter = Router();

projectsRouter.get("/", async (_req, res) => {
  const projects = await projectsRepo.listProjects();
  res.json({ projects });
});

projectsRouter.post("/", async (req, res) => {
  const project = await projectsRepo.createProject(req.body ?? {});
  res.status(201).json(project);
});

projectsRouter.get("/:id", async (req, res) => {
  const project = await projectsRepo.getProject(req.params.id!);
  if (!project) {
    res.status(404).json({ error: { code: "not_found", message: `project ${req.params.id} not found` } });
    return;
  }
  const diagrams = await diagramsRepo.listDiagrams(project.id);
  res.json({ ...project, diagrams });
});

projectsRouter.patch("/:id", async (req, res) => {
  const project = await projectsRepo.updateProject(req.params.id!, req.body ?? {});
  if (!project) {
    res.status(404).json({ error: { code: "not_found", message: `project ${req.params.id} not found` } });
    return;
  }
  res.json(project);
});

projectsRouter.delete("/:id", async (req, res) => {
  const ok = await projectsRepo.deleteProject(req.params.id!);
  if (!ok) {
    res.status(404).json({ error: { code: "not_found", message: `project ${req.params.id} not found` } });
    return;
  }
  res.status(204).end();
});