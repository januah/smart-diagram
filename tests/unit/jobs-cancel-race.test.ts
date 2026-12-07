import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Cancel must win over a late-resolving inference (regression for the
 * cancelled->completed race).
 *
 * The dangerous window is NOT the aborted fetch (an abort rejects the request,
 * so even unfixed code marks the job cancelled there). It is the window
 * *between* the fetch resolving and the terminal status write: if cancel lands
 * in that gap, the old code overwrote "cancelled" with "completed".
 *
 * This test mocks the Ollama client so every `chat` call (capability probe and
 * generation alike) parks on a gate the test controls. The test cancels while
 * the calls are outstanding, then releases them — reproducing the late
 * completion deterministically.
 */
describe("generation job cancellation (cancel wins over late completion)", () => {
  /** Resolvers for every chat call the worker makes, in call order. */
  const pendingChat: Array<(value: { content: string; done: boolean }) => void> = [];

  beforeAll(() => {
    vi.doMock("../../apps/api/src/ollama/client.js", () => ({
      chat: () =>
        new Promise((resolve) => {
          pendingChat.push(resolve as (value: { content: string; done: boolean }) => void);
        }),
      OllamaAbortError: class OllamaAbortError extends Error {
        name = "OllamaAbortError";
      },
      OllamaHttpError: class OllamaHttpError extends Error {},
      ollamaBaseUrl: (url?: string) => url ?? "http://127.0.0.1:11434",
    }));
  });

  afterAll(() => {
    vi.doUnmock("../../apps/api/src/ollama/client.js");
  });

  /** Minimal schema-valid document so the completed path is exercised. */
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

  it("keeps a cancelled job cancelled when the model responds after the cancel", async () => {
    const jobs = await import("../../apps/api/src/ollama/jobs.js");

    const detail = jobs.enqueueJob({
      diagramId: "d-cancel",
      kind: "generate",
      prompt: "test",
      model: "mock-model",
    });
    const jobId = detail.jobId;

    // Wait until the worker has made its first chat call (probe or generation).
    await vi.waitFor(() => expect(pendingChat.length).toBeGreaterThan(0), { timeout: 2000 });

    // Cancel while the request is outstanding.
    const result = jobs.cancelJob(jobId);
    expect(result).toBe("cancelled");

    // Now release every parked chat call — a late completion. The job must
    // stay cancelled: the terminal status write is gated on the cancel flag.
    // The worker may make further chat calls (probe -> generate -> repair);
    // release them as they arrive so the job can settle and the active slot
    // is released exactly once.
    for (let i = 0; i < 10; i++) {
      for (const resolve of pendingChat.splice(0)) {
        resolve({ content: validContent, done: true });
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    const settled = jobs.getJob(jobId);
    expect(settled?.status).toBe("cancelled");
    expect(settled?.document).toBeUndefined();

    // The active slot must be released exactly once.
    expect(jobs.queueStats().active).toBe(0);
  });
});