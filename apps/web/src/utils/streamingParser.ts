/**
 * Streaming JSON parser for progressive diagram rendering (UX-16: Live Preview).
 *
 * Extracts complete node and edge objects incrementally even while the outer
 * root JSON document object is still open and streaming.
 */

import type { DiagramDocument, DocumentNode, DocumentEdge } from '@smart-diagram/shared';

export interface StreamingElement {
  type: 'node' | 'edge';
  content: DocumentNode | DocumentEdge;
  position: number;
  isComplete: boolean;
}

export interface StreamingState {
  elements: StreamingElement[];
  currentElement: StreamingElement | null;
  textBuffer: string;
  cursorPosition: number;
  isParsing: boolean;
  partialJson: string;
}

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
 * `"nodes": [ {...}, {...` or `"edges": [ {...}`) even when the enclosing root
 * object and array are not yet closed.
 */
function extractArrayElements(
  buffer: string,
  arrayKey: 'nodes' | 'edges',
): StreamingElement[] {
  const results: StreamingElement[] = [];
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
        if (arrayKey === 'nodes' && typeof parsed.id === 'string' && typeof parsed.label === 'string') {
          results.push({
            type: 'node',
            content: parsed as unknown as DocumentNode,
            position: i,
            isComplete: true,
          });
        } else if (arrayKey === 'edges' && typeof parsed.source === 'string' && typeof parsed.target === 'string') {
          results.push({
            type: 'edge',
            content: parsed as unknown as DocumentEdge,
            position: i,
            isComplete: true,
          });
        }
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

/**
 * Parse streaming text and extract diagram elements progressively.
 * Works both for canonical unclosed root documents (`{"nodes":[{...`) and for
 * concatenated standalone node/edge JSON snippets.
 */
export function parseStreamingText(buffer: string): StreamingState {
  const fromNodes = extractArrayElements(buffer, 'nodes');
  const fromEdges = extractArrayElements(buffer, 'edges');
  let elements: StreamingElement[] = [...fromNodes, ...fromEdges].sort((a, b) => a.position - b.position);

  // Fallback for standalone streams lacking `"nodes": [` / `"edges": [` keys.
  if (elements.length === 0 && !/"(nodes|edges)"\s*:\s*\[/.test(buffer)) {
    let pos = 0;
    while (pos < buffer.length) {
      const open = buffer.indexOf('{', pos);
      if (open === -1) break;
      const end = findMatchingBraceEnd(buffer, open);
      if (end === -1) {
        // Root object may be unclosed; step inside to check nested objects.
        pos = open + 1;
        continue;
      }
      try {
        const parsed = JSON.parse(buffer.slice(open, end + 1)) as Record<string, unknown>;
        if (typeof parsed.id === 'string' && typeof parsed.label === 'string') {
          elements.push({ type: 'node', content: parsed as unknown as DocumentNode, position: open, isComplete: true });
        } else if (typeof parsed.source === 'string' && typeof parsed.target === 'string') {
          elements.push({ type: 'edge', content: parsed as unknown as DocumentEdge, position: open, isComplete: true });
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
