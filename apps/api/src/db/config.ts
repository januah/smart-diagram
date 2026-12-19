/**
 * PostgreSQL connection config (database agent scope).
 *
 * These defaults target the local development server (localhost:2345).
 * Deployments MUST override via environment variables or .env — do not rely on
 * the password default outside development.
 */

import dotenv from "dotenv";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const rootEnv = resolve(here, "../../../../.env");
if (existsSync(rootEnv)) {
  dotenv.config({ path: rootEnv, override: false });
}
dotenv.config({ override: false });

function str(key: string, fallback: string): string {
  const v = process.env[key]?.trim();
  return v === undefined || v === "" ? fallback : v;
}

function int(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export interface DbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}

export function dbConfig(): DbConfig {
  return {
    host: str("DB_HOST", "localhost"),
    port: int("DB_PORT", 2345),
    database: str("DB_NAME", "smart-diagram"),
    user: str("DB_USER", "postgres"),
    password: str("DB_PASSWORD", "postgres"),
  };
}
