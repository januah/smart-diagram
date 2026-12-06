/**
 * React Flow canvas rendering the positioned ELK layout result with the
 * mandatory PRD §4.2 design tokens.
 *
 * Groups become React Flow parent nodes (frames) so React Flow handles
 * coordinate translation and z-order for nested groups. Leaf service/database/
 * queue nodes render as white cards; group frames use the dashed/solid border
 * treatments per token. Edges are custom orthogonal polylines built from the
 * ELK-routed points.
 *
 * Self-contained: only depends on @xyflow/react, React and the shared types.
 */
import { useMemo } from 'react';
import type { CSSProperties } from 'react';
import {
  ReactFlow,
  Background,
  type EdgeProps,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { DiagramDocument } from '@smart-diagram/shared';
import type { LayoutResult, PositionedGroup, PositionedNode } from './useElkLayout';

/* ------------------------------------------------------------------ */
/* PRD §4.2 design tokens (mirrored as TS constants so SVG export and */
/* React Flow styles stay in sync with the CSS custom properties).    */
/* ------------------------------------------------------------------ */
const TOKEN = {
  canvasBg: '#FFFFFF',
  canvasGrid: '#F8FAFC',
  regionFill: '#F3FBFA',
  regionBorder: '#54B8AD',
  vpcFill: '#F4F0FF',
  vpcBorder: '#9476DF',
  subnetPubFill: '#F4F7E5',
  subnetPubBorder: '#A0AD52',
  subnetPrivFill: '#E9F7F7',
  subnetPrivBorder: '#48A7A9',
  sgBorder: '#D77A9D',
  nodeFill: '#FFFFFF',
  nodeBorder: '#D8DEE8',
  connector: '#82909C',
  selected: '#2563EB',
} as const;

export interface DiagramCanvasProps {
  document: DiagramDocument | null;
  layout: LayoutResult;
  /** Called with the clicked leaf-node id (null when clicking empty canvas). */
  onSelectNode?: (nodeId: string | null) => void;
  className?: string;
}

/* ------------------------------------------------------------------ */
/* Style lookups                                                       */
/* ------------------------------------------------------------------ */

interface GroupStyle {
  fill: string;
  border: string;
  dashed: boolean;
}

function groupStyle(kind: string): GroupStyle {
  switch (kind) {
    case 'region':
      return { fill: TOKEN.regionFill, border: TOKEN.regionBorder, dashed: true };
    case 'vpc':
      return { fill: TOKEN.vpcFill, border: TOKEN.vpcBorder, dashed: false };
    case 'subnet':
      // The document doesn't carry public/private in `kind`; fall back to a
      // neutral treatment and let properties carry the distinction later.
      return { fill: TOKEN.subnetPrivFill, border: TOKEN.subnetPrivBorder, dashed: true };
    case 'securityGroup':
      return { fill: 'transparent', border: TOKEN.sgBorder, dashed: true };
    default:
      return { fill: TOKEN.regionFill, border: TOKEN.regionBorder, dashed: true };
  }
}

/* ------------------------------------------------------------------ */
/* Custom node components                                                  */
/* ------------------------------------------------------------------ */

interface LeafData {
  label: string;
  subtitle?: string;
  selected: boolean;
}

function ServiceCardNode({ data }: NodeProps) {
  const d = data as unknown as LeafData;
  const style: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    background: TOKEN.nodeFill,
    border: `1px solid ${d.selected ? TOKEN.selected : TOKEN.nodeBorder}`,
    borderRadius: 8,
    padding: '8px 10px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    gap: 2,
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    fontSize: 12,
    lineHeight: 1.3,
    boxShadow: d.selected ? `0 0 0 2px ${TOKEN.selected}33` : 'none',
    overflow: 'hidden',
  };
  return (
    <div style={style} title={d.label}>
      <div style={{ fontWeight: 600, color: '#1F2937', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
        {d.label}
      </div>
      {d.subtitle && (
        <div style={{ color: '#6B7280', fontSize: 11, whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
          {d.subtitle}
        </div>
      )}
    </div>
  );
}

interface GroupData {
  label: string;
}

function GroupFrameNode({ data }: NodeProps) {
  const d = data as unknown as GroupData;
  const style: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    borderRadius: 10,
    padding: '30px 12px 12px 12px',
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    fontSize: 12,
    fontWeight: 600,
    color: '#374151',
    overflow: 'hidden',
  };
  return (
    <div style={style} data-group-label={d.label}>
      {d.label}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Custom orthogonal edge component                                             */
/* ------------------------------------------------------------------ */

function buildOrthogonalPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  const [head, ...rest] = points;
  let path = `M ${head.x} ${head.y}`;
  let cursor = head;
  for (const p of rest) {
    if (p.x !== cursor.x && p.y !== cursor.y) {
      // Insert a mid elbow so segments stay orthogonal.
      path += ` L ${p.x} ${cursor.y}`;
    }
    path += ` L ${p.x} ${p.y}`;
    cursor = p;
  }
  return path;
}

function OrthogonalEdge(props: EdgeProps) {
  const { id, data, style: edgeStyle, selected, markerEnd } = props;
  const points = (data as { points?: { x: number; y: number }[] } | undefined)?.points ?? [];
  const stroke = selected ? TOKEN.selected : TOKEN.connector;
  return (
    <g data-id={id}>
      <path
        d={buildOrthogonalPath(points)}
        fill="none"
        stroke={stroke}
        strokeWidth={selected ? 2 : 1.5}
        markerEnd={markerEnd}
        style={edgeStyle}
      />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Canvas component                                                      */
/* ------------------------------------------------------------------ */

export function DiagramCanvas({ document, layout, onSelectNode, className }: DiagramCanvasProps) {
  const { nodes, groups, edges } = layout;

  const nodeTypes = useMemo<NodeTypes>(
    () => ({ serviceCard: ServiceCardNode, groupFrame: GroupFrameNode }),
    [],
  );
  const edgeTypes = useMemo<EdgeTypes>(() => ({ orthogonal: OrthogonalEdge }), []);

  const rfNodes = useMemo<Node[]>(() => {
    const groupNodes: Node[] = groups.map((g: PositionedGroup) => {
      const docGroup = document?.groups.find((gr) => gr.id === g.id);
      const style = groupStyle(docGroup?.kind ?? 'custom');
      return {
        id: g.id,
        type: 'groupFrame',
        position: { x: g.x, y: g.y },
        width: g.width,
        height: g.height,
        parentId: g.parentId,
        expandParent: false,
        selectable: false,
        draggable: false,
        data: { label: g.id },
        style: {
          width: g.width,
          height: g.height,
          background: style.fill,
          border: `1.5px ${style.dashed ? 'dashed' : 'solid'} ${style.border}`,
        },
      };
    });

    const leafNodes: Node[] = nodes.map((n: PositionedNode) => {
      const docNode = document?.nodes.find((nd) => nd.id === n.id);
      const isSelected = false;
      return {
        id: n.id,
        type: 'serviceCard',
        position: { x: n.x, y: n.y },
        width: n.width,
        height: n.height,
        parentId: n.parentId,
        expandParent: false,
        draggable: false,
        data: { label: docNode?.label ?? n.id, subtitle: docNode?.subtitle },
        style: { width: n.width, height: n.height },
        selected: isSelected,
      };
    });

    return [...groupNodes, ...leafNodes];
  }, [document, groups, nodes]);

  const rfEdges = useMemo(() => {
    return edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: 'orthogonal',
      data: { points: e.points },
    }));
  }, [edges]);

  if (!document || nodes.length === 0) {
    return (
      <div
        className={className}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#9CA3AF',
          fontSize: 13,
          fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
          background: TOKEN.canvasBg,
        }}
      >
        No diagram content to render.
      </div>
    );
  }

  return (
    <div className={className} style={{ width: '100%', height: '100%', background: TOKEN.canvasBg }}>
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeClick={(_, node) => onSelectNode?.(node.id)}
        onPaneClick={() => onSelectNode?.(null)}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        fitView
        fitViewOptions={{ padding: 0.15 }}
        proOptions={{ hideAttribution: true }}
        style={{ background: TOKEN.canvasBg }}
      >
        <Background color={TOKEN.canvasGrid} gap={24} size={1} />
      </ReactFlow>
    </div>
  );
}