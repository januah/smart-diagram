/**
 * Vite worker entry (?worker import) wrapping ELK.js (PRD §4.3).
 *
 * Runs the layered layout algorithm with nested-group support in a worker
 * thread so large graphs never block the UI. Communicates via postMessage
 * with a simple request/response protocol keyed by an incrementing id.
 */
import ELK from 'elkjs/lib/elk.bundled.js';
import type { ElkNode, LayoutOptions } from 'elkjs/lib/elk.bundled.js';

export interface ElkLayoutRequest {
  type: 'layout';
  id: number;
  graph: ElkNode;
  options?: LayoutOptions;
}

export interface ElkLayoutResponse {
  type: 'result' | 'error';
  id: number;
  graph?: ElkNode;
  error?: string;
}

const elk = new ELK();

self.onmessage = async (event: MessageEvent<ElkLayoutRequest>) => {
  const { type, id, graph, options } = event.data;
  if (type !== 'layout') return;
  try {
    const result = await elk.layout(graph, {
      layoutOptions: options,
    });
    const response: ElkLayoutResponse = { type: 'result', id, graph: result };
    (self as unknown as Worker).postMessage(response);
  } catch (err) {
    const response: ElkLayoutResponse = {
      type: 'error',
      id,
      error: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as Worker).postMessage(response);
  }
};
