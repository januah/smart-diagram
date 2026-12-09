import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { patchSettings } from "../../apps/api/src/ollama/settings-store.js";
import { clearProbeCache } from "../../apps/api/src/ollama/probe.js";

/**
 * Model gating (PRD §6.1): when enforceProbeGate is on, a generation request
 * that relies on the *active* model is rejected (diagnostics code
 * "model_failed_probe") if that model failed the structured-output capability
 * probe. An explicitly selected per-request model is user approval and bypasses
 * the gate — the worker must then proceed to inference instead of failing fast.
 *
 * The Ollama client is mocked: the probe call returns schema-invalid JSON for
 * every model, while the generation call returns a valid document so the
 * override path can be observed reaching the completion state.
 */
describe("probe gate (PRD §6.1 model gating)", () => {
  beforeAll(() => {
    vi.doMock("../../apps/api/src/ollama/client.js", () => {
      const invalidJson = "this is not json at all";
      const validContent = JSON.stringify({
        schemaVersion: 1,
        project: { id: "p1", name: "P" },
        diagram: { id: "d1", type: "architecture", name: "D" },
        groups: [],
        nodes: [],
        edges: [],
        layout: { pins: [], direction: "LR" },
        warnings: [],
        assumptions: [],
      });
      let callCount = 0;
      return {
        chat: async (_opts: unknown) => {
          callCount++;
          // First chat call per job is the capability probe (probe.ts); it always
          // yields invalid JSON. Later calls are the generation/repair request.
          if (callCount === 1 || callCount % 2 === 1) {
            return { content: invalidJson, done: true };
          }
          return { content: validContent, done: true };
        },
        OllamaAbortError: class OllamaAbortError extends Error {
          name = "OllamaAbortError";
        },
        OllamaHttpError: class OllamaHttpError extends Error {},
        ollamaBaseUrl: (url?: string) => url ?? "http://127.0.0.1:11434",
      };
    });
    // The probe cache is module state shared across jobs; start clean.
    clearProbeCache();
  });

  afterAll(() => {
    vi.doUnmock("../../apps/api/src/ollama/client.js");
    clearProbeCache();
    patchSettings({ enforceProbeGate: true });
  });

  /** Wait until a job reaches a terminal state (bounded). */
  async function waitForTerminal(jobId: string, jobs: Awaited<ReturnType<typeof jobsModule>>): Promise<void> {
    await vi.waitFor(
      () => {
        const job = jobs.getJob(jobId);
        expect(job?.status).toMatch(/completed|failed|cancelled/);
      },
      { timeout: 5000, interval: 25 },
    );
  }

  async function jobsModule() {
    return import("../../apps/api/src/ollama/jobs.js");
  }

  it("rejects a job on the active model when the probe failed and the gate is on", async () => {
    const jobs = await jobsModule();
    patchSettings({ activeModel: "gated-model", enforceProbeGate: true });

    // No explicit model in the request: the worker must fail fast after the
    // probe, without ever reaching a completed state.
    const detail = jobs.enqueueJob({ diagramId: "d-gate", kind: "generate", prompt: "test" });
    await waitForTerminal(detail.jobId, jobs);
    const settled = jobs.getJob(detail.jobId);
    expect(settled?.status).toBe("failed");
    expect(settled?.diagnostics?.code).toBe("model_failed_probe");
    expect(settled?.document).toBeUndefined();
  });

  it("lets an explicit per-request model override the gate (user approval)", async () => {
    const jobs = await jobsModule();
    patchSettings({ activeModel: "gated-model", enforceProbeGate: true });

    // The gate is keyed on whether the *request* chose the model, so an
    // explicit selection proceeds to inference even though the probe failed.
    const detail = jobs.enqueueJob({
      diagramId: "d-override",
      kind: "generate",
      prompt: "test",
      model: "explicitly-chosen",
    });
    await waitForTerminal(detail.jobId, jobs);
    const settled = jobs.getJob(detail.jobId);
    expect(settled?.status).not.toBe("failed");
    // The worker reached the inference path (completed or a non-gate failure).
    expect(settled?.diagnostics?.code).not.toBe("model_failed_probe");
  });

  it("stops gating once enforceProbeGate is turned off", async () => {
    const jobs = await jobsModule();
    patchSettings({ activeModel: "gated-model", enforceProbeGate: false });

    const detail = jobs.enqueueJob({ diagramId: "d-off", kind: "generate", prompt: "test" });
    await waitForTerminal(detail.jobId, jobs);
    const settled = jobs.getJob(detail.jobId);
    expect(settled?.diagnostics?.code).not.toBe("model_failed_probe");
  });
});