/**
 * Mermaid flowchart import/export for the canonical diagram document (PRD FR-16).
 *
 * Scope: the flowchart subset — `flowchart TD|TB|LR|RL|BT` headers, node
 * shapes (square/round/cylinder/diamond), labeled/undirected/dashed/thick edges
 * (including inline node declarations on edge lines), and properly nested
 * subgraphs (→ groups). Unsupported constructs produce explicit loss warnings.
 */

import type {
  DiagramDocument,
  DocumentEdge,
  DocumentGroup,
  DocumentNode,
} from "./diagram-schema.js";

export interface MermaidConversionResult {
  document: DiagramDocument;
  /** Explicit loss warnings (FR-16): every dropped/unsupported construct. */
  warnings: string[];
}

export interface MermaidExportResult {
  text: string;
  /** Explicit loss warnings for semantics the flowchart subset cannot carry. */
  warnings: string[];
}

export interface ImportContext {
  projectId: string;
  projectName: string;
  diagramId: string;
  diagramName: string;
}

// ---------------------------------------------------------------------------
// Export: canonical document -> Mermaid flowchart text
// ---------------------------------------------------------------------------

const MERMAID_RESERVED = new Set([
  "end",
  "subgraph",
  "graph",
  "flowchart",
  "style",
  "class",
  "classdef",
  "click",
  "linkstyle",
  "default",
  "direction",
]);

function escapeLabel(label: string): string {
  return label.replace(/&quot;/g, '"').replace(/"/g, "&quot;");
}

function needsQuotes(label: string): boolean {
  return /["'[\]{}()|<>#;`]/.test(label);
}

function quoteLabel(label: string): string {
  if (!needsQuotes(label)) return label;
  return `"${escapeLabel(label)}"`;
}

function nodeBrackets(node: DocumentNode): { open: string; close: string } {
  if (node.kind === "database") return { open: "[(", close: ")]" };
  return { open: "[", close: "]" };
}

/** Sanitize any arbitrary id into a unique, safe Mermaid `[A-Za-z0-9_-]+` token. */
function makeIdAllocator(): (rawId: string) => string {
  const mapped = new Map<string, string>();
  const used = new Set<string>();
  return (rawId: string): string => {
    const existing = mapped.get(rawId);
    if (existing) return existing;
    let base = rawId.replace(/[^A-Za-z0-9_-]/g, "_").replace(/^_+|_+$/g, "");
    if (!base) base = "n";
    if (MERMAID_RESERVED.has(base.toLowerCase())) base = `id_${base}`;
    let candidate = base;
    let n = 2;
    while (used.has(candidate)) {
      candidate = `${base}_${n}`;
      n += 1;
    }
    used.add(candidate);
    mapped.set(rawId, candidate);
    return candidate;
  };
}

/**
 * Export a canonical document as Mermaid flowchart text with true nested
 * `subgraph ... end` blocks and consistently sanitized IDs.
 */
export function documentToMermaid(doc: DiagramDocument): MermaidExportResult {
  const warnings: string[] = [];
  const direction = doc.layout.direction === "LR" ? "LR" : "TD";

  if (doc.diagram.type !== "architecture" && doc.diagram.type !== "flowchart" && doc.diagram.type !== "custom") {
    warnings.push(
      `diagram type "${doc.diagram.type}" has no Mermaid flowchart mapping; exported as a generic flowchart`,
    );
  }

  const allocId = makeIdAllocator();
  const lines: string[] = [`flowchart ${direction}`];

  const groupIds = new Set(doc.groups.map((g) => g.id));
  const childrenGroupsOf = new Map<string | undefined, DocumentGroup[]>();
  for (const g of doc.groups) {
    const key = g.parentId && groupIds.has(g.parentId) ? g.parentId : undefined;
    const list = childrenGroupsOf.get(key) ?? [];
    list.push(g);
    childrenGroupsOf.set(key, list);
  }

  const nodesOfGroup = new Map<string | undefined, DocumentNode[]>();
  for (const n of doc.nodes) {
    const key = n.groupId && groupIds.has(n.groupId) ? n.groupId : undefined;
    const list = nodesOfGroup.get(key) ?? [];
    list.push(n);
    nodesOfGroup.set(key, list);
  }

  const warned = new Set<string>();
  const warnOnce = (key: string, message: string): void => {
    if (warned.has(key)) return;
    warned.add(key);
    warnings.push(message);
  };

  // Pre-allocate IDs for groups and nodes to avoid collisions.
  for (const g of doc.groups) allocId(g.id);
  for (const n of doc.nodes) {
    const safe = allocId(n.id);
    if (safe !== n.id) {
      warnOnce(`id-${n.id}`, `id "${n.id}" was sanitized to "${safe}" for Mermaid compatibility`);
    }
  }

  const emitNode = (n: DocumentNode, depth: number): void => {
    if (n.shape) warnOnce("shape", "node.shape has no Mermaid flowchart representation and was dropped");
    if (n.color) warnOnce("color", "node.color has no Mermaid flowchart representation and was dropped");
    if (n.notes) warnOnce("notes", "node.notes has no Mermaid flowchart representation and was dropped");
    const { open, close } = nodeBrackets(n);
    lines.push(`${"  ".repeat(depth)}${allocId(n.id)}${open}${quoteLabel(n.label)}${close}`);
  };

  // Recursive group emission: each group wraps its OWN direct nodes and child
  // groups before emitting its matching `end`.
  const visitedGroups = new Set<string>();
  const emitGroup = (g: DocumentGroup, depth: number): void => {
    if (visitedGroups.has(g.id)) return;
    visitedGroups.add(g.id);
    const indent = "  ".repeat(depth);
    lines.push(`${indent}subgraph ${allocId(g.id)} ["${escapeLabel(g.label)}"]`);
    for (const n of nodesOfGroup.get(g.id) ?? []) {
      emitNode(n, depth + 1);
    }
    for (const child of childrenGroupsOf.get(g.id) ?? []) {
      emitGroup(child, depth + 1);
    }
    lines.push(`${indent}end`);
  };

  for (const rootGroup of childrenGroupsOf.get(undefined) ?? []) {
    emitGroup(rootGroup, 1);
  }
  // Safety: emit any cycle-isolated groups if present.
  for (const g of doc.groups) {
    if (!visitedGroups.has(g.id)) emitGroup(g, 1);
  }
  // Ungrouped root nodes.
  for (const n of nodesOfGroup.get(undefined) ?? []) {
    emitNode(n, 1);
  }

  // Edges (using the exact same sanitized IDs).
  const warnedEdge = new Set<string>();
  const warnEdgeOnce = (key: string, message: string): void => {
    if (warnedEdge.has(key)) return;
    warnedEdge.add(key);
    warnings.push(message);
  };
  for (const e of doc.edges) {
    if (e.kind) warnEdgeOnce("kind", "edge.kind has no Mermaid flowchart representation and was dropped");
    if (e.style && e.style !== "dashed" && e.style !== "solid") {
      warnEdgeOnce("style", "edge.style dotted has no Mermaid flowchart representation and was dropped");
    }
    const label = e.label ? `|"${escapeLabel(e.label)}"| ` : "";
    let arrow: string;
    if (e.directed === false) {
      arrow = ` --- ${label}`;
    } else if (e.style === "dashed") {
      arrow = ` -.-> ${label}`;
    } else {
      arrow = ` --> ${label}`;
    }
    lines.push(`  ${allocId(e.source)}${arrow}${allocId(e.target)}`);
  }

  return { text: lines.join("\n"), warnings };
}

// ---------------------------------------------------------------------------
// Import: Mermaid flowchart text -> canonical document
// ---------------------------------------------------------------------------

const HEADER_RE = /^\s*(flowchart|graph)\s+(TD|TB|LR|RL|BT)?\s*$/i;
const SUBGRAPH_OPEN_RE = /^\s*subgraph\s+([A-Za-z0-9_-]+)\s*(?:\[\s*"([^"]*)"\s*\]|"([^"]*)"|\[([^\]]*)\])?\s*$/i;
const SUBGRAPH_END_RE = /^\s*end\s*$/i;

// Inline or standalone node definition (supports square, round, cylinder, diamond).
const NODE_DEF_RE =
  /^\s*([A-Za-z0-9_-]+)\s*(?:\[\(\s*"([^"]*)"\s*\)\]|\[\(\s*'([^']*)'\s*\)\]|\[\(\s*([^)]*)\s*\)\]|\[\s*"([^"]*)"\s*\]|\[\s*'([^']*)'\s*\]|\[([^\]]*)\]|\(\s*"([^"]*)"\s*\)|\(([^)]*)\)|\{\s*"([^"]*)"\s*\}|\{\s*'([^']*)'\s*\}|\{([^}]*)\})?\s*$/;

// General edge splitter supporting optional inline node declarations on either side.
const EDGE_SPLIT_RE =
  /^(.+?)\s*(-\.->|-->|---|==>)\s*(?:\|\s*"([^"]*)"\s*\|\s*|\|\s*'([^']*)'\s*\|\s*|\|\s*([^|]*?)\s*\|\s*)?(.+)$/;

const UNSUPPORTED_LINE_RE = /^\s*(classDef|class|style|click|linkStyle|participant|actor|title|accTitle|accDescr)\b/i;

function unescapeLabel(raw: string): string {
  return raw.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

function edgeId(source: string, target: string, taken: Set<string>): string {
  const base = `e-${source}-${target}`;
  let id = base;
  let n = 2;
  while (taken.has(id)) {
    id = `${base}-${n}`;
    n += 1;
  }
  taken.add(id);
  return id;
}

interface ParsedNodeToken {
  id: string;
  label: string;
  hasExplicitShape: boolean;
  kind: DocumentNode["kind"];
  shape?: string;
}

function parseNodeToken(raw: string): ParsedNodeToken | null {
  const m = NODE_DEF_RE.exec(raw);
  if (!m) return null;
  const id = m[1]!;
  const cylinder = m[2] !== undefined || m[3] !== undefined || m[4] !== undefined;
  const diamond = m[10] !== undefined || m[11] !== undefined || m[12] !== undefined;
  const rawLabel =
    m[2] ??
    m[3] ??
    m[4] ??
    m[5] ??
    m[6] ??
    m[7] ??
    m[8] ??
    m[9] ??
    m[10] ??
    m[11] ??
    m[12];
  return {
    id,
    label: unescapeLabel(rawLabel ?? id),
    hasExplicitShape: rawLabel !== undefined,
    kind: cylinder ? "database" : "service",
    ...(diamond ? { shape: "diamond" } : {}),
  };
}

/**
 * Parse Mermaid flowchart text into a canonical diagram document.
 */
export function mermaidToDocument(text: string, ctx: ImportContext): MermaidConversionResult {
  const warnings: string[] = [];
  const lines = text.split(/\r?\n/);

  let direction = "TD";
  let headerFound = false;
  for (const line of lines) {
    const m = HEADER_RE.exec(line);
    if (m) {
      headerFound = true;
      const dir = (m[2] ?? "TD").toUpperCase();
      direction = dir === "TB" || dir === "TD" ? "TD" : "LR";
      break;
    }
    if (/^\s*(sequenceDiagram|erDiagram|classDiagram|stateDiagram|journey|gantt|pie)\b/i.test(line)) {
      throw new Error(
        "Only the Mermaid flowchart subset (flowchart/graph) is supported for import; this diagram uses a different syntax",
      );
    }
  }
  if (!headerFound) {
    warnings.push("no flowchart/graph header found; assuming flowchart TD");
  }

  const nodes: DocumentNode[] = [];
  const nodeById = new Map<string, DocumentNode>();
  const groups: DocumentGroup[] = [];
  const edges: DocumentEdge[] = [];
  const takenEdgeIds = new Set<string>();
  const declaredNodeIds = new Set<string>();
  const groupStack: string[] = [];

  const registerNode = (tok: ParsedNodeToken): void => {
    const existing = nodeById.get(tok.id);
    if (existing) {
      if (tok.hasExplicitShape) {
        existing.label = tok.label;
        if (tok.kind === "database") existing.kind = "database";
        if (tok.shape) existing.shape = tok.shape;
      }
      if (!existing.groupId && groupStack.length > 0 && tok.hasExplicitShape) {
        existing.groupId = groupStack[groupStack.length - 1];
      }
      declaredNodeIds.add(tok.id);
      return;
    }
    const created: DocumentNode = {
      id: tok.id,
      label: tok.label,
      kind: tok.kind,
      ...(tok.shape ? { shape: tok.shape } : {}),
      ...(groupStack.length > 0 ? { groupId: groupStack[groupStack.length - 1] } : {}),
    };
    nodes.push(created);
    nodeById.set(tok.id, created);
    declaredNodeIds.add(tok.id);
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (line === "" || line.startsWith("%%")) continue;

    if (HEADER_RE.test(line)) continue;

    if (SUBGRAPH_END_RE.test(line)) {
      if (groupStack.length === 0) {
        warnings.push(`unexpected "end" without a matching subgraph: ${line}`);
        continue;
      }
      groupStack.pop();
      continue;
    }

    const sgMatch = SUBGRAPH_OPEN_RE.exec(line);
    if (sgMatch) {
      const id = sgMatch[1]!;
      const label = unescapeLabel(sgMatch[2] ?? sgMatch[3] ?? sgMatch[4] ?? id);
      groups.push({
        id,
        label,
        kind: "custom",
        ...(groupStack.length > 0 ? { parentId: groupStack[groupStack.length - 1] } : {}),
      });
      groupStack.push(id);
      continue;
    }

    if (UNSUPPORTED_LINE_RE.test(line)) {
      warnings.push(`unsupported Mermaid construct skipped: ${line}`);
      continue;
    }

    // Try edge lines FIRST (supporting inline node declarations like `a[Draft] --> b[Done]`).
    const edgeMatch = EDGE_SPLIT_RE.exec(line);
    if (edgeMatch) {
      const leftTok = parseNodeToken(edgeMatch[1]!);
      const rightTok = parseNodeToken(edgeMatch[6]!);
      if (leftTok && rightTok) {
        if (leftTok.hasExplicitShape) registerNode(leftTok);
        if (rightTok.hasExplicitShape) registerNode(rightTok);
        const arrow = edgeMatch[2]!;
        const label = unescapeLabel(edgeMatch[3] ?? edgeMatch[4] ?? edgeMatch[5] ?? "");
        edges.push({
          id: edgeId(leftTok.id, rightTok.id, takenEdgeIds),
          source: leftTok.id,
          target: rightTok.id,
          ...(label ? { label } : {}),
          directed: arrow === "---" ? false : true,
          ...(arrow === "-.->" ? { style: "dashed" as const } : {}),
        });
        continue;
      }
    }

    const nodeTok = parseNodeToken(line);
    if (nodeTok) {
      registerNode(nodeTok);
      continue;
    }

    warnings.push(`unparseable line skipped: ${line}`);
  }

  if (groupStack.length > 0) {
    warnings.push(`${groupStack.length} unclosed subgraph(s); remaining nodes were not assigned to a group`);
  }

  // Backfill edge endpoints that had neither a node definition line nor inline shape.
  for (const e of edges) {
    for (const endpoint of [e.source, e.target]) {
      if (!declaredNodeIds.has(endpoint)) {
        declaredNodeIds.add(endpoint);
        const created: DocumentNode = { id: endpoint, label: endpoint, kind: "service" };
        nodes.push(created);
        nodeById.set(endpoint, created);
        warnings.push(`edge endpoint "${endpoint}" was not declared as a node; imported as a bare node`);
      }
    }
  }

  const document: DiagramDocument = {
    schemaVersion: 1,
    project: { id: ctx.projectId, name: ctx.projectName },
    diagram: { id: ctx.diagramId, type: "flowchart", name: ctx.diagramName },
    groups,
    nodes,
    edges,
    layout: { pins: [], direction },
    warnings: [],
    assumptions: [],
  };

  return { document, warnings };
}
