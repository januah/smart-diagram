import { describe, expect, it } from "vitest";
import { consumeNdjsonChunk } from "../../apps/api/src/ollama/client.js";
import { consumeSseLines, normalizeOpenAiBaseUrl, stripThinkBlock } from "../../apps/api/src/ollama/openaiCompat.js";
import { parseStreamingText } from "../../apps/web/src/utils/streamingParser.js";
import { findJsonSyntaxError, tokenizeJson } from "../../apps/web/src/utils/jsonHighlight.js";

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
});
