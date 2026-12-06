import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getPool } from "./pool.js";

/**
 * Minimal migration runner: numbered .sql files under the repo-root migrations/
 * dir applied in filename order inside one transaction each; recorded in
 * schema_migrations.
 */

/** Walk upward from this module's directory to find the repo-root migrations/. */
function findMigrationsDir(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    const candidate = path.join(dir, "migrations");
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return path.resolve(process.cwd(), "migrations");
}

function resolveMigrationsDir(): string {
  // Prefer an explicit env override; fall back to the discovered repo-root path.
  if (process.env.MIGRATIONS_DIR?.trim()) return process.env.MIGRATIONS_DIR.trim();
  return findMigrationsDir();
}

export async function runMigrations(): Promise<string[]> {
  const dir = resolveMigrationsDir();
  const pool = getPool();

  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename   text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const applied = new Set(
    (await pool.query("SELECT filename FROM schema_migrations")).rows.map(
      (r: { filename: string }) => r.filename,
    ),
  );

  const files = readdirSync(dir)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort();

  const appliedNow: string[] = [];
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(path.join(dir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations (filename) VALUES ($1)",
        [file],
      );
      await client.query("COMMIT");
      appliedNow.push(file);
      console.log(`[db] applied migration ${file}`);
    } catch (err) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw new Error(`migration ${file} failed: ${(err as Error).message}`);
    } finally {
      client.release();
    }
  }
  return appliedNow;
}