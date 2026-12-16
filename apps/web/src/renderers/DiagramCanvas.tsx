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
  MiniMap,
  useReactFlow, MarkerType, NodeResizeControl,
  Handle,
  Position,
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
import { IconGlyph } from '../components/IconGlyph';
import type { StreamingElement } from '../utils/streamingParser';
import { StreamingCanvas } from './StreamingCanvas';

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
  /** FR-04: called when a leaf node is resized (stores width/height as a pin). */
  onNodeResized?: (nodeId: string, width: number, height: number) => void;
  /** FR-13: resolve a node's linked-diagram reference to a real diagram id.
   *  Nodes whose reference resolves get a drill-down affordance. */
  resolveLink?: (variant: unknown) => string | undefined;
  /** FR-13: called when a linked node is activated (Enter or the ↳ button). */
  onDrillDown?: (nodeId: string, linkedDiagramId: string) => void;
  /** FR-13: group ids the user collapsed (rendered as summary frames). */
  collapsedGroups?: readonly string[];
  /** FR-13: hidden-descendant count per collapsed group, for the summary chip. */
  collapsedCounts?: Record<string, number>;
  /** FR-13: called when a group frame's collapse toggle is clicked. */
  onToggleGroupCollapsed?: (groupId: string) => void;
  /** FR-13: the *full* group list of the stored document. The view document
   *  has collapsed groups stripped, so collapsed summary frames need this to
   *  resolve their label/kind/parent. Falls back to the view document. */
  fullGroups?: DiagramDocument['groups'];
  /** FR-14 guided playback. */
  playback?: PlaybackFocus;
  /** Show/hide the dotted background grid (toolbar toggle). */
  showGrid?: boolean;
  /** FR-04: show/hide the minimap overlay (toolbar toggle). */
  showMiniMap?: boolean;
  className?: string;
  /** UX-16: streaming preview state during generation. When provided, the canvas
   *  renders the streaming overlay instead of (or on top of) the static diagram. */
  streamingElements?: StreamingElement[];
  streamingCursorPosition?: number;
  streamingIsComplete?: boolean;
}

/**
 * FR-14 playback focus handed to the canvas. `seq` is a monotonically increasing
 * counter so an effect can distinguish "a new scene arrived" from a re-render;
 * `focus`/`highlight` carry the semantic ids of the current scene. When
 * `reducedMotion` is true the canvas snaps the viewport instead of animating.
 */
export interface PlaybackFocus {
  seq: number;
  focus: string[];
  highlight: string[];
  reducedMotion: boolean;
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
  shape?: string;
  color?: string;
  resize?: (id:string,width:number,height:number)=>void;
  /** Document node id; carried on data so the badge and DOM can reference it. */
  id?: string;
  label: string;
  subtitle?: string;
  /** FR-15 icon library id (ICON_LIBRARY); absent = derive from kind. */
  icon?: string;
  selected: boolean;
  /** FR-13: a resolved drill-down target id, when this node links elsewhere. */
  linkedTo?: string;
  onDrillDown?: (nodeId: string, linkedDiagramId: string) => void;
}

/**
 * Connection anchors for leaf nodes. Without handles React Flow cannot attach
 * an edge ("Couldn't create edge for source handle id: null"), so edges were
 * declared but never drawn on the canvas — these make the routing visible.
 * They are rendered at low opacity and highlighted with the node.
 */
function NodeHandles({ selected }: { selected: boolean }) {
  const style = {
    opacity: selected ? 0.9 : 0.35,
    width: 6,
    height: 6,
    background: selected ? TOKEN.selected : TOKEN.connector,
    border: 'none',
  };
  return (
    <>
      <Handle id="l-in" type="target" position={Position.Left} style={style} />
      <Handle id="l-out" type="source" position={Position.Right} style={style} />
      <Handle id="t-in" type="target" position={Position.Top} style={style} />
      <Handle id="b-in" type="target" position={Position.Bottom} style={style} />
    </>
  );
}

/** FR-13 drill-down badge, shown only on nodes that resolve to another diagram.
 *  Carries `data-linked-from` (not `data-node-id`) so the node id attribute
 *  stays unique in the DOM — tests and callers can select a node by id. */
function LinkBadge({ nodeId, linkedTo, onDrillDown }: { nodeId?: string; linkedTo?: string; onDrillDown?: LeafData['onDrillDown'] }) {
  if (!nodeId || !linkedTo || !onDrillDown) return null;
  return (
    <button
      type="button"
      className="sd-drill"
      data-linked-from={nodeId}
      data-linked-to={linkedTo}
      title={`Open the linked diagram (${linkedTo})`}
      onClick={(e) => {
        e.stopPropagation();
        onDrillDown(nodeId, linkedTo);
      }}
      style={{
        position: 'absolute',
        top: 2,
        right: 2,
        lineHeight: 1,
        fontSize: 11,
        padding: '1px 4px',
        borderRadius: 4,
        border: '1px solid #BFDBFE',
        background: '#EFF6FF',
        color: TOKEN.selected,
        cursor: 'pointer',
      }}
    >
      ↳
    </button>
  );
}

function ServiceCardNode({ data }: NodeProps) {
  const d = data as unknown as LeafData;
  const style: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    background: d.color ?? TOKEN.nodeFill,
    border: `1px solid ${d.selected ? TOKEN.selected : TOKEN.nodeBorder}`,
    borderRadius: d.shape==='pill'?999:d.shape==='rectangle'?0:8,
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
    position: 'relative',
  };
  return (
    <>
    {d.selected && d.resize && <NodeResizeControl position="bottom-right" minWidth={80} minHeight={40} onResizeEnd={(_,size)=>d.resize?.(d.id!,Math.round(size.width),Math.round(size.height))}/>}
    <div style={style} title={d.label} data-node-id={d.id} data-icon={d.icon ?? undefined}>
      <NodeHandles selected={d.selected} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
        {d.icon && <IconGlyph iconId={d.icon} size={16} color={TOKEN.selected} />}
        <div style={{ fontWeight: 600, color: '#1F2937', whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
          {d.label}
        </div>
      </div>
      {d.subtitle && (
        <div style={{ color: '#6B7280', fontSize: 11, whiteSpace: 'nowrap', textOverflow: 'ellipsis', overflow: 'hidden' }}>
          {d.subtitle}
        </div>
      )}
      <LinkBadge nodeId={d.id} linkedTo={d.linkedTo} onDrillDown={d.onDrillDown} />
    </div>
    </>
  );
}

interface GroupData {
  label: string;
  groupId?: string;
  /** Hidden descendant count — the collapsed group renders as a summary chip. */
  hiddenCount?: number;
  onToggle?: (groupId: string) => void;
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
  const collapsed = d.hiddenCount !== undefined && d.hiddenCount > 0;
  return (
    <div
      style={style}
      data-group-label={d.label}
      data-group-id={d.groupId}
      data-collapsed={collapsed ? 'true' : 'false'}
    >
      {collapsed ? (
        // Collapsed summary: the frame carries no children, so the label doubles
        // as the expand control (FR-13 expand/collapse).
        <button
          type="button"
          className="sd-expand-group"
          data-group-id={d.groupId}
          title={`Expand ${d.label} (${d.hiddenCount} hidden)`}
          onClick={(e) => {
            e.stopPropagation();
            if (d.groupId) d.onToggle?.(d.groupId);
          }}
          style={{
            font: 'inherit',
            color: 'inherit',
            background: '#FFFFFFCC',
            border: `1px dashed ${TOKEN.regionBorder}`,
            borderRadius: 6,
            padding: '2px 8px',
            cursor: 'pointer',
          }}
        >
          ⊞ {d.label} · {d.hiddenCount} hidden
        </button>
      ) : (
        <span className="flex items-center gap-1.5">
          {/* Collapse control for expanded groups; only rendered when the canvas
              was given a toggle handler, so decorative frames stay inert. */}
          {d.groupId && d.onToggle && (
            <button
              type="button"
              className="sd-collapse-group"
              data-group-id={d.groupId}
              title={`Collapse ${d.label}`}
              aria-label={`Collapse ${d.label}`}
              onClick={(e) => {
                e.stopPropagation();
                d.onToggle?.(d.groupId!);
              }}
              style={{
                font: 'inherit',
                color: '#6B7280',
                background: '#FFFFFFCC',
                border: '1px solid #D8DEE8',
                borderRadius: 4,
                lineHeight: 1,
                padding: '1px 5px',
                cursor: 'pointer',
              }}
            >
              ⊟
            </button>
          )}
          {d.label}
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Type-specific node renderers (FR-11)                               */
/* ------------------------------------------------------------------ */

interface TypedData extends LeafData {
  variant?: Record<string, unknown>;
  id?: string;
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
    position: 'relative',
  };
  return (
    <div style={wrapper} title={d.label} data-type="erd-entity" data-node-id={d.id}>
      <NodeHandles selected={d.selected} />
      <LinkBadge nodeId={d.id} linkedTo={d.linkedTo} onDrillDown={d.onDrillDown} />
      <div
        data-part="erd-header"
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
        {rows.map((f) => (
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
      style={{ ...style, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}
      title={d.label}
      data-type="bpmn-event"
      data-node-id={d.id}
    >
      <NodeHandles selected={d.selected} />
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
    <div style={{ ...wrapper, position: 'relative' }} title={d.label} data-type="bpmn-gateway" data-node-id={d.id}>
      <NodeHandles selected={d.selected} />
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

/** Find the midpoint of an orthogonal polyline path. For multi-segment paths
 *  (common in architecture diagrams), the label must sit at the geometric center
 *  of the entire path, not at the midpoint of the first segment. */
function findPathMidpoint(points: { x: number; y: number }[]): { x: number; y: number } {
  if (points.length < 2) return { x: 0, y: 0 };
  // Compute total length of all segments
  let totalLength = 0;
  const segmentLengths: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const dx = points[i].x - points[i - 1].x;
    const dy = points[i].y - points[i - 1].y;
    const len = Math.sqrt(dx * dx + dy * dy);
    segmentLengths.push(len);
    totalLength += len;
  }
  const halfLength = totalLength / 2;
  // Walk segments to find where the midpoint falls
  let accumulated = 0;
  for (let i = 0; i < segmentLengths.length; i++) {
    if (accumulated + segmentLengths[i] >= halfLength) {
      // Midpoint is within this segment
      const remaining = halfLength - accumulated;
      const ratio = segmentLengths[i] > 0 ? remaining / segmentLengths[i] : 0;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * ratio,
        y: points[i].y + (points[i + 1].y - points[i].y) * ratio,
      };
    }
    accumulated += segmentLengths[i];
  }
  // Fallback: return last point
  return points[points.length - 1];
}

function OrthogonalEdge(props: EdgeProps) {
  const { id, source, target, data, style: edgeStyle, selected, markerEnd } = props;
  const points = (data as { points?: { x: number; y: number }[] } | undefined)?.points ?? [];
  // FR-13 path highlighting: an edge incident to the current selection is drawn
  // in the selection token so the user sees which paths the node participates in.
  // FR-14: EdgeProps does not forward className, so the playback dash-flow class
  // rides on data.sceneHighlight instead.
  const sceneHighlight = (data as { sceneHighlight?: boolean } | undefined)?.sceneHighlight === true;
  const stroke = selected ? TOKEN.selected : TOKEN.connector;
  // UX-14: Position label at the true midpoint of the entire path, not just the
  // first segment. Multi-segment orthogonal paths can have many elbows.
  const midPoint = findPathMidpoint(points);
  return (
    <g className={sceneHighlight && !data?.reducedMotion ? 'sd-playback-edge' : undefined} data-id={id} data-source={source} data-target={target} data-selected={selected ? 'true' : 'false'}>
      <path
        strokeDasharray={data?.dash==='dashed'?'6 4':data?.dash==='dotted'?'2 3':undefined}
        d={buildOrthogonalPath(points)}
        fill="none"
        stroke={stroke}
        strokeWidth={selected ? 2 : 1.5}
        markerEnd={markerEnd}
        style={edgeStyle}
      />
      {props.label && points.length>1 && <text x={midPoint.x} y={midPoint.y-5} fontSize={11} textAnchor="middle" fill="#334155">{props.label}</text>}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Canvas component                                                      */
/* ------------------------------------------------------------------ */

/** Inner component so it can sit inside <ReactFlowProvider> and use the hook. */
function CanvasInner({
  document,
  layout,
  onSelectNode,
  onSelectionChange,
  onNodeMoved,
  onNodeResized,
  resolveLink,
  onDrillDown,
  collapsedGroups,
  collapsedCounts,
  onToggleGroupCollapsed,
  fullGroups,
  playback,
  showGrid = true,
  showMiniMap = true,
  className,
}: DiagramCanvasProps) {
  const { nodes, groups, edges } = layout;
  const { fitView, zoomTo, setCenter, getNodes } = useReactFlow();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastMove = useRef<{ id: string; x: number; y: number } | null>(null);
  // FR-14: the set of node ids the current playback scene focuses on, and the
  // edge ids it highlights. Derived from the `playback` prop; empty when idle.
  const [focusIds, setFocusIds] = useState<Set<string>>(new Set());
  const [highlightEdgeIds, setHighlightEdgeIds] = useState<Set<string>>(new Set());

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

  const collapsedSet = useMemo(() => new Set(collapsedGroups ?? []), [collapsedGroups]);

  const rfNodes = useMemo<Node[]>(() => {
    // Group frames come from the *document*, not from the ELK result: ELK reports
    // no geometry for a compound that has no children, which is exactly the
    // collapsed-group case, so deriving them from the layout would silently drop
    // the summary frame. A collapsed group gets a minimal fixed-size frame.
    //
    // Collapsed groups are stripped from the view document by collapseDocument,
    // so they need a synthetic summary frame: without one, collapsing a group
    // removes its frame entirely and the user has no way to expand it again.
    const collapsedSummaries: Node[] = [...collapsedSet].map((groupId) => {
      // The view document has collapsed groups stripped, so resolve the summary
      // frame's label/kind/parent from the full group list when provided.
      const docGroup =
        fullGroups?.find((g) => g.id === groupId) ?? document?.groups.find((g) => g.id === groupId);
      const hidden = collapsedCounts?.[groupId] ?? 0;
      return {
        id: `__collapsed__${groupId}`,
        type: 'groupFrame',
        position: { x: 0, y: 0 },
        width: 220,
        height: 48,
        parentId: docGroup?.parentId,
        expandParent: false,
        selectable: false,
        draggable: false,
        data: {
          label: docGroup?.label ?? groupId,
          groupId,
          hiddenCount: hidden,
          onToggle: onToggleGroupCollapsed,
        },
        style: { width: 220, height: 48 },
      };
    });

    const groupNodes: Node[] = (document?.groups ?? []).map((docGroup) => {
      const laid = groups.find((g: PositionedGroup) => g.id === docGroup.id);
      const style = groupStyle(docGroup.kind);
      const isCollapsed = collapsedSet.has(docGroup.id);
      const width = laid?.width ?? (isCollapsed ? 220 : 0);
      const height = laid?.height ?? (isCollapsed ? 48 : 0);
      const position = laid ? { x: laid.x, y: laid.y } : { x: 0, y: 0 };
      return {
        id: docGroup.id,
        type: 'groupFrame',
        position,
        width,
        height,
        parentId: docGroup.parentId,
        expandParent: false,
        selectable: false,
        draggable: false,
        data: {
          label: docGroup.label,
          groupId: docGroup.id,
          hiddenCount: isCollapsed ? collapsedCounts?.[docGroup.id] ?? 0 : 0,
          onToggle: onToggleGroupCollapsed,
        },
        style: {
          width,
          height,
          background: style.fill,
          border: `1.5px ${style.dashed ? 'dashed' : 'solid'} ${style.border}`,
        },
      };
    });

    const leafNodes: Node[] = nodes.map((n: PositionedNode) => {
      const docNode = document?.nodes.find((nd) => nd.id === n.id);
      const isSelected = selectedIds.has(n.id);
      // FR-14: during playback, nodes the current scene does not focus are dimmed
      // so the eye is drawn to the focused region. focusIds empty = no dimming.
      const playbackDimmed = focusIds.size > 0 && !focusIds.has(n.id);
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
        resizable: true, // FR-04: enable resize handles on leaf nodes
        data: {
          id: n.id,
          label: docNode?.label ?? n.id,
          subtitle: docNode?.subtitle,
          color:docNode?.color,shape:docNode?.shape,resize:onNodeResized,
          icon: docNode?.icon,
          selected: isSelected,
          variant: docNode?.variant,
          linkedTo: resolveLink?.(docNode?.variant),
          onDrillDown,
          playbackDimmed,
        },
        style: { width: n.width, height: n.height, opacity: playbackDimmed ? 0.35 : 1 },
        selected: isSelected,
      };
    });

    return [...collapsedSummaries, ...groupNodes, ...leafNodes];
  }, [document, groups, nodes, selectedIds, collapsedSet, collapsedCounts, onToggleGroupCollapsed, resolveLink, onDrillDown, focusIds, onNodeResized]);

  const rfEdges = useMemo(() => {
    return edges.map((e) => {
      // Path highlighting is selection-derived, not document state: no revision
      // is written just because the user selected something.
      const incident = selectedIds.has(e.source) || selectedIds.has(e.target);
      // FR-14: a scene can highlight specific edges; those get the selection
      // treatment plus an animated dash flow unless reduced motion is on.
      const sceneHighlight = highlightEdgeIds.has(e.id);
      const highlighted = incident || sceneHighlight;
      const semantic = document?.edges.find(item=>item.id===e.id);
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: 'orthogonal',
        markerEnd: semantic?.directed === false ? undefined : {type:MarkerType.ArrowClosed,color:TOKEN.connector},
        label:semantic?.label,
        data: {
          points: e.points,
          dash:semantic?.style,
          sceneHighlight,
          reducedMotion: playback?.reducedMotion ?? false,
        },
        selected: incident,
        style: highlighted
          ? { stroke: TOKEN.selected, strokeWidth: sceneHighlight ? 2.5 : 2 }
          : undefined,
        className: sceneHighlight && !playback?.reducedMotion ? 'sd-playback-edge' : undefined,
      };
    });
  }, [document, edges, selectedIds, highlightEdgeIds, playback]);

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
  const handleNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      onNodeMoved?.(node.id, node.position.x, node.position.y);
    },
    [onNodeMoved],
  );

  /** FR-04: handle node resize events and persist dimensions as a pin. */
  const handleNodesChange = useCallback(
    (changes: unknown) => {
      const list = changes as { id: string; type: string; position?: { x: number; y: number }; size?: { width: number; height: number } }[];
      for (const change of list) {
        if (change.type === 'position' && change.position) {
          lastMove.current = { id: change.id, x: change.position.x, y: change.position.y };
        }
        // FR-04: persist resize dimensions
        if (change.type === 'resize' && change.size) {
          onNodeResized?.(change.id, change.size.width, change.size.height);
        }
      }
    },
    [onNodeMoved, onNodeResized],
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

  // FR-14 guided playback: when the player advances to a new scene (playback.seq
  // changes), focus the scene's nodes, highlight its edges, and move the viewport
  // to the focused region. Reduced motion snaps instantly; otherwise React Flow's
  // built-in viewport transitions animate the move.
  const lastPlaybackSeq = useRef<number>(-1);
  useEffect(() => {
    if (!playback || playback.seq === lastPlaybackSeq.current) return;
    lastPlaybackSeq.current = playback.seq;
    const focus = new Set(playback.focus);
    const highlight = new Set(playback.highlight);
    setFocusIds(focus);
    setHighlightEdgeIds(highlight);

    if (focus.size === 0) return;
    // Center the viewport on the bounding box of the focused nodes. Node
    // positions are in flow coordinates (same space as setCenter expects).
    const rfNodes = getNodes().filter((n) => focus.has(n.id) && !n.id.startsWith('__collapsed__'));
    if (rfNodes.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of rfNodes) {
      const x = n.position.x;
      const y = n.position.y;
      const w = n.width ?? 0;
      const h = n.height ?? 0;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, y + h);
    }
    const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    const span = Math.max(maxX - minX, maxY - minY, 1);
    // Zoom so the focused bbox fills roughly half the viewport, clamped sane.
    // Reduced motion uses duration 0 (instant snap); otherwise animate over 600ms.
    const zoom = Math.min(1.6, Math.max(0.4, 600 / (span + 400)));
    void setCenter(center.x, center.y, { zoom, duration: playback.reducedMotion ? 0 : 600 });
  }, [playback, getNodes, setCenter]);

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
        {showMiniMap && (
          <MiniMap
            pannable
            zoomable
            bgColor={TOKEN.canvasGrid}
            maskColor="rgba(248, 250, 252, 0.7)"
            nodeColor={(node) =>
              node.type === 'groupFrame' ? TOKEN.vpcBorder : TOKEN.connector
            }
            nodeStrokeWidth={2}
            ariaLabel="Diagram minimap"
          />
        )}
      </ReactFlow>
    </div>
  );
}

export function DiagramCanvas(props: DiagramCanvasProps) {
  const {
    streamingElements,
    streamingCursorPosition,
    streamingIsComplete,
    ...rest
  } = props;

  // UX-16: When streaming elements are provided, render the streaming overlay
  // instead of the static diagram. The StreamingCanvas handles its own
  // ReactFlowProvider and positioning.
  if (streamingElements && streamingElements.length > 0 && !streamingIsComplete) {
    return (
      <StreamingCanvas
        streamingElements={streamingElements}
        streamingCursorPosition={streamingCursorPosition ?? 0}
        streamingIsComplete={!!streamingIsComplete}
        layout={rest.layout}
        showGrid={rest.showGrid}
        className={rest.className}
      />
    );
  }

  return (
    <ReactFlowProvider>
      <CanvasInner {...rest} />
    </ReactFlowProvider>
  );
}
