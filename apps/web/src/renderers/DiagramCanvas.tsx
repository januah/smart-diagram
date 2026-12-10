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
 * Interaction (PRD FR-04): nodes are selectable and draggable; dragging a node
 * reports the new position through onNodeMoved so the caller can persist it as
 * a layout pin (document.layout.pins) — pins survive re-layout. Pan/zoom is
 * React Flow's built-in viewport behavior.
 *
 * Self-contained: only depends on @xyflow/react, React and the shared types.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  useReactFlow,
  type EdgeProps,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { DiagramDocument } from '@smart-diagram/shared';
import {
  readElementType,
  readFields,
  readGatewayDirection,
} from '@smart-diagram/shared';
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
  /** Called when the set of selected leaf nodes changes (Ctrl/Cmd+click to add). */
  onSelectionChange?: (nodeIds: string[]) => void;
  /** Called when a leaf node is dragged to a new position (flow coords). */
  onNodeMoved?: (nodeId: string, x: number, y: number) => void;
  /** Show/hide the dotted background grid (toolbar toggle). */
  showGrid?: boolean;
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
/* Type-specific node renderers (FR-11)                               */
/* ------------------------------------------------------------------ */

interface TypedData extends LeafData {
  variant?: Record<string, unknown>;
}

/** ERD entity table: title bar + field rows with PK/FK markers. */
function ErdEntityNode({ data }: NodeProps) {
  const d = data as unknown as TypedData;
  const fields = readFields(d.variant);
  // The primary key merges into the header; remaining fields are rows.
  const primaryKey = fields.find((f) => f.key === 'primary');
  const rows = primaryKey ? fields.filter((f) => f !== primaryKey) : fields;
  const headerText = primaryKey ? `PK ${primaryKey.name} — ${d.label}` : d.label;
  const wrapper: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    border: `1px solid ${d.selected ? TOKEN.selected : TOKEN.nodeBorder}`,
    borderRadius: 8,
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    background: TOKEN.nodeFill,
  };
  return (
    <div style={wrapper} title={d.label} data-type="erd-entity">
      <div
        style={{
          background: TOKEN.vpcFill,
          color: '#1F2937',
          fontWeight: 700,
          fontSize: 12,
          padding: '6px 10px',
          borderBottom: `1px solid ${TOKEN.nodeBorder}`,
        }}
      >
        {headerText}
      </div>
      <div style={{ overflow: 'hidden', padding: '2px 0' }}>
        {rows.slice(1).map((f) => (
          <div
            key={f.name}
            style={{
              fontSize: 11,
              padding: '2px 10px',
              color: f.key === 'primary' ? '#1F2937' : '#6B7280',
              fontWeight: f.key === 'primary' ? 600 : 400,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {f.key === 'primary' ? 'PK ' : f.key === 'foreign' ? 'FK ' : ''}
            {f.name}
            {f.type ? `  ${f.type}` : ''}
          </div>
        ))}
      </div>
    </div>
  );
}

/** BPMN event: circle. Start = thin teal, end = thick pink. */
function BpmnEventNode({ data }: NodeProps) {
  const d = data as unknown as TypedData;
  const isEnd = readElementType(d.variant) === 'endEvent';
  const style: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    borderRadius: '50%',
    background: isEnd ? TOKEN.nodeFill : TOKEN.regionFill,
    border: isEnd ? `3px solid ${TOKEN.sgBorder}` : `2px solid ${TOKEN.regionBorder}`,
    boxShadow: d.selected ? `0 0 0 2px ${TOKEN.selected}33` : 'none',
  };
  return (
    <div
      style={{ ...style, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
      title={d.label}
      data-type="bpmn-event"
    >
      <span
        style={{
          fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
          fontSize: 9,
          fontWeight: 600,
          color: '#374151',
          textAlign: 'center',
          padding: '0 4px',
          overflow: 'hidden',
        }}
      >
        {d.label}
      </span>
    </div>
  );
}

/** BPMN gateway: diamond with direction marker. */
function BpmnGatewayNode({ data }: NodeProps) {
  const d = data as unknown as TypedData;
  const dir = readGatewayDirection(d.variant);
  const mark = dir === 'xor' ? '✕' : dir === 'and' ? '+' : dir === 'or' ? '○' : dir === 'eventBased' ? '⚡' : '◇';
  const wrapper: CSSProperties = {
    width: '100%',
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  };
  const diamond: CSSProperties = {
    width: '70%',
    height: '70%',
    transform: 'rotate(45deg)',
    background: TOKEN.vpcFill,
    border: `1.5px solid ${d.selected ? TOKEN.selected : TOKEN.vpcBorder}`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  };
  return (
    <div style={wrapper} title={d.label} data-type="bpmn-gateway">
      <div style={diamond}>
        <span
          style={{
            transform: 'rotate(-45deg)',
            fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
            fontSize: 12,
            fontWeight: 700,
            color: TOKEN.vpcBorder,
          }}
        >
          {mark}
        </span>
      </div>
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

/** Inner component so it can sit inside <ReactFlowProvider> and use the hook. */
function CanvasInner({ document, layout, onSelectNode, onSelectionChange, onNodeMoved, showGrid = true, className }: DiagramCanvasProps) {
  const { nodes, groups, edges } = layout;
  const { fitView, zoomTo } = useReactFlow();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastMove = useRef<{ id: string; x: number; y: number } | null>(null);

  const nodeTypes = useMemo<NodeTypes>(
    () => ({
      serviceCard: ServiceCardNode,
      groupFrame: GroupFrameNode,
      erdEntity: ErdEntityNode,
      bpmnEvent: BpmnEventNode,
      bpmnGateway: BpmnGatewayNode,
    }),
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
      const isSelected = selectedIds.has(n.id);
      // FR-11: pick the node component from the document's type semantics,
      // falling back to the generic service card.
      const elementType = readElementType(docNode?.variant);
      const isErd = document?.diagram?.type === 'erd';
      let nodeType = 'serviceCard';
      if (isErd) nodeType = 'erdEntity';
      else if (elementType === 'startEvent' || elementType === 'endEvent') nodeType = 'bpmnEvent';
      else if (elementType === 'gateway') nodeType = 'bpmnGateway';
      return {
        id: n.id,
        type: nodeType,
        position: { x: n.x, y: n.y },
        width: n.width,
        height: n.height,
        parentId: n.parentId,
        expandParent: false,
        draggable: true,
        data: { label: docNode?.label ?? n.id, subtitle: docNode?.subtitle, selected: isSelected, variant: docNode?.variant },
        style: { width: n.width, height: n.height },
        selected: isSelected,
      };
    });

    return [...groupNodes, ...leafNodes];
  }, [document, groups, nodes, selectedIds]);

  const rfEdges = useMemo(() => {
    return edges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      type: 'orthogonal',
      data: { points: e.points },
    }));
  }, [edges]);

  const handleNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      // Ctrl/Cmd+click toggles the node in the selection (multi-select);
      // plain click replaces it. React Flow does not toggle for us.
      const additive = event.ctrlKey || event.metaKey;
      setSelectedIds((prev) => {
        const next = new Set(additive ? prev : []);
        if (additive && prev.has(node.id)) next.delete(node.id);
        else next.add(node.id);
        return next;
      });
      onSelectNode?.(node.id);
    },
    [onSelectNode],
  );

  // Report the selection set to the parent whenever it changes (multi-select
  // powers the inspector summary and the delete affordance).
  useEffect(() => {
    onSelectionChange?.([...selectedIds]);
  }, [selectedIds, onSelectionChange]);

  const handlePaneClick = useCallback(() => {
    setSelectedIds(new Set());
    onSelectNode?.(null);
  }, [onSelectNode]);
  const handleNodesChange = useCallback(
    (changes: unknown) => {
      const list = changes as { id: string; type: string; position?: { x: number; y: number } }[];
      for (const change of list) {
        if (change.type === 'position' && change.position) {
          lastMove.current = { id: change.id, x: change.position.x, y: change.position.y };
        }
      }
    },
    [],
  );

  const handleNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      onNodeMoved?.(node.id, node.position.x, node.position.y);
    },
    [onNodeMoved],
  );

  // Double-clicking a node clears its layout pin so ELK re-positions it
  // (toolbar "Re-layout" then takes effect for that node).
  const handleNodeDoubleClick = useCallback(
    (_: unknown, node: Node) => {
      onNodeMoved?.(node.id, Number.NaN, Number.NaN);
    },
    [onNodeMoved],
  );

  // Expose viewport controls to the toolbar via a custom event (the toolbar in
  // EditorPage listens for it). Keeps React Flow's real viewport zoom in sync
  // with the +/- buttons instead of a CSS font-size trick. zoomIn/zoomOut take
  // no factor argument in this version; use the zoom level directly.
  useEffect(() => {
    const onZoom = (event: Event) => {
      const detail = (event as CustomEvent<{ factor: number }>).detail;
      if (!detail?.factor) return;
      void zoomTo(Math.min(2, Math.max(0.2, detail.factor)));
    };
    const onFit = () => void fitView({ padding: 0.15 });
    window.addEventListener('sd-canvas-zoom', onZoom);
    window.addEventListener('sd-canvas-fit', onFit);
    return () => {
      window.removeEventListener('sd-canvas-zoom', onZoom);
      window.removeEventListener('sd-canvas-fit', onFit);
    };
  }, [fitView, zoomTo]);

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
        onNodeClick={handleNodeClick}
        onNodeDragStop={handleNodeDragStop}
        onNodeDoubleClick={handleNodeDoubleClick}
        onNodesChange={handleNodesChange}
        onPaneClick={handlePaneClick}
        nodesConnectable={false}
        elementsSelectable
        fitView
        fitViewOptions={{ padding: 0.15 }}
        proOptions={{ hideAttribution: true }}
        style={{ background: TOKEN.canvasBg }}
      >
        {showGrid && <Background color={TOKEN.canvasGrid} gap={24} size={1} />}
      </ReactFlow>
    </div>
  );
}

export function DiagramCanvas(props: DiagramCanvasProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}