import { describe, expect, it } from "vitest";
import {
  checkTypeSemantics,
  readCardinality,
  readElementType,
  readFields,
  readGatewayDirection,
  readSequenceKind,
} from "@smart-diagram/shared";
import type { DiagramDocument } from "@smart-diagram/shared";
import { validateDocument } from "../../apps/api/src/validation.js";
import { validateDiagramDocument } from "@smart-diagram/shared";

function baseDoc(type: DiagramDocument["diagram"]["type"]): DiagramDocument {
  return {
    schemaVersion: 1,
    project: { id: "p1", name: "P" },
    diagram: { id: "d1", type, name: "D" },
    groups: [],
    nodes: [],
    edges: [],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
  };
}

describe("variant readers", () => {
  it("read unknown/malformed variants safely", () => {
    expect(readCardinality(undefined)).toBeUndefined();
    expect(readCardinality({ cardinality: "many:many" })).toBeUndefined();
    expect(readCardinality("not an object")).toBeUndefined();
    expect(readCardinality({ cardinality: "1:N" })).toBe("1:N");
  });

  it("reads sequenceKind and elementType", () => {
    expect(readSequenceKind({ sequenceKind: "reply" })).toBe("reply");
    expect(readSequenceKind({ sequenceKind: "nope" })).toBeUndefined();
    expect(readElementType({ elementType: "gateway" })).toBe("gateway");
    expect(readElementType({})).toBeUndefined();
  });

  it("readGatewayDirection accepts only known values", () => {
    expect(readGatewayDirection({ gatewayDirection: "xor" })).toBe("xor");
    expect(readGatewayDirection({ gatewayDirection: "complex" })).toBe("complex");
    expect(readGatewayDirection({ gatewayDirection: "spaghetti" })).toBeUndefined();
    expect(readGatewayDirection(undefined)).toBeUndefined();
  });
});

describe("readFields — ERD entity columns", () => {
  it("extracts well-formed fields and drops malformed entries", () => {
    const fields = readFields({
      fields: [
        { name: "id", type: "uuid", key: "primary" },
        { name: "customer_id", type: "uuid", key: "foreign" },
        { name: "status", type: "text" },
        { name: 42 },
        "not an object",
        { type: "text" },
      ],
    });
    expect(fields).toEqual([
      { name: "id", type: "uuid", key: "primary" },
      { name: "customer_id", type: "uuid", key: "foreign" },
      { name: "status", type: "text" },
    ]);
  });

  it("returns [] for absent/malformed variants", () => {
    expect(readFields(undefined)).toEqual([]);
    expect(readFields(null)).toEqual([]);
    expect(readFields("nope")).toEqual([]);
    expect(readFields({})).toEqual([]);
    expect(readFields({ fields: "not an array" })).toEqual([]);
  });
});

describe("checkTypeSemantics — ERD", () => {
  it("requires a cardinality on every edge", () => {
    const doc = baseDoc("erd");
    doc.nodes = [
      { id: "n1", label: "users", kind: "other" },
      { id: "n2", label: "orders", kind: "other" },
    ];
    doc.edges = [{ id: "e1", source: "n1", target: "n2", variant: { cardinality: "1:N" } }];
    expect(checkTypeSemantics(doc).valid).toBe(true);

    doc.edges.push({ id: "e2", source: "n2", target: "n1" });
    const result = checkTypeSemantics(doc);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "erd_cardinality_required")).toBe(true);
  });
});

describe("checkTypeSemantics — sequence", () => {
  it("requires sequenceKind on messages and a vertical layout direction", () => {
    const doc = baseDoc("sequence");
    doc.layout.direction = "TB";
    doc.nodes = [
      { id: "n1", label: "Client", kind: "person" },
      { id: "n2", label: "API", kind: "service" },
    ];
    doc.edges = [{ id: "e1", source: "n1", target: "n2", variant: { sequenceKind: "request" } }];
    expect(checkTypeSemantics(doc).valid).toBe(true);

    const bad = baseDoc("sequence"); // direction LR
    bad.layout.direction = "LR";
    bad.edges = [{ id: "e1", source: "n1", target: "n2" }];
    const result = checkTypeSemantics(bad);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "sequence_kind_required")).toBe(true);
    expect(result.errors.some((e) => e.code === "sequence_direction")).toBe(true);
  });
});

describe("checkTypeSemantics — BPMN", () => {
  const bpmnDoc = (): DiagramDocument => {
    const doc = baseDoc("bpmn");
    doc.nodes = [
      { id: "n1", label: "Start", kind: "other", variant: { elementType: "startEvent" } },
      { id: "n2", label: "Process", kind: "service", variant: { elementType: "task" } },
      { id: "n3", label: "Done", kind: "other", variant: { elementType: "endEvent" } },
    ];
    return doc;
  };

  it("accepts a well-formed BPMN flow", () => {
    expect(checkTypeSemantics(bpmnDoc()).valid).toBe(true);
  });

  it("rejects a flow without start/end events", () => {
    const doc = bpmnDoc();
    doc.nodes = doc.nodes.filter((n) => (n.variant as { elementType?: string }).elementType !== "startEvent");
    const result = checkTypeSemantics(doc);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "bpmn_start_event_required")).toBe(true);
  });

  it("rejects nodes without an elementType", () => {
    const doc = bpmnDoc();
    doc.nodes[1] = { ...doc.nodes[1]!, variant: undefined };
    const result = checkTypeSemantics(doc);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "bpmn_element_type_required")).toBe(true);
  });

  it("architecture documents carry no type constraints", () => {
    const doc = baseDoc("architecture");
    doc.nodes = [{ id: "n1", label: "API", kind: "service" }];
    expect(checkTypeSemantics(doc).valid).toBe(true);
  });
});

describe("end-to-end validation boundary", () => {
  it("validateDocument applies schema + semantics together", () => {
    const erd = baseDoc("erd");
    erd.nodes = [
      { id: "n1", label: "a", kind: "other" },
      { id: "n2", label: "b", kind: "other" },
    ];
    erd.edges = [{ id: "e1", source: "n1", target: "n2", variant: { cardinality: "N:M" } }];
    expect(validateDocument(erd).valid).toBe(true);
    expect(validateDiagramDocument(erd).valid).toBe(true);

    erd.edges[0] = { id: "e1", source: "n1", target: "n2" };
    expect(validateDocument(erd).valid).toBe(false);
    // Schema-valid but semantically invalid must report the semantic code.
    const result = validateDocument(erd);
    expect(result.errors.some((e) => e.code === "erd_cardinality_required")).toBe(true);
  });

  it("schema still rejects unknown diagram types before semantics run", () => {
    const doc = baseDoc("hologram" as DiagramDocument["diagram"]["type"]);
    const result = validateDocument(doc);
    expect(result.valid).toBe(false);
    expect(result.errors.every((e) => e.code !== "erd_cardinality_required")).toBe(true);
  });
});