/** Public surface of the db layer. Routes/server.ts should import from here. */

export { getPool, withTransaction, closePool } from "./pool.js";
export { dbConfig, type DbConfig } from "./config.js";
export { runMigrations } from "./migrate.js";
export * as projectsRepo from "./projectsRepo.js";
export * as diagramsRepo from "./diagramsRepo.js";
export * as revisionsRepo from "./revisionsRepo.js";
export * as attachmentRefsRepo from "./attachmentRefsRepo.js";
export { StaleRevisionError, DiagramNotFoundError } from "./revisionsRepo.js";