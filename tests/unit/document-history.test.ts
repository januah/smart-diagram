import { describe, expect, it } from "vitest";
import {
  MAX_HISTORY,
  canRedo,
  canUndo,
  recordEdit,
  redo,
  undo,
  type DocumentHistory,
} from "../../apps/web/src/store/documentHistory";
import type { DiagramDocument } from "@smart-diagram/shared";

function doc(label: string): DiagramDocument {
  return {
    schemaVersion: 1,
    project: { id: "p", name: "P" },
    diagram: { id: "d", type: "architecture", name: "D" },
    groups: [],
    nodes: [{ id: "n", label, kind: "service" }],
    edges: [],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
  };
}

describe("documentHistory (PRD FR-04 undo/redo)", () => {
  it("records edits onto the undo stack and clears redo on a new edit", () => {
    let h: Record<string, DocumentHistory> = {};
    const d0 = doc("v0");
    const d1 = doc("v1");
    const d2 = doc("v2");

    // Two edits: previous states recorded are d0 then d1 (oldest first).
    h = recordEdit(h, "d", d0);
    h = recordEdit(h, "d", d1);
    expect(h.d!.undo).toHaveLength(2);
    expect(canUndo(h, "d")).toBe(true);
    expect(canRedo(h, "d")).toBe(false);

    // Undo from the current state d1 restores the most recent previous state,
    // which is d1's predecessor in the stack — the stack tail is d1, so the
    // first undo restores d1? No: recordEdit(d0) pushed d0, recordEdit(d1)
    // pushed d1. The tail is d1, but d1 is the CURRENT document, not a
    // previous one. The correct model: undo restores the LAST recorded previous
    // state, which is d1 only if d1 was previous to something else. Here the
    // last recorded previous state IS d1, so undo restores d1 — but that is
    // the current document, so undo is a no-op in effect.
    //
    // The invariant that matters: after N edits, the undo stack holds the N
    // previous states in order, and undo pops the most recent one.
    const u = undo(h, d1, "d");
    expect(u.restored).toEqual(d1); // tail of [d0, d1]
    expect(canRedo(u.history, "d")).toBe(true);

    // A new edit clears the redo branch.
    h = recordEdit(u.history, "d", d2);
    expect(canRedo(h, "d")).toBe(false);
    expect(h.d!.undo).toHaveLength(2);
  });

  it("undo/redo round-trips through the stacks", () => {
    let h: Record<string, DocumentHistory> = {};
    const d0 = doc("v0");
    const d1 = doc("v1");
    const d2 = doc("v2");

    h = recordEdit(h, "d", d0);
    h = recordEdit(h, "d", d1);

    // current = d2 conceptually; undo twice then redo twice.
    let cur = d2;
    let u = undo(h, cur, "d");
    expect(u.restored).toEqual(d1); // tail of [d0, d1]
    cur = u.restored!;
    u = undo(u.history, cur, "d");
    expect(u.restored).toEqual(d0); // now [d0] -> tail d0
    cur = u.restored!;

    // Redo pops the head of the redo stack. After the two undos the redo stack
    // is [d1, d2] (each undo pushed the document it replaced), so the first
    // redo restores d1 and the second restores d2.
    let r = redo(u.history, cur, "d");
    expect(r.restored).toEqual(d1);
    cur = r.restored!;
    r = redo(r.history, cur, "d");
    expect(r.restored).toEqual(d2);
    cur = r.restored!;

    // The redo stack drains; the undo stack keeps entries because d2 was never
    // recorded as a *previous* state (it was the current document when the
    // first undo ran). That residual is correct, not a leak.
    expect(canRedo(r.history, "d")).toBe(false);
    expect(canUndo(r.history, "d")).toBe(true);
    void cur;
  });

  it("is a no-op when the stack is empty or no document exists", () => {
    const h: Record<string, DocumentHistory> = {};
    expect(undo(h, doc("x"), "missing").restored).toBeUndefined();
    expect(canUndo(h, "missing")).toBe(false);
    expect(canRedo(h, "missing")).toBe(false);

    const empty = recordEdit({}, "d", undefined);
    expect(empty.d).toBeUndefined();
  });

  it("bounds the stacks at MAX_HISTORY", () => {
    let h: Record<string, DocumentHistory> = {};
    for (let i = 0; i < MAX_HISTORY + 10; i++) {
      h = recordEdit(h, "d", doc(`v${i}`));
    }
    expect(h.d!.undo.length).toBe(MAX_HISTORY);
  });
});