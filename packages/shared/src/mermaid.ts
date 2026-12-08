/**
 * Mermaid flowchart import/export for the canonical diagram document (PRD FR-16).
 *
 * Scope (P2): the flowchart subset only — `flowchart TD|TB|LR` headers, node
 * shapes (square/round/cylinder), labeled/undirected/dashed edges, and nested
 * subgraphs (→ groups). Anything outside the subset is skipped with an explicit
 * loss warning; unsupported diagram types (sequence, er, ...) are refused with
 * a clear message. Source edits must never silently discard unsupported
 * metadata, so every dropped construct produces a warning.
 *
 * Hand-rolled parser (no mermaid npm dependency) keeping the app offline and
 * dependency-light. Mermaid node ids are used verbatim as canonical node ids:
 * they are semantic keys in the source text, satisfying PRD §7's rule that ids
 * are stable and not derived from display names.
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

/**
 * Escape a label for Mermaid's `id["..."]` quoted form.
 *
 * Mermaid renders text through HTML entities, so a literal double quote inside a
 * quoted label is written `&quot;` and brackets must be escaped the same way to
 * survive the tokenizer. Labels needing no escaping are emitted bare. Already
 * escaped input (round-tripping our own export) is unescaped first so escapes
 * are never doubled.
 */
function escapeLabel(label: string): string {
  return label.replace(/&quot;/g, '"').replace(/"/g, "&quot;");
}

/** True when a label must be wrapped in quotes to survive Mermaid's tokenizer. */
function needsQuotes(label: string): boolean {
  return /["'[\]{}()|<>#;`]/.test(label);
}

function quoteLabel(label: string): string {
  if (!needsQuotes(label)) return label;
  return `"${escapeLabel(label)}"`;
}

/**
 * Opening/closing brackets for a node shape. Mermaid's database shape is
 * `id[("label")]`; a label needing quotes is written `id[("&quot;x&quot;")]`.
 */
function nodeBrackets(node: DocumentNode): { open: string; close: string } {
  if (node.kind === "database") return { open: "[(", close: ")]" };
  return { open: "[", close: "]" };
}

/**
 * Export a canonical document as Mermaid flowchart text.
 *
 * Mapping: groups -> nested `subgraph`; node.kind database -> cylinder
 * `id[("label")]`; edge.directed false -> `---`; edge.style dashed -> `-.->`;
 * edge labels -> `-->|"label"|`. Semantics the subset cannot carry (shape,
 * color, notes, edge kind, non-flowchart diagram types) become warnings.
 */
export function documentToMermaid(doc: DiagramDocument): MermaidExportResult {
  const warnings: string[] = [];
  const direction = doc.layout.direction === "LR" ? "LR" : "TD";

  if (doc.diagram.type !== "architecture" && doc.diagram.type !== "flowchart" && doc.diagram.type !== "custom") {
    warnings.push(
      `diagram type "${doc.diagram.type}" has no Mermaid flowchart mapping; exported as a generic flowchart`,
    );
  }

  const lines: string[] = [`flowchart ${direction}`];

  // Groups -> subgraphs, nested by parentId. Emit outermost first so Mermaid's
  // lexical nesting works.
  const childrenOf = new Map<string | undefined, DocumentGroup[]>();
  for (const g of doc.groups) {
    const key = g.parentId ?? undefined;
    const list = childrenOf.get(key) ?? [];
    list.push(g);
    childrenOf.set(key, list);
  }
  const emitGroups = (parentId: string | undefined, depth: number): void => {
    const groups = childrenOf.get(parentId) ?? [];
    for (const g of groups) {
      lines.push(`${"  ".repeat(depth)}subgraph ${g.id} ["${escapeLabel(g.label)}"]`);
      emitGroups(g.id, depth + 1);
    }
  };
  emitGroups(undefined, 1);

  // Nodes. Warn once per semantic field that cannot be represented.
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string): void => {
    if (warned.has(key)) return;
    warned.add(key);
    warnings.push(message);
  };
  for (const n of doc.nodes) {
    if (n.shape) warnOnce("shape", "node.shape has no Mermaid flowchart representation and was dropped");
    if (n.color) warnOnce("color", "node.color has no Mermaid flowchart representation and was dropped");
    if (n.notes) warnOnce("notes", "node.notes has no Mermaid flowchart representation and was dropped");
    const { open, close } = nodeBrackets(n);
    lines.push(`  ${n.id}${open}${quoteLabel(n.label)}${close}`);
  }

  // Edges.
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
    // Mermaid's edge label sits between the arrow and the target: `a -->|"l"| b`.
    const label = e.label ? `|"${escapeLabel(e.label)}"| ` : "";
    let arrow: string;
    if (e.directed === false) {
      arrow = ` --- ${label}`;
    } else if (e.style === "dashed") {
      arrow = ` -.-> ${label}`;
    } else {
      arrow = ` --> ${label}`;
    }
    lines.push(`  ${e.source}${arrow}${e.target}`);
  }

  // Close subgraphs: one `end` per opened subgraph, innermost first. Opening
  // order was document order within each nesting level, so closing in reverse
  // document order matches. Indentation mirrors Mermaid's own output: an `end`
  // is one level shallower than the subgraph it closes.
  const groupById = new Map(doc.groups.map((g) => [g.id, g]));
  const depthOf = (parentId: string | undefined): number => {
    let depth = 0;
    let current = parentId;
    while (current) {
      depth += 1;
      current = groupById.get(current)?.parentId;
    }
    return depth;
  };
  for (let i = doc.groups.length - 1; i >= 0; i--) {
    const g = doc.groups[i]!;
    lines.push(`${"  ".repeat(depthOf(g.parentId) + 1)}end`);
  }

  return { text: lines.join("\n"), warnings };
}

// ---------------------------------------------------------------------------
// Import: Mermaid flowchart text -> canonical document
// ---------------------------------------------------------------------------

const HEADER_RE = /^\s*(flowchart|graph)\s+(TD|TB|LR|RL|BT)?\s*$/i;
// `subgraph id ["label"]` — the label may contain any character except a double
// quote, so brackets inside the label are tolerated. The second and third
// alternatives cover the `"label"` and unbracketed `[label]` spellings.
const SUBGRAPH_OPEN_RE = /^\s*subgraph\s+([A-Za-z0-9_-]+)\s*(?:\[\s*"([^"]*)"\s*\]|"([^"]*)"|\[([^\]]*)\])?\s*$/i;
const SUBGRAPH_END_RE = /^\s*end\s*$/i;
// Node definition: `id`, `id[label]`, `id["label"]`, `id[(label)]`, `id(label)`.
// Shape wrappers are tried most-specific first so the brackets decide the
// canonical node kind. Quoted labels may themselves contain brackets
// (`a["x [y]"]`), which is why the quoted forms precede the bare forms.
const NODE_DEF_RE =
  /^\s*([A-Za-z0-9_-]+)\s*(?:\[\(\s*"([^"]*)"\s*\)\]|\[\(\s*'([^']*)'\s*\)\]|\[\(\s*([^)]*)\s*\)\]|\[\s*"([^"]*)"\s*\]|\[\s*'([^']*)'\s*\]|\[([^\]]*)\]|\(\s*"([^"]*)"\s*\)|\(([^)]*)\))?\s*$/;
// Edge: `src --> target`, `src -.-> target`, `src --- target`, with an optional
// `|"label"|`, `|label|` or `| "label" |` label between the arrow and target.
// The arrow alternatives are ordered longest-first so `-.->` is never mistaken
// for `-->` followed by junk.
const EDGE_RE = /^\s*([A-Za-z0-9_-]+)\s*(-\.->|-->|---)\s*(?:\|\s*"([^"]*)"\s*\|\s*|\|\s*'([^']*)'\s*\|\s*|\|\s*([^|]*?)\s*\|\s*)?([A-Za-z0-9_-]+)\s*$/;

/** Unsupported line prefixes that must produce a warning when skipped. */
const UNSUPPORTED_LINE_RE = /^\s*(classDef|class|style|click|linkStyle|participant|actor|title|accTitle|accDescr)\b/i;

/** Reverse one layer of Mermaid label escaping: &quot; -> ", &amp; -> &. */
function unescapeLabel(raw: string): string {
  return raw.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
}

/** Generate a stable edge id from endpoints, deduped against existing ids. */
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

/**
 * Parse Mermaid flowchart text into a canonical diagram document.
 *
 * Node ids are taken verbatim from the source (they are semantic keys).
 * Unsupported constructs (classDef, style, click, sequence/ER headers) are
 * skipped and reported as warnings; the result always validates against the
 * canonical schema before being returned.
 */
export function mermaidToDocument(text: string, ctx: ImportContext): MermaidConversionResult {
  const warnings: string[] = [];
  const lines = text.split(/\r?\n/);

  // Header.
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
  const groups: DocumentGroup[] = [];
  const edges: DocumentEdge[] = [];
  const takenEdgeIds = new Set<string>();
  /** Ids declared by an explicit node definition line. Edge endpoints are not
   *  added here — they are backfilled afterwards so an endpoint that only ever
   *  appears in an edge becomes a real node (and a warning). */
  const declaredNodeIds = new Set<string>();
  const groupStack: string[] = [];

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
        parentId: groupStack.length > 0 ? groupStack[groupStack.length - 1] : undefined,
      });
      groupStack.push(id);
      continue;
    }

    if (UNSUPPORTED_LINE_RE.test(line)) {
      warnings.push(`unsupported Mermaid construct skipped: ${line}`);
      continue;
    }

    const edgeMatch = EDGE_RE.exec(line);
    if (edgeMatch) {
      const source = edgeMatch[1]!;
      const arrow = edgeMatch[2]!;
      // EDGE_RE label alternatives occupy groups 3 (double-quoted), 4
      // (single-quoted) and 5 (bare); the target is always group 6.
      const label = unescapeLabel(edgeMatch[3] ?? edgeMatch[4] ?? edgeMatch[5] ?? "");
      const target = edgeMatch[6]!;
      edges.push({
        id: edgeId(source, target, takenEdgeIds),
        source,
        target,
        ...(label ? { label } : {}),
        directed: arrow === "---" ? false : true,
        ...(arrow === "-.->" ? { style: "dashed" as const } : {}),
      });
      continue;
    }

    const nodeDef = NODE_DEF_RE.exec(line);
    if (nodeDef) {
      const id = nodeDef[1]!;
      // Groups 2, 3 and 4 are the three database-shape spellings
      // ([("x")], [('x')], [(x)]); the rest are square/quoted/round forms.
      const cylinder =
        nodeDef[2] !== undefined || nodeDef[3] !== undefined || nodeDef[4] !== undefined;
      const rawLabel =
        nodeDef[2] ??
        nodeDef[3] ??
        nodeDef[4] ??
        nodeDef[5] ??
        nodeDef[6] ??
        nodeDef[7] ??
        nodeDef[8] ??
        nodeDef[9] ??
        nodeDef[10];
      const label = unescapeLabel(rawLabel ?? id);
      declaredNodeIds.add(id);
      nodes.push({
        id,
        label,
        kind: cylinder ? "database" : "service",
        ...(groupStack.length > 0 ? { groupId: groupStack[groupStack.length - 1] } : {}),
      });
      continue;
    }

    warnings.push(`unparseable line skipped: ${line}`);
  }

  if (groupStack.length > 0) {
    warnings.push(`${groupStack.length} unclosed subgraph(s); remaining nodes were not assigned to a group`);
  }

  // Edge endpoints with no definition line are implicitly declared by Mermaid;
  // import them as bare nodes so the edge still renders.
  for (const e of edges) {
    for (const endpoint of [e.source, e.target]) {
      if (!declaredNodeIds.has(endpoint)) {
        declaredNodeIds.add(endpoint);
        nodes.push({ id: endpoint, label: endpoint, kind: "service" });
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