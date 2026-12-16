/**
 * StreamingCanvas.tsx — Progressive element renderer for UX-16 (Live Preview).
 *
 * Renders diagram elements as they arrive during streaming generation, layered
 * on top of the static DiagramCanvas. Elements fade in progressively, the
 * currently-parsed element glows, and a blinking cursor follows the parse
 * position.
 *
 * Uses React Flow's viewport to position elements, so they stay in sync with
 * the underlying layout during pan/zoom.
 */
import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  type Node,
  type NodeTypes,
  type EdgeProps,
  MarkerType,
} from '@xyflow/react';
import type { StreamingElement } from '../utils/streamingParser';
import { StreamingCursor, StreamingCursorStyles } from '../components/StreamingCursor';
import type { DocumentNode, DocumentEdge } from '@smart-diagram/shared';
import type { LayoutResult } from './useElkLayout';

/* ------------------------------------------------------------------ */
/* Design tokens (must match DiagramCanvas)                           */
/* ------------------------------------------------------------------ */
const TOKEN = {
  canvasBg: '#FFFFFF',
  canvasGrid: '#F8FAFC',
  nodeFill: '#FFFFFF',
  nodeBorder: '#D8DEE8',
  connector: '#82909C',
  selected: '#2563EB',
} as const;

/* ------------------------------------------------------------------ */
/* Streaming canvas props interface                                    */
/* ------------------------------------------------------------------ */

export interface StreamingCanvasProps {
  /** The streaming elements arriving during generation. */
  streamingElements: StreamingElement[];
  /** Current character position in the text stream. */
  streamingCursorPosition: number;
  /** Whether the stream has finished. */
  streamingIsComplete: boolean;
  /** The ELK layout result (for positioning). */
  layout: LayoutResult;
  /** Show/hide the dotted background grid. */
  showGrid?: boolean;
  /** FR-04: show/hide the minimap overlay. */
  showMiniMap?: boolean;
  /** Optional custom cursor label. */
  cursorLabel?: string;
  /** Additional CSS class for the outer wrapper. */
  className?: string;
}

/* ------------------------------------------------------------------ */
/* Streaming node component                                            */
/* ------------------------------------------------------------------ */

interface StreamingNodeData {
  element: StreamingElement;
  isCurrent: boolean;
  isComplete: boolean;
}

/** A single streaming node rendered as a React Flow node. */
function StreamingNode({ data }: { data: StreamingNodeData }) {
  const { element, isCurrent, isComplete } = data;
  const node = element.content as DocumentNode;
  if (!node) return null;

  const opacity = isCurrent ? 1 : isComplete ? 0.7 : 0;
  const glow = isCurrent ? `0 0 8px ${TOKEN.selected}66` : 'none';

  const wrapper: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    background: TOKEN.nodeFill,
    border: `1px solid ${isCurrent ? TOKEN.selected : TOKEN.nodeBorder}`,
    borderRadius: 8,
    padding: '8px 10px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    gap: 2,
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    fontSize: 12,
    lineHeight: 1.3,
    boxShadow: glow,
    overflow: 'hidden',
    position: 'relative',
    opacity,
    transition: 'opacity 0.4s ease-in-out, box-shadow 0.3s ease-in-out',
  };

  const label = (node.label ?? String(node.id)) as string;

  return (
    <div style={wrapper} data-streaming-node={String(node.id)}>
      <div style={{ fontWeight: 600, color: '#1F2937', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
        {label}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Custom streaming edge component                                     */
/* ------------------------------------------------------------------ */

function StreamingEdge(props: EdgeProps) {
  const { data, markerEnd } = props;
  const points = (data as { points?: { x: number; y: number }[] } | undefined)?.points ?? [];
  const isCurrent = (data as { isCurrent?: boolean } | undefined)?.isCurrent === true;

  const opacity = isCurrent ? 1 : 0.7;
  const stroke = isCurrent ? TOKEN.selected : TOKEN.connector;

  // Build a simple line from points
  let path = '';
  if (points.length > 0) {
    path = `M ${points[0].x} ${points[0].y}`;
    for (let i = 1; i < points.length; i++) {
      path += ` L ${points[i].x} ${points[i].y}`;
    }
  }

  return (
    <g style={{ opacity }} data-streaming-edge={props.id}>
      <path
        d={path}
        fill="none"
        stroke={stroke}
        strokeWidth={isCurrent ? 2 : 1.5}
        strokeDasharray={(data as { dash?: string } | undefined)?.dash === 'dashed' ? '6 4' : undefined}
        markerEnd={markerEnd}
      />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Inner StreamingCanvas (uses React Flow hooks)                       */
/* ------------------------------------------------------------------ */

function StreamingCanvasInner({
  streamingElements,
  streamingCursorPosition,
  streamingIsComplete,
  layout,
  showGrid = true,
  cursorLabel,
  className = '',
}: StreamingCanvasProps) {
  const [cursorVisible, setCursorVisible] = useState(true);

  // Blink the cursor visibility for a more natural "parsing" feel
  useEffect(() => {
    if (streamingIsComplete) {
      setCursorVisible(false);
      return;
    }

    let frame: number;
    const tick = () => {
      setCursorVisible((v) => !v);
      frame = requestAnimationFrame(() => {
        setTimeout(() => tick(), 300);
      });
    };
    frame = requestAnimationFrame(() => {
      setTimeout(() => tick(), 300);
    });
    return () => cancelAnimationFrame(frame);
  }, [streamingIsComplete]);

  // Determine which element is currently being parsed (cursor position)
  const currentIndex = useMemo(() => {
    for (let i = 0; i < streamingElements.length; i++) {
      if (streamingElements[i].position >= streamingCursorPosition) {
        return i;
      }
    }
    return streamingElements.length - 1;
  }, [streamingElements, streamingCursorPosition]);

  // Build React Flow nodes from streaming elements
  const rfNodes = useMemo<Node[]>(() => {
    const result: Node[] = [];
    for (const element of streamingElements) {
      if (element.type !== 'node') continue;
      const node = element.content as DocumentNode;
      if (!node?.id) continue;
      const layoutNode = layout.nodes.find((n) => n.id === node.id);
      if (!layoutNode) continue;

      result.push({
        id: `streaming-${(element.content as DocumentNode)?.id}`,
        type: 'streamingNode',
        position: { x: layoutNode.x, y: layoutNode.y },
        width: layoutNode.width,
        height: layoutNode.height,
        draggable: false,
        selectable: false,
        data: {
          element,
          isCurrent: (element.content as DocumentNode)?.id === (streamingElements[currentIndex]?.content as DocumentNode | null)?.id,
          isComplete: streamingIsComplete,
        },
        style: {
          width: layoutNode.width,
          height: layoutNode.height,
        },
      });
    }
    return result;
  }, [streamingElements, layout, currentIndex, streamingIsComplete]);

  // Build React Flow edges from streaming elements
  const rfEdges = useMemo(() => {
    const result: any[] = [];
    for (const element of streamingElements) {
      if (element.type !== 'edge') continue;
      const edge = element.content as DocumentEdge;
      if (!edge?.id) continue;
      // Edges need source/target positions — use layout nodes
      const sourceLayout = layout.nodes.find((n) => n.id === edge.source);
      const targetLayout = layout.nodes.find((n) => n.id === edge.target);
      if (!sourceLayout || !targetLayout) continue;

      // Build edge points
      const points: { x: number; y: number }[] = [];
      const sourceCenter = { x: sourceLayout.x + sourceLayout.width / 2, y: sourceLayout.y + sourceLayout.height / 2 };
      const targetCenter = { x: targetLayout.x + targetLayout.width / 2, y: targetLayout.y + targetLayout.height / 2 };

      if (sourceCenter.x !== targetCenter.x && sourceCenter.y !== targetCenter.y) {
        points.push(sourceCenter, { x: targetCenter.x, y: sourceCenter.y }, targetCenter);
      } else {
        points.push(sourceCenter, targetCenter);
      }

      result.push({
        id: `streaming-${edge.id}`,
        source: `streaming-${edge.source}`,
        target: `streaming-${edge.target}`,
        type: 'streamingEdge',
        data: {
          points,
          dash: edge.style,
          isCurrent: edge.id === streamingElements[currentIndex]?.content?.id,
        },
        markerEnd: edge.directed === false ? undefined : { type: MarkerType.ArrowClosed, color: TOKEN.connector },
        style: { opacity: streamingIsComplete ? 0.7 : 1 },
      });
    }
    return result;
  }, [streamingElements, layout, currentIndex, streamingIsComplete]);

  const nodeTypes = useMemo<NodeTypes>(() => ({ streamingNode: StreamingNode }), []);
  const edgeTypes = useMemo(() => ({ streamingEdge: StreamingEdge }), []);

  // If streaming is complete, fall through to the static DiagramCanvas
  if (streamingIsComplete && streamingElements.length > 0) {
    return null; // Let DiagramCanvas render the full diagram
  }

  // If no streaming elements yet, show cursor only
  if (streamingElements.length === 0) {
    return (
      <div className={className} style={{ width: '100%', height: '100%', background: TOKEN.canvasBg, position: 'relative' }}>
        <StreamingCursorStyles />
        <StreamingCursor
          position={streamingCursorPosition}
          isComplete={streamingIsComplete}
          label={cursorLabel}
          showLabel={!streamingIsComplete}
        />
      </div>
    );
  }

  return (
    <div className={className} style={{ width: '100%', height: '100%', background: TOKEN.canvasBg, position: 'relative' }}>
      <StreamingCursorStyles />

      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onPaneClick={() => undefined}
        nodesConnectable={false}
        elementsSelectable={false}
        fitView
        fitViewOptions={{ padding: 0.15 }}
        proOptions={{ hideAttribution: true }}
        style={{ background: TOKEN.canvasBg }}
      >
        {showGrid && <Background color={TOKEN.canvasGrid} gap={24} size={1} />}
      </ReactFlow>

      {/* Streaming cursor overlay */}
      {cursorVisible && (
        <StreamingCursor
          position={streamingCursorPosition}
          isComplete={streamingIsComplete}
          label={cursorLabel}
          showLabel={!streamingIsComplete}
        />
      )}
    </div>
  );
}

export function StreamingCanvas(props: StreamingCanvasProps) {
  return (
    <ReactFlowProvider>
      <StreamingCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
