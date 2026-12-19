/**
 * AC-01 acceptance harness (PRD §12):
 *   "Generate valid editable architecture and flowchart from 20 curated prompts;
 *    at least 18/20 valid after at most one repair, with no dangling references."
 *
 * For each corpus prompt: POST /generate with an explicit model, poll the job to
 * a terminal state, then validate the produced document:
 *   1. schema + type semantics via the shared validateDiagramDocument (same
 *      rules as the server boundary);
 *   2. referential integrity — every edge endpoint and node groupId resolves
 *      (the API does NOT check these; AC-01 requires it);
 *   3. corpus expectations (minNodes/minEdges/minGroups, label keywords).
 *
 * The generation worker enforces "at most one repair" internally (one retry on
 * unparseable output), so a completed job is valid-after-<=1-repair by
 * construction. This harness measures the end-to-end outcome.
 *
 * Usage:
 *   node tests/acceptance/ac01.spec.mjs            # full run (20 prompts)
 *   AC01_MODEL=qwen4-35b-256k:latest node ...     # override model
 *   AC01_ONLY=arch-01,flow-03 node ...            # subset by id
 *   AC01_TIMEOUT_MS=600000 node ...               # per-prompt job timeout
 *
 * Requires the API on http://127.0.0.1:4001 with Ollama reachable.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { validateDiagramDocument } from "@smart-diagram/shared";

const API = process.env.AC01_API ?? "http://127.0.0.1:4001/api/v1";
const MODEL = process.env.AC01_MODEL ?? "qwen4-35b-256k:latest";
const TIMEOUT_MS = Number(process.env.AC01_TIMEOUT_MS ?? 900_000);
const POLL_MS = 2_000;
const ONLY = process.env.AC01_ONLY
  ? new Set(process.env.AC01_ONLY.split(",").map((s) => s.trim()))
  : null;
const OUT_DIR = "tests/acceptance/results";

const corpus = JSON.parse(readFileSync("tests/acceptance/ac01-corpus.json", "utf8"));
const prompts = ONLY ? corpus.prompts.filter((p) => ONLY.has(p.id)) : corpus.prompts;

async function api(path, init) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!res.ok && res.status !== 202) {
    const body = await res.text().catch(() => "");
    throw new Error(`${init?.method ?? "GET"} ${path} -> ${res.status}: ${body.slice(0, 300)}`);
  }
  return res;
}

/** Wait for a job to reach a terminal state. Returns the final job detail. */
async function waitForJob(jobId) {
  const deadline = Date.now() + TIMEOUT_MS;
  let lastStatus = "";
  while (Date.now() < deadline) {
    const res = await api(`/jobs/${jobId}`);
    const job = await res.json();
    if (job.status !== lastStatus) {
      lastStatus = job.status;
      process.stdout.write(`    [${job.status}/${job.stage ?? ""}]\r`);
    }
    if (job.status === "completed" || job.status === "failed" || job.status === "cancelled") {
      process.stdout.write("\n");
      return job;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new Error(`job ${jobId} did not settle within ${TIMEOUT_MS}ms`);
}

/** AC-01 "no dangling references": every edge endpoint and node groupId must resolve. */
function findDanglingReferences(doc) {
  const nodeIds = new Set(doc.nodes.map((n) => n.id));
  const groupIds = new Set(doc.groups.map((g) => g.id));
  const dangling = [];
  for (const e of doc.edges) {
    if (!nodeIds.has(e.source)) dangling.push(`edge ${e.id} source "${e.source}"`);
    if (!nodeIds.has(e.target)) dangling.push(`edge ${e.id} target "${e.target}"`);
  }
  for (const n of doc.nodes) {
    if (n.groupId && !groupIds.has(n.groupId)) dangling.push(`node ${n.id} groupId "${n.groupId}"`);
  }
  for (const g of doc.groups) {
    if (g.parentId && !groupIds.has(g.parentId)) dangling.push(`group ${g.id} parentId "${g.parentId}"`);
  }
  return dangling;
}

/** Corpus expectations: minimum counts + label keyword coverage. */
function checkExpectations(doc, expect) {
  const problems = [];
  if (expect.minNodes !== undefined && doc.nodes.length < expect.minNodes) {
    problems.push(`nodes ${doc.nodes.length} < expected ${expect.minNodes}`);
  }
  if (expect.minEdges !== undefined && doc.edges.length < expect.minEdges) {
    problems.push(`edges ${doc.edges.length} < expected ${expect.minEdges}`);
  }
  if (expect.minGroups !== undefined && doc.groups.length < expect.minGroups) {
    problems.push(`groups ${doc.groups.length} < expected ${expect.minGroups}`);
  }
  if (expect.labelsInclude) {
    const haystack = [
      ...doc.nodes.map((n) => `${n.label} ${n.subtitle ?? ""}`),
      ...doc.edges.map((e) => e.label ?? ""),
    ]
      .join(" ")
      .toLowerCase();
    for (const kw of expect.labelsInclude) {
      if (!haystack.includes(kw.toLowerCase())) problems.push(`no label containing "${kw}"`);
    }
  }
  return problems;
}

const results = [];
let passCount = 0;

mkdirSync(OUT_DIR, { recursive: true });

for (const p of prompts) {
  const started = Date.now();
  process.stdout.write(`\n[${p.id}] (${p.type}, ${p.difficulty}) ${p.prompt.slice(0, 72)}...\n`);
  const entry = {
    id: p.id,
    type: p.type,
    difficulty: p.difficulty,
    prompt: p.prompt,
    model: MODEL,
    startedAt: new Date().toISOString(),
  };

  try {
    // The generate route 404s on unknown diagram ids (PRD §8); create a real
    // harness diagram per prompt so generated output is also persisted as a
    // revision the UI can open.
    const created = await api(`/diagrams`, {
      method: "POST",
      body: JSON.stringify({ name: `AC-01 ${p.id}`, type: p.type }),
    });
    const diagram = await created.json();
    entry.diagramId = diagram.id;

    const res = await api(`/diagrams/${diagram.id}/generate`, {
      method: "POST",
      body: JSON.stringify({ prompt: p.prompt, diagramType: p.type, model: MODEL }),
    });
    const job = await res.json();
    entry.jobId = job.jobId;
    const final = await waitForJob(job.jobId);
    entry.durationMs = Date.now() - started;
    entry.jobStatus = final.status;
    entry.diagnostics = final.diagnostics ?? null;
    entry.metrics = final.metrics ?? null;

    if (final.status !== "completed" || !final.document) {
      entry.valid = false;
      entry.failure = `job ${final.status}: ${final.diagnostics?.code ?? "?"} — ${final.diagnostics?.message ?? ""}`;
      results.push(entry);
      console.error(`  FAIL ${entry.failure}`);
      continue;
    }

    const doc = final.document;
    const schema = validateDiagramDocument(doc);
    const dangling = schema.valid ? findDanglingReferences(doc) : [];
    const expected = schema.valid ? checkExpectations(doc, p.expect ?? {}) : [];
    const failures = [
      ...(schema.valid ? [] : schema.errors.map((e) => `schema: ${e.path} ${e.code} ${e.message}`)),
      ...dangling.map((d) => `dangling: ${d}`),
      ...expected,
    ];

    entry.valid = failures.length === 0;
    entry.nodeCount = doc.nodes.length;
    entry.edgeCount = doc.edges.length;
    entry.groupCount = doc.groups.length;
    entry.warnings = (doc.warnings ?? []).length;
    if (failures.length > 0) entry.failure = failures.join("; ");

    if (entry.valid) {
      passCount++;
      console.log(
        `  PASS  ${doc.nodes.length} nodes, ${doc.edges.length} edges, ${doc.groups.length} groups ` +
          `(${(entry.durationMs / 1000).toFixed(1)}s)`,
      );
    } else {
      console.error(`  FAIL  ${entry.failure}`);
    }
    writeFileSync(`${OUT_DIR}/${p.id}.json`, JSON.stringify({ entry, document: doc }, null, 2));
  } catch (err) {
    entry.valid = false;
    entry.failure = `harness error: ${err instanceof Error ? err.message : String(err)}`;
    entry.durationMs = Date.now() - started;
    console.error(`  FAIL  ${entry.failure}`);
  }
  results.push(entry);
}

const total = results.length;
const summary = {
  acceptance: "AC-01",
  ranAt: new Date().toISOString(),
  model: MODEL,
  total,
  passed: passCount,
  threshold: 18,
  ac01Pass: passCount >= 18,
  results: results.map((r) => ({
    id: r.id,
    type: r.type,
    difficulty: r.difficulty,
    valid: r.valid,
    durationMs: r.durationMs,
    diagramId: r.diagramId ?? null,
    nodeCount: r.nodeCount,
    edgeCount: r.edgeCount,
    groupCount: r.groupCount,
    failure: r.failure ?? null,
  })),
};
writeFileSync(`${OUT_DIR}/summary.json`, JSON.stringify(summary, null, 2));

console.log(`\n=== AC-01: ${passCount}/${total} valid (threshold 18/20) ===`);
for (const r of summary.results) {
  console.log(`  ${r.valid ? "PASS" : "FAIL"}  ${r.id}  ${r.durationMs ? `${(r.durationMs / 1000).toFixed(1)}s` : ""}  ${r.failure ?? ""}`);
}
process.exit(summary.ac01Pass ? 0 : 1);
