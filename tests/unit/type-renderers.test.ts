/**
 * AC-06 unit coverage for the FR-11 type-specific SVG renderers:
 * ERD entity tables render fields/keys/cardinalities, sequence diagrams
 * render lifelines + ordered messages, BPMN renders events/tasks/gateways.
 *
 * Uses the compiled shared package's seed fixtures (the same documents the
 * seed script writes), so these double as fixture-validation tests.
 */
import { describe, expect, it } from "vitest";
import { seedDocuments } from "@smart-diagram/shared";
import { renderDocumentToSvg } from "../../apps/api/src/exports/renderSvg.js";

function doc(id: string) {
  const d = structuredClone(seedDocuments[id]!);
  return d;
}

describe("ERD renderer (AC-06)", () => {
  it("renders entity tables with PK/FK field markers", async () => {
    const svg = await renderDocumentToSvg(doc("d-wh-erd"));
    expect(svg).toContain("customers");
    expect(svg).toContain("orders");
    expect(svg).toContain("PK id");
    expect(svg).toContain("FK customer_id");
    expect(svg).toContain("FK product_id");
  });

  it("renders a crow's-foot glyph per relationship edge", async () => {
    const svg = await renderDocumentToSvg(doc("d-wh-erd"));
    // glyph groups carry the secondary text colour and are emitted once per edge
    const glyphs = svg.match(/<g stroke="#(?:6B7280|475569)" stroke-width="1.5">/g) ?? [];
    expect(glyphs).toHaveLength(3);
  });
});

describe("sequence renderer (AC-06)", () => {
  it("renders one lifeline per participant and messages in document order", async () => {
    const svg = await renderDocumentToSvg(doc("d-checkout-seq"));
    // participant boxes
    expect(svg.match(/Client|Checkout API|Payment Gateway|Ledger/g)).not.toBeNull();
    // dashed lifelines: one per participant
    const lifelines = svg.match(/stroke-dasharray="4 4"/g) ?? [];
    expect(lifelines).toHaveLength(4);
    // message labels appear in document order top-to-bottom
    const order = ["1. POST /checkout", "2. authorize(amount)", "3. auth approved", "4. INSERT ledger_entry", "5. 201 order created"];
    const positions = order.map((label) => svg.indexOf(label));
    positions.forEach((pos, i) => {
      expect(pos, `label ${order[i]} missing`).toBeGreaterThan(-1);
      if (i > 0) expect(pos).toBeGreaterThan(positions[i - 1]!);
    });
  });

  it("dashes reply messages and colours create/delete kinds", async () => {
    const svg = await renderDocumentToSvg(doc("d-checkout-seq"));
    // replies are dashed (stroke-dasharray="5 3")
    expect(svg).toContain('stroke-dasharray="5 3"');
    // the "create" message uses the region-border teal
    expect(svg).toContain("#54B8AD");
  });
});

describe("BPMN renderer (AC-06)", () => {
  it("renders events as circles, gateways as diamonds, tasks as rounded boxes", async () => {
    const svg = await renderDocumentToSvg(doc("d-approval-bpmn"), { includeLegend: false });
    const circles = svg.match(/<circle /g) ?? [];
    expect(circles).toHaveLength(2); // startEvent + endEvent
    expect(svg).toContain('<path d="M '); // gateway diamond path
    expect(svg).toContain("✕"); // xor gateway marker
    // tasks render as rounded rects (rx="10")
    expect(svg).toContain('rx="10"');
    // lane frame is drawn
    expect(svg).toContain("Support");
  });
});

describe("renderer dispatch", () => {
  it("generic types still render through the layered path", async () => {
    const svg = await renderDocumentToSvg(doc("d-vpc"));
    expect(svg).toContain("Payments API");
    expect(svg).toContain("<svg");
  });

  it("flowchart documents render without type-specific semantics", async () => {
    const svg = await renderDocumentToSvg(doc("d-order-flow"));
    expect(svg).toContain("Order placed");
  });
});