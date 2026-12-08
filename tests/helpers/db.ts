import { Pool } from "pg";
import { closePool, runMigrations } from "../../apps/api/src/db/index.js";
import { ensureAttachmentsSchema } from "../../apps/api/src/storage/attachmentsStore.js";

/**
 * Test database bootstrap. Credentials resolve from DB_* env vars with the
 * same defaults as apps/api/src/db/config.ts (localhost:2345, user postgres).
 * Tests use a dedicated database (DB_TEST_NAME, default smart_diagram_test);
 * if it does not exist it is created from template1. If Postgres is
 * unreachable the suite fails loudly — never skips silently.
 */

export interface TestDb {
  pool: Pool;
  dbName: string;
}

function envStr(key: string, fallback: string): string {
  const v = process.env[key]?.trim();
  return v === undefined || v === "" ? fallback : v;
}

export function testDbConfig(dbNameOverride?: string): { host: string; port: number; user: string; password: string; dbName: string } {
  return {
    host: envStr("DB_HOST", "localhost"),
    port: Number.parseInt(envStr("DB_PORT", "2345"), 10),
    user: envStr("DB_USER", "postgres"),
    password: envStr("DB_PASSWORD", "postgres"),
    dbName: dbNameOverride ?? envStr("DB_TEST_NAME", "smart_diagram_test"),
  };
}

/** Create the test database if missing, then run migrations against it.
 *  Pass a per-suite dbName so concurrent/interleaved suites do not truncate
 *  each other's data (vitest 5 changed file interleaving; a shared database
 *  caused cross-suite pollution after the vitest 2->5 upgrade). */
export async function bootstrapTestDb(dbNameOverride?: string): Promise<TestDb> {
  const cfg = testDbConfig(dbNameOverride);

  // Ensure the test database exists (connect to template1 as maintenance db).
  const maint = new Pool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: "template1",
    connectionTimeoutMillis: 5_000,
  });
  try {
    const exists = await maint.query("SELECT 1 FROM pg_database WHERE datname = $1", [cfg.dbName]);
    if ((exists.rowCount ?? 0) === 0) {
      await maint.query(`CREATE DATABASE "${cfg.dbName}"`);
    }
  } finally {
    await maint.end().catch(() => undefined);
  }

  // Point the app db layer at the test database.
  process.env.DB_HOST = cfg.host;
  process.env.DB_PORT = String(cfg.port);
  process.env.DB_USER = cfg.user;
  process.env.DB_PASSWORD = cfg.password;
  process.env.DB_NAME = cfg.dbName;

  const pool = new Pool({
    host: cfg.host,
    port: cfg.port,
    user: cfg.user,
    password: cfg.password,
    database: cfg.dbName,
    max: 5,
    connectionTimeoutMillis: 5_000,
  });
  // Fail fast and loudly if Postgres is down.
  await pool.query("SELECT 1");

  // The app's own pool (used by routes) now targets the test db too.
  await runMigrations();
  // The attachments table has no numbered migration (migrations/ is owned by
  // the database agent); the storage layer creates it idempotently.
  await ensureAttachmentsSchema();

  return { pool, dbName: cfg.dbName };
}

/** Truncate all app tables between suites. */
export async function cleanDatabase(pool: Pool): Promise<void> {
  await pool.query("TRUNCATE TABLE diagram_revisions, diagrams, attachments, projects CASCADE");
}

export async function teardownTestDb(pool: Pool): Promise<void> {
  await cleanDatabase(pool).catch(() => undefined);
  await pool.end().catch(() => undefined);
  await closePool().catch(() => undefined);
}