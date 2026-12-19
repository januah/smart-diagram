/**
 * Seed script — populates the configured database with the demo fixtures from
 * packages/shared (PRD §7.1 persistence).
 *
 *   npm run seed -w apps/api          # insert fixtures, skipping any that exist
 *   npm run seed -w apps/api -- --reset   # wipe projects/diagrams/revisions first
 *
 * Ids are taken verbatim from the fixtures (p-payments, d-vpc, …) rather than
 * generated, so the seeded rows are stable across runs and match what the UI
 * fixtures describe. The script is idempotent: re-running updates the existing
 * rows instead of duplicating them.
 */

import "../src/db/config.js";
import type { PoolClient } from "pg";
import { seedDiagrams, seedDocuments, seedProjects } from "@smart-diagram/shared";
import { closePool, getPool, runMigrations } from "../src/db/index.js";
import { dbConfig } from "../src/db/config.js";

interface SeedOptions {
  reset: boolean;
}

function parseOptions(argv: string[]): SeedOptions {
  return { reset: argv.includes("--reset") || argv.includes("--wipe") };
}

/** Insert-or-update a project, preserving its fixture id and timestamps. */
async function seedProject(client: PoolClient, project: (typeof seedProjects)[number]): Promise<void> {
  await client.query(
    `INSERT INTO projects (id, name, description, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name,
           description = EXCLUDED.description,
           updated_at = EXCLUDED.updated_at`,
    [project.id, project.name, project.description ?? null, project.createdAt, project.updatedAt],
  );
}

/** Insert-or-update a diagram row and its current revision document. */
async function seedDiagram(
  client: PoolClient,
  diagram: (typeof seedDiagrams)[number],
  document: Record<string, unknown> | undefined,
): Promise<void> {
  await client.query(
    `INSERT INTO diagrams (id, project_id, name, type, status, current_revision_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, NULL, $6, $7)
     ON CONFLICT (id) DO UPDATE
       SET project_id = EXCLUDED.project_id,
           name = EXCLUDED.name,
           type = EXCLUDED.type,
           status = EXCLUDED.status,
           updated_at = EXCLUDED.updated_at`,
    [diagram.id, diagram.projectId, diagram.name, diagram.type, diagram.status, diagram.createdAt, diagram.updatedAt],
  );

  if (!document) return;

  // Append the fixture document as revision 1 when the diagram has no history,
  // then point current_revision_id at it.
  const existing = await client.query<{ id: string }>(
    "SELECT id FROM diagram_revisions WHERE diagram_id = $1 AND revision_no = 1",
    [diagram.id],
  );
  const revisionId =
    existing.rows[0]?.id ??
    (
      await client.query<{ id: string }>(
        `INSERT INTO diagram_revisions (id, diagram_id, revision_no, parent_revision_id, document_json, change_summary, source)
         VALUES (gen_random_uuid()::text, $1, 1, NULL, $2::jsonb, $3, $4)
         RETURNING id`,
        [diagram.id, JSON.stringify(document), "seed fixture", "seed"],
      )
    ).rows[0]!.id;

  await client.query("UPDATE diagrams SET current_revision_id = $2 WHERE id = $1", [diagram.id, revisionId]);
}

async function seed(options: SeedOptions): Promise<void> {
  await runMigrations();

  const pool = getPool();
  const cfg = dbConfig();
  console.log(`[seed] target ${cfg.user}@${cfg.host}:${cfg.port}/${cfg.database}`);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (options.reset) {
      const counts = await client.query<{ table: string; n: string }>(
        `SELECT 'projects' AS table, count(*)::text AS n FROM projects
         UNION ALL SELECT 'diagrams', count(*)::text FROM diagrams
         UNION ALL SELECT 'diagram_revisions', count(*)::text FROM diagram_revisions`,
      );
      console.log(`[seed] --reset: clearing ${counts.rows.map((r) => `${r.table}=${r.n}`).join(", ")}`);
      // diagrams/diagram_revisions cascade from projects, but truncate is
      // explicit so a stray orphan row cannot survive.
      await client.query("TRUNCATE TABLE diagram_revisions, diagrams, projects CASCADE");
    }

    for (const project of seedProjects) {
      await seedProject(client, project);
    }

    let seeded = 0;
    for (const diagram of seedDiagrams) {
      await seedDiagram(client, diagram, seedDocuments[diagram.id]);
      seeded += 1;
    }

    await client.query("COMMIT");

    const totals = await client.query<{ table: string; n: string }>(
      `SELECT 'projects' AS table, count(*)::text AS n FROM projects
       UNION ALL SELECT 'diagrams', count(*)::text FROM diagrams
       UNION ALL SELECT 'diagram_revisions', count(*)::text FROM diagram_revisions`,
    );
    console.log(`[seed] seeded ${seeded} diagrams: ${totals.rows.map((r) => `${r.table}=${r.n}`).join(", ")}`);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  await closePool();
}

seed(parseOptions(process.argv.slice(2)))
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(`[seed] failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });