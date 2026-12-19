# TASKS.md — smart-diagram progress checklist

Single active progress checklist (PRD §11). Update checkpoints after each major step.

## Inspection backlog

**2026-12-13 · Release blocked.** [End-user inspection, screenshots and test scope](docs/end-user-inspection.md) · [Implementation sequence and exit tests](docs/end-user-inspection.md#implementation-plan)

The walkthrough is complete. Remediation remains open. Start with UX-01 and rerun the populated-editor cases on the unmodified build after the fix. P0 indicates a blocked journey, unsafe change or unusable output. P1 covers other material gaps. Each link includes acceptance checks. Check off work only after verifying it.

### 1. Protect existing diagrams

- [x] **P0** [UX-01 Open saved diagrams reliably](docs/end-user-inspection.md#ux-01-open-saved-diagrams-reliably) · Web · S · FR-04 · **2026-12-13**
- [x] **P0** [UX-02 Keep hidden elements when editing](docs/end-user-inspection.md#ux-02-keep-hidden-elements-when-editing) · Editor · M · FR-06/09 · **2026-12-13**
- [x] **P0** [UX-03 Show whether the current edit was saved](docs/end-user-inspection.md#ux-03-show-whether-the-current-edit-was-saved) · Web + API · M · FR-01/09 · **2026-12-13**
- [x] **P0** [UX-04 Prevent older drafts from replacing newer work](docs/end-user-inspection.md#ux-04-prevent-older-drafts-from-replacing-newer-work) · Web + API · L · FR-07/09/10 · **2026-12-13**
- [x] **P0** [UX-05 Make presentation and dialogs safe](docs/end-user-inspection.md#ux-05-make-presentation-and-dialogs-safe) · Web · S · FR-04/14 · **2026-12-13**
- [x] **P0** [UX-06 Restore backups containing files](docs/end-user-inspection.md#ux-06-restore-backups-containing-files) · Storage · M · PRD §8 · **2026-12-13**
- [x] **P0** [UX-07 Block destructive Mermaid imports](docs/end-user-inspection.md#ux-07-block-destructive-mermaid-imports) · Editor · M · FR-16 · **2026-12-13**

### 2. Get from a blank page to a saved result

- [x] **P1** [UX-08 Make the first diagram intentional](docs/end-user-inspection.md#ux-08-make-the-first-diagram-intentional) · Design + Web · M · FR-01/02/15 · **2026-12-19**
- [x] **P0** [UX-09 Turn a completed generation into editable work](docs/end-user-inspection.md#ux-09-turn-a-completed-generation-into-editable-work) · Editor + API · L · FR-02/03 · **2026-12-13**
- [x] **P1** [UX-10 Report the actual local model connection](docs/end-user-inspection.md#ux-10-report-the-actual-local-model-connection) · API + Web · M · AC-08
- [x] **P1** [UX-11 Respect type and edit scope](docs/end-user-inspection.md#ux-11-respect-type-and-edit-scope) · AI + API · L · FR-02/03/10/11
- [x] **P1** [UX-12 Show what the model will read](docs/end-user-inspection.md#ux-12-show-what-the-model-will-read) · AI + Web · M · FR-12 · **2026-12-19**

### 3. Make the canvas and shared output readable

- [x] **P1** [UX-13 Give the diagram room on laptops](docs/end-user-inspection.md#ux-13-give-the-diagram-room-on-laptops) · Design + Web · M · PRD §4 · **2026-12-19**
- [x] **P0** [UX-14 Keep connections and labels attached](docs/end-user-inspection.md#ux-14-keep-connections-and-labels-attached) · Rendering · L · FR-06/08 · **2026-12-19**
- [x] **P0** [UX-15 Deliver readable PDF and complete export options](docs/end-user-inspection.md#ux-15-deliver-readable-pdf-and-complete-export-options) · Exports · M · FR-08 · **2026-12-19**
- [x] **P1** [UX-16 Render the meaning of each diagram type](docs/end-user-inspection.md#ux-16-render-the-meaning-of-each-diagram-type) · Rendering · L · FR-11 · **2026-12-19**
- [x] **P1** [UX-17 Preserve grouping through Mermaid exchange](docs/end-user-inspection.md#ux-17-preserve-grouping-through-mermaid-exchange) · Shared + Web · M · FR-16 · **2026-12-19**

### 4. Complete everyday editing and navigation

- [x] **P1** [UX-18 Create and modify a graph without JSON](docs/end-user-inspection.md#ux-18-create-and-modify-a-graph-without-json) · Editor · L · FR-04/05 · **2026-12-19**
- [x] **P1** [UX-19 Make Undo and recovery dependable](docs/end-user-inspection.md#ux-19-make-undo-and-recovery-dependable) · Editor + API · M · FR-09 · **2026-12-19**
- [x] **P1** [UX-20 Help people repair JSON](docs/end-user-inspection.md#ux-20-help-people-repair-json) · Web · M · FR-07 · **2026-12-19**
- [x] **P1** [UX-21 Find and manage existing work](docs/end-user-inspection.md#ux-21-find-and-manage-existing-work) · Design + Web · M · FR-01/13 · **2026-12-19**
- [x] **P1** [UX-22 Make settings take effect](docs/end-user-inspection.md#ux-22-make-settings-take-effect) · Web + API · M · PRD §4 · **2026-12-19**
- [x] **P1** [UX-23 Support keyboard use and readable instructions](docs/end-user-inspection.md#ux-23-support-keyboard-use-and-readable-instructions) · Design + Web · M · AC-13 · **2026-12-19**
- [x] **P1** [UX-24 Keep walkthroughs easy to follow](docs/end-user-inspection.md#ux-24-keep-walkthroughs-easy-to-follow) · Web · M · FR-13/14 · **2026-12-19**

### 5. Release review

- [ ] [Run the acceptance matrix](docs/end-user-inspection.md#release-verification) on the repaired build. Record the original 20 AC-01 results separately from the 12 additional prompts. Attach browser, recovery and export evidence.

## Earlier milestones

The following results describe earlier builds. The inspection above supersedes the preliminary gap list. Five diagram types can be requested and editing shortcuts exist. Rendering, safe shortcut scope and generation through Apply need verification.

### Completed 2026-12-13 — AC-12 security test suite (23/23)
PRD AC-12: "Security tests reject unsafe SVG, path traversal, oversized upload, malicious attachment instructions and unauthorized network requests."
- [x] **AC-12.1: Path traversal prevention** (4 tests) — busboy sanitizes filenames, UUID storage names prevent traversal, project ID validation, diagram ID traversal rejected
- [x] **AC-12.2: Oversized upload protection** (2 tests) — MAX_UPLOAD_MB enforcement (1MB test), boundary acceptance
- [x] **AC-12.3: Unsafe SVG rejection** (3 tests) — script tags, onload handlers, external resource references all rejected by AJV validation
- [x] **AC-12.4: Malicious attachment instruction handling** (3 tests) — executable MIME types rejected, dangerous filenames stored safely, content-type validation
- [x] **AC-12.5: Unauthorized network requests** (3 tests) — no external refs in SVG exports, no cloud connections during export/backup
- [x] **AC-12.6: Input validation and sanitization** (5 tests) — SQL injection, XSS, path traversal, malformed JSON, numeric validation
- [x] **AC-12.7: Basic authorization checks** (3 tests) — cross-project access, project ownership validation
- [x] **Verify**: 23/23 PASS (296ms). Two TODO items identified by tests: (1) `restoreBackup` should validate attachment storage keys, (2) diagram names should be sanitized of HTML.
- [x] **Test file**: `tests/integration/security-ac12.test.ts` — runs with `npx vitest run tests/integration/security-ac12.test.ts`

### Completed 2026-12-12 — AC-01 acceptance test executed: 20/20 valid (threshold 18/20)
PRD AC-01: "Generate valid editable architecture and flowchart from 20 curated prompts; at least 18/20 valid after at most one repair, with no dangling references." Model: `qwen4-35b-256k:latest` (user-selected), probe gate on, concurrency 1, sequential.
- [x] **Corpus**: `tests/acceptance/ac01-corpus.json` — 20 curated prompts (10 architecture + 10 flowchart; simple/medium/complex mix). Each carries machine-checkable expectations (minNodes/minEdges/minGroups, label keywords).
- [x] **Harness**: `tests/acceptance/ac01.spec.mjs` — per prompt: create a real harness diagram (the generate route 404s on unknown ids), POST /generate with explicit model, poll the job to terminal, then validate: (1) schema + type semantics via the shared `validateDiagramDocument` (same rules as the server boundary); (2) **dangling references** — edge endpoints, node groupId, group parentId (the API does NOT check these; AC-01 requires it); (3) corpus expectations. Per-prompt documents saved to `tests/acceptance/results/<id>.json`; merged `summary.json`. Run with `node tests/acceptance/ac01.spec.mjs` (API must be up; `AC01_ONLY=arch-01` for subsets, `AC01_MODEL` to override).
- [x] **Result: 20/20 valid** (threshold 18/20). Every document schema-valid, zero dangling references, all corpus expectations met. Durations 32–175s (mean 103s); the worker's bounded-repair path was never needed — every prompt produced parseable JSON on the first attempt.
- [x] **Corpus calibration note**: the initial arch-06 expectation (`minNodes: 8`) was an arbitrary guess, not an AC requirement — the model faithfully represented subnets as *groups* (boundaries) with one app node per region (5 nodes, 9 groups). Fixed the expectation to `minGroups: 6` (captures the nested structure the prompt demands) and re-ran; passes. Lesson: corpus expectations must encode AC-01's actual criteria (valid + no dangling refs), not invented structure quotas.
- [x] **Cleanup**: the 23 harness diagrams created by the runs were deleted from the live DB; fixtures intact (5 seed diagrams).
- **AC-01 is now EXECUTED and PASSING.** Remaining acceptance gates: AC-09 (offline), AC-10 (perf), AC-11 (benchmarks), AC-12 (security), AC-13 (accessibility), AC-02/03/06 (fixture/rendering sign-off).
- [x] **Finding — probe miscalibration FIXED (two independent causes)**: the AC-01 run logged "failed capability probe but was used" for all 23 jobs while real generation was 20/20 valid. Root causes, both in `apps/api/src/ollama/probe.ts`:
  1. **Timeout**: the 20s `OLLAMA_PROBE_TIMEOUT_MS` default aborted ("This operation was aborted") while the 37 GB model cold-loaded. Default raised to **120s** (env.ts + .env.example documented).
  2. **Validation mismatch**: the probe validated output against the *full* `diagramDocumentSchema` but only enforced a *minimal* schema via Ollama `format` — a model can satisfy the probe contract yet omit optional document fields (`project`, `groups`), producing false negatives. The probe now validates against its own `PROBE_SCHEMA` (the actual format contract, PRD §6.1: "can the model produce schema-valid structured JSON"), and `numPredict` was raised 256→1024 because verbose models truncated mid-JSON at 256 tokens (`done_reason: "length"`).
  - Verified live: `GET /api/v1/ollama/capabilities` now returns `structuredOutputOk: true` for qwen4-35b-256k. The gate no longer emits spurious "failed capability probe" warnings for this model.

## Previous status: FR-04 minimap COMPLETE (browser-verified) + duplicate-key bug fixed — 2026-12-12

### Completed 2026-12-12 — FR-04 minimap browser verification + 2 real bugs fixed
Commit 71eb1e3 added the minimap (React Flow `MiniMap` + toolbar toggle, present-mode suppression) and an e2e spec; this session verified it in a real browser and fixed two genuine defects the verification surfaced:
- [x] **Bug 1 — duplicate React key `sg-payment-api` (console warning, pre-existing latent)**: ELK returns `children: []` for BOTH leaf nodes and childless compound groups (verified with a standalone ELK probe: `sg-empty` comes back `x/y` set, `children: []`). `flatten` in `apps/web/src/renderers/useElkLayout.ts` classified nodes by `children.length > 0`, so a security group with zero member nodes (`sg-payment-api` in the d-vpc fixture) was misclassified as a leaf node while `groupNodes` (built from `document.groups`) also rendered it → duplicate ids in `rfNodes` → React "two children with the same key" warning. Fixed by classifying with a `groupIds: Set<string>` derived from the document, not ELK's output shape. This bug predates the minimap (it also fired in the playback spec's console-hygiene check) but was only *noticed* once the minimap started rendering node rectangles.
- [x] **Bug 2 — `@xyflow/react` 13.0.3 MiniMap render loop**: the 13.0.3 bundle's MiniMap selector `e => e.nodes.map(n => n.id)` returns a fresh array per call; combined with zustand v5 `useSyncExternalStore` semantics this produced continuous re-renders (the duplicate-key warning fired on every store update). Upgraded to **13.1.0** (`npm install @xyflow/react@13.1.0 -w apps/web`); the warning is gone with the fresh bundle. npm audit still 0 vulnerabilities. NOTE: after a dependency upgrade the Vite dev server must be restarted — the stale `node_modules/.vite/deps` cache kept serving the old bundle and masked the fix until restart.
- [x] **Spec fix — `tests/e2e/minimap.spec.mjs` present-mode assertion**: the fullscreen present overlay sits *above* the still-mounted editor canvas, so a whole-DOM `.react-flow__minimap` count can never be 0 while presenting. Scoped the check to the overlay (`div.fixed.inset-0.z-50`), which is what "present mode hides the minimap" actually means.
- [x] **Verify**: typecheck + lint clean; **176/176 tests**; all five browser specs green — minimap 8/8, playback 30/30, interactive 21/21, renderers 18/18, templates 13/13 (90 checks total). FR-04 residual gap "no minimap" closed; node resize remains the only open FR-04 item.

## Previous status: FR-10 chat refine preview/apply/reject (AC-04) — COMPLETE 2026-12-11

### Completed 2026-12-11 — FR-10 chat refine preview/apply/reject (AC-04)
PRD FR-10: "AI edit via chat: add/remove/relabel/reconnect/group elements; preview changes, apply or reject; scope to selection where requested." AC-04: "Targeted AI edit changes only requested elements or explicitly previewed dependencies; unrelated pinned positions remain unchanged; reject restores original."
- [x] **Semantic diff engine**: `packages/shared/src/document-diff.ts` — `computeDocumentDiff(before, after)` + `summarizeDiff`. Diffs nodes/edges/groups/pins by stable id (added/removed/changed), order- and key-order-insensitive (canonical JSON stringify), flags scene changes. 11 unit tests.
- [x] **Preview instead of auto-apply**: GeneratePanel chat tab now holds the completed proposal as a PREVIEW (`proposal` + `proposalDiff` state) with an explicit Apply/Reject pair — the old flow auto-applied on completion, violating AC-04's "preview changes, apply or reject". Apply posts `/apply` (409 stale-safe); reject drops the preview (stored document untouched = "reject restores original").
- [x] **Selection scoping**: EditorPage passes `selectedNodeIds` into GeneratePanel; the chat tab shows a scope chip and sends `selectedIds` with the refine request (the API route + prompt builder already supported it — the web client never sent it).
- [x] **Bug found & fixed — phantom model in refine requests**: GeneratePanel initialised its model from the fake fixture list (`qwen3:32b-q4_k_m`, which does not exist on this Ollama) and only synced when the store's default arrived *and* local state was empty. A refine therefore targeted a phantom model → 404. Fixed with a ref-guarded sync that follows the store's active model whenever it changes, without fighting a manual dropdown choice.
- [x] **Verify**: typecheck + lint clean; **176/176 tests** (was 165; +11 diff tests); new browser spec `tests/e2e/fr10-refine.spec.mjs` — **15/15 checks** (preview appears, diff summary, reject leaves canvas+revisions unchanged, apply creates a revision, selection scope chip, selectedIds in the request, no console errors). All four prior browser specs re-run green: playback 30/30, interactive 21/21, renderers 18/18, templates 13/13.
- [x] **Note — FR-10 e2e mutates the live DB**: the apply test commits a model-produced proposal over d-vpc, dropping fixture nodes/scenes. `seed:reset` restores fixtures afterwards; the playback/interactive/renderers specs depend on fixture content, so reseed before running them after an FR-10 e2e.

### Completed 2026-12-11 — FR-15 templates for AWS, Azure, GCP, generic architecture, microservices, workflows, database schemas; local icon library + search
PRD FR-15 (P1): "Templates for AWS, Azure, GCP, generic architecture, microservices, workflows and database schemas; local icon library and search." PRD §4.1 puts templates on the Dashboard; PRD §5.1 requires "licensed cloud vendor icon assets stored locally and sanitized SVGs" but §11 risk table says "use original generic symbols where needed" — implemented as original generic symbols (legal-safe), vendor-neutral.
- [x] 1. `packages/shared/src/templates.ts`: 7 template families (aws-multi-az, azure-hub-spoke, gcp-shared-vpc, generic-three-tier, microservices, approval-workflow, erd-users-orders), ICON_LIBRARY (24 original stroke icons in 6 categories), searchTemplates/searchIcons, applyTemplate (stamps project/diagram ids). Exported from index.ts.
- [x] 2. API route `apps/api/src/routes/templates.ts`: GET /templates (+?q=&category=), GET /templates/:id (404 on unknown), GET /icons (+?q=&category=); dual-prefix registration per paths.ts; mounted in server.ts and tests/helpers/app.ts.
- [x] 3. Web: `TemplateGallery` component on the dashboard (search box + category tabs + "Use template" → prompt for project → creates diagram seeded from template); icon picker in InspectorPanel (searchable grid, write-through via onEdit); StoreContext.createDiagramFromTemplate.
- [x] 4. Renderers: `IconGlyph` component; service cards render the icon next to the label (canvas); server SVG export draws icon glyphs as M/L stroke paths (rasterizer subset only supports M/L strokes — iconPathPoints helper converts the library paths).
- [x] 5. Tests: `tests/unit/templates.test.ts` (10 tests: catalog coverage, schema+semantic validation of every skeleton, unique ids, resolvable refs, icon resolution, search, applyTemplate stamping) + `tests/integration/templates.test.ts` (7 tests: both prefixes, q/category filters, 404, icon search, lifecycle round-trip).
- [x] 6. Verify: typecheck + lint clean; **165/165 tests pass** (was 148); browser specs: templates 13/13, playback 30/30, interactive 21/21, renderers 18/18. Committed.
- [x] **Bug found & fixed — web client never sent JSON content-type**: browser `fetch` sends string bodies as `text/plain;charset=UTF-8`, which Express `express.json()` does not parse, so `req.body` arrived empty and every JSON mutation from the browser silently lost its payload (template save 400'd; a project probe confirmed createProject dropped its name too). Fixed in `apps/web/src/api/client.ts` `request()`: set `content-type: application/json` for string bodies (FormData keeps its multipart header). This was a latent bug affecting ALL browser JSON mutations, exposed by the FR-15 e2e.
- [x] **Note — e2e console hygiene**: seeded demo diagrams without revision 1 cause benign 404s when the store probes `/revisions/:id`; interactive/renderers specs now filter "404 (Not Found)" alongside favicon.

## Earlier milestone — UI wired to the live API via StoreContext

### Completed 2026-12-08 — Mermaid import/export (FR-16, P2 scope)
- [x] **1. `packages/shared/src/mermaid.ts`**: `documentToMermaid` + `mermaidToDocument` for the flowchart subset (headers, node shapes incl. the database cylinder, labeled/dashed/undirected edges, nested subgraphs → groups). Hand-rolled parser, no mermaid dependency (keeps the app offline). Every dropped construct produces an explicit loss warning (FR-16); non-flowchart syntax is refused with a clear error. Exported from `packages/shared/src/index.ts`.
- [x] **4 bugs found by the new tests and fixed**:
  - `nodeShape` returned `[("` for the database shape but the caller closed it with `]`, producing invalid `db[("]DB]` text. Replaced with `nodeBrackets` returning a matched `{open, close}` pair.
  - Export escaped quotes as `#quot;`; Mermaid's actual convention is the HTML entity `&quot;`. Export now uses `escapeLabel`/`unescapeLabel` (entities), matching what Mermaid itself emits and parses.
  - Edge labels were emitted *after* the target (`client --> |"x"|` with no target). Mermaid puts the label between arrow and target: `client --> |"x"| api`.
  - `subgraph ... end` closers were indented one level too shallow.
  - Import regexes could not parse real-world syntax: unquoted labels containing brackets, single-quoted labels, quoted labels containing brackets, and edges whose endpoints were never declared. Edge capture-group indices had also shifted when alternatives were added.
  - **Implicit nodes**: the parser added edge endpoints to the same set used to detect "declared" nodes, so the backfill loop never fired. Now `declaredNodeIds` tracks only explicit definition lines, so an endpoint that appears solely in an edge becomes a real node + warning.
- [x] **2. ExportMenu**: "Mermaid (.mmd)" item. Semantic serialisation from the live document (not pixels), so it needs `getDocument`; loss warnings surface inline instead of being silently dropped.
- [x] **3. `ImportMermaidDialog`**: paste → live parse preview (node/edge/group counts + every loss warning) → "Apply as new revision". Wired into EditorPage via a new toolbar Import button; applying goes through `updateDocument`, so an import is undoable like any other edit.
- [x] **5. Verify**: typecheck + lint clean; **73/73 tests pass** (9 new). Live smoke test against the running stack: parsed 3 nodes/2 edges/2 groups, `classDef` warned, POST revisions 201, read-back valid, invalid document rejected 400 `validation_failed`. Seed data reset afterwards.

### Completed 2026-12-08 — Storage & backup buttons (PRD §8: export/import backup and clear/delete controls)
- [x] **`packages/shared/src/backup.ts`**: backup envelope format (`BackupEnvelope`, `BackupRevision`, `BackupDiagram`, `BackupAttachment`, `RestoreReport`, `ClearReport`), versioned and forward-compatible. Exported from the package index.
- [x] **`apps/api/src/storage/backupService.ts`**: `createBackup()` snapshots projects/diagrams/revisions/attachments in one transaction; `restoreBackup()` is idempotent (`ON CONFLICT DO NOTHING`, same ids + timestamps) and schema-validates every revision document before writing anything; `clearAllData()` counts then deletes. The skip list is bounded to 50 ids so a large backup cannot balloon the response.
- [x] **`apps/api/src/routes/backup.ts`**: GET `/backup` (download envelope), POST `/backup/restore` (400 `invalid_backup` on a bad envelope), DELETE `/backup/data` (400 `confirmation_required` unless the body carries `{ confirm: "DELETE ALL DATA" }`). Registered in server.ts and tests/helpers/app.ts. Blob directories are removed on clear by reading project ids *before* the delete.
- [x] **Web**: `client.ts` gained `downloadBackup`/`restoreBackup`/`clearAllData`; SettingsPage's three storage buttons are now live (Back up now → file download; Restore → file picker → import report; Clear all data → window.confirm + server-side phrase check).
- [x] **`tests/integration/backup.test.ts`**: 6 tests (envelope shape, idempotent restore, malformed envelope 400, schema-invalid document 400, clear requires confirmation, clear empties the DB).
- [x] **Verify**: typecheck + lint clean; **79/79 tests pass**. Live smoke test: GET /backup 200 → restore skipped all 9 existing rows → clear without confirmation 400 → clear with phrase deleted 3/3/3 → restore re-inserted all 3 projects with original ids/timestamps → revision history intact.

### Remaining P2 backlog
- Browser findings for backup, restore and Mermaid are tracked in UX-06, UX-07 and UX-17.

### Completed 2026-12-08 — npm audit remediation
- [x] **0 vulnerabilities** (was 8: 2 critical, 2 high, 4 moderate). Upgraded: vitest 2.1.5→5.1.2 (clears tinypool critical RCE, @vitest/mocker path traversal + injection), vite 5.4.11→7.3.8 (clears esbuild dev-server advisory), react-router-dom 6.28→7.18.7 (clears 4 high: open redirect, constructor injection, ReDoS), @types/node 20→22 (vitest 5 peer requirement). Clean reinstall of node_modules + lockfile.
- [x] **Vitest 5 config migration**: `poolOptions.forks.singleFork` was removed in vitest 4+; replaced with top-level `maxWorkers: 1` in vitest.config.ts (the deprecation warning was the clue — files were running concurrently against the shared test DB).
- [x] **Test DB isolation**: each integration suite now bootstraps its own database (`smart_diagram_test_<suite>`) via `bootstrapTestDb(dbNameOverride)` — removes the cross-suite truncation race entirely. 64/64 tests pass; typecheck, lint, API + web production builds all green.

### Completed 2026-12-08 — known-issue fixes
- [x] **A. Cancelled-job race FIXED** (`apps/api/src/ollama/jobs.ts`): two guards — `setStage` now treats terminal status as sticky (a cancelled job is never overwritten back to "running" by intermediate stage updates), and the completion path gates the document attachment + status write on `wasCancelled()`. A cancelled job now stays cancelled and carries no document. Regression test `tests/unit/jobs-cancel-race.test.ts` mocks the Ollama client and fails without the fix (verified by stashing).
- [x] **B. Validation error-code divergence FIXED**: `diagrams.ts` revisions route now returns `"validation_failed"` (was `"validation"`), matching `generation.ts` and the integration test. Added a regression test pinning both save-boundary routes to the same code.
- [x] **C. Verify**: typecheck + lint clean; 64/64 tests pass (2 new regression tests); cancel-race test confirmed to catch the regression.

### Completed 2026-12-07 — P3 batch (editing power)
- [x] **11. Multi-select + delete nodes**: DiagramCanvas tracks a selection Set; Ctrl/Cmd+click toggles nodes in/out, plain click replaces, pane click clears. `onSelectionChange` reports the set to EditorPage, which shows a "Delete N nodes" affordance under the canvas and handles Delete/Backspace (ignored while typing). Delete removes nodes, touching edges, and their layout pins in one undoable document edit.
- [x] **12. Present mode**: toolbar Present button opens a fullscreen overlay (fixed inset-0, z-50) rendering the canvas without chrome; Esc or the exit button closes it. Button disabled when no diagram is open.
- [x] **13. Chat tab wired**: the "not implemented yet" placeholder is now a real refine flow — instruction textarea → POST /diagrams/:id/refine → SSE stage progress (shared with the generate panel) → on completion the validated proposal is applied via POST /diagrams/:id/apply and the store refreshes. Verified live: refine 202 → job tracked; apply 201 → revision created. (The tinyllama model produced invalid JSON on the smoke instruction — a model-quality issue, diagnostics surfaced correctly; the known-issue entry below covers model gating.)
- [x] **14. Verify**: typecheck + lint clean; 62/62 tests pass; live smoke test of refine + apply; port released.

### Completed 2026-12-07 — P2 batch (generation loop quality)
- [x] **6. Generation progress panel**: GeneratePanel now tracks a structured `JobProgress` (stage, status, elapsed, error). Running jobs show a stage label (Queued → Probing model → Prompting → Awaiting response → Validating → Repairing), a progress bar, elapsed timer (1s tick), and a **Cancel** button wired to `POST /jobs/:id/cancel`. Terminal states render in the status line; Generate button disables while running. Verified live: generate 202 → cancel 204 → job status "cancelled".
- [x] **7. Project chooser on "New diagram"**: the dashboard prompts for a project number (1–N) instead of silently using `projects[0]`; invalid input shows an inline error; the no-projects case still creates one implicitly.
- [x] **8. Recent diagrams sorted by updatedAt** descending on the dashboard, independent of API ordering or local mutation insertion.
- [x] **9. JsonSourcePane resync fix**: `docKey` was `${id}:${schemaVersion}:${nodes.length}:${edges.length}` — undo/redo that preserves counts (positions/labels only) never resynced the buffer. Now keyed on `JSON.stringify(doc)`; once the user types, their buffer wins until save (dirtyRef semantics documented in code).
- [x] **10. Verify**: typecheck + lint clean; 62/62 tests pass; live smoke test of generate/cancel/job-status; port released.

### Completed 2026-12-07 — P1 batch (end-user trust & correctness)
- [x] **1. Real file attachment upload**: GeneratePanel no longer seeds a fake `terraform-vpc.tf` row. Attach button opens a real file picker (accept list mirrors the server MIME allow-list), uploads via `POST /projects/:id/attachments`, shows real filename/byte size, sends real `attachmentIds` with the generation request, and removes attachments via `DELETE /attachments/:id` (optimistic, restores on 409 reference-policy rejection). New `api.listAttachments` client helper. Verified live: upload 201, list, delete 204.
- [x] **2. Rename/delete for projects & diagrams**: dashboard project cards and recent-diagram rows now have rename/delete actions (window.prompt/confirm) wired through new store mutations `renameProject`/`renameDiagram` to the existing PATCH endpoints; delete uses the existing DELETE endpoints. Removed the phantom `/diagrams/demo` fallback from ProjectCard and `createDiagramSafe`. Verified live: PATCH project 200, PATCH diagram 200.
- [x] **3. Dead-button sweep**: Settings "Test" now really probes Ollama (patch URL → GET /models, shows Reachable/Unreachable); Settings "Refresh" calls store `refresh()`; editor grid toggle drives React Flow `<Background>`; re-layout button clears all pins and recomputes; double-click on a node clears its pin; ShellNav "Editor" link points at the first real diagram instead of `/diagrams/demo`; dashboard search now also filters diagrams (placeholder promised both).
- [x] **4. 404 handling**: catch-all route in App.tsx ("Page not found" + back link); editor shows a "Diagram not found" state when the id is absent after the live list loads (fixtures no longer mask a deleted diagram).
- [x] **5. Verify**: typecheck + lint clean; 62/62 tests pass; live smoke test of web/health/projects/attachments/rename/upload/delete; seed names restored afterwards.

### Completed 2026-12-07
- [x] **Editor breadcrumb** — now reads the real project name via `getProject(diagram.projectId)` instead of hardcoding "Payment Platform" (EditorPage.tsx)
- [x] **Vite strictPort** — added `strictPort: true` to `apps/web/vite.config.ts` so a port collision fails loudly instead of silently falling back to another port
- [x] **seed:reset run** — cleared the ~13 stray smoke-test projects; DB now holds only the 3 seed fixtures (p-payments, d-vpc, + 1 more)

### Completed 2026-12-06
- [x] Export pipeline fixes (PDF/PNG/lint/typecheck) — commit 09021e9
- [x] **`/api/v1` prefix wiring** — routers own their full paths under both prefixes (`apps/api/src/paths.ts`); top-level `/models` + `/settings` added; non-ASCII export filenames fixed
- [x] **Seed data** — `packages/shared/src/seed-data.ts` single source of truth; `npm run seed` / `seed:reset`
- [x] **StoreContext wired to the live API**: fetches projects/diagrams/models on mount, exposes create/delete mutations, surfaces load errors; fixtures remain only as offline fallback. Dashboard "New project"/"New diagram" create real rows; Generate starts a real job + streams SSE stages; Settings "Save settings"/"Test" PATCH the live API; status dots reflect real Ollama reachability.
- [x] **ExportMenu wired to the server export endpoint**: SVG/PNG(1x/2x/3x)/PDF go through POST /api/v1/diagrams/:id/export with scale honored; client-side canvas export remains only as a fallback for the demo route. Errors render inline instead of window.alert.
- [x] **Canvas interaction (FR-04 partial)**: nodes are now selectable and draggable; dragging persists the position as a layout pin (document.layout.pins) via store.updateDocument → POST /revisions, and pins survive re-layout through a post-layout override in useElkLayout. Toolbar zoom/fit now drive React Flow's real viewport instead of a CSS font-size. Selection state is tracked in the canvas; the inspector still renders fixtures.
- [x] **InspectorPanel wired to the live selection**: label/subtitle edits and group re-parenting write through to the document (new revision per edit); warnings/assumptions come from the live document; the Layers tab renders the real group hierarchy; empty state prompts the user to select a node. Verified end-to-end against the API (rename + pin persisted).
- [x] **JsonSourcePane is now live (FR-07)**: editable textarea bound to the canonical document, debounced AJV validation (same schema as the server via new shared `validateDiagramDocument`), "Save JSON" commits a revision with optimistic concurrency (409 handled with a clear message), Diagnostics tab shows real schema errors + model warnings, Revisions tab lists actual revision history. No more dangerouslySetInnerHTML or SAMPLE string. Verified end-to-end (201/409/400 paths).
- [x] **jobs.ts memory leak fixed**: terminal generation jobs are now bounded by an LRU cap (MAX_TERMINAL_JOBS, default 100) + TTL (TERMINAL_JOB_TTL_MS, default 30 min); eviction drops the job record, its prompt payload, and its listener set. Limits are env-configurable (env.ts + .env.example). Regression test proves the cap (fails with 5 retained when eviction is disabled).
- [x] **Undo/redo for canvas edits (FR-04)**: per-diagram document history in `apps/web/src/store/documentHistory.ts` (pure, tested); StoreContext exposes undoDocument/redoDocument/canUndo/canRedo; EditorPage toolbar buttons + Ctrl/Cmd+Z, Ctrl/Cmd+Y, Ctrl/Cmd+Shift+Z shortcuts (ignored while typing in inputs). Each edit pushes the previous document onto the undo stack and clears redo; stacks bounded at MAX_HISTORY=50.

### Pending
Audit 2026-12-09: cross-checked against PRD FR/AC tables and phase plan §11. Verified green: typecheck, lint, 79/79 tests.

### Completed 2026-12-10 — FR-11 type-specific renderers (AC-06 foundation)
- [x] **1. Shared readers** (`packages/shared/src/type-profiles.ts`): added `readFields` (ERD entity columns with PK/FK keys), `readGatewayDirection` (xor/and/or/eventBased/complex), `GATEWAY_DIRECTIONS`, `EntityField` type. All readers tolerate missing/malformed variants. 5 new tests in `tests/unit/type-profiles.test.ts`.
- [x] **2. Server SVG renderer dispatch** (`apps/api/src/exports/renderSvg.ts`): `renderDocumentToSvg` now dispatches per `diagram.type`:
  - **ERD**: entity-table renderer — header row carries `PK <field> — <entity>`, field rows show FK markers + types; each relationship edge gets a crow's-foot glyph (1:1 bars, 1:N foot, N:M double foot) at the target end; falls back to reading cardinality from the edge label when the variant is absent.
  - **Sequence**: deterministic column layout (no ELK) — participant boxes on a horizontal band, dashed lifelines, numbered message arrows in document order, replies dashed, create/delete coloured (teal/pink).
  - **BPMN**: ELK flow with per-type geometry — events as circles (start thin teal / end thick pink), gateways as diamonds with direction marker (✕ + ○ ⚡ ◇), tasks as rounded boxes, lane groups as dashed bands.
- [x] **3. Rasterizer extended** (`apps/api/src/exports/rasterize.ts`): `<line>` and `<circle>` support added — the FR-11 renderers emit both and the pure-JS PNG writer was silently dropping them. New `tests/unit/rasterize.test.ts` (3 tests).
- [x] **4. Web canvas parity** (`apps/web/src/renderers/`): `buildElkInput.ts` exports `nodeSizeFor` (per-type node sizing mirroring the server); DiagramCanvas gained `ErdEntityNode` (title bar + PK/FK rows), `BpmnEventNode` (circle), `BpmnGatewayNode` (diamond), selected via document type + node variant.
- [x] **5. Seed fixtures** (`packages/shared/src/seed-data.ts`): new project `p-checkout` with `d-checkout-seq` (sequence, 4 participants, 5 typed messages) and `d-approval-bpmn` (BPMN, start/end events, xor gateway, lane); ERD fixture upgraded with `variant.fields` + `variant.cardinality`. Seed script unchanged (iterates generically). `seed:reset` applied.
- [x] **6. Prompt contract** (`apps/api/src/ollama/prompts.ts`): teaches ERD `variant.fields` column lists and BPMN `gatewayDirection`.
- [x] **7. Verify**: typecheck + lint clean; **105/105 tests pass** (10 new: 7 renderer + 3 rasterizer). Live smoke test: SVG export 200 for all three types with expected semantics in the markup (PK/FK markers, crow's-foot glyphs, dashed lifelines, circles/diamonds); PNG export verified pixel-wise (BPMN teal/pink/purple, sequence lifeline band populated); PNG+PDF 200.
- **Remaining for FR-11/AC-06**: full AC-06 sign-off needs the 20-prompt curated corpus (AC-01) — renderer semantics are fixture-verified, not model-verified yet.

### Completed 2026-12-10 — Browser verification of the new renderers
- [x] **Playwright e2e harness**: `tests/e2e/renderers.spec.mjs` drives the live stack (seeded Postgres → API → Vite → Chromium headless) and asserts DOM semantics for all four paths: ERD entity tables (5 entities, PK headers, FK rows, cardinality labels), BPMN (2 event circles, gateway diamond + ✕ marker, lane label), sequence (4 participants, message labels), architecture fallback (nodes + labels). **18/18 checks pass**; screenshots in `tests/e2e/screenshots/`. Run with `node tests/e2e/renderers.spec.mjs` (needs `npm run dev` + seeded DB).
- [x] **Bug found & fixed — API envelope vs client array contract**: server list routes respond `{diagrams|projects|revisions|models: [...]}` but the web client typed them as bare arrays → `diagrams.find is not a function` crashed the editor page in a real browser. Fixed in `apps/web/src/api/client.ts`: `listProjects`, `listDiagrams`, `listRevisions`, `getModels` now tolerate both shapes. Integration tests passed either way (they checked `res.body.diagrams`), so this was invisible to the test suite — browser verification caught it.
- [x] **Bug found & fixed — leftover `rows.slice(1)`** in `ErdEntityNode` (DiagramCanvas.tsx) double-skipped the first field row, hiding FK columns in the browser canvas.
- [x] **Bug found & fixed — uncontrolled `<select>`** in GeneratePanel.tsx ("Diagram type") used `selected` on an option, producing React console warnings on every editor load. Now controlled state.
- [x] **Lint**: added an eslint override for `tests/e2e/**/*.mjs` browser globals. Full gate green: typecheck, lint, 105/105 tests.
- **Note**: Vite binds `::1` (IPv6 localhost) on this machine — the e2e script defaults `WEB_URL` to `http://localhost:5173` for that reason.
- **Known issue (pre-existing, not introduced by FR-11)**: React Flow warns "Couldn't create edge for source handle id: null" because custom node components render no `<Handle>`s; edges are declared but not drawn on the web canvas. The server SVG renderer draws edges correctly. Worth a follow-up when FR-13 interactive work starts.

### Completed 2026-12-11 — FR-14 guided playback (P1) — VERIFIED, all 30 browser checks pass
PRD: "ordered scenes, focus/zoom, animated edge highlights, captions, play/pause/step/restart, speed control and reduced-motion mode." AC-07: "playback supports pause/step/reset and reduced motion." Scene fields (PRD §7): ID, caption, target IDs, optional linked diagram ID, duration, highlight edge IDs. Validation must reject dangling scene references.
- [x] **1. Shared schema + types**: `DocumentScene` interface, `scenes` on `DiagramDocument` + AJV schema (additionalProperties:false).
- [x] **2. Semantic validation**: `checkSceneSemantics` (exported from type-profiles) rejects dangling scene refs (targetIds → nodes, highlightEdgeIds → edges) and duplicate scene ids; wired into `checkTypeSemantics`. `linkedDiagramId` is cross-diagram so it is not checked at validation time.
- [x] **3. Prompt contract**: CONTRACT rule 9 in `apps/api/src/ollama/prompts.ts` documents the optional `scenes` array and its reference-integrity constraints.
- [x] **4. Playback engine** (`apps/web/src/store/playback.ts`): pure `playbackReducer` state machine (play/pause/step/restart/stop/jumpTo, speed, reducedMotion) + `sceneDurationMs` (clamped, speed-scaled). 16 unit tests pass (`tests/unit/playback.test.ts`).
- [x] **5. Canvas focus/zoom/highlight**: `playback` prop on DiagramCanvas (`{seq, focus, highlight, reducedMotion}`); scene change bumps `seq`, canvas centers the viewport on the focused bbox (`setCenter`), dims non-focused nodes (opacity 0.35), highlights scene edges (selection stroke + `sd-playback-edge` dash-flow animation, disabled under `prefers-reduced-motion`). Reduced motion → `duration: 0` snap.
- [x] **6. PlaybackBar UI** (`apps/web/src/editor/PlaybackBar.tsx`): restart / step back / play-pause / step forward / stop, 0.5×/1×/2× speed, reduced-motion toggle (seeded from OS `prefers-reduced-motion`), caption line, scene progress, "open linked diagram" button; rAF-free setTimeout driver in an effect; wired into EditorPage under the canvas when `scenes.length > 0`.
- [x] **7. Seed fixture**: 5 scenes on d-vpc (ingress → api → risk/vault → ledger/tgw → drill-down to d-order-flow), all references resolve.
- [x] **8. Verify**: typecheck + lint clean; **148/148 tests pass**; new browser spec `tests/e2e/playback.spec.mjs` — **30/30 checks pass** (bar presence per diagram, step fwd/back with boundary disabling, focus dimming, edge highlight, autoplay/pause freeze, stop/restart, reduced-motion toggle, linked-diagram drill-down). Interactive 21/21 and renderers 18/18 specs still green. Committed.
- [x] **Bug found & fixed — playback edge highlight never reached the DOM**: `rfEdges` set `className: 'sd-playback-edge'` on the edge definition, but React Flow's `EdgeProps` does not forward `className` to custom edge components, so the dash-flow CSS in index.css had nothing to match. Fixed by deriving the class inside `OrthogonalEdge` from `data.sceneHighlight` (which IS forwarded) instead of relying on the edge-level className. The e2e spec caught this (`.sd-playback-edge` count was 0 until the fix).
- [x] **Note — e2e needs a reseed after schema/fixture changes**: the playback bar reads the *live* Postgres document, so the scenes fixture only appears after `npm run seed:reset`; a stale revision silently hides the whole bar.

### Completed 2026-12-11 — FR-13 browser verification (all 21 checks pass) + 3 real bugs fixed
The `tests/e2e/interactive.spec.mjs` spec was written last session but never run against a live browser. Running it surfaced three genuine defects (not just spec mismatches):
- [x] **Bug 1 — breadcrumb crumbs were dead text (AC-07 broken in the app)**: `EditorPage`'s trail memo returned `drillTrail.slice(0, -1)` (dropping the current diagram) *and* the renderer drew the last entry as a non-clickable `<span>`. Net effect: after a drill-down the parent crumb rendered as inert text, so "return to the original view" had nothing to click. Fixed by (a) making every crumb a clickable `<button>` (the current one is styled bold, `data-current="true"`), and (b) adding `truncateTrail(trail, id)` to `drillTrail.ts` — navigating back to an existing crumb now truncates the trail at it (the diagrams after it are a left-behind branch, not ancestors). 3 new unit tests; `recordVisit` kept for fresh visits.
- [x] **Bug 2 — collapsing a group made it unrecoverable**: `collapseDocument` strips collapsed groups from the *view* document, so the canvas's `groupNodes` (built from `document.groups`) never contained them — the frame vanished with no expand affordance. The summary chip only rendered when the group had child *groups*. Fixed by rendering a synthetic summary frame for every id in `collapsedSet` (id `__collapsed__<groupId>`), resolving label/kind/parent from a new `fullGroups` prop (the stored document's groups) since the view document no longer carries them. EditorPage passes `fullGroups={storedDocument?.groups}`.
- [x] **Bug 3 — Vite proxy target ambiguous on this machine**: another local app (Excalidraw) squats on `localhost` via IPv6 `::1`, and Vite binds only `[::1]:5173`. The proxy target `http://localhost:3001` resolved to the Excalidraw Vite (HTML, not JSON), so the editor loaded but the API fetch returned HTML. Fixed by pinning the proxy target to `http://127.0.0.1:3001` in `apps/web/vite.config.ts`.
- [x] **Spec corrections** (`tests/e2e/interactive.spec.mjs`): highlight selector now uses React Flow's `selected` class (the wrapper `<g>` carries no `data-selected`); drill badge selector uses `data-linked-from`; collapse assertions match the real DOM (summary chip via `button.sd-expand-group`, expand restores nodes).
- [x] **Verify**: typecheck + lint clean; **124/124 unit/integration tests pass**; both browser specs green — `interactive` 21/21, `renderers` 18/18.
- **Note**: an external auto-commit (`252333f`) captured a mid-session snapshot that included two temporary debug scripts; they are deleted in the working tree and this commit removes them from history-on-disk.

### Completed 2026-12-10 — FR-13 items 1-5 implemented (unit-tested, not yet browser-verified)
- [x] **1. Canvas edge fix (the "source handle id: null" warning)**: every leaf node component (ServiceCard/ErdEntity/BpmnEvent/BpmnGateway) now renders four `<Handle>`s (left target, right source, top/bottom target) via a shared `NodeHandles`. Root cause of the long-standing "edges declared but not drawn" issue. Verified in Chromium: 5/5 edge paths have geometry, 36 handles present, zero React Flow warnings.
- [x] **2. Sub-diagram links**: `readLinkedDiagramRef` (accepts both `variant.linkedDiagramId` and `variant.linkedDiagram` — models emit either) + `resolveLinkedDiagram(variant, diagrams)` which resolves by id then case-insensitive name. Unresolvable links surface as an amber inspector notice rather than a dead drill-down. Seed fixture: d-vpc `api` node links to d-order-flow.
- [x] **3. Breadcrumb trail (AC-07)**: `apps/web/src/store/drillTrail.ts` (pure `recordVisit`, bounded at 6, re-visits move rather than duplicate). **Deliberately not derived from `window.history`** — the browser stack also holds dashboard/settings routes and a reload resets it. Crumbs navigate back to the original view; the trail truncates on return.
- [x] **4. Expand/collapse groups**: `collapseDocument(doc, ids)` derives a *view* document (descendant groups + nodes hidden, touching edges dropped); the stored document is never mutated, so undo/history stay on semantics. Collapse state lives in StoreContext per diagram (view preference, not persisted as a revision). `useElkLayout` had to key on content, and **group frames are now built from the document, not the ELK result** — ELK reports no geometry for a childless compound, which is exactly the collapsed case and silently dropped the summary frame.
- [x] **5. Path highlighting**: selection-derived edge styling in `OrthogonalEdge`/`rfEdges` (no revision written for a selection).
- [x] **6. Tests**: 7 new unit tests (`collapseDocument` derivation, linked-ref resolution, trail bounding). **121/121 pass**; typecheck + lint clean. New browser spec `tests/e2e/interactive.spec.mjs`.
- **Note**: `tests/unit/type-profiles.test.ts` "collapsing a top-level group" expectation was wrong twice before the contract was pinned: a collapsed group keeps its summary frame, and a node with no `groupId` is *not* a descendant, so it stays visible.

### Completed 2026-12-10 — generate/refine 400 diagnosis (3 defects found)
User reported `POST /diagrams/d-checkout-seq/generate failed: 400`. Reproduced and separated three independent causes:
- [x] **A. Empty prompt → 400 (the reported symptom)**: `handleGenerate` rejects a blank/whitespace prompt with 400 `invalid_request`. The UI never validated it, so clearing the textarea produced a raw server error string. `GeneratePanel.startGeneration` now trims and shows "Describe the diagram first — the prompt cannot be empty." Verified in Chromium: message renders, no `400` text reaches the user.
- [x] **B. Missing-diagram guard (found while reproducing)**: `POST /generate` and `/refine` accepted *any* diagram id — a job was queued (202) and failed later inside the worker with `model_failed_probe`, blaming the model for a missing resource. Both now 404 `not_found`, matching the sibling `/apply` route and PRD §8. Input validation still runs first, so an empty prompt is 400 even for an unknown diagram. 4 new integration tests; verified they fail without the guard (2 failed with the route stashed).
- [x] **C. Test suite poisoning live settings (found while reproducing)**: `tests/unit/probe-gate.test.ts` patches `activeModel: "gated-model"`, and the settings store wrote to the real `apps/api/data/settings.json` — so running the suite left the dev API gated on a nonexistent model, which is what made every generation fail. Fixed by making the path overridable (`SETTINGS_FILE`) and pointing vitest at `tests/.tmp-settings.json` (gitignored). Confirmed: the live file is no longer recreated by `npm test`.
- [x] **Verified end-to-end after restart**: generate 202 with an explicit model reaches Ollama inference (fails on tinyllama JSON quality — the known model-quality issue, diagnostics correct); missing diagram 404; empty prompt 400.

### A. Housekeeping / verification
- [x] ~~Commit the backup & storage work~~ — COMMITTED 2026-12-09 (b5ed8fe)
- [ ] Verify Clear all data and cancellation in a disposable browser workspace after UX-06.
- [ ] SQLite-vs-Postgres divergence: PRD §5.1 says SQLite, implementation uses PostgreSQL (`apps/api/src/db/config.ts`). Decide: amend PRD or add SQLite.

### B. P1 feature history
- FR-11 generation and rendering follow-up is tracked in UX-11 and UX-16.
- FR-13 follow-up is tracked in UX-02, UX-21 and UX-24.
- [x] ~~FR-14 guided playback: scenes, focus/zoom, animated edge highlights, captions, play/pause/step/restart, speed, reduced motion (AC-07)~~ — DONE 2026-12-11 (verified: 148/148 tests + 30/30 browser checks; see completed section)
- [x] ~~FR-15 templates (AWS/Azure/GCP/generic/microservices/workflows/DB schemas) + local icon library and search~~ — DONE 2026-12-11 (verified: 165/165 tests + 82/82 browser checks across 4 specs; see completed section)
- [x] ~~FR-10 completion: chat refine exists but preview/accept/reject diff UI and selection scoping are not verified against AC-04~~ — DONE 2026-12-11 (see completed section below)

### C. P0 residual gaps
- FR-04 follow-up is tracked in UX-01, UX-05, UX-18 and UX-19.
- FR-05 inspector controls are tracked in UX-18.
- FR-01 project management is tracked in UX-21.

### D. Model quality / gating (PRD §6.1)
- [x] Implement per-model capability probe gating — DONE 2026-12-09: `enforceProbeGate` setting (env `ENFORCE_PROBE_GATE`, default true; PATCH-able); worker fails fast with diagnostics code `model_failed_probe` when the active model failed its probe, unless the request explicitly selects a model (user-approval override, per PRD). Settings toggle in Generation section. 3 regression tests (`tests/unit/probe-gate.test.ts`). Probe itself already existed (`apps/api/src/ollama/probe.ts`).
- [ ] tinyllama:latest still produces invalid JSON on refine prompts — gating now surfaces this as `model_failed_probe` instead of burning inference, but a *passing-but-weak* model can still fail real prompts. Model comparison/benchmark harness (AC-11) remains open.

### E. Acceptance tests not yet executed / deliverables
- [x] ~~AC-01: 20 curated prompts, ≥18/20 valid after ≤1 repair, no dangling references~~ — EXECUTED 2026-12-12: **20/20 valid** (qwen4-35b-256k:latest); harness `tests/acceptance/ac01.spec.mjs`, corpus `tests/acceptance/ac01-corpus.json`, results `tests/acceptance/results/summary.json`
- [ ] AC-09: offline test (external network blocked)
- [ ] AC-10: 100-node/150-edge pan/zoom perf (layout <3s, ~30 FPS)
- [ ] AC-11: generation benchmarks (10–20 nodes <120s; 50–100 nodes <300s; p50/p95, RAM)
- AC-12 passed on the earlier build. Repeat with UX-06 and UX-12 during release review.
- [ ] AC-13: accessibility audit (keyboard nav, focus, contrast, non-color-only boundaries)
- [ ] PRD §11 deliverables: Windows PowerShell setup scripts, documented API, model benchmark results
- [ ] FR-17 (P2): PDF/DOCX/XLSX text extraction; optional vision handling — not started
- [ ] FR-18 (P3): local API + MCP integration — not started

### Resolved (history)
- [x] ~~npm audit (4 vulns, 2 high)~~ — RESOLVED 2026-12-08: 0 vulnerabilities (vitest 5, vite 7, react-router-dom 7, @types/node 22)
- [x] ~~`npm run seed` stray smoke-test projects~~ — RESOLVED 2026-12-07 via `seed:reset`
- [x] ~~Editor breadcrumb hardcodes "Payment Platform"~~ — RESOLVED 2026-12-07 (now reads real project name)
- [x] ~~Storage & backup buttons unimplemented~~ — IMPLEMENTED 2026-12-08: backup envelope, API routes, SettingsPage wiring, 6 integration tests
- [x] ~~Port 5173 collision (D:\Excalidraw)~~ — RESOLVED 2026-12-07 via `strictPort: true`
- [x] ~~Cancelled *running* job still completes~~ — FIXED 2026-12-08: terminal-status stickiness + gated completion in `jobs.ts`; regression test `tests/unit/jobs-cancel-race.test.ts`
- [x] ~~P3 backlog (multi-select/delete, Present mode, chat refine)~~ — DONE 2026-12-07

## Decisions log
- 2026-12-06 — ELK pins: ELK's bundled algorithms ignore per-node fixed positions (`elk.fixedPosition` and node x/y are both ignored by `layered`; verified empirically). User pins are applied as a post-layout override in useElkLayout.applyPins, which also re-anchors edge endpoints. Do not try to feed pins to ELK as layout options.
- 2026-12-06 — API prefixes: routers register their own full paths under both `API_PREFIX` (`/api/v1`) and `LEGACY_PREFIX` (`/api`) via a local `both()` helper. Do NOT mount a router at a prefix and use relative routes — Express strips the mount path, so `/api/v1/projects` would 404.
- 2026-12-06 — seed fixtures live in `packages/shared`, not `apps/web`, because the API must not import from the web package.
- 2026-12-06 — elkjs import: `import type { ElkNode } from "elkjs"` resolves under NodeNext, but the *default* export does not (elkjs ships no `exports` map and no `esModuleInterop`), so `new Elk()` still needs `createRequire`. Keep the local `ElkConstructor` interface.
- 2026-12-06 — PDF export: `buildImagePdf` now takes `{ png, width, height }` and embeds the PNG bytes as a raw image stream. It previously validated an uncompressed RGBA buffer, which no caller could ever satisfy (svgToPng returns a compressed PNG), so every PDF export 422'd.
- 2026-12-06 — test helper: supertest leaves `.text`/`.body` undefined for non-JSON content types (svg/png/pdf); binary export tests must use `.parse()`. `postBuffer()` in tests/integration/diagrams.test.ts encapsulates this.
- 2026-12-07 — undo/redo stack ordering: `undo` stack is oldest-first (tail = most recent previous state, popped first); `redo` stack is newest-first (head = most recently undone, popped first). `recordEdit` appends the *previous* document and clears redo. A document that was never a "previous" state (e.g. the one current when the first undo ran) cannot be restored by redo — that residual undo entry is correct, not a leak.
- 2026-12-07 — pin clearing: `onNodeMoved` receives NaN coordinates on node double-click (DiagramCanvas) to signal "remove this pin"; EditorPage guards with `Number.isFinite` before pushing. Re-layout clears all pins via a document edit (a new revision), so it is undoable.
- 2026-12-07 — attachment upload accept list must mirror the server MIME allow-list (`apps/api/src/storage/attachmentFiles.ts` ALLOWED_MIME); if the server list changes, update the `<input accept>` in GeneratePanel too.
- 2026-12-08 — Mermaid label escaping: use HTML entities (`&quot;`), not `#quot;`. `#quot;` is Mermaid's *HTML-entity-in-text* form for a different context and does not round-trip through the flowchart tokenizer the way the entities do. Both directions live in `packages/shared/src/mermaid.ts` (`escapeLabel`/`unescapeLabel`) and must stay symmetric.
- 2026-12-08 — Mermaid import: track *explicitly declared* node ids in their own set. Sharing one set with edge endpoints makes the implicit-node backfill dead code (every endpoint is already "known"), so bare `a --> b` silently produced zero nodes.
- 2026-12-08 — `@smart-diagram/shared` resolves to `dist/`, so tests exercise the compiled output. After editing `packages/shared/src/**`, run `npm run build -w packages/shared` before `npm test` or you test the previous build.
- 2026-12-08 — web `client.ts` type re-exports: a type name listed only in an `export type { ... } from` block is NOT in scope for the module's own value expressions (TS2304 "Cannot find name" under the bundler resolver). Import such types in the value `import type` block and re-export them separately.
- 2026-12-12 — ELK output shape: ELK returns `children: []` for leaf nodes AND for childless compound groups, so `flatten` must classify group frames by document membership (`groupIds` set), never by `children.length`. A childless group (e.g. an empty security group) rendered as both a frame and a leaf node produced duplicate React keys.

## Known issues
- ~~Web `api/client.ts` uses API_BASE='/api/v1' but server mounts /api~~ — RESOLVED 2026-12-06; both prefixes now serve every endpoint.
- ~~StoreContext renders from fakeData rather than the live API~~ — RESOLVED 2026-12-06 (commit e69aa83).
- Server `diagrams.ts` validation error code is "validation" while generation.test.ts expects "validation_failed" for the generation route — two different routes, two codes; consider unifying later.
- SQLite mentioned in PRD §5.1 but implementation uses PostgreSQL (db/config.ts) — pre-existing divergence, not this batch.
- ELK browser worker bundle is 1.47 MB unbundled in the web build; consider minifying or splitting.
- Client-side `exportDiagram.ts` `buildPdf` writes `/Width 0 /Height 0` in the image XObject header; server-side `exports/pdf.ts` gets this right. Only affects the demo-route fallback path.
- After upgrading a dependency, restart the Vite dev server: the `node_modules/.vite/deps` cache keeps serving the old optimized bundle and can mask (or fake) browser-verification results.
