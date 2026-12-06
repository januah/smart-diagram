import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Job retention is bounded (PRD §9: no unbounded growth). The in-process
 * generation job queue must not accumulate finished jobs forever — the LRU cap
 * (MAX_TERMINAL_JOBS) and TTL evict terminal records, their prompt payloads and
 * listener sets. This suite pins the cap by setting MAX_TERMINAL_JOBS=1 before
 * the jobs module is imported (its limits are read once at module load).
 */
describe("generation job retention (PRD §9)", () => {
  const originalCap = process.env.MAX_TERMINAL_JOBS;

  beforeAll(() => {
    process.env.MAX_TERMINAL_JOBS = "1";
  });

  afterAll(() => {
    if (originalCap === undefined) delete process.env.MAX_TERMINAL_JOBS;
    else process.env.MAX_TERMINAL_JOBS = originalCap;
  });

  it("evicts terminal jobs beyond the LRU cap", async () => {
    const jobs = await import("../../apps/api/src/ollama/jobs.js");

    // Cancelled jobs are terminal; enqueueing more than the cap must evict the
    // oldest so retainedJobCount() stays bounded.
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const detail = jobs.enqueueJob({
        diagramId: `d${i}`,
        kind: "generate",
        prompt: "test",
      });
      ids.push(detail.jobId);
    }

    // Drive each job to a terminal state via cancel (queued jobs cancel cleanly).
    for (const id of ids) {
      jobs.cancelJob(id);
    }

    // Give the deferred pump a tick to process cancellations.
    await new Promise((resolve) => setImmediate(resolve));

    const retained = jobs.retainedJobCount();
    expect(retained).toBeLessThanOrEqual(2); // cap 1 + slack for the active slot
  });
});