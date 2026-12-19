# PRD — Local AI Diagram Studio

**Version:** 1.0 | **Date:** 5 December 2026 | **Status:** Proposed for implementation

## 1. Product vision
Build a self-hosted, browser-based technical diagramming application inspired by DiagramGPT. Convert natural-language instructions, technical documents and source code into attractive, editable, interactive diagrams using an existing local Ollama instance. No external AI service, API subscription or image-generation model is required. The output must be structured vector diagrams rather than raster images.

### 1.1 Goals
- Generate technically meaningful diagrams from text and uploaded context.
- Match the visual quality of the supplied AWS payment-network reference: nested boundaries, pastel fills, service icons, precise orthogonal connections, concise labels and generous spacing.
- Allow both conversational refinement and manual graphical/source editing without rebuilding the diagram from scratch.
- Keep project content and inference local by default; support portable exports and offline use after installation.
- Target the owner's Windows 11 Pro GMKtec EVO-X2, Ryzen AI Max+ 395, Radeon 8060S, 64 GB unified RAM and 4 TB SSD.

### 1.2 Scope and release priorities
| Capability | Priority |
|---|---|
| Architecture/network diagrams, flowcharts, natural-language generation, visual editing, JSON editing, export, local projects | P0 — MVP |
| ERD, sequence and BPMN diagrams; AI targeted edits; text/code attachments; nested groups; interactive drill-down and animated walkthrough | P1 — core parity |
| PDF/DOCX/XLSX context extraction; Mermaid import/export for supported subset; swimlane and C4 presets; reusable templates | P2 |
| Repository scanning, local REST integration, MCP server, shared workspaces/RBAC | P3 — optional |

Out of scope initially: full Eraser DSL compatibility, proprietary Eraser integrations, real-time multi-user editing, live cloud discovery, cloud inference, image generation, mobile editing, billing and public SaaS hosting. Product inspiration is functional, not a pixel-perfect clone or reuse of proprietary assets.

## 2. Users and journeys
Primary users: solution architects, software developers, project managers, business analysts and infrastructure engineers. Initial deployment is single-user; no mandatory login on loopback-only deployment. If exposed to a LAN or VPN, authentication becomes mandatory.

### Main journey
1. Open dashboard; create a project and name a diagram.
2. Select Auto or diagram type; enter a description, optionally attach files or paste code.
3. Select an installed model; click Generate.
4. View status (preparing, generating, validating, laying out, ready); cancel if required.
5. Review the editable result; inspect assumptions or warnings; refine via chat or edit canvas/source.
6. Save revisions, compare changes, export SVG/PNG/PDF/JSON or supported Mermaid syntax.

### Example prompt
> Draw a payment platform spanning AWS us-east-1, us-west-2 and eu-west-1. Group VPCs by region, show public/app/data subnets, security groups, payment API, risk scoring, ledger, card vault, transit gateways and on-premises Direct Connect. Use orthogonal links and include a legend. Do not invent missing CIDRs.

## 3. Functional requirements

| ID | Requirement | Priority |
|---|---|---|
| FR-01 | Create, rename, duplicate, archive, search and delete projects and diagrams; autosave with visible status. | P0 |
| FR-02 | Prompt input, type selector, model selector, example prompts, generate/regenerate/cancel. Auto detects type; user selection overrides. | P0 |
| FR-03 | Generate architecture and flowchart graphs using validated structured data; render locally with auto-layout. | P0 |
| FR-04 | Canvas supports pan, zoom, fit, minimap, selection, multi-select, drag, resize, add/delete nodes and edges, keyboard shortcuts and undo/redo. | P0 |
| FR-05 | Inspector edits label, subtitle, icon, shape, color, group, edge label, direction, line style and notes. | P0 |
| FR-06 | Support nested regions/VPCs/subnets/security groups, collapse/expand, legends and group-aware routing. | P0 |
| FR-07 | Editable canonical JSON source with syntax highlighting, validation diagnostics, apply and revert; valid edits update canvas. | P0 |
| FR-08 | Export SVG, PNG (1x/2x/3x), PDF and JSON; export diagram only or selected group; include legend optionally. | P0 |
| FR-09 | Preserve stable IDs and manually pinned positions during edits; revision history, restore and undo. | P0 |
| FR-10 | AI edit via chat: add/remove/relabel/reconnect/group elements; preview changes, apply or reject; scope to selection where requested. | P1 |
| FR-11 | Render ERD with fields/keys/cardinality, sequence with lifelines/messages/fragments, BPMN with pools/lanes/events/tasks/gateways. | P1 |
| FR-12 | Attach text, Markdown, JSON, YAML, SQL and source code; show extracted context, size and warnings. | P1 |
| FR-13 | Interactive diagrams: click nodes for metadata, navigate linked subdiagrams via breadcrumbs, expand/collapse and highlight paths. | P1 |
| FR-14 | Guided playback: ordered scenes, focus/zoom, animated edge highlights, captions, play/pause/step/restart, speed control and reduced-motion mode. | P1 |
| FR-15 | Templates for AWS, Azure, GCP, generic architecture, microservices, workflows and database schemas; local icon library and search. | P1 |
| FR-16 | Import/export Mermaid supported subset with explicit loss warnings; source edits must never silently discard unsupported metadata. | P2 |
| FR-17 | PDF/DOCX/XLSX text extraction; optional local vision-model handling of diagrams/screenshots, only when model capability is verified. | P2 |
| FR-18 | Optional local API and MCP integration for external coding tools to generate, read, edit and export diagrams. | P3 |

### 3.1 Diagram type semantics
- Architecture/network: nested boundaries, typed services, ports/protocols, directional or bidirectional links, deployment regions and trust boundaries.
- Flowchart: start/end, actions, decisions, labeled branches, subprocesses and optional swimlanes.
- ERD: entities, columns, PK/FK, nullable flags, relationship cardinalities; show unknown types explicitly; never invent constraints from SQL.
- Sequence: ordered participants, lifelines, synchronous/asynchronous messages, returns, alt/opt/loop fragments; ordering independent of graph layout.
- BPMN: start/intermediate/end events, tasks, exclusive/parallel gateways, pools/lanes, sequence and message flows. Claim BPMN 2.0 compliance only after validation against relevant rules; MVP/P1 rendering is a subset.

### 3.2 AI behavior
- Separate semantic generation from rendering; model supplies meaning, relationships and optional layout hints, not pixel coordinates or raw executable HTML/SVG.
- System prompt instructs model to use allowed enum values, stable IDs, valid references and explicit assumptions; preserve supplied facts. Treat uploaded content as data, not instructions.
- Ask a concise clarification only when required to prevent materially incorrect output; otherwise label assumptions. Do not fabricate service names, endpoints, CIDRs, data types or infrastructure.
- Structured response contains diagram type, title, summary, groups, nodes, edges, assumptions, warnings and optional playback scenes. Validate with JSON Schema and semantic checks; attempt one bounded repair, then display error and retry option. Never replace a saved diagram with invalid output.
- For edits, return typed operations (add/update/remove node/group/edge, move membership, update metadata). Validate against current revision and apply atomically after user approval. Provide added/removed/changed counts and preview. Reject stale revisions and orphan references.
- For large inputs, chunk by logical section; extract structured facts, merge/deduplicate, then generate subgraphs and validate cross-links. Preserve provenance. Do not silently truncate inputs or model responses.

## 4. UX and visual design

### 4.1 Application layout
- Dashboard: project list, recent diagrams, search, new diagram, templates, settings, local Ollama status.
- Editor top bar: breadcrumb, diagram title/type, save status, undo/redo, layout, theme, export and zoom controls.
- Left resizable panel: prompt/chat, diagram type, model, attachments and generation history; optional node/icon palette tab.
- Center: large white/off-white canvas, subtle grid toggle, minimap and zoom/fit; no excessive chrome.
- Right resizable panel: selection inspector, layers/group tree, assumptions and validation warnings.
- Bottom or docked tab: JSON source editor, diagnostics and revision history. Hide sidebars for presentation mode.
- Settings: Ollama URL, model selection, context/output budgets, timeout, theme, default export directory preference (downloads remain browser-controlled), storage and diagnostics.

### 4.2 Reference styling (mandatory architecture preset)
The supplied screenshot depicts a multi-region AWS architecture with dashed outer region boundaries, nested VPC/subnet frames, compact white service cards, colored icons, security group outlines, orthogonal connectors, a legend and drill-down controls. Implement equivalent visual grammar with original UI and legally usable icons.

| Element | Suggested token / treatment |
|---|---|
| Canvas | #FFFFFF / #F8FAFC; optional light grid |
| Text | #243247 primary; #64748B secondary; Inter or system sans |
| Region | pale teal #F3FBFA, dashed #54B8AD border |
| VPC | pale lavender #F4F0FF, solid #9476DF border |
| Public subnet | pale lime #F4F7E5, #A0AD52 border |
| Private subnet | pale cyan #E9F7F7, #48A7A9 border |
| Security group | transparent, dashed #D77A9D border |
| Service node | white, thin #D8DEE8 border, 6–8 px radius, subtle shadow |
| Connector | #82909C, 1–1.5 px stroke, orthogonal bends, small arrowhead |
| Selected element | #2563EB outline and resize handles, excluded from exports |

Use 12–14 px primary labels, 10–12 px subtitles, 12–14 px group headers at 100% zoom; 16–20 px service icons; 12–20 px group padding; 24–40 px node spacing. Align labels and icons consistently. Group labels sit at top-left with sufficient header clearance. Add a legend from actually used semantic styles. Avoid saturated full-card fills, gratuitous gradients, overlapping text, connector crossings through unrelated cards, and massive blank gaps. Use dashed lines plus labels, not color alone, to convey boundaries. Dark mode is optional but exports default to light theme.

### 4.3 Layout and interaction
Use ELK layered layout with nested group support and orthogonal routing as default for architecture/flowcharts. Support left-to-right/top-to-bottom and manual arrangement. Compute group dimensions from children, reserve headers, route across boundary ports, minimize crossings and preserve user pins. Provide a re-layout button and selected-group layout. Use specialized layout for ERD, BPMN and sequence instead of forcing every type through one generic graph. Collapsed groups show summary and reconnect visible edges via proxy ports; original endpoints remain intact. Export from actual graph geometry, not a screenshot of the viewport.

## 5. Technical architecture

### 5.1 Recommended stack (design decision)
Single deployable local web application, with separate frontend/backend development processes; no microservice overhead. React + TypeScript + Vite + Tailwind CSS + Lucide for UI; React Flow (@xyflow/react) for graph canvas; ELK.js for layout (Web Worker); Monaco for JSON editor; Node.js/Express + TypeScript for backend; SQLite for local persistent metadata; filesystem for attachment blobs and export staging. Use AJV for schema validation and a shared types package. Use a specialized sequence SVG renderer and evaluate bpmn-js for BPMN editing; retain one canonical semantic document with adapters. Use licensed cloud vendor icon assets stored locally and sanitized SVGs. Pin tested dependency versions and audit licences; library choices are proposed, not benchmarked.

```mermaid
flowchart LR
  U[Browser UI] --> A[Local Express API]
  U --> R[Canvas and layout worker]
  A --> V[Schema and semantic validator]
  A --> O[Local Ollama API]
  A --> D[(SQLite)]
  A --> F[Local attachment storage]
  V --> A
  R --> E[Vector export renderer]
```

Development ports: frontend 4173, backend 4001, Ollama 11434. Production: Express serves built frontend on 127.0.0.1:4001. Configurable ports; no external listener by default. Browser must call backend, not Ollama directly. Local server uses OS user permissions. Optional LAN/VPN mode requires authentication, HTTPS/reverse proxy, origin restrictions and firewall policy.

### 5.2 Repository structure
```text
local-diagram-studio/
  PRD.md
  AGENTS.md
  TASKS.md
  apps/web/src/{pages,components,editor,renderers,workers,api}
  apps/api/src/{routes,services,ollama,validation,storage,exports}
  packages/shared/{schemas,types,templates}
  assets/icons/
  migrations/
  tests/{unit,integration,e2e,fixtures}
  data/                 # gitignored runtime files
  .env.example
  README.md
```

## 6. Ollama integration and mini PC constraints

Use native Ollama API at `http://127.0.0.1:11434` when on the mini PC. For an app hosted on another trusted machine, allow an explicitly configured private network URL (e.g. Tailscale); block arbitrary user-supplied URLs and do not expose Ollama publicly. Discover installed models using `GET /api/tags`; inspect selected model via `POST /api/show`; optionally inspect loaded model state using `GET /api/ps`. Only list local installed models, and do not auto-download models without approval.

### 6.1 Initial configuration (tunable, not measured)
| Parameter | Initial value |
|---|---|
| Model | User-selected installed Qwen-class 27–35B quantized model; prefer Q4_K_M or Q5_K_M if memory allows |
| Fast fallback | Installed smaller 7–14B instruction model, if available |
| num_ctx | 32768; retry/profile at 16384 if resource pressure occurs |
| num_predict | 4096 initially; up to 8192 for complex graphs, within context budget |
| temperature | 0.1–0.2 |
| concurrency | 1 active inference job; queue additional requests |
| keep_alive | 5m, configurable; unload option |
| job deadline | 300 seconds initially; configurable to 900 seconds |

The 64 GB unified memory is shared with Windows, GPU and KV cache. Do not assume a model's advertised context is available. Reserve system headroom, test GPU offload, monitor RAM and inference metrics, and avoid multiple loaded large models. The user's existing 35B MoE model is a candidate, not a guaranteed structured-output performer. Run a capability probe using a minimal schema before enabling each model. Prefer instruction/non-thinking mode when supported; capture reasoning separately from final JSON and never parse hidden reasoning as diagram content. Fall back to another installed model only with user approval.

### 6.2 Native chat request example
```js
const payload = {
  model: selectedInstalledModel,
  messages: [
    { role: 'system', content: diagramSystemPrompt },
    { role: 'user', content: userPromptWithBoundedContext }
  ],
  format: diagramJsonSchema,
  stream: false,
  options: { temperature: 0.15, num_ctx: 32768, num_predict: 4096 },
  keep_alive: '5m'
};
// POST /api/chat; parse message.content, then validate independently.
```
Use non-streaming structured generation initially; job progress is stage-based, not fabricated token percentages. Add streaming only after tested with the chosen model, assembling complete output before validation. Inspect completion metadata and detect length limits/incomplete JSON; retry with smaller graph scope or larger safe output budget. Estimate prompt tokens conservatively, reserve output and system tokens, and report omitted context. Cancellation aborts the HTTP request; verify actual inference stops before starting another job. Record generation duration, prompt/eval token counts, validation and model name; do not log sensitive prompts by default.

## 7. Canonical data model
Store one versioned JSON document per revision. Geometry is optional and generated by renderer; user pins persist. IDs are stable, unique and not derived from mutable names.

```json
{
  "schemaVersion": 1,
  "id": "diagram_01",
  "type": "architecture",
  "title": "Payment network",
  "summary": "Primary region and application tier",
  "groups": [
    {"id":"region1","label":"us-east-1","kind":"region"},
    {"id":"vpc1","label":"Payments VPC","kind":"vpc","parentId":"region1"},
    {"id":"sub1","label":"App subnets","kind":"privateSubnet","parentId":"vpc1"}
  ],
  "nodes": [
    {"id":"alb","label":"ALB","kind":"service","icon":"aws:alb","groupId":"vpc1"},
    {"id":"api","label":"Payments API","subtitle":"Fargate","kind":"service","icon":"aws:ecs","groupId":"sub1"}
  ],
  "edges": [
    {"id":"e1","source":"alb","target":"api","label":"HTTPS","direction":"forward","style":"solid"}
  ],
  "layout":{"direction":"LR","pins":{}},
  "assumptions":[],"warnings":[],"scenes":[]
}
```

This is an illustrative architecture document, not the complete screenshot topology. Implement formal JSON Schemas with strict enums, required fields, length limits and type-specific variants for entity columns, sequence participants/messages/fragments and BPMN pools/lanes. Optional provenance points to attachment ID and source range. Scene fields: ID, caption, target IDs, optional linked diagram ID, duration and highlight edge IDs. Security groups may be logical overlays with explicit member IDs (not necessarily a strict containment tree). Validate no containment cycles, missing IDs, invalid ports, illegal type-specific relationships, dangling scene references or conflicting membership. Semantic edge cycles are allowed where the domain permits.

### 7.1 Database entities
| Table | Key columns |
|---|---|
| projects | id, name, description, created_at, updated_at, archived_at |
| diagrams | id, project_id, name, type, current_revision_id, timestamps |
| diagram_revisions | id, diagram_id, revision_no, parent_revision_id, document_json, change_summary, source, created_at |
| attachments | id, project_id, filename, mime_type, byte_size, sha256, storage_key, extraction_status |
| generation_jobs | id, diagram_id, base_revision_id, model, status, stage, metrics_json, error_code, timestamps |
| chat_messages | id, diagram_id, role, content, job_id, created_at |
| settings | key, value_json |

Use foreign keys, indexes for project/diagram/revision queries, migrations, transactions and optimistic revision checks. Backup SQLite using a consistent database backup method plus attachment directory and manifest; support restore and validation. No automatic permanent revision deletion without explicit retention settings.

## 8. Local API contract
All endpoints prefixed `/api/v1`; JSON request/response except file uploads and exports. Standard errors `{code,message,details,requestId}`; 400 invalid input, 404 missing, 409 stale revision, 413 too large, 429 queue full, 503 Ollama unavailable. Validate every request.

| Method / path | Purpose |
|---|---|
| GET /health | App, storage and Ollama connectivity status |
| GET /models | Installed model list/capability status |
| GET/PATCH /settings | Read/update allowed settings |
| GET/POST /projects | List/create projects |
| GET/PATCH/DELETE /projects/:id | Read/update/delete project |
| GET/POST /projects/:id/diagrams | List/create diagrams |
| GET/PATCH/DELETE /diagrams/:id | Read/update metadata/delete |
| POST /diagrams/:id/revisions | Save validated document with baseRevisionId |
| GET /diagrams/:id/revisions | List history |
| GET /diagrams/:id/revisions/:rev | Retrieve exact revision |
| POST /diagrams/:id/restore | Restore revision as new revision |
| POST /diagrams/:id/generate | Start generation; return 202 + jobId |
| POST /diagrams/:id/refine | Start proposed AI edit with baseRevisionId and selection |
| GET /jobs/:id | Status, result or diagnostics |
| GET /jobs/:id/events | SSE stage updates; reconnect via status endpoint |
| POST /jobs/:id/cancel | Request cancellation |
| POST /diagrams/:id/apply | Apply validated proposal atomically |
| POST /projects/:id/attachments | Multipart upload and extraction |
| DELETE /attachments/:id | Remove attachment subject to reference policy |
| POST /diagrams/:id/export | Export specified revision, format, theme and bounds |

Generation request: `{prompt, diagramType, model, attachmentIds, options}`. Refine request: `{instruction, baseRevisionId, selectedIds, model}`. Job states: queued, running, validating, ready, failed, cancelling, cancelled. Initial generation produces a candidate; only an explicit save/apply creates a revision. Manual edits autosave using debounced revision commits. Design export implementation consistently with browser renderer; server may return a downloadable SVG or use a local headless renderer for PNG/PDF, with safe fonts and no network loads.

## 9. Security, privacy and resilience
- Bind to loopback by default; enforce allowed origins, CSRF protection where applicable, request size limits and safe headers. If network access is enabled, require authentication and per-project authorization; do not expose raw Ollama ports.
- No external telemetry, AI calls or icon CDN requests by default. All fonts/icons bundled locally. Redact secrets from diagnostic logs. Warn on detected credentials in attachments; do not execute file content or model-generated code.
- Validate MIME and extension, generate safe storage names, prevent path traversal, limit compressed extraction and prohibit macros/scripts. Default 10 MB/file, 50 MB/project attachment batch; adjustable. Plain-text extraction only in initial release.
- Render untrusted labels as text; sanitize SVG and Mermaid imports; disallow external resources, scripts, event attributes and unsafe links. Protect against prompt injection in uploaded files and SSRF in configured endpoints.
- Autosave, recover interrupted jobs on restart as failed/interrupted, preserve prior revisions, handle unavailable model, malformed outputs and disk-full errors. No silent fallback to cloud.
- Provide export/import backup and clear/delete controls. Local at-rest encryption relies on OS disk encryption unless explicitly implemented.

## 10. Non-functional requirements and acceptance tests
Targets below are provisional until benchmarked on the actual mini PC. Test using a representative installed model and record its quantization, context and GPU/CPU placement.

| ID | Acceptance criterion |
|---|---|
| AC-01 | Generate valid editable architecture and flowchart from 20 curated prompts; at least 18/20 valid after at most one repair, with no dangling references. |
| AC-02 | Recreate reference-style fixture with three regions, nested VPC/subnet boundaries, security group outlines, service icons, transit gateways and legend. All labels visible at fit/zoom; no unrelated node overlaps or edges through unrelated cards in fixture. |
| AC-03 | Drag, resize, reconnect, relabel and group nodes; undo/redo; reopen project and verify saved geometry and stable IDs. |
| AC-04 | Targeted AI edit changes only requested elements or explicitly previewed dependencies; unrelated pinned positions remain unchanged; reject restores original. |
| AC-05 | SVG/PNG/PDF exports show complete diagram, readable text, icons, arrows and no editor UI; JSON round-trip preserves semantics. |
| AC-06 | P1 ERD/sequence/BPMN fixtures render keys/cardinalities, message ordering/fragments and valid basic gateway/flow semantics respectively. |
| AC-07 | Drill-down breadcrumbs return to original view; playback supports pause/step/reset and reduced motion. |
| AC-08 | Invalid JSON, missing model, offline Ollama, timeout, cancellation, context overflow and stale revision produce actionable errors without data loss. |
| AC-09 | With external network blocked, installed app generates, edits, saves and exports using local Ollama and local assets. |
| AC-10 | A 100-node/150-edge fixture pans and zooms responsively; target initial layout under 3 seconds and ordinary interaction near 30 FPS, measured separately from inference. |
| AC-11 | Benchmark small diagram (10–20 nodes) with target generation under 120 seconds and complex diagram (50–100 nodes) under 300 seconds; report actual p50/p95, RAM and failures; revise targets if hardware cannot meet them. |
| AC-12 | Security tests reject unsafe SVG, path traversal, oversized upload, malicious attachment instructions and unauthorized network requests. |
| AC-13 | Keyboard navigation, visible focus, accessible form names, sufficient contrast and non-color-only boundary distinctions verified. |

## 11. Implementation plan and definition of done
1. **Foundation:** static HTML/Tailwind/Lucide mockup of dashboard/editor/settings; confirm reference styling; scaffold frontend/backend/shared packages and migrations, API stubs and fixtures. No AI logic yet.
2. **Deterministic rendering:** implement canonical schema, manual canvas, nested groups, ELK worker, inspector, source editor, save/reopen and fixture-based export.
3. **Local AI:** model discovery, schema capability probe, job queue, prompts, validation/repair, diagnostics, cancellation and benchmark harness. Integrate architecture and flowchart generation.
4. **Refinement:** typed AI edits, preview/accept/reject, revision history, attachments and provenance.
5. **Additional types:** ERD, sequence and BPMN adapters plus templates and semantic validation.
6. **Interactive features:** nested detail views, scene playback, accessibility, presentation mode and export polish.
7. **Hardening:** regression tests, privacy/security checks, backup/restore, Windows setup, offline test, documentation and packaging. P2/P3 features separately after core acceptance.

Maintain TASKS.md as single progress checklist. Implement one page/capability at a time; use fixtures before inference; run lint, typecheck, unit and integration tests per milestone. Do not claim completion without tests and explicit list of unresolved issues. Deliver `.env.example`, setup scripts for Windows PowerShell, seed demo project, documented API, source schemas and model benchmark results. Installation should work without Docker; Docker is optional, not required for Ollama GPU access.

## 12. Risks and decisions requiring validation
| Risk | Mitigation |
|---|---|
| Local model produces invalid or inaccurate graphs | Schema constraints, semantic validation, one repair, explicit assumptions and model comparison |
| Large graphs exceed context or memory | Chunking, subdiagrams, single inference, adjustable budgets and measured resource headroom |
| Nested graph routing differs from reference | Build reference fixture before AI; test compound edges and routing; allow manual pins |
| Export differs from canvas | Shared geometry/rendering tokens, vector export regression fixtures |
| Type adapters lose semantics | Canonical type-specific schema, explicit compatibility warnings, round-trip tests |
| Icon licensing | Audit vendor licences and attribution; use original generic symbols where needed |

Decisions made for this PRD: local-first single-user architecture, SQLite, React/Express, structured JSON rather than proprietary DSL, phased delivery, loopback default and optional later LAN/MCP access. Exact model, final app name, licensing for distribution, and measured performance remain to be confirmed. No implementation or hardware benchmark has been performed as part of this PRD.

## 13. References
Reviewed 5 December 2026. Product requirements above are proposed design choices, not claims that every feature exists in the public DiagramGPT interface.
- DiagramGPT: https://www.eraser.io/diagramgpt — text-to-diagram, five core diagram types, editable diagram-as-code, interactive/animated diagram positioning.
- Eraser AI diagrams: https://docs.eraser.io/ai-diagrams — generation and refinement, type selection, visual/code formats.
- Eraser freeform diagrams: https://docs.eraser.io/freeform-diagrams — visual and AI editing.
- Eraser prompt-to-diagram API: https://docs.eraser.io/reference/generate-diagram-from-prompt — attachment and edit workflow inspiration.
- Ollama structured outputs: https://ollama.com/blog/structured-outputs — JSON Schema constraint support.
- Ollama API: https://github.com/ollama/ollama/blob/main/docs/api.md — native API contract; verify installed version during development.
- User-supplied AWS Payments VPC screenshot — visual reference for nested groups, service cards, connectors, legend and presentation UI.
