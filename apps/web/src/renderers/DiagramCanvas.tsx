/**
 * React Flow canvas rendering the positioned layout result with the mandatory
 * PRD §4.2 design tokens.
 *
 * Supports:
 * - Architecture / flowchart / nested compound groups with live semantic legend (UX-14)
 * - Dedicated sequence-diagram renderer with lifelines, ordered messages, fragments (UX-16)
 * - ERD entity tables with PK/FK rows and crow's-foot cardinality glyphs (UX-16)
 * - BPMN events (readable below-circle labels), gateways, wrapping tasks, lanes (UX-16)
 * - Direct canvas connect, reconnect, edge selection, and resize handles on all types (UX-18)
 * - Viewport zoom reporting (UX-13) and parent-offset-aware playback framing (UX-24)
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  ConnectionMode,
  MiniMap,
  NodeResizer,
  getNodesBounds,
  useReactFlow,
  useUpdateNodeInternals,
  MarkerType,
  Handle,
  Position,
  type Connection,
  type Edge,
  type EdgeProps,
  type EdgeTypes,
  type Node,
  type NodeChangeset,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  computeSiblingPortOffsets,
  findIcon,
  isUseCaseActor,
  readCardinality,
  readElementType,
  readFields,
  readGatewayDirection,
  readSequenceKind,
  readUseCaseRelation,
  resolveNodeIcon,
  routeOrthogonalConnection,
  type Box2D,
  type Cardinality,
  type DiagramDocument,
} from '@smart-diagram/shared';
import type { LayoutResult, PositionedGroup, PositionedNode } from './useElkLayout';
import { useTheme } from '../components/ThemeContext';
import { SEQ_HEADER_H } from './useElkLayout';
import { IconGlyph } from '../components/IconGlyph';
import type { StreamingElement } from '../utils/streamingParser';
import { semanticCardStyle } from './nodeStyles';
import { Layered3DCanvas } from './Layered3DCanvas';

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
  textPrimary: '#1F2937',
  textSecondary: '#475569',
} as const;

export interface DiagramCanvasProps {
  document: DiagramDocument | null;
  layout: LayoutResult;
  onSelectNode?: (nodeId: string | null) => void;
  onSelectGroup?: (groupId: string | null) => void;
  onSelectEdge?: (edgeId: string | null) => void;
  onSelectionChange?: (nodeIds: string[]) => void;
  onNodeMoved?: (nodeId: string, x: number, y: number) => void;
  onGroupMoved?: (groupId: string, x: number, y: number) => void;
  onNodeResized?: (nodeId: string, width: number, height: number) => void;
  onNodeTransform?: (nodeId: string, x: number, y: number, width: number, height: number) => void;
  onGroupTransform?: (groupId: string, x: number, y: number, width: number, height: number) => void;
  onRenameElement?: (id: string, isGroup: boolean, label: string) => void;
  onHideMiniMap?: () => void;
  onConnectEdge?: (source: string, target: string) => void;
  onReconnectEdge?: (edgeId: string, source: string, target: string) => void;
  resolveLink?: (variant: unknown) => string | undefined;
  onDrillDown?: (nodeId: string, linkedDiagramId: string) => void;
  collapsedGroups?: readonly string[];
  collapsedCounts?: Record<string, number>;
  onToggleGroupCollapsed?: (groupId: string) => void;
  fullGroups?: DiagramDocument['groups'];
  playback?: PlaybackFocus;
  showGrid?: boolean;
  showMiniMap?: boolean;
  showLegend?: boolean;
  /** Canvas pointer mode: 'select' (select/marquee/move nodes/resize) or 'pan' (move/pan whole diagram). */
  interactionMode?: 'select' | 'pan';
  /** Disable direct editing (used in Present mode). */
  readOnly?: boolean;
  /** Opt-in 3D isometric stacked-slab mode for `layered` diagrams (defaults to false / 2D). */
  layered3d?: boolean;
  onLayered3dChange?: (enabled: boolean) => void;
  onZoomChange?: (zoom: number) => void;
  className?: string;
  streamingElements?: StreamingElement[];
  streamingCursorPosition?: number;
  streamingIsComplete?: boolean;
}

export interface PlaybackFocus {
  seq: number;
  focus: string[];
  highlight: string[];
  reducedMotion: boolean;
}

interface GroupStyle {
  fill: string;
  border: string;
  dashed: boolean;
}

const LAYERED_PALETTE: readonly GroupStyle[] = [
  { fill: '#EFF6FF', border: '#3B82F6', dashed: false },
  { fill: '#F5F3FF', border: '#8B5CF6', dashed: false },
  { fill: '#F0FDFA', border: '#14B8A6', dashed: false },
  { fill: '#FFFBEB', border: '#F59E0B', dashed: false },
  { fill: '#FFF1F2', border: '#F43F5E', dashed: false },
  { fill: '#F8FAFC', border: '#64748B', dashed: false },
];

function groupStyle(kind: string): GroupStyle {
  switch (kind) {
    case 'region':
      return { fill: TOKEN.regionFill, border: TOKEN.regionBorder, dashed: true };
    case 'vpc':
      return { fill: TOKEN.vpcFill, border: TOKEN.vpcBorder, dashed: false };
    case 'subnet':
      return { fill: TOKEN.subnetPrivFill, border: TOKEN.subnetPrivBorder, dashed: true };
    case 'securityGroup':
    case 'lane':
      return { fill: 'transparent', border: TOKEN.sgBorder, dashed: true };
    default:
      return { fill: TOKEN.regionFill, border: TOKEN.regionBorder, dashed: true };
  }
}

interface LegendItem {
  label: string;
  kind: 'box' | 'line' | 'circle' | 'diamond';
  fill?: string;
  stroke: string;
  dashed?: boolean;
  strokeWidth?: number;
}

function deriveLegend(document: DiagramDocument | null): LegendItem[] {
  if (!document) return [];
  const items: LegendItem[] = [];
  const seen = new Set<string>();
  const add = (key: string, item: LegendItem) => {
    if (seen.has(key)) return;
    seen.add(key);
    items.push(item);
  };

  const type = document.diagram?.type;
  if (type === 'sequence') {
    if (document.edges.some((e) => !readSequenceKind(e.variant) || readSequenceKind(e.variant) === 'request')) {
      add('seq-req', { label: 'Request', kind: 'line', stroke: TOKEN.connector });
    }
    if (document.edges.some((e) => readSequenceKind(e.variant) === 'reply' || e.style === 'dashed')) {
      add('seq-reply', { label: 'Reply', kind: 'line', stroke: TOKEN.connector, dashed: true });
    }
    if (document.edges.some((e) => readSequenceKind(e.variant) === 'create')) {
      add('seq-create', { label: 'Create', kind: 'line', stroke: TOKEN.regionBorder });
    }
    if (document.edges.some((e) => readSequenceKind(e.variant) === 'delete')) {
      add('seq-delete', { label: 'Delete', kind: 'line', stroke: TOKEN.sgBorder });
    }
    if (document.groups.length > 0) {
      add('seq-frag', { label: 'Fragment', kind: 'box', fill: 'transparent', stroke: TOKEN.vpcBorder, dashed: true });
    }
    return items;
  }

  if (type === 'bpmn') {
    if (document.nodes.some((n) => readElementType(n.variant) === 'startEvent')) {
      add('bpmn-start', { label: 'Start', kind: 'circle', fill: TOKEN.regionFill, stroke: TOKEN.regionBorder, strokeWidth: 2 });
    }
    if (document.nodes.some((n) => readElementType(n.variant) === 'endEvent')) {
      add('bpmn-end', { label: 'End', kind: 'circle', fill: TOKEN.nodeFill, stroke: TOKEN.sgBorder, strokeWidth: 3 });
    }
    if (document.nodes.some((n) => readElementType(n.variant) === 'gateway')) {
      add('bpmn-gw', { label: 'Gateway', kind: 'diamond', fill: TOKEN.vpcFill, stroke: TOKEN.vpcBorder });
    }
    if (document.groups.length > 0) {
      add('bpmn-lane', { label: 'Lane', kind: 'box', fill: 'transparent', stroke: TOKEN.sgBorder, dashed: true });
    }
    return items;
  }

  if (type === 'erd') {
    add('erd-entity', { label: 'Entity (PK/FK)', kind: 'box', fill: TOKEN.vpcFill, stroke: TOKEN.vpcBorder });
    add('erd-rel', { label: 'Relationship (1:1 / 1:N / N:M)', kind: 'line', stroke: TOKEN.connector });
    return items;
  }

  if (type === 'layered') {
    add('layered-tier', { label: 'Layer tier', kind: 'box', fill: '#EFF6FF', stroke: '#3B82F6' });
    add('layered-node', { label: 'Component', kind: 'box', fill: TOKEN.nodeFill, stroke: TOKEN.nodeBorder });
    add('layered-flow', { label: 'Cross-layer flow', kind: 'line', stroke: TOKEN.connector });
    return items;
  }

  if (type === 'usecase') {
    add('uc-actor', { label: 'Actor', kind: 'circle', fill: TOKEN.regionFill, stroke: TOKEN.regionBorder, strokeWidth: 1.5 });
    add('uc-oval', { label: 'Use Case', kind: 'box', fill: TOKEN.vpcFill, stroke: TOKEN.vpcBorder });
    add('uc-boundary', { label: 'System boundary', kind: 'box', fill: '#F8FAFC', stroke: '#475569' });
    if (document.edges.some((e) => readUseCaseRelation(e.variant) === 'include' || readUseCaseRelation(e.variant) === 'extend' || e.style === 'dashed')) {
      add('uc-dep', { label: '«include» / «extend»', kind: 'line', stroke: TOKEN.connector, dashed: true });
    }
    return items;
  }

  const LABELS: Record<string, string> = {
    region: 'Region',
    vpc: 'VPC',
    subnet: 'Subnet',
    securityGroup: 'Security group',
    availabilityZone: 'Availability zone',
    network: 'Network',
    cluster: 'Cluster',
    lane: 'Lane',
    boundary: 'Boundary',
    custom: 'Group',
  };

  for (const g of document.groups) {
    const s = groupStyle(g.kind);
    add(`g-${g.kind}`, {
      label: LABELS[g.kind] ?? g.kind,
      kind: 'box',
      fill: s.fill === 'transparent' ? TOKEN.canvasBg : s.fill,
      stroke: s.border,
      dashed: s.dashed,
    });
  }
  if (document.nodes.length > 0 && document.groups.length > 0) {
    add('node', { label: 'Component', kind: 'box', fill: TOKEN.nodeFill, stroke: TOKEN.nodeBorder });
  }
  if (document.edges.some((e) => e.style === 'dashed')) {
    add('dashed', { label: 'Dashed link', kind: 'line', stroke: TOKEN.connector, dashed: true });
  }
  if (document.edges.some((e) => e.directed === false)) {
    add('undirected', { label: 'Undirected', kind: 'line', stroke: TOKEN.connector });
  }
  return items;
}

/* ------------------------------------------------------------------ */
/* Custom node components                                             */
/* ------------------------------------------------------------------ */

interface LeafData {
  shape?: string;
  color?: string;
  kind?: string;
  resize?: (id: string, width: number, height: number) => void;
  onResizeCommit?: (id: string, x: number, y: number, width: number, height: number) => void;
  isEditing?: boolean;
  onCommitLabel?: (id: string, label: string) => void;
  onCancelEdit?: () => void;
  id?: string;
  label: string;
  subtitle?: string;
  icon?: string;
  selected: boolean;
  linkedTo?: string;
  onDrillDown?: (nodeId: string, linkedDiagramId: string) => void;
}

function InlineLabelEditor({
  initial,
  onCommit,
  onCancel,
  className,
}: {
  initial: string;
  onCommit: (next: string) => void;
  onCancel: () => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(initial);
  const doneRef = useRef(false);
  const commit = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    const trimmed = draft.trim();
    if (trimmed && trimmed !== initial) onCommit(trimmed);
    else onCancel();
  };
  return (
    <input
      autoFocus
      aria-label="Rename label"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          doneRef.current = true;
          onCancel();
        }
      }}
      className={`nodrag nopan w-full rounded bg-white px-1 py-0.5 text-slate-900 border border-blue-500 outline-none shadow-sm ${className ?? ''}`}
    />
  );
}

function NodeHandles({ selected }: { selected: boolean }) {
  const style: CSSProperties = {
    opacity: selected ? 0.95 : 0,
    width: 7,
    height: 7,
    background: selected ? TOKEN.selected : TOKEN.connector,
    border: '1px solid #fff',
  };
  return (
    <>
      <Handle className="sd-node-handle" id="l-in" type="target" position={Position.Left} style={style} />
      <Handle className="sd-node-handle" id="l-out" type="source" position={Position.Right} style={style} />
      <Handle className="sd-node-handle" id="t-in" type="target" position={Position.Top} style={style} />
      <Handle className="sd-node-handle" id="b-in" type="source" position={Position.Bottom} style={style} />
    </>
  );
}

function LinkBadge({
  nodeId,
  linkedTo,
  onDrillDown,
}: {
  nodeId?: string;
  linkedTo?: string;
  onDrillDown?: LeafData['onDrillDown'];
}) {
  if (!nodeId || !linkedTo || !onDrillDown) return null;
  return (
    <button
      type="button"
      className="sd-drill"
      data-linked-from={nodeId}
      data-linked-to={linkedTo}
      title={`Open the linked diagram (${linkedTo})`}
      aria-label={`Open linked diagram ${linkedTo}`}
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
  const role = semanticCardStyle(d.kind, d.label, d.subtitle);
  const resolvedIcon = resolveNodeIcon(d.icon, d.kind, d.label, d.subtitle) ?? role.defaultIcon;
  const isBrandIcon = Boolean(findIcon(resolvedIcon)?.svgContent);
  const borderColor = d.selected ? TOKEN.selected : role.border;
  const style: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    background: d.color ?? role.bg,
    border: `1.25px ${role.borderStyle} ${borderColor}`,
    borderRadius: d.shape === 'pill' ? 999 : d.shape === 'rectangle' ? 0 : 8,
    padding: '8px 12px',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    fontSize: 12,
    lineHeight: 1.25,
    boxShadow: d.selected
      ? `0 0 0 2px ${TOKEN.selected}33`
      : '0 1px 2px rgba(15, 23, 42, 0.05)',
    overflow: 'hidden',
    position: 'relative',
  };
  return (
    <>
      <NodeResizer
        isVisible={Boolean(d.selected && (d.onResizeCommit || d.resize))}
        minWidth={80}
        minHeight={42}
        onResizeEnd={(_, p) => {
          if (d.onResizeCommit) d.onResizeCommit(d.id!, Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height));
          else d.resize?.(d.id!, Math.round(p.width), Math.round(p.height));
        }}
      />
      <div style={style} title={d.label} data-node-id={d.id} data-icon={d.icon ?? undefined} data-kind={d.kind ?? undefined}>
        <NodeHandles selected={d.selected} />
        <div
          style={{
            width: isBrandIcon ? 28 : 24,
            height: isBrandIcon ? 28 : 24,
            borderRadius: 6,
            background: isBrandIcon ? '#FFFFFF' : role.iconBg,
            border: isBrandIcon ? '1px solid rgba(15, 23, 42, 0.08)' : undefined,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            padding: isBrandIcon ? 2 : 0,
            boxSizing: 'border-box',
          }}
        >
          <IconGlyph iconId={resolvedIcon} size={isBrandIcon ? 20 : 14} color={role.iconColor} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1, gap: 1 }}>
          {d.isEditing && d.id && d.onCommitLabel && d.onCancelEdit ? (
            <InlineLabelEditor
              initial={d.label}
              onCommit={(next) => d.onCommitLabel?.(d.id!, next)}
              onCancel={d.onCancelEdit}
              className="text-[12px] font-semibold"
            />
          ) : (
            <div
              style={{
                fontWeight: 600,
                color: '#0F172A',
                fontSize: 12,
                whiteSpace: 'normal',
                wordBreak: 'break-word',
                display: '-webkit-box',
                WebkitLineClamp: 2,
                WebkitBoxOrient: 'vertical',
                overflow: 'hidden',
              }}
            >
              {d.label}
            </div>
          )}
          {d.subtitle && (
            <div
              style={{
                color: '#64748B',
                fontSize: 10.5,
                whiteSpace: 'nowrap',
                textOverflow: 'ellipsis',
                overflow: 'hidden',
              }}
            >
              {d.subtitle}
            </div>
          )}
        </div>
        <LinkBadge nodeId={d.id} linkedTo={d.linkedTo} onDrillDown={d.onDrillDown} />
      </div>
    </>
  );
}

interface GroupData {
  label: string;
  groupId?: string;
  selected?: boolean;
  onResizeCommit?: (id: string, x: number, y: number, width: number, height: number) => void;
  isEditing?: boolean;
  onCommitLabel?: (id: string, label: string) => void;
  onCancelEdit?: () => void;
  hiddenCount?: number;
  onToggle?: (groupId: string) => void;
}

export function GroupFrameNode({ data }: NodeProps) {
  const d = data as unknown as GroupData;
  const style: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    borderRadius: 10,
    padding: '8px 12px 12px 12px',
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    fontSize: 11.5,
    fontWeight: 600,
    color: '#1E293B',
    overflow: 'hidden',
  };
  const collapsed = d.hiddenCount !== undefined && d.hiddenCount > 0;
  return (
    <>
      <NodeResizer
        isVisible={Boolean(d.selected && d.onResizeCommit && !collapsed)}
        minWidth={140}
        minHeight={56}
        onResizeEnd={(_, p) => {
          if (d.groupId) d.onResizeCommit?.(d.groupId, Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height));
        }}
      />
      <div
        style={style}
        data-group-label={d.label}
        data-group-id={d.groupId}
        data-collapsed={collapsed ? 'true' : 'false'}
      >
        {collapsed ? (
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
              background: '#FFFFFFE6',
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
                  color: TOKEN.textSecondary,
                  background: '#FFFFFFE6',
                  border: '1px solid #CBD5E1',
                  borderRadius: 4,
                  lineHeight: 1,
                  padding: '1px 5px',
                  cursor: 'pointer',
                }}
              >
                ⊟
              </button>
            )}
            {d.isEditing && d.groupId && d.onCommitLabel && d.onCancelEdit ? (
              <span className="inline-block w-40">
                <InlineLabelEditor
                  initial={d.label}
                  onCommit={(next) => d.onCommitLabel?.(d.groupId!, next)}
                  onCancel={d.onCancelEdit}
                  className="text-[11.5px] font-semibold"
                />
              </span>
            ) : (
              <span style={{ background: '#FFFFFFD9', padding: '1px 6px', borderRadius: 4 }}>{d.label}</span>
            )}
          </span>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Sequence diagram components (FR-11 / UX-16)                        */
/* ------------------------------------------------------------------ */

function SequenceParticipantNode({ data }: NodeProps) {
  const d = data as unknown as LeafData;
  const role = semanticCardStyle(d.kind, d.label, d.subtitle);
  const resolvedIcon = resolveNodeIcon(d.icon, d.kind, d.label, d.subtitle) ?? role.defaultIcon;
  const isBrandIcon = Boolean(findIcon(resolvedIcon)?.svgContent);
  const cardStyle: CSSProperties = {
    pointerEvents: 'auto',
    height: SEQ_HEADER_H,
    boxSizing: 'border-box',
    background: d.color ?? role.bg,
    border: `1.25px ${role.borderStyle} ${d.selected ? TOKEN.selected : role.border}`,
    borderRadius: 8,
    padding: '6px 10px',
    display: 'flex',
    flexDirection: 'row',
    gap: 6,
    justifyContent: 'center',
    alignItems: 'center',
    textAlign: 'left',
    boxShadow: d.selected ? `0 0 0 2px ${TOKEN.selected}33` : '0 1px 2px rgba(15, 23, 42, 0.04)',
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    position: 'relative',
  };
  return (
    <>
      <NodeResizer
        isVisible={Boolean(d.selected && (d.onResizeCommit || d.resize))}
        minWidth={104}
        minHeight={160}
        onResizeEnd={(_, p) => {
          if (d.onResizeCommit) d.onResizeCommit(d.id!, Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height));
          else d.resize?.(d.id!, Math.round(p.width), Math.round(p.height));
        }}
      />
      <div
        style={{ width: '100%', height: '100%', position: 'relative', pointerEvents: 'none' }}
        data-type="sequence-participant"
        data-node-id={d.id}
      >
        <div style={cardStyle} title={d.label}>
          <NodeHandles selected={d.selected} />
          <IconGlyph iconId={resolvedIcon} size={isBrandIcon ? 18 : 14} color={role.iconColor} />
          <div style={{ minWidth: 0 }}>
            {d.isEditing && d.id && d.onCommitLabel && d.onCancelEdit ? (
              <InlineLabelEditor
                initial={d.label}
                onCommit={(next) => d.onCommitLabel?.(d.id!, next)}
                onCancel={d.onCancelEdit}
                className="text-[12px] font-semibold"
              />
            ) : (
              <div style={{ fontSize: 12, fontWeight: 600, color: '#0F172A', lineHeight: 1.2 }}>{d.label}</div>
            )}
            {d.subtitle && (
              <div style={{ fontSize: 10, color: '#64748B', marginTop: 1 }}>{d.subtitle}</div>
            )}
          </div>
          <LinkBadge nodeId={d.id} linkedTo={d.linkedTo} onDrillDown={d.onDrillDown} />
        </div>
      <div
        data-part="lifeline"
        style={{
          position: 'absolute',
          top: SEQ_HEADER_H,
          bottom: 24,
          left: '50%',
          width: 0,
          borderLeft: `1.5px dashed ${TOKEN.connector}`,
        }}
      />
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          left: '10%',
          right: '10%',
          height: 24,
          boxSizing: 'border-box',
          background: d.color ?? role.bg,
          border: `1px ${role.borderStyle} ${role.border}`,
          borderRadius: 6,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          fontSize: 10.5,
          fontWeight: 600,
          color: '#334155',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          padding: '0 6px',
        }}
      >
        {d.label}
      </div>
    </div>
    </>
  );
}

function SequenceFragmentNode({ data }: NodeProps) {
  const d = data as unknown as GroupData;
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        boxSizing: 'border-box',
        border: `1.5px dashed ${TOKEN.vpcBorder}`,
        borderRadius: 6,
        background: `${TOKEN.vpcFill}55`,
        position: 'relative',
      }}
      data-type="sequence-fragment"
      data-group-label={d.label}
    >
      <span
        style={{
          display: 'inline-block',
          padding: '2px 8px',
          fontSize: 10,
          fontWeight: 700,
          color: TOKEN.vpcBorder,
          background: '#FFFFFFDD',
          borderBottomRightRadius: 6,
        }}
      >
        {d.label}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Type-specific node renderers (FR-11)                               */
/* ------------------------------------------------------------------ */

interface TypedData extends LeafData {
  variant?: Record<string, unknown>;
}

function ErdEntityNode({ data }: NodeProps) {
  const d = data as unknown as TypedData;
  const fields = readFields(d.variant);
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
    background: d.color ?? TOKEN.nodeFill,
    position: 'relative',
  };
  return (
    <>
      <NodeResizer
        isVisible={Boolean(d.selected && (d.onResizeCommit || d.resize))}
        minWidth={120}
        minHeight={60}
        onResizeEnd={(_, p) => {
          if (d.onResizeCommit) d.onResizeCommit(d.id!, Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height));
          else d.resize?.(d.id!, Math.round(p.width), Math.round(p.height));
        }}
      />
      <div style={wrapper} title={d.label} data-type="erd-entity" data-node-id={d.id}>
        <NodeHandles selected={d.selected} />
        <LinkBadge nodeId={d.id} linkedTo={d.linkedTo} onDrillDown={d.onDrillDown} />
        <div
          data-part="erd-header"
          style={{
            background: TOKEN.vpcFill,
            color: TOKEN.textPrimary,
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
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                fontSize: 11,
                padding: '2.5px 10px',
                color: f.key === 'foreign' ? '#0F172A' : TOKEN.textSecondary,
                fontWeight: f.key === 'foreign' ? 600 : 400,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {f.key === 'primary' ? 'PK ' : f.key === 'foreign' ? 'FK ' : ''}
                {f.name}
              </span>
              {f.type && (
                <span style={{ fontSize: 10, color: '#64748B', fontFamily: 'ui-monospace, SFMono-Regular, monospace', flexShrink: 0 }}>
                  {f.type}
                </span>
              )}
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function BpmnEventNode({ data }: NodeProps) {
  const d = data as unknown as TypedData;
  const isEnd = readElementType(d.variant) === 'endEvent';
  const style: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    borderRadius: '50%',
    background: d.color ?? (isEnd ? TOKEN.nodeFill : TOKEN.regionFill),
    border: isEnd ? `3px solid ${TOKEN.sgBorder}` : `2px solid ${TOKEN.regionBorder}`,
    boxShadow: d.selected ? `0 0 0 2px ${TOKEN.selected}33` : 'none',
    position: 'relative',
  };
  return (
    <>
      <NodeResizer
        isVisible={Boolean(d.selected && (d.onResizeCommit || d.resize))}
        minWidth={40}
        minHeight={40}
        onResizeEnd={(_, p) => {
          if (d.onResizeCommit) d.onResizeCommit(d.id!, Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height));
          else d.resize?.(d.id!, Math.round(p.width), Math.round(p.height));
        }}
      />
      <div style={style} title={d.label} data-type="bpmn-event" data-node-id={d.id}>
        <NodeHandles selected={d.selected} />
        <span
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: '50%',
            transform: 'translateX(-50%)',
            whiteSpace: 'normal',
            width: 72,
            textAlign: 'center',
            lineHeight: 1.15,
            fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
            fontSize: 10,
            fontWeight: 600,
            color: TOKEN.textPrimary,
            background: '#FFFFFFDD',
            padding: '0 3px',
            borderRadius: 3,
          }}
        >
          {d.label}
        </span>
      </div>
    </>
  );
}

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
    position: 'relative',
  };
  const diamond: CSSProperties = {
    width: '70%',
    height: '70%',
    transform: 'rotate(45deg)',
    background: d.color ?? TOKEN.vpcFill,
    border: `1.5px solid ${d.selected ? TOKEN.selected : TOKEN.vpcBorder}`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  };
  return (
    <>
      <NodeResizer
        isVisible={Boolean(d.selected && (d.onResizeCommit || d.resize))}
        minWidth={44}
        minHeight={44}
        onResizeEnd={(_, p) => {
          if (d.onResizeCommit) d.onResizeCommit(d.id!, Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height));
          else d.resize?.(d.id!, Math.round(p.width), Math.round(p.height));
        }}
      />
      <div style={wrapper} title={d.label} data-type="bpmn-gateway" data-node-id={d.id}>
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
        {d.label && (
          <span
            style={{
              position: 'absolute',
              top: 'calc(100% + 2px)',
              left: '50%',
              transform: 'translateX(-50%)',
              whiteSpace: 'nowrap',
              fontSize: 10,
              fontWeight: 600,
              color: TOKEN.textSecondary,
              background: '#FFFFFFDD',
              padding: '0 3px',
              borderRadius: 3,
            }}
          >
            {d.label}
          </span>
        )}
      </div>
    </>
  );
}

function UseCaseActorNode({ data }: NodeProps) {
  const d = data as unknown as TypedData;
  const { theme } = useTheme();
  const dark = theme === 'dark';
  const stroke = d.selected ? TOKEN.selected : dark ? '#93C5FD' : TOKEN.regionBorder;
  const fill = d.color ?? (dark ? '#1E293B' : TOKEN.regionFill);
  const textColor = dark ? '#F1F5F9' : TOKEN.textPrimary;
  const subColor = dark ? '#94A3B8' : TOKEN.textSecondary;
  return (
    <>
      <NodeResizer
        isVisible={Boolean(d.selected && (d.onResizeCommit || d.resize))}
        minWidth={60}
        minHeight={78}
        onResizeEnd={(_, p) => {
          if (d.onResizeCommit) d.onResizeCommit(d.id!, Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height));
          else d.resize?.(d.id!, Math.round(p.width), Math.round(p.height));
        }}
      />
      <div
        data-type="usecase-actor"
        data-node-id={d.id}
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          padding: 4,
          boxSizing: 'border-box',
          borderRadius: 10,
          boxShadow: d.selected ? `0 0 0 2px ${TOKEN.selected}44` : 'none',
        }}
      >
        <NodeHandles selected={d.selected} />
        <svg viewBox="0 0 60 66" width="52" height="58" aria-hidden="true" style={{ overflow: 'visible', flexShrink: 0 }}>
          <circle cx="30" cy="12" r="10" fill={fill} stroke={stroke} strokeWidth="2.2" />
          <path
            d="M 30 22 L 30 44 M 12 31 L 48 31 M 30 44 L 16 62 M 30 44 L 44 62"
            fill="none"
            stroke={stroke}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {d.isEditing ? (
          <input
            autoFocus
            defaultValue={d.label}
            onBlur={(e) => d.onCommitLabel?.(d.id!, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') d.onCommitLabel?.(d.id!, (e.target as HTMLInputElement).value);
              if (e.key === 'Escape') d.onCancelEdit?.();
            }}
            style={{ fontSize: 11, width: '100%', textAlign: 'center', borderRadius: 4, border: `1px solid ${TOKEN.selected}`, padding: '1px 3px' }}
          />
        ) : (
          <span
            style={{
              fontSize: 11.5,
              fontWeight: 600,
              color: textColor,
              textAlign: 'center',
              lineHeight: 1.2,
              marginTop: 2,
              maxWidth: '100%',
              whiteSpace: 'normal',
              overflowWrap: 'break-word',
            }}
            title={d.label}
          >
            {d.label}
          </span>
        )}
        {d.subtitle && (
          <span
            style={{
              fontSize: 9.5,
              color: subColor,
              textAlign: 'center',
              lineHeight: 1.15,
              whiteSpace: 'normal',
              overflowWrap: 'break-word',
              maxWidth: '100%',
            }}
          >
            {d.subtitle}
          </span>
        )}
      </div>
    </>
  );
}

function UseCaseOvalNode({ data }: NodeProps) {
  const d = data as unknown as TypedData;
  const { theme } = useTheme();
  const dark = theme === 'dark';
  const fill = d.color ?? (dark ? '#1E2536' : TOKEN.vpcFill);
  const border = d.selected ? TOKEN.selected : dark ? '#A78BFA' : TOKEN.vpcBorder;
  const textColor = dark ? '#F1F5F9' : TOKEN.textPrimary;
  const subColor = dark ? '#94A3B8' : TOKEN.textSecondary;
  return (
    <>
      <NodeResizer
        isVisible={Boolean(d.selected && (d.onResizeCommit || d.resize))}
        minWidth={110}
        minHeight={46}
        onResizeEnd={(_, p) => {
          if (d.onResizeCommit) d.onResizeCommit(d.id!, Math.round(p.x), Math.round(p.y), Math.round(p.width), Math.round(p.height));
          else d.resize?.(d.id!, Math.round(p.width), Math.round(p.height));
        }}
      />
      <div
        data-type="usecase-oval"
        data-node-id={d.id}
        title={d.label}
        style={{
          width: '100%',
          height: '100%',
          boxSizing: 'border-box',
          borderRadius: '50%',
          background: fill,
          border: `1.6px solid ${border}`,
          boxShadow: d.selected ? `0 0 0 2.5px ${TOKEN.selected}44` : dark ? '0 2px 10px rgba(0,0,0,0.28)' : '0 2px 8px rgba(15,23,42,0.06)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '6px 18px',
          textAlign: 'center',
          position: 'relative',
        }}
      >
        <NodeHandles selected={d.selected} />
        {d.isEditing ? (
          <input
            autoFocus
            defaultValue={d.label}
            onBlur={(e) => d.onCommitLabel?.(d.id!, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') d.onCommitLabel?.(d.id!, (e.target as HTMLInputElement).value);
              if (e.key === 'Escape') d.onCancelEdit?.();
            }}
            style={{ fontSize: 11.5, width: '85%', textAlign: 'center', borderRadius: 4, border: `1px solid ${TOKEN.selected}`, padding: '1px 4px' }}
          />
        ) : (
          <span style={{ fontSize: 12, fontWeight: 600, color: textColor, lineHeight: 1.2 }}>
            {d.label}
          </span>
        )}
        {d.subtitle && (
          <span style={{ fontSize: 10, color: subColor, lineHeight: 1.15, marginTop: 2 }}>
            {d.subtitle}
          </span>
        )}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Custom orthogonal & typed edge component                           */
/* ------------------------------------------------------------------ */

/** Build an orthogonal connector path with smooth rounded 90° corners (quadratic Beziers). */
export function buildOrthogonalPath(points: { x: number; y: number }[], radius = 7): string {
  if (points.length === 0) return '';
  const expanded: { x: number; y: number }[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = expanded[expanded.length - 1];
    const p = points[i];
    if (p.x !== prev.x && p.y !== prev.y) {
      expanded.push({ x: p.x, y: prev.y });
    }
    if (p.x !== expanded[expanded.length - 1].x || p.y !== expanded[expanded.length - 1].y) {
      expanded.push(p);
    }
  }
  if (expanded.length === 1) return `M ${expanded[0].x} ${expanded[0].y}`;
  if (expanded.length === 2) {
    return `M ${expanded[0].x} ${expanded[0].y} L ${expanded[1].x} ${expanded[1].y}`;
  }
  let path = `M ${expanded[0].x} ${expanded[0].y}`;
  for (let i = 1; i < expanded.length - 1; i++) {
    const prev = expanded[i - 1];
    const curr = expanded[i];
    const next = expanded[i + 1];
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    if (r >= 2 && (dx1 !== 0 || dy1 !== 0) && (dx2 !== 0 || dy2 !== 0)) {
      const startX = curr.x - (dx1 / len1) * r;
      const startY = curr.y - (dy1 / len1) * r;
      const endX = curr.x + (dx2 / len2) * r;
      const endY = curr.y + (dy2 / len2) * r;
      path += ` L ${startX.toFixed(1)} ${startY.toFixed(1)} Q ${curr.x.toFixed(1)} ${curr.y.toFixed(1)} ${endX.toFixed(1)} ${endY.toFixed(1)}`;
    } else {
      path += ` L ${curr.x} ${curr.y}`;
    }
  }
  const last = expanded[expanded.length - 1];
  path += ` L ${last.x} ${last.y}`;
  return path;
}

/** Midpoint of the longest segment along an orthogonal polyline for clean label placement. */
export function findPathMidpoint(points: { x: number; y: number }[]): { x: number; y: number } {
  if (points.length < 2) return { x: 0, y: 0 };
  let bestLen = -1;
  let bestMid = { x: points[0].x, y: points[0].y };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len > bestLen) {
      bestLen = len;
      bestMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    }
  }
  return bestMid;
}

function readCardinalityFromLabel(label?: string): Cardinality | undefined {
  if (!label) return undefined;
  const trimmed = label.trim();
  if (trimmed === '1:1' || trimmed === '1:N' || trimmed === 'N:M') return trimmed;
  return undefined;
}

function CrowsFootGlyph({
  cardinality,
  x,
  y,
  angleDeg,
  stroke,
}: {
  cardinality: Cardinality;
  x: number;
  y: number;
  angleDeg: number;
  stroke: string;
}) {
  return (
    <g
      data-cardinality={cardinality}
      transform={`translate(${x}, ${y}) rotate(${angleDeg})`}
      stroke={stroke}
      strokeWidth={1.5}
      fill="none"
    >
      {cardinality === '1:1' && (
        <>
          <line x1={-10} y1={-6} x2={-10} y2={6} />
          <line x1={-5} y1={-6} x2={-5} y2={6} />
        </>
      )}
      {cardinality === '1:N' && (
        <>
          <line x1={-12} y1={-6} x2={-12} y2={6} />
          <path d="M -9 0 L -1 -6 M -9 0 L -1 0 M -9 0 L -1 6" />
        </>
      )}
      {cardinality === 'N:M' && (
        <>
          <path d="M -10 0 L -18 -6 M -10 0 L -18 0 M -10 0 L -18 6" />
          <path d="M -9 0 L -1 -6 M -9 0 L -1 0 M -9 0 L -1 6" />
        </>
      )}
    </g>
  );
}

interface CustomEdgeData {
  points?: { x: number; y: number }[];
  dash?: string;
  sceneHighlight?: boolean;
  reducedMotion?: boolean;
  cardinality?: Cardinality;
  strokeColor?: string;
  isSequence?: boolean;
  straight?: boolean;
}

function OrthogonalEdge(props: EdgeProps) {
  const { id, source, target, data, style: edgeStyle, selected, markerEnd, label } = props;
  const d = (data as CustomEdgeData | undefined) ?? {};
  const points = d.points ?? [];
  const sceneHighlight = d.sceneHighlight === true;
  const stroke = selected ? TOKEN.selected : d.strokeColor ?? TOKEN.connector;
  const isStraight = d.straight === true && points.length >= 2;
  const midPoint = isStraight
    ? {
        x: (points[0]!.x + points[points.length - 1]!.x) / 2,
        y: (points[0]!.y + points[points.length - 1]!.y) / 2,
      }
    : findPathMidpoint(points);
  const rawLabel = typeof label === 'string' ? label : undefined;
  const labelText =
    d.isSequence && rawLabel && rawLabel.length > 44
      ? `${rawLabel.slice(0, 42)}…`
      : rawLabel;
  const isSelfLoop = source === target && points.length >= 4;
  const labelW = labelText ? Math.max(labelText.length * 6.0 + 12, 26) : 0;
  const labelX = isSelfLoop ? (points[1]?.x ?? midPoint.x) + labelW / 2 + 10 : midPoint.x;
  const labelY = isSelfLoop ? ((points[0]?.y ?? midPoint.y) + (points[2]?.y ?? midPoint.y)) / 2 : d.isSequence ? midPoint.y - 12 : midPoint.y;

  // Determine final segment angle for ERD crow's-foot orientation.
  let angleDeg = 0;
  const last = points[points.length - 1];
  const prev = points[points.length - 2];
  if (last && prev) {
    angleDeg = (Math.atan2(last.y - prev.y, last.x - prev.x) * 180) / Math.PI;
  }

  return (
    <g
      className={sceneHighlight && !d.reducedMotion ? 'sd-playback-edge' : undefined}
      data-id={id}
      data-source={source}
      data-target={target}
      data-selected={selected ? 'true' : 'false'}
    >
      <path
        className="react-flow__edge-path"
        strokeDasharray={d.dash === 'dashed' ? '6 4' : d.dash === 'dotted' ? '2 3' : undefined}
        d={
          isStraight
            ? `M ${points[0]!.x} ${points[0]!.y} L ${points[points.length - 1]!.x} ${points[points.length - 1]!.y}`
            : buildOrthogonalPath(points)
        }
        fill="none"
        stroke={stroke}
        strokeWidth={selected ? 2.2 : 1.5}
        markerEnd={d.cardinality ? undefined : markerEnd}
        style={edgeStyle}
      />
      {d.cardinality && last && (
        <CrowsFootGlyph
          cardinality={d.cardinality}
          x={last.x}
          y={last.y}
          angleDeg={angleDeg}
          stroke={stroke}
        />
      )}
      {labelText && points.length > 1 && (
        <g pointerEvents="none">
          <title>{rawLabel}</title>
          <rect
            x={labelX - (labelW + 4) / 2}
            y={labelY - 8}
            width={labelW + 4}
            height={16}
            rx={4}
            fill="#FFFFFF"
            fillOpacity={0.96}
            stroke="#CBD5E1"
            strokeWidth={0.8}
          />
          <text
            x={labelX}
            y={labelY + 3.5}
            fontSize={10}
            fontWeight={500}
            textAnchor="middle"
            fill="#334155"
          >
            {labelText}
          </text>
        </g>
      )}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Canvas inner component                                             */
/* ------------------------------------------------------------------ */

function CanvasInner({
  document,
  layout,
  onSelectNode,
  onSelectGroup,
  onSelectEdge,
  onSelectionChange,
  onNodeMoved,
  onGroupMoved,
  onNodeResized,
  onNodeTransform,
  onGroupTransform,
  onRenameElement,
  onHideMiniMap,
  onConnectEdge,
  onReconnectEdge,
  resolveLink,
  onDrillDown,
  collapsedGroups,
  collapsedCounts,
  onToggleGroupCollapsed,
  fullGroups,
  playback,
  showGrid = true,
  showMiniMap = true,
  showLegend = true,
  interactionMode = 'select',
  readOnly = false,
  onZoomChange,
  className,
}: DiagramCanvasProps) {
  const { nodes, groups, edges } = layout;
  const { zoomTo, setCenter, getNodes, setViewport } = useReactFlow();
  const containerRef = useRef<HTMLDivElement>(null);
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const canvasBg = isDark ? '#111318' : TOKEN.canvasBg;
  const updateNodeInternals = useUpdateNodeInternals();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [focusIds, setFocusIds] = useState<Set<string>>(new Set());
  const [highlightEdgeIds, setHighlightEdgeIds] = useState<Set<string>>(new Set());
  const [spacePan, setSpacePan] = useState(false);
  const interactingRef = useRef(false);
  const pendingOverridesRef = useRef<
    Map<string, { x: number; y: number; width?: number; height?: number; expiresAt: number }>
  >(new Map());

  const isSequence = document?.diagram?.type === 'sequence';
  const isErd = document?.diagram?.type === 'erd';
  const isLayered = document?.diagram?.type === 'layered';
  const isUseCase = document?.diagram?.type === 'usecase';
  const effectiveMode = spacePan ? 'pan' : interactionMode;
  const canEditElements = !readOnly && effectiveMode === 'select';

  // Hold Spacebar anywhere on canvas for temporary Hand / Pan mode (Figma / Eraser convention).
  useEffect(() => {
    const isEditable = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    const onDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !e.repeat && !isEditable(e.target)) setSpacePan(true);
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePan(false);
    };
    const onBlur = () => setSpacePan(false);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  const nodeTypes = useMemo<NodeTypes>(
    () => ({
      serviceCard: ServiceCardNode,
      groupFrame: GroupFrameNode,
      erdEntity: ErdEntityNode,
      bpmnEvent: BpmnEventNode,
      bpmnGateway: BpmnGatewayNode,
      sequenceParticipant: SequenceParticipantNode,
      sequenceFragment: SequenceFragmentNode,
      useCaseActor: UseCaseActorNode,
      useCaseOval: UseCaseOvalNode,
    }),
    [],
  );
  const edgeTypes = useMemo<EdgeTypes>(() => ({ orthogonal: OrthogonalEdge }), []);

  const collapsedSet = useMemo(() => new Set(collapsedGroups ?? []), [collapsedGroups]);
  const legendItems = useMemo(() => (showLegend ? deriveLegend(document) : []), [showLegend, document]);

  const rfNodes = useMemo<Node[]>(() => {
    const collapsedSummaries: Node[] = isSequence
      ? []
      : [...collapsedSet].map((groupId) => {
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

    const handleNodeResizeCommit = (id: string, x: number, y: number, width: number, height: number) => {
      interactingRef.current = false;
      const rx = Math.round(x);
      const ry = Math.round(y);
      const rw = Math.round(width);
      const rh = Math.round(height);
      pendingOverridesRef.current.set(id, { x: rx, y: ry, width: rw, height: rh, expiresAt: Date.now() + 2500 });
      setLiveNodes((prev) =>
        prev.map((n) =>
          n.id === id
            ? { ...n, position: { x: rx, y: ry }, width: rw, height: rh, style: { ...n.style, width: rw, height: rh } }
            : n,
        ),
      );
      if (onNodeTransform) onNodeTransform(id, rx, ry, rw, rh);
      else onNodeResized?.(id, rw, rh);
    };
    const handleGroupResizeCommit = (id: string, x: number, y: number, width: number, height: number) => {
      interactingRef.current = false;
      const rx = Math.round(x);
      const ry = Math.round(y);
      const rw = Math.round(width);
      const rh = Math.round(height);
      pendingOverridesRef.current.set(id, { x: rx, y: ry, width: rw, height: rh, expiresAt: Date.now() + 2500 });
      setLiveNodes((prev) =>
        prev.map((n) =>
          n.id === id
            ? { ...n, position: { x: rx, y: ry }, width: rw, height: rh, style: { ...n.style, width: rw, height: rh } }
            : n,
        ),
      );
      onGroupTransform?.(id, rx, ry, rw, rh);
    };
    const handleCommitNodeLabel = (id: string, nextLabel: string) => {
      setEditingId(null);
      onRenameElement?.(id, false, nextLabel);
    };
    const handleCommitGroupLabel = (id: string, nextLabel: string) => {
      setEditingId(null);
      onRenameElement?.(id, true, nextLabel);
    };
    const handleCancelEdit = () => setEditingId(null);

    const groupNodes: Node[] = (document?.groups ?? []).map((docGroup, groupIdx) => {
      const laid = groups.find((g: PositionedGroup) => g.id === docGroup.id);
      const style = isLayered
        ? LAYERED_PALETTE[groupIdx % LAYERED_PALETTE.length]!
        : groupStyle(docGroup.kind);
      const isCollapsed = collapsedSet.has(docGroup.id);
      const isGroupSelected = selectedGroupId === docGroup.id;
      const width = laid?.width ?? (isCollapsed ? 220 : 148);
      const height = laid?.height ?? (isCollapsed ? 48 : 42);
      const position = laid ? { x: laid.x, y: laid.y } : { x: 0, y: 0 };
      return {
        id: docGroup.id,
        type: isSequence ? 'sequenceFragment' : 'groupFrame',
        position,
        width,
        height,
        parentId: isSequence || isLayered ? undefined : docGroup.parentId,
        expandParent: false,
        selectable: canEditElements && !isSequence,
        draggable: canEditElements && !isSequence,
        selected: isGroupSelected,
        zIndex: 0,
        data: {
          label: docGroup.label,
          groupId: docGroup.id,
          selected: isGroupSelected,
          onResizeCommit: !canEditElements || isSequence || !onGroupTransform ? undefined : handleGroupResizeCommit,
          isEditing: editingId === docGroup.id,
          onCommitLabel: handleCommitGroupLabel,
          onCancelEdit: handleCancelEdit,
          hiddenCount: isCollapsed ? collapsedCounts?.[docGroup.id] ?? 0 : 0,
          onToggle: onToggleGroupCollapsed,
        },
        style: isSequence
          ? { width, height, pointerEvents: 'none' }
          : {
              width,
              height,
              background: style.fill,
              border: `1.5px ${style.dashed ? 'dashed' : 'solid'} ${isGroupSelected ? TOKEN.selected : style.border}`,
              borderRadius: 10,
            },
      };
    });

    const leafNodes: Node[] = nodes.map((n: PositionedNode) => {
      const docNode = document?.nodes.find((nd) => nd.id === n.id);
      const isSelected = selectedIds.has(n.id);
      const playbackDimmed = focusIds.size > 0 && !focusIds.has(n.id);
      const elementType = readElementType(docNode?.variant);
      let nodeType = 'serviceCard';
      if (isSequence) nodeType = 'sequenceParticipant';
      else if (isErd) nodeType = 'erdEntity';
      else if (isUseCase && docNode) nodeType = isUseCaseActor(docNode) ? 'useCaseActor' : 'useCaseOval';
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
        draggable: canEditElements,
        zIndex: 2,
        data: {
          id: n.id,
          label: docNode?.label ?? n.id,
          subtitle: docNode?.subtitle,
          color: docNode?.color,
          shape: docNode?.shape,
          kind: docNode?.kind,
          resize: canEditElements ? onNodeResized : undefined,
          onResizeCommit: canEditElements ? handleNodeResizeCommit : undefined,
          isEditing: editingId === n.id,
          onCommitLabel: handleCommitNodeLabel,
          onCancelEdit: handleCancelEdit,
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
  }, [
    document,
    groups,
    nodes,
    selectedIds,
    selectedGroupId,
    editingId,
    collapsedSet,
    collapsedCounts,
    fullGroups,
    onToggleGroupCollapsed,
    resolveLink,
    onDrillDown,
    focusIds,
    isLayered,
    onNodeResized,
    onNodeTransform,
    onGroupTransform,
    onRenameElement,
    readOnly,
    canEditElements,
    isSequence,
    isErd,
    isUseCase,
  ]);

  // Controlled live node array so dragging and 8-handle resizing update geometry
  // and reroute connected orthogonal arrows smoothly at 60 FPS in real time,
  // while pendingOverridesRef prevents any snap-back before the async ELK worker settles
  // and preserving `measured` keeps React Flow v13 edges mounted across selection changes.
  const [liveNodes, setLiveNodes] = useState<Node[]>(rfNodes);
  useEffect(() => {
    if (interactingRef.current) return;
    const now = Date.now();
    const overrides = pendingOverridesRef.current;
    setLiveNodes((prev) => {
      const prevById = new Map(prev.map((p) => [p.id, p]));
      return rfNodes.map((n) => {
        const prevNode = prevById.get(n.id);
        const measured = prevNode?.measured ? { measured: prevNode.measured } : {};
        const ov = overrides.get(n.id);
        if (!ov) return { ...n, ...measured };
        if (ov.expiresAt < now) {
          overrides.delete(n.id);
          return { ...n, ...measured };
        }
        const posMatched = Math.abs(n.position.x - ov.x) <= 2 && Math.abs(n.position.y - ov.y) <= 2;
        const sizeMatched =
          (ov.width === undefined || Math.abs((n.width ?? 0) - ov.width) <= 2) &&
          (ov.height === undefined || Math.abs((n.height ?? 0) - ov.height) <= 2);
        if (posMatched && sizeMatched) {
          overrides.delete(n.id);
          return { ...n, ...measured };
        }
        return {
          ...n,
          ...measured,
          position: { x: ov.x, y: ov.y },
          ...(ov.width !== undefined ? { width: ov.width } : {}),
          ...(ov.height !== undefined ? { height: ov.height } : {}),
          style: {
            ...n.style,
            ...(ov.width !== undefined ? { width: ov.width } : {}),
            ...(ov.height !== undefined ? { height: ov.height } : {}),
          },
        };
      });
    });
  }, [rfNodes]);

  const handleNodesChange = useCallback((changeset: NodeChangeset<Node>) => {
    const changes = changeset.toArray();
    const anyDragging = changes.some((c) => c.type === 'position' && c.dragging === true);
    const anyResizing = changes.some((c) => c.type === 'dimensions' && c.resizing === true);
    if (anyDragging || anyResizing) interactingRef.current = true;
    const endedDrag = changes.some((c) => c.type === 'position' && c.dragging === false);
    const endedResize = changes.some((c) => c.type === 'dimensions' && c.resizing === false);
    if ((endedDrag || endedResize) && !anyDragging && !anyResizing) {
      interactingRef.current = false;
    }

    setLiveNodes((prev) => {
      const updated = changeset.applyTo(prev);
      const dimMap = new Map<string, { width: number; height: number }>();
      for (const c of changes) {
        if (c.type === 'dimensions' && c.dimensions) {
          dimMap.set(c.id, { width: c.dimensions.width, height: c.dimensions.height });
        }
      }
      if (dimMap.size === 0) return updated;
      return updated.map((n) => {
        const d = dimMap.get(n.id);
        if (!d) return n;
        return {
          ...n,
          width: d.width,
          height: d.height,
          style: { ...n.style, width: d.width, height: d.height },
        };
      });
    });
  }, []);

  const rfEdges = useMemo<Edge[]>(() => {
    // Build live root-absolute bounding boxes from liveNodes so arrows track
    // every drag/resize frame (including child nodes inside dragged groups).
    const liveById = new Map(liveNodes.map((n) => [n.id, n]));
    const layoutNodeById = new Map(nodes.map((n) => [n.id, n]));
    const layoutGroupById = new Map(groups.map((g) => [g.id, g]));
    const liveMovedIds = new Set<string>();
    const absBoxes = new Map<string, Box2D>();

    const absPosOf = (n: Node): { x: number; y: number } => {
      let x = n.position.x;
      let y = n.position.y;
      let parentId = n.parentId;
      const seen = new Set<string>();
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId);
        const parent = liveById.get(parentId);
        if (!parent) break;
        x += parent.position.x;
        y += parent.position.y;
        parentId = parent.parentId;
      }
      return { x, y };
    };

    if (!isSequence) {
      for (const g of liveNodes) {
        if (g.type !== 'groupFrame' || g.id.startsWith('__collapsed__')) continue;
        const base = layoutGroupById.get(g.id);
        if (
          base &&
          (Math.abs(g.position.x - base.x) > 0.5 ||
            Math.abs(g.position.y - base.y) > 0.5 ||
            Math.abs((g.width ?? base.width) - base.width) > 0.5 ||
            Math.abs((g.height ?? base.height) - base.height) > 0.5)
        ) {
          liveMovedIds.add(g.id);
        }
      }
      for (const n of liveNodes) {
        if (n.type === 'groupFrame' || n.type === 'sequenceFragment') continue;
        const pos = absPosOf(n);
        const base = layoutNodeById.get(n.id);
        const w = n.width ?? base?.width ?? 160;
        const h = n.height ?? base?.height ?? 58;
        absBoxes.set(n.id, { x: pos.x, y: pos.y, width: w, height: h });

        let moved =
          base !== undefined &&
          (Math.abs(n.position.x - base.x) > 0.5 ||
            Math.abs(n.position.y - base.y) > 0.5 ||
            Math.abs(w - base.width) > 0.5 ||
            Math.abs(h - base.height) > 0.5);
        if (!moved) {
          let pid = n.parentId;
          const seen = new Set<string>();
          while (pid && !seen.has(pid)) {
            seen.add(pid);
            if (liveMovedIds.has(pid)) {
              moved = true;
              break;
            }
            pid = liveById.get(pid)?.parentId;
          }
        }
        if (moved) liveMovedIds.add(n.id);
      }
    }

    const portOffsets = computeSiblingPortOffsets(edges);

    return edges.map((e) => {
      const incident = selectedIds.has(e.source) || selectedIds.has(e.target);
      const isSelected = selectedEdgeId === e.id || incident;
      const sceneHighlight = highlightEdgeIds.has(e.id);
      const highlighted = isSelected || sceneHighlight;
      const semantic = document?.edges.find((item) => item.id === e.id);
      const seqKind = isSequence ? readSequenceKind(semantic?.variant) : undefined;
      const ucRel = isUseCase ? readUseCaseRelation(semantic?.variant) : undefined;
      const dash =
        seqKind === 'reply' || ucRel === 'include' || ucRel === 'extend'
          ? 'dashed'
          : semantic?.style;
      const strokeColor =
        seqKind === 'create'
          ? TOKEN.regionBorder
          : seqKind === 'delete'
            ? TOKEN.sgBorder
            : TOKEN.connector;
      const cardinality = isErd
        ? readCardinality(semantic?.variant) ?? readCardinalityFromLabel(semantic?.label)
        : undefined;
      const defaultUcLabel = ucRel === 'include' ? '«include»' : ucRel === 'extend' ? '«extend»' : undefined;
      const edgeLabel = isSequence && !semantic?.label && e.order !== undefined
        ? `${e.order + 1}. ${seqKind ?? 'message'}`
        : semantic?.label || defaultUcLabel;

      let points = e.points;
      if (isSequence) {
        const srcLive = liveById.get(e.source);
        const tgtLive = liveById.get(e.target);
        if (srcLive && tgtLive && points.length >= 2) {
          const x1 = srcLive.position.x + (srcLive.width ?? 128) / 2;
          const x2 = tgtLive.position.x + (tgtLive.width ?? 128) / 2;
          const y = points[0]!.y;
          points =
            e.source === e.target
              ? [
                  { x: x1, y },
                  { x: x1 + 42, y },
                  { x: x1 + 42, y: y + 18 },
                  { x: x1, y: y + 18 },
                ]
              : [
                  { x: x1, y },
                  { x: x2, y },
                ];
        }
      } else if (liveMovedIds.has(e.source) || liveMovedIds.has(e.target)) {
        const srcBox = absBoxes.get(e.source);
        const tgtBox = absBoxes.get(e.target);
        if (srcBox && tgtBox) {
          if (isUseCase) {
            const clip = (fx: number, fy: number, tx: number, ty: number, box: Box2D) => {
              const cx = box.x + box.width / 2;
              const cy = box.y + box.height / 2;
              const dx = tx - fx;
              const dy = ty - fy;
              if (Math.abs(dx) < 0.001 && Math.abs(dy) < 0.001) return { x: cx, y: cy };
              const t = Math.min(
                Math.abs(dx) > 0.001 ? box.width / 2 / Math.abs(dx) : Infinity,
                Math.abs(dy) > 0.001 ? box.height / 2 / Math.abs(dy) : Infinity,
              );
              return { x: cx + dx * t, y: cy + dy * t };
            };
            const scx = srcBox.x + srcBox.width / 2;
            const scy = srcBox.y + srcBox.height / 2;
            const tcx = tgtBox.x + tgtBox.width / 2;
            const tcy = tgtBox.y + tgtBox.height / 2;
            points = [clip(scx, scy, tcx, tcy, srcBox), clip(tcx, tcy, scx, scy, tgtBox)];
          } else {
            points = routeOrthogonalConnection(srcBox, tgtBox, portOffsets.get(e.id) ?? 0);
          }
        }
      }

      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: 'orthogonal',
        markerEnd:
          semantic?.directed === false || (isUseCase && ucRel === 'association')
            ? undefined
            : isUseCase && (ucRel === 'include' || ucRel === 'extend')
              ? { type: MarkerType.Arrow, color: strokeColor, width: 16, height: 16 }
              : { type: MarkerType.ArrowClosed, color: strokeColor, width: 15, height: 15 },
        label: edgeLabel,
        data: {
          points,
          dash,
          sceneHighlight,
          reducedMotion: playback?.reducedMotion ?? false,
          cardinality,
          strokeColor,
          isSequence,
          straight: isUseCase,
        },
        selected: isSelected,
        style: highlighted
          ? { stroke: TOKEN.selected, strokeWidth: sceneHighlight ? 2.5 : 2 }
          : undefined,
        className: sceneHighlight && !playback?.reducedMotion ? 'sd-playback-edge' : undefined,
      };
    });
  }, [document, edges, nodes, groups, liveNodes, selectedIds, selectedEdgeId, highlightEdgeIds, playback, isSequence, isErd, isUseCase]);

  const handleNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      if (node.id.startsWith('__collapsed__')) return;
      if (node.type === 'groupFrame') {
        setSelectedIds(new Set());
        setSelectedEdgeId(null);
        setSelectedGroupId(node.id);
        onSelectNode?.(null);
        onSelectEdge?.(null);
        onSelectGroup?.(node.id);
        return;
      }
      const additive = event.ctrlKey || event.metaKey;
      setSelectedEdgeId(null);
      setSelectedGroupId(null);
      onSelectEdge?.(null);
      onSelectGroup?.(null);
      setSelectedIds((prev) => {
        const next = new Set(additive ? prev : []);
        if (additive && prev.has(node.id)) next.delete(node.id);
        else next.add(node.id);
        return next;
      });
      onSelectNode?.(node.id);
    },
    [onSelectNode, onSelectGroup, onSelectEdge],
  );

  const handleEdgeClick = useCallback(
    (_: React.MouseEvent, edge: Edge) => {
      setSelectedIds(new Set());
      setSelectedGroupId(null);
      onSelectNode?.(null);
      onSelectGroup?.(null);
      setSelectedEdgeId(edge.id);
      onSelectEdge?.(edge.id);
    },
    [onSelectNode, onSelectGroup, onSelectEdge],
  );

  useEffect(() => {
    onSelectionChange?.([...selectedIds]);
  }, [selectedIds, onSelectionChange]);

  const handlePaneClick = useCallback(() => {
    setSelectedIds(new Set());
    setSelectedGroupId(null);
    setSelectedEdgeId(null);
    setEditingId(null);
    onSelectNode?.(null);
    onSelectGroup?.(null);
    onSelectEdge?.(null);
  }, [onSelectNode, onSelectGroup, onSelectEdge]);

  const handleNodeDragStart = useCallback(() => {
    if (!canEditElements) return;
    interactingRef.current = true;
  }, [canEditElements]);

  const handleNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      interactingRef.current = false;
      if (!canEditElements || node.id.startsWith('__collapsed__')) return;
      const rx = Math.round(node.position.x);
      const ry = Math.round(node.position.y);
      pendingOverridesRef.current.set(node.id, {
        x: rx,
        y: ry,
        width: typeof node.width === 'number' ? node.width : undefined,
        height: typeof node.height === 'number' ? node.height : undefined,
        expiresAt: Date.now() + 2500,
      });
      setLiveNodes((prev) =>
        prev.map((n) => (n.id === node.id ? { ...n, position: { x: rx, y: ry } } : n)),
      );
      if (node.type === 'groupFrame') {
        onGroupMoved?.(node.id, rx, ry);
      } else {
        onNodeMoved?.(node.id, rx, ry);
      }
    },
    [canEditElements, onNodeMoved, onGroupMoved],
  );

  const handleNodeDoubleClick = useCallback(
    (_: unknown, node: Node) => {
      if (readOnly || node.id.startsWith('__collapsed__')) return;
      if (onRenameElement) {
        setEditingId(node.id);
      } else {
        onNodeMoved?.(node.id, Number.NaN, Number.NaN);
      }
    },
    [onNodeMoved, onRenameElement, readOnly],
  );

  const handleConnect = useCallback(
    (conn: Connection) => {
      if (readOnly || !conn.source || !conn.target) return;
      onConnectEdge?.(conn.source, conn.target);
    },
    [onConnectEdge, readOnly],
  );

  const handleReconnect = useCallback(
    (oldEdge: Edge, newConnection: Connection) => {
      if (readOnly || !newConnection.source || !newConnection.target) return;
      onReconnectEdge?.(oldEdge.id, newConnection.source, newConnection.target);
    },
    [onReconnectEdge, readOnly],
  );

  const fitCanvasView = useCallback(() => {
    const el = containerRef.current;
    const containerW = el?.clientWidth ?? 900;
    const containerH = el?.clientHeight ?? 640;

    // Prefer measured React Flow bounds; fall back to layout boxes on first frame.
    let bx = Infinity;
    let by = Infinity;
    let bx2 = -Infinity;
    let by2 = -Infinity;
    const rfNodes = getNodes();
    if (rfNodes.length > 0) {
      const b = getNodesBounds(rfNodes);
      if (b.width > 0 && b.height > 0 && Number.isFinite(b.x) && Number.isFinite(b.y)) {
        bx = b.x;
        by = b.y;
        bx2 = b.x + b.width;
        by2 = b.y + b.height;
      }
    }
    if (!Number.isFinite(bx)) {
      const groupById = new Map(groups.map((g) => [g.id, g]));
      const absOffset = (parentId?: string) => {
        let ox = 0;
        let oy = 0;
        let cursor = parentId;
        const seen = new Set<string>();
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          const g = groupById.get(cursor);
          if (!g) break;
          ox += g.x;
          oy += g.y;
          cursor = g.parentId;
        }
        return { ox, oy };
      };
      for (const g of groups) {
        const { ox, oy } = absOffset(g.parentId);
        bx = Math.min(bx, ox + g.x);
        by = Math.min(by, oy + g.y);
        bx2 = Math.max(bx2, ox + g.x + g.width);
        by2 = Math.max(by2, oy + g.y + g.height);
      }
      for (const n of nodes) {
        const { ox, oy } = absOffset(n.parentId);
        bx = Math.min(bx, ox + n.x);
        by = Math.min(by, oy + n.y);
        bx2 = Math.max(bx2, ox + n.x + n.width);
        by2 = Math.max(by2, oy + n.y + n.height);
      }
    }
    if (!Number.isFinite(bx)) return;

    const boundsW = Math.max(bx2 - bx, 1);
    const boundsH = Math.max(by2 - by, 1);
    const leftInset = readOnly ? 24 : 74;
    const rightInset = 24;
    const topInset = isLayered ? 56 : 24;
    const bottomInset = 56;
    const availW = Math.max(120, containerW - leftInset - rightInset);
    const availH = Math.max(120, containerH - topInset - bottomInset);
    const nextZoom = Math.max(0.15, Math.min(1.0, availW / boundsW, availH / boundsH));
    const x = leftInset + (availW - boundsW * nextZoom) / 2 - bx * nextZoom;
    const y = topInset + (availH - boundsH * nextZoom) / 2 - by * nextZoom;

    void setViewport({ x, y, zoom: nextZoom }, { duration: 0 });
    onZoomChange?.(nextZoom);
  }, [getNodes, groups, nodes, readOnly, isLayered, setViewport, onZoomChange]);

  // Force React Flow to measure handle bounds whenever a diagram or node set changes
  // (prevents sequence edges from skipping render on synchronous layout mount).
  // Only auto-fit when opening a diagram for the first time (not when adding/dragging nodes).
  const nodeIdsKey = useMemo(() => nodes.map((n) => n.id).join(','), [nodes]);
  const activeDiagramId = document?.diagram?.id;
  const fittedDiagramRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!nodeIdsKey) return;
    const ids = nodeIdsKey.split(',');
    const shouldFit = fittedDiagramRef.current !== activeDiagramId;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      updateNodeInternals(ids);
      if (shouldFit) {
        raf2 = requestAnimationFrame(() => {
          fittedDiagramRef.current = activeDiagramId;
          fitCanvasView();
        });
      }
    });
    return () => {
      cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [activeDiagramId, nodeIdsKey, updateNodeInternals, fitCanvasView]);

  useEffect(() => {
    const onZoom = (event: Event) => {
      const detail = (event as CustomEvent<{ factor: number }>).detail;
      if (!detail?.factor) return;
      const clamped = Math.min(2, Math.max(0.2, detail.factor));
      void zoomTo(clamped).then(() => onZoomChange?.(clamped));
    };
    const onFit = () => {
      fitCanvasView();
    };
    window.addEventListener('sd-canvas-zoom', onZoom);
    window.addEventListener('sd-canvas-fit', onFit);
    return () => {
      window.removeEventListener('sd-canvas-zoom', onZoom);
      window.removeEventListener('sd-canvas-fit', onFit);
    };
  }, [fitCanvasView, zoomTo, onZoomChange]);

  // Parent-offset-aware playback scene framing (UX-24).
  const lastPlaybackSeq = useRef<number>(-1);
  useEffect(() => {
    if (!playback || playback.seq === lastPlaybackSeq.current) return;
    lastPlaybackSeq.current = playback.seq;
    const focus = new Set(playback.focus);
    const highlight = new Set(playback.highlight);
    setFocusIds(focus);
    setHighlightEdgeIds(highlight);

    if (focus.size === 0) return;
    const allNodes = getNodes();
    const byId = new Map(allNodes.map((n) => [n.id, n]));
    const absPos = (n: Node): { x: number; y: number } => {
      let x = n.position.x;
      let y = n.position.y;
      let parentId = n.parentId;
      const seen = new Set<string>();
      while (parentId && !seen.has(parentId)) {
        seen.add(parentId);
        const parent = byId.get(parentId);
        if (!parent) break;
        x += parent.position.x;
        y += parent.position.y;
        parentId = parent.parentId;
      }
      return { x, y };
    };

    const targetNodes = allNodes.filter((n) => focus.has(n.id) && !n.id.startsWith('__collapsed__'));
    if (targetNodes.length === 0) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of targetNodes) {
      const p = absPos(n);
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + (n.width ?? 0));
      maxY = Math.max(maxY, p.y + (n.height ?? 0));
    }
    const span = Math.max(maxX - minX, maxY - minY, 1);
    const zoom = Math.min(1.5, Math.max(0.45, 560 / (span + 440)));
    // Slight downward shift keeps targets clear of bottom legend/minimap overlays.
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2 + 24 / zoom;
    void setCenter(centerX, centerY, { zoom, duration: playback.reducedMotion ? 0 : 600 }).then(() =>
      onZoomChange?.(zoom),
    );
  }, [playback, getNodes, setCenter, onZoomChange]);

  if (!document || nodes.length === 0) {
    return (
      <div
        className={className}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: TOKEN.textSecondary,
          fontSize: 13,
          fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
          background: canvasBg,
        }}
      >
        No diagram content to render.
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`${className ?? ''}${playback?.reducedMotion ? ' sd-reduced-motion' : ''}`}
      style={{ width: '100%', height: '100%', background: canvasBg, position: 'relative' }}
    >
      <ReactFlow
        nodes={liveNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        connectionMode={ConnectionMode.Loose}
        onNodesChange={handleNodesChange}
        onNodeClick={handleNodeClick}
        onEdgeClick={handleEdgeClick}
        onNodeDragStart={handleNodeDragStart}
        onNodeDragStop={handleNodeDragStop}
        onNodeDoubleClick={handleNodeDoubleClick}
        onConnect={handleConnect}
        onReconnect={handleReconnect}
        onPaneClick={handlePaneClick}
        onSelectionChange={({ nodes: selNodes }) => {
          if (effectiveMode !== 'select') return;
          const leafIds = selNodes
            .filter((n) => n.type !== 'groupFrame' && !n.id.startsWith('__collapsed__'))
            .map((n) => n.id);
          if (leafIds.length > 1) {
            setSelectedIds(new Set(leafIds));
            setSelectedGroupId(null);
            setSelectedEdgeId(null);
            onSelectNode?.(leafIds[0] ?? null);
          }
        }}
        onInit={(inst) => onZoomChange?.(inst.getZoom())}
        onMove={(_, vp) => onZoomChange?.(vp.zoom)}
        nodesDraggable={canEditElements}
        nodesConnectable={canEditElements}
        edgesReconnectable={canEditElements}
        elementsSelectable={effectiveMode === 'select'}
        selectionOnDrag={effectiveMode === 'select' && !readOnly}
        panOnDrag={readOnly || effectiveMode === 'pan' ? true : [1, 2]}
        zoomOnScroll
        zoomOnPinch
        minZoom={0.15}
        maxZoom={2.5}
        proOptions={{ hideAttribution: true }}
        className={readOnly || effectiveMode === 'pan' ? 'sd-mode-pan' : 'sd-mode-select'}
        style={{ background: canvasBg }}
      >
        {showGrid && (
          <Background
            variant={BackgroundVariant.Dots}
            color={isDark ? '#303540' : '#94A3B8'}
            gap={20}
            size={1.6}
          />
        )}
        {showMiniMap && (
          <MiniMap
            pannable
            zoomable
            style={{ width: 112, height: 72 }}
            bgColor={isDark ? 'rgba(20,22,26,0.72)' : 'rgba(255,255,255,0.45)'}
            maskColor={isDark ? 'rgba(17,19,24,0.48)' : 'rgba(148, 163, 184, 0.18)'}
            nodeColor={(node) =>
              node.type === 'groupFrame' || node.type === 'sequenceFragment'
                ? 'rgba(148, 118, 223, 0.45)'
                : isDark ? '#94A3B8' : '#64748B'
            }
            nodeStrokeWidth={1}
            ariaLabel="Diagram minimap"
          />
        )}
      </ReactFlow>
      {showMiniMap && onHideMiniMap && (
        <button
          type="button"
          onClick={onHideMiniMap}
          title="Dismiss minimap"
          aria-label="Dismiss minimap"
          className="absolute bottom-[110px] right-[18px] z-20 w-4 h-4 rounded-full bg-white/90 dark:bg-slate-800/90 border border-slate-200/80 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white shadow-sm flex items-center justify-center text-[10px] leading-none"
        >
          ×
        </button>
      )}
      {legendItems.length > 0 && (
        <div
          data-testid="diagram-legend"
          aria-label="Diagram legend"
          className="lg-pill absolute bottom-3 left-3.5 z-10 flex flex-wrap items-center gap-3 rounded-full px-3.5 py-1.5 text-[11px] text-slate-700 dark:text-slate-200 pointer-events-none max-w-[calc(100%-220px)]"
        >
          <span className="font-semibold text-slate-800">Legend:</span>
          {legendItems.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              {item.kind === 'line' && (
                <svg width="18" height="8" aria-hidden="true">
                  <line
                    x1="0"
                    y1="4"
                    x2="18"
                    y2="4"
                    stroke={item.stroke}
                    strokeWidth="2"
                    strokeDasharray={item.dashed ? '4 2' : undefined}
                  />
                </svg>
              )}
              {item.kind === 'circle' && (
                <svg width="12" height="12" aria-hidden="true">
                  <circle
                    cx="6"
                    cy="6"
                    r="4.5"
                    fill={item.fill ?? TOKEN.nodeFill}
                    stroke={item.stroke}
                    strokeWidth={item.strokeWidth ?? 1.5}
                  />
                </svg>
              )}
              {item.kind === 'diamond' && (
                <svg width="12" height="12" aria-hidden="true">
                  <path
                    d="M6 1 L11 6 L6 11 L1 6 Z"
                    fill={item.fill ?? TOKEN.vpcFill}
                    stroke={item.stroke}
                    strokeWidth="1.5"
                  />
                </svg>
              )}
              {item.kind === 'box' && (
                <span
                  aria-hidden="true"
                  style={{
                    display: 'inline-block',
                    width: 14,
                    height: 10,
                    borderRadius: 3,
                    background: item.fill ?? TOKEN.nodeFill,
                    border: `1.5px ${item.dashed ? 'dashed' : 'solid'} ${item.stroke}`,
                  }}
                />
              )}
              <span>{item.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function DiagramCanvas(props: DiagramCanvasProps) {
  const {
    streamingElements: _streamingElements,
    streamingCursorPosition: _streamingCursorPosition,
    streamingIsComplete: _streamingIsComplete,
    layered3d: layered3dProp,
    onLayered3dChange,
    ...rest
  } = props;
  void _streamingElements;
  void _streamingCursorPosition;
  void _streamingIsComplete;

  const [internal3d, setInternal3d] = useState(false);
  const [selected3dNodeId, setSelected3dNodeId] = useState<string | null>(null);
  const [selected3dGroupId, setSelected3dGroupId] = useState<string | null>(null);
  const [selected3dEdgeId, setSelected3dEdgeId] = useState<string | null>(null);

  const isLayered = rest.document?.diagram?.type === 'layered';
  const isLayered3d = isLayered && (layered3dProp ?? internal3d);
  const setLayered3d = (next: boolean) => {
    if (onLayered3dChange) onLayered3dChange(next);
    else setInternal3d(next);
  };

  const viewToggle = isLayered ? (
    <div
      data-testid="layered-view-toggle"
      className="lg-pill lg-segmented absolute top-3 right-3 z-30 inline-flex items-center gap-0.5 rounded-full p-0.5"
    >
      <button
        type="button"
        aria-pressed={!isLayered3d}
        onClick={() => setLayered3d(false)}
        className={`px-3 py-1 rounded-full text-xs font-semibold transition ${
          !isLayered3d ? 'lg-seg-active' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        2D
      </button>
      <button
        type="button"
        aria-pressed={isLayered3d}
        onClick={() => setLayered3d(true)}
        className={`px-3 py-1 rounded-full text-xs font-semibold transition ${
          isLayered3d ? 'lg-seg-active' : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        3D
      </button>
    </div>
  ) : null;

  if (isLayered3d && rest.document) {
    return (
      <div className="relative w-full h-full">
        <Layered3DCanvas
          document={rest.document}
          readOnly={rest.readOnly}
          showGrid={rest.showGrid}
          showLegend={rest.showLegend !== false}
          selectedNodeId={selected3dNodeId}
          selectedGroupId={selected3dGroupId}
          selectedEdgeId={selected3dEdgeId}
          onSelectNode={(nid) => {
            setSelected3dNodeId(nid);
            rest.onSelectNode?.(nid);
          }}
          onSelectGroup={(gid) => {
            setSelected3dGroupId(gid);
            rest.onSelectGroup?.(gid);
          }}
          onSelectEdge={(eid) => {
            setSelected3dEdgeId(eid);
            rest.onSelectEdge?.(eid);
          }}
          onSelectionChange={rest.onSelectionChange}
          onRenameElement={rest.onRenameElement}
          onZoomChange={rest.onZoomChange}
          playback={rest.playback}
          className={rest.className}
        />
        {viewToggle}
      </div>
    );
  }

  return (
    <div className="relative w-full h-full">
      <ReactFlowProvider>
        <CanvasInner {...rest} />
      </ReactFlowProvider>
      {viewToggle}
    </div>
  );
}
