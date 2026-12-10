import { describe, expect, it } from "vitest";
import { MAX_TRAIL, recordVisit, truncateTrail, type TrailEntry } from "../../apps/web/src/store/drillTrail.js";

const trail = (...ids: string[]): TrailEntry[] => ids.map((id) => ({ id, name: id }));

describe("FR-13 drill-down trail (AC-07)", () => {
  it("appends each newly visited diagram to the end", () => {
    let t: TrailEntry[] = [];
    t = recordVisit(t, "a", "Diagram A");
    t = recordVisit(t, "b", "Diagram B");
    t = recordVisit(t, "c", "Diagram C");
    expect(t.map((e) => e.id)).toEqual(["a", "b", "c"]);
  });

  it("moves a re-visited diagram to the end instead of duplicating it", () => {
    let t: TrailEntry[] = [];
    t = recordVisit(t, "a", "A");
    t = recordVisit(t, "b", "B");
    t = recordVisit(t, "a", "A");
    expect(t.map((e) => e.id)).toEqual(["b", "a"]);
  });

  it("keeps the display name, falling back to the id", () => {
    const t = recordVisit(recordVisit([], "a", ""), "b", "Real name");
    expect(t[0]).toEqual({ id: "a", name: "a" });
    expect(t[1]).toEqual({ id: "b", name: "Real name" });
  });

  it("is bounded so a long session cannot grow the breadcrumb bar", () => {
    let t: TrailEntry[] = [];
    for (let i = 0; i < MAX_TRAIL + 4; i++) t = recordVisit(t, `d${i}`, `d${i}`);
    expect(t.map((e) => e.id)).toEqual(
      Array.from({ length: MAX_TRAIL }, (_, i) => `d${i + 4}`),
    );
  });

  it("ignores an empty id so the trail never gains a blank crumb", () => {
    const t = recordVisit(trail("a"), "", "");
    expect(t.map((e) => e.id)).toEqual(["a"]);
  });
});

describe("truncateTrail (AC-07 return to the original view)", () => {
  it("cuts the trail back to the crumb the user navigated to", () => {
    const t = [
      { id: "a", name: "A" },
      { id: "b", name: "B" },
      { id: "c", name: "C" },
    ];
    expect(truncateTrail(t, "b").map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("keeps the whole trail when the id is not a crumb", () => {
    const t = [
      { id: "a", name: "A" },
      { id: "b", name: "B" },
    ];
    expect(truncateTrail(t, "zzz").map((e) => e.id)).toEqual(["a", "b"]);
  });

  it("truncating to the last crumb is a no-op", () => {
    const t = [
      { id: "a", name: "A" },
      { id: "b", name: "B" },
    ];
    expect(truncateTrail(t, "b").map((e) => e.id)).toEqual(["a", "b"]);
  });
});
