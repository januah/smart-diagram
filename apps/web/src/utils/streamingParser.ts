/**
 * Streaming JSON parser for progressive diagram rendering (UX-16: Live Preview).
 *
 * Parses partial JSON chunks as they arrive, extracting nodes and edges
 * incrementally for real-time visualization.
 */

import type { DiagramDocument, DocumentNode, DocumentEdge } from '@smart-diagram/shared';

export interface StreamingElement {
  type: 'node' | 'edge';
  content: DocumentNode | DocumentEdge;
  position: number; // Character position in stream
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

/**
 * Find the end of a JSON object starting from position.
 * Handles nested braces and strings.
 */
function findJsonObjectEnd(json: string, startPos: number): number {
  let depth = 0;
  let inString = false;
  let escapeNext = false;
  
  for (let i = startPos; i < json.length; i++) {
    const char = json[i];
    
    if (escapeNext) {
      escapeNext = false;
      continue;
    }
    
    if (char === '\\') {
      escapeNext = true;
      continue;
    }
    
    if (char === '"') {
      inString = !inString;
      continue;
    }
    
    if (!inString) {
      if (char === '{' || char === '[') {
        depth++;
      } else if (char === '}' || char === ']') {
        depth--;
        if (depth === 0) {
          return i;
        }
      }
    }
  }
  
  return -1;
}

/**
 * Extract a single JSON object from a stream at the given position.
 */
function extractJsonObjectAtPosition(stream: string, pos: number): {
  object: string;
  endPos: number;
  success: boolean;
} {
  const openBrace = stream.indexOf('{', pos);
  if (openBrace === -1) return { object: '', endPos: pos, success: false };
  
  const endPos = findJsonObjectEnd(stream, openBrace);
  if (endPos === -1) return { object: '', endPos: pos, success: false };
  
  return {
    object: stream.slice(openBrace, endPos + 1),
    endPos,
    success: true,
  };
}

/**
 * Parse streaming text and extract diagram elements.
 * Called incrementally as chunks arrive.
 */
export function parseStreamingText(buffer: string): StreamingState {
  let elements: StreamingElement[] = [];
  let currentElement: StreamingElement | null = null;
  let pos = 0;
  
  // Try to find complete objects in the buffer
  while (pos < buffer.length) {
    const { object, endPos, success } = extractJsonObjectAtPosition(buffer, pos);
    
    if (!success || !object) break;
    
    // Try to parse as node
    try {
      const parsed = JSON.parse(object);
      if (parsed.id && parsed.label) {
        const element: StreamingElement = {
          type: 'node',
          content: parsed,
          position: pos,
          isComplete: true,
        };
        
        if (currentElement) {
          elements.push(currentElement);
        }
        currentElement = element;
        pos = endPos + 1;
        continue;
      }
    } catch {
      // Not a node, try edge
    }
    
    // Try to parse as edge
    try {
      const parsed = JSON.parse(object);
      if (parsed.source && parsed.target) {
        const element: StreamingElement = {
          type: 'edge',
          content: parsed,
          position: pos,
          isComplete: true,
        };
        
        if (currentElement) {
          elements.push(currentElement);
        }
        currentElement = element;
        pos = endPos + 1;
        continue;
      }
    } catch {
      // Not an edge either
    }
    
    // Not a recognizable element, skip
    pos = endPos + 1;
  }
  
  // If we have a current element that hasn't been pushed
  if (currentElement) {
    elements.push(currentElement);
  }
  
  return {
    elements,
    currentElement,
    textBuffer: buffer,
    cursorPosition: pos,
    isParsing: true,
    partialJson: buffer,
  };
}

/**
 * Parse a complete JSON document into streaming elements.
 * Used to convert the final document for visualization.
 */
export function documentToStreamingElements(doc: DiagramDocument): StreamingElement[] {
  const elements: StreamingElement[] = [];
  
  // Add nodes with positions based on their order
  (doc.nodes || []).forEach((node, index) => {
    elements.push({
      type: 'node',
      content: node,
      position: index * 100, // Approximate character position
      isComplete: true,
    });
  });
  
  // Add edges with positions based on their order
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

/**
 * Estimate progress based on elements parsed vs expected.
 */
export function estimateProgress(elements: StreamingElement[], expectedNodes?: number, expectedEdges?: number): number {
  const nodesParsed = elements.filter(e => e.type === 'node').length;
  const edgesParsed = elements.filter(e => e.type === 'edge').length;
  
  const expected = (expectedNodes || 0) + (expectedEdges || 0);
  if (expected === 0) return 0;
  
  return Math.min(100, Math.round(((nodesParsed + edgesParsed) / expected) * 100));
}
