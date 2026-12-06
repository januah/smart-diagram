/**
 * DEV SMOKE TEST — not production code.
 * Run with: npx tsx apps/api/scripts/dev-db-smoke.ts
 * Verifies db layer against a live Postgres (DB_* env vars, defaults
 * localhost:2345/smart-diagram). Creates and deletes its own fixture rows.
 */
import {
  closePool,
  diagramsRepo,
  projectsRepo,
  revisionsRepo,
  runMigrations,
} from "../src/db/index.js";
import type { DiagramDocument } from "@smart-diagram/shared";

function assert(cond: unknown, label: string): void {
  if (!cond) throw new Error(`ASSERT FAILED: ${label}`);
  console.log(`ok: ${label}`);
}

async function main(): Promise<void> {
  const applied = await runMigrations();
  console.log(`migrations applied this run: ${applied.length ? applied.join(", ") : "(none new)"}`);

  // projects
  const created = await projectsRepo.createProject({ name: "Smoke project", description: "temp" });
  assert(created.id.length > 0 && created.diagramCount === 0, "createProject");
  assert((await projectsRepo.listProjects()).some((p) => p.id === created.id), "listProjects contains new");
  assert((await projectsRepo.getProject(created.id))?.name === "Smoke project", "getProject");
  assert((await projectsRepo.updateProject(created.id, { name: "Smoke project v2" }))?.name === "Smoke project v2", "updateProject");

  // diagrams
  const d = await diagramsRepo.createDiagram({ projectId: created.id, name: "Smoke diagram", type: "architecture" });
  assert(d.projectId === created.id, "createDiagram references project");
  assert((await diagramsRepo.listDiagrams(created.id)).length === 1, "listDiagrams by project");
  assert((await diagramsRepo.getDiagram(d.id))?.name === "Smoke diagram", "getDiagram");
  assert((await diagramsRepo.updateDiagram(d.id, { status: "generated" }))?.status === "generated", "updateDiagram");
  assert(
    (await projectsRepo.getProject(created.id))?.diagramCount === 1,
    "project diagramCount reflects diagram",
  );

  // revisions with optimistic check
  const doc: DiagramDocument = {
    schemaVersion: 1,
    project: { id: created.id, name: "Smoke project" },
    diagram: { id: d.id, type: "architecture", name: "Smoke diagram" },
    groups: [],
    nodes: [],
    edges: [],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
  } as DiagramDocument;

  const r1 = await revisionsRepo.createRevision(d.id, doc, { source: "smoke" });
  assert(r1.id.length > 0, "createRevision r1");
  let stale = false;
  try {
    await revisionsRepo.createRevision(d.id, doc, { baseRevisionId: "wrong-id" });
  } catch (e) {
    stale = (e as Error).name === "StaleRevisionError";
  }
  assert(stale, "createRevision rejects stale baseRevisionId");

  const revs = await revisionsRepo.listRevisions(d.id);
  assert(revs.length === 1, "listRevisions after one commit");
  const full = await revisionsRepo.getRevision(d.id, 1);
  assert(full?.document !== undefined, "getRevision returns document");
  assert(
    (await diagramsRepo.getDiagram(d.id))?.latestRevisionId === r1.id,
    "diagram current_revision_id updated",
  );

  // cleanup
  assert(await projectsRepo.deleteProject(created.id), "deleteProject cascades diagrams+revisions");
  assert((await diagramsRepo.getDiagram(d.id)) === undefined, "diagram gone after cascade");
  assert((await revisionsRepo.listRevisions(d.id)).length === 0, "revisions gone after cascade");

  await closePool();
  console.log("ALL SMOKE TESTS PASSED");
}

main().catch((err) => {
  console.error("SMOKE TEST FAILED:", err);
  process.exit(1);
});