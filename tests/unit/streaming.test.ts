import { describe, expect, it, vi, afterEach } from "vitest";
import { detectDiagramType } from "@smart-diagram/shared";
import { consumeNdjsonChunk } from "../../apps/api/src/ollama/client.js";
import {
  clearOpenAiFormatCache,
  consumeSseLines,
  normalizeOpenAiBaseUrl,
  openAiChat,
  stripThinkBlock,
} from "../../apps/api/src/ollama/openaiCompat.js";
import { parseStreamingText } from "../../apps/web/src/utils/streamingParser.js";
import { findJsonSyntaxError, tokenizeJson } from "../../apps/web/src/utils/jsonHighlight.js";

afterEach(() => {
  vi.unstubAllGlobals();
  clearOpenAiFormatCache();
});

describe("streaming buffers, OpenAI-compat helpers, JSON highlighter (UX-16, UX-20)", () => {
  it("buffers split NDJSON chunks without dropping tokens or done metadata", () => {
    const raw =
      '{"message":{"content":"{\\"a\\""},"done":false}\n' +
      '{"message":{"content":":1}"},"done":false}\n' +
      '{"done":true,"done_reason":"stop","eval_count":42}';
    // Split mid-line across multiple chunks.
    const slices = [raw.slice(0, 18), raw.slice(18, 63), raw.slice(63, 105), raw.slice(105)];
    let rest = "";
    const parsed: { message?: { content?: string }; done?: boolean; eval_count?: number }[] = [];
    for (let i = 0; i < slices.length; i++) {
      const res = consumeNdjsonChunk(rest, slices[i]!, i === slices.length - 1);
      rest = res.rest;
      for (const line of res.lines) {
        if (line.trim()) parsed.push(JSON.parse(line));
      }
    }
    expect(parsed.length).toBe(3);
    expect(parsed.map((p) => p.message?.content ?? "").join("")).toBe('{"a":1}');
    expect(parsed[2]?.done).toBe(true);
    expect(parsed[2]?.eval_count).toBe(42);
  });

  it("normalizes OpenAI-compatible base URLs and strips think blocks", () => {
    expect(normalizeOpenAiBaseUrl("//api.ilmu.ai/v1/chat/completions")).toBe("https://api.ilmu.ai/v1");
    expect(normalizeOpenAiBaseUrl("https://api.ilmu.ai/v1/")).toBe("https://api.ilmu.ai/v1");
    expect(normalizeOpenAiBaseUrl("https://api.ilmu.ai/v1/models")).toBe("https://api.ilmu.ai/v1");
    expect(stripThinkBlock('<think>planning...</think>\n{"ok":true}')).toBe('{"ok":true}');

    const sse = consumeSseLines('data: {"a":', '1}\ndata: [DONE]', true);
    expect(sse.lines).toEqual(['data: {"a":1}', "data: [DONE]"]);
  });

  it("progressively extracts nodes and edges from an unclosed root JSON stream", () => {
    const partial =
      '{"schemaVersion":1,"diagram":{"id":"d","type":"flowchart","name":"Demo"},"nodes":[' +
      '{"id":"n1","label":"Start","kind":"service"},' +
      '{"id":"n2","label":"Check","kind":"service"},' +
      '{"id":"n3","lab';
    const state = parseStreamingText(partial);
    expect(state.elements.filter((e) => e.type === "node").length).toBe(2);
    expect(state.diagramType).toBe("flowchart");
    expect(state.diagramName).toBe("Demo");
    expect(state.statusHint).toContain("Check");
  });

  it("extracts groups, nodes, edges, and status hints from fenced unclosed streams", () => {
    const partial =
      '```json\n{"schemaVersion":1,"diagram":{"id":"p","type":"architecture","name":"Payments"},' +
      '"groups":[{"id":"vpc","label":"Private VPC","kind":"vpc"}],' +
      '"nodes":[{"id":"gw","label":"API Gateway","kind":"service","groupId":"vpc"},' +
      '{"id":"db","label":"Ledger DB","kind":"database","groupId":"vpc"}],' +
      '"edges":[{"id":"e1","source":"gw","target":"db","label":"TCP 5432"},' +
      '{"id":"e2","so';
    const state = parseStreamingText(partial);
    expect(state.diagramType).toBe("architecture");
    expect(state.groups).toHaveLength(1);
    expect(state.groups[0]?.label).toBe("Private VPC");
    expect(state.nodes).toHaveLength(2);
    expect(state.edges).toHaveLength(1);
    expect(state.statusHint).toBe("Connecting API Gateway → Ledger DB…");
  });

  it("streams json_object immediately on third-party gateways and suppresses leading <think> blocks", async () => {
    const sentBodies: Record<string, unknown>[] = [];
    const encoder = new TextEncoder();
    const sseBody =
      'data: {"choices":[{"delta":{"content":"<think>sec"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"ret</think>{\\"ok\\":true}"}}]}\n\n' +
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n' +
      "data: [DONE]\n\n";

    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(sseBody));
              controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        );
      }),
    );

    const chunks: string[] = [];
    const res = await openAiChat({
      model: "demo-model",
      messages: [{ role: "user", content: "hi" }],
      format: { type: "object" },
      settingsOllamaUrl: "https://example-gateway.test/v1",
      onTextChunk: (t) => chunks.push(t),
    });

    expect((sentBodies[0]?.response_format as { type?: string })?.type).toBe("json_object");
    expect(chunks.join("")).toBe('{"ok":true}');
    expect(res.content).toBe('{"ok":true}');
  });

  it("locates JSON syntax errors deterministically by line and column", () => {
    const broken = '{\n  "a": 1,\n  "b": [1, 2,\n  "c": 3\n}';
    const err = findJsonSyntaxError(broken);
    expect(err).not.toBeNull();
    expect(err!.line).toBe(4);
    expect(err!.column).toBeGreaterThan(1);
    expect(findJsonSyntaxError('{"ok": true}')).toBeNull();
  });

  it("tokenizes JSON for syntax highlighting", () => {
    const toks = tokenizeJson('{"key": "val", "n": 42, "ok": true}');
    expect(toks.some((t) => t.type === "key" && t.text === '"key"')).toBe(true);
    expect(toks.some((t) => t.type === "string" && t.text === '"val"')).toBe(true);
    expect(toks.some((t) => t.type === "number" && t.text === "42")).toBe(true);
    expect(toks.some((t) => t.type === "boolean" && t.text === "true")).toBe(true);
  });

  it("does not misclassify API Gateway architecture prompts as BPMN", () => {
    expect(
      detectDiagramType("Payment processing architecture with API Gateway and Ledger DB"),
    ).toBe("architecture");
    expect(
      detectDiagramType("BPMN approval swimlane with XOR gateway and start event"),
    ).toBe("bpmn");
  });

  it("prepends configured AI role persona to systemPrompt while preserving the JSON contract", async () => {
    const { systemPrompt, DEFAULT_AI_ROLE } = await import("@smart-diagram/shared");
    const custom = systemPrompt("You are a Fintech PCI-DSS Architect.");
    expect(custom).toContain("DOMAIN ROLE:");
    expect(custom).toContain("You are a Fintech PCI-DSS Architect.");
    expect(custom).toContain("OUTPUT CONTRACT (strict):");
    expect(systemPrompt(DEFAULT_AI_ROLE)).toContain("Senior Systems Architect");
    expect(systemPrompt("")).not.toContain("DOMAIN ROLE:");
  });

  it("sanitizeModelDocument moves extra edge properties into variant so strict schema passes", async () => {
    const { sanitizeModelDocument } = await import("../../apps/api/src/ollama/jobs.js");
    const { validateDiagramDocument } = await import("@smart-diagram/shared");
    const raw = {
      schemaVersion: 1,
      project: { id: "p1", name: "P" },
      diagram: { id: "d1", type: "sequence", name: "Seq" },
      groups: [{ id: "g1", label: "Phase 1", kind: "boundary", extraNote: "drop me" }],
      nodes: [
        { id: "c", label: "Customer", kind: "person", activationBar: true },
        { id: "m", label: "Merchant", kind: "service" },
      ],
      edges: [
        {
          id: "e1",
          source: "c",
          target: "m",
          label: "Checkout",
          groupId: "g1",
          step: 1,
          variant: { sequenceKind: "request" },
        },
      ],
      layout: { pins: [], direction: "TB" },
      warnings: [],
      assumptions: [],
    };
    const cleaned = sanitizeModelDocument(raw);
    const check = validateDiagramDocument(cleaned);
    expect(check.valid).toBe(true);
    expect((cleaned as { edges: { variant: Record<string, unknown> }[] }).edges[0]!.variant).toEqual({
      groupId: "g1",
      step: 1,
      sequenceKind: "request",
    });
  });

  it("sanitizeModelDocument normalizes ERD entity kinds, fields, cardinality aliases, and dangling scenes", async () => {
    const { sanitizeModelDocument } = await import("../../apps/api/src/ollama/jobs.js");
    const { validateDiagramDocument } = await import("@smart-diagram/shared");
    const raw = {
      schemaVersion: 1,
      project: { id: "p1", name: "AeroPay" },
      diagram: { id: "d1", type: "erd", name: "Core Data Model" },
      groups: [{ id: "g1", label: "Ledger Tier", kind: "tier", parentId: "" }],
      nodes: [
        {
          id: "t-payouts",
          label: "Payouts",
          kind: "entity",
          icon: "",
          subtitle: null,
          fields: [
            { name: "id", type: "uuid", key: "pk" },
            { name: "customer_id", type: "uuid", key: "fk" },
            { name: "amount", type: "numeric", key: "none" },
          ],
        },
        { id: "t-events", label: "Settlement Events", kind: "table" },
      ],
      edges: [
        { id: "e1", source: "t-payouts", target: "t-events", label: "emits", style: "invalid", cardinality: "1:M" },
        { id: "e2", source: "t-payouts", target: "t-events", label: "tags", variant: { cardinality: "many-to-many" } },
        { id: "e3", source: "t-payouts", target: "t-events", label: "links" },
      ],
      assumptions: ["Ledger is append-only"],
      scenes: [
        { id: "s1", caption: "Intro", targetIds: ["t-payouts", "missing-node"], highlightEdgeIds: ["e1", "missing-edge"] },
        { id: "s1", caption: "Duplicate scene dropped", targetIds: ["t-events"] },
      ],
    };
    const cleaned = sanitizeModelDocument(raw);
    const check = validateDiagramDocument(cleaned);
    expect(check.valid).toBe(true);
    const doc = cleaned as {
      groups: { kind: string; parentId?: string }[];
      nodes: { kind: string; icon?: string; subtitle?: string; variant?: { fields: { name: string; key?: string }[] } }[];
      edges: { style?: string; variant?: { cardinality?: string } }[];
      scenes: { id: string; targetIds: string[]; highlightEdgeIds: string[] }[];
    };
    expect(doc.groups[0]!.kind).toBe("lane");
    expect(doc.groups[0]!.parentId).toBeUndefined();
    expect(doc.nodes[0]!.kind).toBe("database");
    expect(doc.nodes[0]!.icon).toBeUndefined();
    expect(doc.nodes[0]!.subtitle).toBeUndefined();
    expect(doc.nodes[0]!.variant?.fields).toEqual([
      { name: "id", type: "uuid", key: "primary" },
      { name: "customer_id", type: "uuid", key: "foreign" },
      { name: "amount", type: "numeric" },
    ]);
    expect(doc.edges[0]!.style).toBeUndefined();
    expect(doc.edges[0]!.variant?.cardinality).toBe("1:N");
    expect(doc.edges[1]!.variant?.cardinality).toBe("N:M");
    expect(doc.edges[2]!.variant?.cardinality).toBe("1:N");
    expect(doc.scenes).toHaveLength(1);
    expect(doc.scenes[0]!.targetIds).toEqual(["t-payouts"]);
    expect(doc.scenes[0]!.highlightEdgeIds).toEqual(["e1"]);
  });

  it("sanitizeModelDocument enforces TB direction and sequenceKind aliases on sequence diagrams", async () => {
    const { sanitizeModelDocument } = await import("../../apps/api/src/ollama/jobs.js");
    const { validateDiagramDocument } = await import("@smart-diagram/shared");
    const raw = {
      schemaVersion: 1,
      project: { id: "p1", name: "P" },
      diagram: { id: "d1", type: "sequence", name: "Flow" },
      nodes: [
        { id: "a", label: "Client", kind: "actor" },
        { id: "b", label: "API", kind: "gateway" },
      ],
      edges: [
        { id: "e1", source: "a", target: "b", label: "Call", variant: { sequenceKind: "sync" } },
        { id: "e2", source: "b", target: "a", label: "Return", variant: { sequenceKind: "response" } },
        { id: "e3", source: "a", target: "b", label: "Ack" },
      ],
      layout: { pins: [], direction: "LR" },
    };
    const cleaned = sanitizeModelDocument(raw);
    expect(validateDiagramDocument(cleaned).valid).toBe(true);
    const doc = cleaned as { layout: { direction: string }; edges: { variant: { sequenceKind: string } }[] };
    expect(doc.layout.direction).toBe("TB");
    expect(doc.edges.map((e) => e.variant.sequenceKind)).toEqual(["request", "reply", "request"]);
  });
});
