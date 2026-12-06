# TASKS.md — smart-diagram progress checklist

Single active progress checklist (PRD §11). Update checkpoints after each major step.

## Current status: API paths wired to the PRD §8 contract; seed data available

### Completed 2026-12-06
- [x] Export pipeline fixes (PDF/PNG/lint/typecheck) — commit 09021e9
- [x] **`/api/v1` prefix wiring** — the server now serves the PRD §8 prefix the web client already calls, keeping the legacy `/api` paths as aliases. Root cause of the old mismatch: Express strips the mount prefix, so routers mounted at `/api/projects` with a `"/"` route could not also serve `/api/v1/projects`. Routers now own their full paths (see `apps/api/src/paths.ts`).
- [x] **Top-level `/models` + `/settings`** — the client calls these (PRD §8); the server only had `/ollama/models` and `/ollama/settings`. Both shapes now resolve.
- [x] **Seed data** — `packages/shared/src/seed-data.ts` is the single source of truth; `apps/web/src/store/fakeData.ts` re-exports it and `apps/api/scripts/seed.ts` writes it to Postgres. Idempotent; `--reset` clears first.
- [x] **Non-ASCII export filenames** — Node rejects non-ASCII in header values, so any diagram named with an em dash 500'd on svg/png/pdf export. `sanitizeFilename` now strips them; regression test added.

### Pending
- [ ] npm audit (4 vulns, 2 high) — revisit after export deps decision
- [ ] browser/visual verification of the mockup
- [ ] ELK canvas export wiring (React Flow canvas export) — depends on #1 design
- [ ] `npm run seed` writes fixture ids (p-payments, d-vpc) but the dev DB already held ~13 stray smoke-test projects; consider a `--reset` pass

## Decisions log
- 2026-12-06 — API prefixes: routers register their own full paths under both `API_PREFIX` (`/api/v1`) and `LEGACY_PREFIX` (`/api`) via a local `both()` helper. Do NOT mount a router at a prefix and use relative routes — Express strips the mount path, so `/api/v1/projects` would 404.
- 2026-12-06 — seed fixtures live in `packages/shared`, not `apps/web`, because the API must not import from the web package.
- 2026-12-06 — elkjs import: `import type { ElkNode } from "elkjs"` resolves under NodeNext, but the *default* export does not (elkjs ships no `exports` map and no `esModuleInterop`), so `new Elk()` still needs `createRequire`. Keep the local `ElkConstructor` interface.
- 2026-12-06 — PDF export: `buildImagePdf` now takes `{ png, width, height }` and embeds the PNG bytes as a raw image stream. It previously validated an uncompressed RGBA buffer, which no caller could ever satisfy (svgToPng returns a compressed PNG), so every PDF export 422'd.
- 2026-12-06 — test helper: supertest leaves `.text`/`.body` undefined for non-JSON content types (svg/png/pdf); binary export tests must use `.parse()`. `postBuffer()` in tests/integration/diagrams.test.ts encapsulates this.

## Known issues
- ~~Web `api/client.ts` uses API_BASE='/api/v1' but server mounts /api~~ — RESOLVED 2026-12-06; both prefixes now serve every endpoint.
- Server `diagrams.ts` validation error code is "validation" while generation.test.ts expects "validation_failed" for the generation route — two different routes, two codes; consider unifying later.
- SQLite mentioned in PRD §5.1 but implementation uses PostgreSQL (db/config.ts) — pre-existing divergence, not this batch.
- ELK browser worker bundle is 1.47 MB unbundled in the web build; consider minifying or splitting.
- The web UI still renders from `fakeData` via StoreContext rather than fetching the live API; wiring StoreContext to the client is the natural next step.