/**
 * React hook: run ELK layout (in a worker) for a canonical diagram document
 * and return positioned geometry ready for the canvas renderer.
 *
 * Worker lifecycle is managed here: a fresh worker per mount, terminated on
 * unmount or document change. Layout failures are surfaced via console.error
 * and an empty result (PRD: renderer must never crash the app).
 */
import { useEffect, useRef, useState } from 'react';
import type { DiagramDocument } from '@smart-diagram/shared';
import type { ElkNode } from 'elkjs/lib/elk.bundled.js';
import ElkWorker from '../workers/elk.worker?worker';
import { buildElkInput } from './buildElkInput';
import type { ElkLayoutResponse } from '../workers/elk.worker';

export interface PositionedNode {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Parent group id, if this node sits inside a group. */
  parentId?: string;
}

export interface PositionedGroup {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentId?: string;
}

export interface PositionedEdgeRoute {
  id: string;
  source: string;
  target: string;
  /** Orthogonal polyline points in flow coordinates. */
  points: { x: number; y: number }[];
}

export interface LayoutResult {
  nodes: PositionedNode[];
  groups: PositionedGroup[];
  edges: PositionedEdgeRoute[];
  width: number;
  height: number;
}

const EMPTY: LayoutResult = { nodes: [], groups: [], edges: [], width: 0, height: 0 };

function flatten(elkNode: ElkNode, parentId: string | undefined, out: LayoutResult) {
  if (elkNode.x !== undefined && elkNode.y !== undefined) {
    const box = {
      x: elkNode.x,
      y: elkNode.y,
      width: elkNode.width ?? 0,
      height: elkNode.height ?? 0,
    };
    if (elkNode.children && elkNode.children.length && elkNode.id !== 'root') {
      // Compound node: a group frame.
      out.groups.push({ id: elkNode.id, parentId, ...box });
    } else if (elkNode.id !== 'root') {
      out.nodes.push({ id: elkNode.id, parentId, ...box });
    }
  }
  for (const child of elkNode.children ?? []) {
    flatten(child, elkNode.id === 'root' ? parentId : elkNode.id, out);
  }
}

function extractEdges(elkNode: ElkNode, out: LayoutResult) {
  for (const edge of elkNode.edges ?? []) {
    const section = edge.sections?.[0];
    if (section) {
      const points = [
        section.startPoint,
        ...(section.bendPoints ?? []),
        section.endPoint,
      ];
      out.edges.push({
        id: edge.id,
        source: edge.sources[0],
        target: edge.targets[0],
        points,
      });
    }
  }
  for (const child of elkNode.children ?? []) {
    extractEdges(child, out);
  }
}

export function useElkLayout(document: DiagramDocument | null): LayoutResult {
  const [result, setResult] = useState<LayoutResult>(EMPTY);
  const workerRef = useRef<Worker | null>(null);
  const requestIdRef = useRef(0);

  useEffect(() => {
    if (!document || document.nodes.length === 0) {
      setResult(EMPTY);
      return;
    }

    const worker = new ElkWorker();
    workerRef.current = worker;
    const id = ++requestIdRef.current;

    const onMessage = (event: MessageEvent<ElkLayoutResponse>) => {
      const response = event.data;
      if (response.id !== id) return;
      if (response.type === 'error' || !response.graph) {
        console.error('ELK layout failed:', response.error);
        setResult(EMPTY);
        return;
      }
      const out: LayoutResult = { nodes: [], groups: [], edges: [], width: 0, height: 0 };
      flatten(response.graph, undefined, out);
      extractEdges(response.graph, out);
      out.width = response.graph.width ?? 0;
      out.height = response.graph.height ?? 0;
      setResult(out);
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', (event: ErrorEvent) => {
      console.error('ELK worker error:', event.message);
      setResult(EMPTY);
    });

    const { root, options } = buildElkInput(document);
    worker.postMessage({ type: 'layout', id, graph: root, options });

    return () => {
      worker.removeEventListener('message', onMessage);
      worker.terminate();
      workerRef.current = null;
    };
  }, [document]);

  return result;
}
