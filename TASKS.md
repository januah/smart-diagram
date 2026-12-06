# TASKS.md — smart-diagram progress checklist

Single active progress checklist (PRD §11). Update checkpoints after each major step.

## Current status: fixing the four "incomplete features" bucket

### In progress
- [ ] #4 stubs.ts dead code removal (generation createJob/cancelJob, listOllamaModels, validateDocument re-export) — verify no importers first
- [ ] #3 attachment reference policy (002 migration + repo + route 409 + tests)
- [ ] #2 attachmentIds threading through generation (shared type -> route -> jobs.ts -> prompt context)
- [ ] #1 server-side export: svg renderer + png/pdf + route wiring + tests

### Pending
- [ ] npm audit (4 vulns, 2 high) — revisit after export deps decision
- [ ] browser/visual verification of the mockup
- [ ] ELK canvas export wiring (React Flow canvas export) — depends on #1 design
- [ ] full verification: lint + typecheck (api+web) + tests + web build

## Decisions log
- (fill in as decisions are made)

## Known issues
- Web `api/client.ts` uses API_BASE='/api/v1' but server mounts /api (no v1) — out of scope for this batch; flag to user.
- Server `diagrams.ts` validation error code is "validation" while generation.test.ts expects "validation_failed" for the generation route — two different routes, two codes; consider unifying later.
- SQLite mentioned in PRD §5.1 but implementation uses PostgreSQL (db/config.ts) — pre-existing divergence, not this batch.