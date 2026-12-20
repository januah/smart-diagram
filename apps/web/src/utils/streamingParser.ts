/**
 * Streaming JSON parser for progressive diagram rendering (UX-16: Live Preview).
 *
 * Extracts complete group, node, and edge objects plus diagram metadata
 * incrementally even while the outer root JSON document object is still open
 * and streaming.
 */

import type {
  DiagramDocument,
  DocumentGroup,
  DocumentNode,
  DocumentEdge,
  DiagramType,
} from '@smart-diagram/shared';

export interface StreamingElement {
  type: 'node' | 'edge';
  content: DocumentNode | DocumentEdge;
  position: number;
  isComplete: boolean;
}

export interface StreamingState {
  elements: StreamingElement[];
  groups: DocumentGroup[];
  nodes: DocumentNode[];
  edges: DocumentEdge[];
  diagramType?: DiagramType;
  diagramName?: string;
  statusHint: string;
  charCount: number;
  currentElement: StreamingElement | null;
  textBuffer: string;
  cursorPosition: number;
  isParsing: boolean;
  partialJson: string;
}

const VALID_DIAGRAM_TYPES = new Set<string>([
  'architecture',
  'flowchart',
  'erd',
  'sequence',
  'bpmn',
  'layered',
  'usecase',
  'custom',
]);

/** Find the closing `}` matching an opening `{` at `startPos`, respecting strings and escapes. */
function findMatchingBraceEnd(json: string, startPos: number): number {
  let depth = 0;
  let inString = false;
  let escapeNext = false;

  for (let i = startPos; i < json.length; i++) {
    const char = json[i];
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    if (char === '\\' && inString) {
      escapeNext = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (char === '{') {
      depth++;
    } else if (char === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/**
 * Scan complete JSON element objects inside a named top-level array (e.g.
 * `"groups": [ ...`, `"nodes": [ {...}, {...`, `"edges": [ {...}`) even when
 * the enclosing root object and array are not yet closed.
 */
function extractRawArrayObjects(
  buffer: string,
  arrayKey: 'groups' | 'nodes' | 'edges',
): { obj: Record<string, unknown>; position: number }[] {
  const results: { obj: Record<string, unknown>; position: number }[] = [];
  const keyRe = new RegExp(`"${arrayKey}"\\s*:\\s*\\[`);
  const match = keyRe.exec(buffer);
  if (!match) return results;

  let i = match.index + match[0].length;
  let inString = false;
  let escapeNext = false;

  while (i < buffer.length) {
    const ch = buffer[i];
    if (escapeNext) {
      escapeNext = false;
      i++;
      continue;
    }
    if (ch === '\\' && inString) {
      escapeNext = true;
      i++;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      i++;
      continue;
    }
    if (inString) {
      i++;
      continue;
    }
    if (ch === ']') break;
    if (ch === '{') {
      const end = findMatchingBraceEnd(buffer, i);
      if (end === -1) break; // element still streaming
      const slice = buffer.slice(i, end + 1);
      try {
        const parsed = JSON.parse(slice) as Record<string, unknown>;
        results.push({ obj: parsed, position: i });
      } catch {
        // Ignore partial/malformed slice
      }
      i = end + 1;
      continue;
    }
    i++;
  }
  return results;
}

function extractDiagramMeta(buffer: string): { diagramType?: DiagramType; diagramName?: string } {
  const blockMatch = /"diagram"\s*:\s*\{([^}]*)/.exec(buffer);
  if (!blockMatch) return {};
  const body = blockMatch[1] ?? '';
  const typeMatch = /"type"\s*:\s*"([^"]+)"/.exec(body);
  const nameMatch = /"name"\s*:\s*"([^"]*)"/.exec(body);
  const rawType = typeMatch?.[1];
  return {
    diagramType: rawType && VALID_DIAGRAM_TYPES.has(rawType) ? (rawType as DiagramType) : undefined,
    diagramName: nameMatch?.[1],
  };
}

function deriveStatusHint(
  buffer: string,
  groups: DocumentGroup[],
  nodes: DocumentNode[],
  edges: DocumentEdge[],
): string {
  const nodeById = new Map(nodes.map((n) => [n.id, n.label]));
  if (buffer.length === 0) return 'Waiting for model response…';
  if (/"(?:warnings|assumptions|scenes|layout)"\s*:/.test(buffer) && edges.length > 0) {
    return 'Finalizing layout & notes…';
  }
  if (/"edges"\s*:\s*\[/.test(buffer)) {
    const last = edges[edges.length - 1];
    if (last) {
      const src = nodeById.get(last.source) ?? last.source;
      const tgt = nodeById.get(last.target) ?? last.target;
      return `Connecting ${src} → ${tgt}…`;
    }
    return 'Connecting components…';
  }
  if (/"nodes"\s*:\s*\[/.test(buffer)) {
    const last = nodes[nodes.length - 1];
    if (last) return `Drawing ${last.label}…`;
    return 'Placing components…';
  }
  if (/"groups"\s*:\s*\[/.test(buffer)) {
    const last = groups[groups.length - 1];
    if (last) return `Framing ${last.label}…`;
    return 'Framing boundaries…';
  }
  return 'Designing diagram structure…';
}

/**
 * Strip leading markdown code fences if a gateway wraps JSON in ```json ...
 */
function stripLeadingFence(buffer: string): string {
  return buffer.replace(/^\s*```(?:json)?\s*/i, '');
}

/**
 * Parse streaming text and extract diagram elements progressively.
 * Works both for canonical unclosed root documents (`{"nodes":[{...`) and for
 * concatenated standalone node/edge JSON snippets.
 */
export function parseStreamingText(rawBuffer: string): StreamingState {
  const buffer = stripLeadingFence(rawBuffer);
  const { diagramType, diagramName } = extractDiagramMeta(buffer);

  const groups: DocumentGroup[] = [];
  const seenGroups = new Set<string>();
  for (const { obj } of extractRawArrayObjects(buffer, 'groups')) {
    if (typeof obj.id === 'string' && typeof obj.label === 'string' && !seenGroups.has(obj.id)) {
      seenGroups.add(obj.id);
      groups.push(obj as unknown as DocumentGroup);
    }
  }

  const coerceStreamingNode = (raw: Record<string, unknown>): DocumentNode => {
    const out: Record<string, unknown> = { ...raw };
    for (const key of ['subtitle', 'icon', 'color', 'shape', 'kind', 'groupId', 'notes'] as const) {
      if (out[key] !== undefined && typeof out[key] !== 'string') {
        delete out[key];
      }
    }
    return out as unknown as DocumentNode;
  };

  const nodes: DocumentNode[] = [];
  const seenNodes = new Set<string>();
  const nodeElements: StreamingElement[] = [];
  for (const { obj, position } of extractRawArrayObjects(buffer, 'nodes')) {
    if (typeof obj.id === 'string' && typeof obj.label === 'string' && !seenNodes.has(obj.id)) {
      seenNodes.add(obj.id);
      const node = coerceStreamingNode(obj);
      nodes.push(node);
      nodeElements.push({ type: 'node', content: node, position, isComplete: true });
    }
  }

  const edges: DocumentEdge[] = [];
  const seenEdges = new Set<string>();
  const edgeElements: StreamingElement[] = [];
  for (const { obj, position } of extractRawArrayObjects(buffer, 'edges')) {
    if (typeof obj.source === 'string' && typeof obj.target === 'string') {
      const id = typeof obj.id === 'string' ? obj.id : `edge-${edges.length + 1}`;
      if (seenEdges.has(id)) continue;
      seenEdges.add(id);
      const edge = { ...obj, id } as unknown as DocumentEdge;
      edges.push(edge);
      edgeElements.push({ type: 'edge', content: edge, position, isComplete: true });
    }
  }

  let elements: StreamingElement[] = [...nodeElements, ...edgeElements].sort(
    (a, b) => a.position - b.position,
  );

  // Fallback for standalone streams lacking `"nodes": [` / `"edges": [` keys.
  if (elements.length === 0 && !/"(nodes|edges)"\s*:\s*\[/.test(buffer)) {
    let pos = 0;
    while (pos < buffer.length) {
      const open = buffer.indexOf('{', pos);
      if (open === -1) break;
      const end = findMatchingBraceEnd(buffer, open);
      if (end === -1) {
        pos = open + 1;
        continue;
      }
      try {
        const parsed = JSON.parse(buffer.slice(open, end + 1)) as Record<string, unknown>;
        if (typeof parsed.id === 'string' && typeof parsed.label === 'string' && !seenNodes.has(parsed.id)) {
          seenNodes.add(parsed.id);
          const node = parsed as unknown as DocumentNode;
          nodes.push(node);
          elements.push({ type: 'node', content: node, position: open, isComplete: true });
        } else if (typeof parsed.source === 'string' && typeof parsed.target === 'string') {
          const id = typeof parsed.id === 'string' ? parsed.id : `edge-${edges.length + 1}`;
          if (!seenEdges.has(id)) {
            seenEdges.add(id);
            const edge = { ...parsed, id } as unknown as DocumentEdge;
            edges.push(edge);
            elements.push({ type: 'edge', content: edge, position: open, isComplete: true });
          }
        }
      } catch {
        // ignore invalid fragment
      }
      pos = end + 1;
    }
  }

  const currentElement = elements.length > 0 ? elements[elements.length - 1] : null;
  const cursorPosition = currentElement ? currentElement.position : buffer.length;

  return {
    elements,
    groups,
    nodes,
    edges,
    diagramType,
    diagramName,
    statusHint: deriveStatusHint(buffer, groups, nodes, edges),
    charCount: buffer.length,
    currentElement,
    textBuffer: buffer,
    cursorPosition,
    isParsing: true,
    partialJson: buffer,
  };
}

/** Convert a complete document into streaming elements. */
export function documentToStreamingElements(doc: DiagramDocument): StreamingElement[] {
  const elements: StreamingElement[] = [];

  (doc.nodes || []).forEach((node, index) => {
    elements.push({
      type: 'node',
      content: node,
      position: index * 100,
      isComplete: true,
    });
  });

  (doc.edges || []).forEach((edge, index) => {
    elements.push({
      type: 'edge',
      content: edge,
      position: (doc.nodes?.length || 0) * 100 + index * 50,
      isComplete: true,
    });
  });

  return elements;
}

/** Estimate progress based on elements parsed vs expected. */
export function estimateProgress(elements: StreamingElement[], expectedNodes?: number, expectedEdges?: number): number {
  const nodesParsed = elements.filter((e) => e.type === 'node').length;
  const edgesParsed = elements.filter((e) => e.type === 'edge').length;

  const expected = (expectedNodes || 0) + (expectedEdges || 0);
  if (expected === 0) return 0;

  return Math.min(100, Math.round(((nodesParsed + edgesParsed) / expected) * 100));
}
