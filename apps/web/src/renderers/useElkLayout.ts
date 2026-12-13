/**
 * React hook: run ELK layout (in a worker) for a canonical diagram document
 * and return positioned geometry ready for the canvas renderer.
 *
 * Worker lifecycle is managed here: a fresh worker per mount, terminated on
 * unmount or document change. Layout failures are surfaced via console.error
 * and an empty result (PRD: renderer must never crash the app).
 */
import { useEffect, useRef, useState } from 'react';
import type { DiagramDocument, LayoutPin } from '@smart-diagram/shared';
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

/**
 * Override ELK-computed positions with user pins (PRD FR-04). ELK's bundled
 * algorithms ignore per-node fixed positions, so pins are applied after the
 * fact: a pinned node keeps its stored coordinates and the edges that touch it
 * are re-anchored to the new position. Ungrouped pinned nodes move in flow
 * coordinates; nodes inside a group move relative to their parent frame.
 *
 * FR-04: pinned width/height override ELK-computed dimensions.
 */
function applyPins(result: LayoutResult, pins: LayoutPin[]): void {
  if (pins.length === 0) return;
  const byId = new Map(pins.filter((p) => p.nodeId && p.x !== undefined && p.y !== undefined).map((p) => [p.nodeId!, p]));
  if (byId.size === 0) return;

  const nodePos = new Map<string, { x: number; y: number }>();
  for (const n of result.nodes) {
    const pin = byId.get(n.id);
    if (pin) {
      n.x = pin.x!;
      n.y = pin.y!;
    }
    nodePos.set(n.id, { x: n.x, y: n.y });
  }

  // FR-04: apply pinned dimensions (width/height) if present.
  for (const pin of pins) {
    if (pin.nodeId && pin.width !== undefined && pin.height !== undefined) {
      const node = result.nodes.find((n) => n.id === pin.nodeId);
      if (node) {
        node.width = pin.width;
        node.height = pin.height;
      }
    }
  }

  // Re-anchor edge endpoints that touch a pinned node. ELK's orthogonal routes
  // are stored as absolute flow coordinates; shift the touched endpoints by the
  // pin delta so connectors follow the moved node.
  for (const edge of result.edges) {
    const sourcePin = byId.get(edge.source);
    const targetPin = byId.get(edge.target);
    if (!sourcePin && !targetPin) continue;
    const points = edge.points;
    if (points.length === 0) continue;
    if (sourcePin && points.length > 0) {
      points[0] = { x: sourcePin.x!, y: sourcePin.y! };
    }
    if (targetPin && points.length > 0) {
      points[points.length - 1] = { x: targetPin.x!, y: targetPin.y! };
    }
  }
}

// Classify ELK output nodes as group frames vs leaf nodes by DOCUMENT membership,
// not by ELK's output shape: ELK returns `children: []` for both leaf nodes and
// childless compound groups (verified: a group with zero member nodes comes back
// with an empty children array), so keying off `children.length > 0` misclassifies
// empty groups as leaf nodes — producing duplicate ids when the canvas also builds
// frames from document.groups (React duplicate-key warning).
function flatten(
  elkNode: ElkNode,
  parentId: string | undefined,
  out: LayoutResult,
  groupIds: Set<string>,
) {
  if (elkNode.x !== undefined && elkNode.y !== undefined && elkNode.id !== 'root') {
    const box = {
      x: elkNode.x,
      y: elkNode.y,
      width: elkNode.width ?? 0,
      height: elkNode.height ?? 0,
    };
    if (groupIds.has(elkNode.id)) {
      // Compound node: a group frame.
      out.groups.push({ id: elkNode.id, parentId, ...box });
    } else {
      out.nodes.push({ id: elkNode.id, parentId, ...box });
    }
  }
  for (const child of elkNode.children ?? []) {
    flatten(child, elkNode.id === 'root' ? parentId : elkNode.id, out, groupIds);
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
    // A collapsed group yields a new document object (visibility-only change);
    // treat an empty-content document as "nothing to lay out".
    if (!document || (document.nodes.length === 0 && document.groups.length === 0)) {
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
      const groupIds = new Set(document.groups.map((g) => g.id));
      flatten(response.graph, undefined, out, groupIds);
      extractEdges(response.graph, out);
      out.width = response.graph.width ?? 0;
      out.height = response.graph.height ?? 0;
      applyPins(out, document.layout.pins);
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
