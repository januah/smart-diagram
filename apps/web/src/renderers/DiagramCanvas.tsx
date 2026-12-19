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
  ConnectionMode,
  MiniMap,
  useReactFlow,
  MarkerType,
  NodeResizeControl,
  Handle,
  Position,
  type Connection,
  type Edge,
  type EdgeProps,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { Cardinality, DiagramDocument } from '@smart-diagram/shared';
import {
  readCardinality,
  readElementType,
  readFields,
  readGatewayDirection,
  readSequenceKind,
} from '@smart-diagram/shared';
import type { LayoutResult, PositionedGroup, PositionedNode } from './useElkLayout';
import { SEQ_HEADER_H } from './useElkLayout';
import { IconGlyph } from '../components/IconGlyph';
import type { StreamingElement } from '../utils/streamingParser';
import { StreamingCanvas } from './StreamingCanvas';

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
  onSelectEdge?: (edgeId: string | null) => void;
  onSelectionChange?: (nodeIds: string[]) => void;
  onNodeMoved?: (nodeId: string, x: number, y: number) => void;
  onNodeResized?: (nodeId: string, width: number, height: number) => void;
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
  /** Disable direct editing (used in Present mode). */
  readOnly?: boolean;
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
  resize?: (id: string, width: number, height: number) => void;
  id?: string;
  label: string;
  subtitle?: string;
  icon?: string;
  selected: boolean;
  linkedTo?: string;
  onDrillDown?: (nodeId: string, linkedDiagramId: string) => void;
}

function NodeHandles({ selected }: { selected: boolean }) {
  const style: CSSProperties = {
    opacity: selected ? 0.95 : 0.4,
    width: 7,
    height: 7,
    background: selected ? TOKEN.selected : TOKEN.connector,
    border: '1px solid #fff',
  };
  return (
    <>
      <Handle id="l-in" type="target" position={Position.Left} style={style} />
      <Handle id="l-out" type="source" position={Position.Right} style={style} />
      <Handle id="t-in" type="target" position={Position.Top} style={style} />
      <Handle id="b-in" type="source" position={Position.Bottom} style={style} />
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
  const style: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    background: d.color ?? TOKEN.nodeFill,
    border: `1px solid ${d.selected ? TOKEN.selected : TOKEN.nodeBorder}`,
    borderRadius: d.shape === 'pill' ? 999 : d.shape === 'rectangle' ? 0 : 8,
    padding: '6px 10px',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    gap: 2,
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    fontSize: 12,
    lineHeight: 1.25,
    boxShadow: d.selected ? `0 0 0 2px ${TOKEN.selected}33` : 'none',
    overflow: 'hidden',
    position: 'relative',
  };
  return (
    <>
      {d.selected && d.resize && (
        <NodeResizeControl
          position="bottom-right"
          minWidth={80}
          minHeight={40}
          onResizeEnd={(_, size) => d.resize?.(d.id!, Math.round(size.width), Math.round(size.height))}
        />
      )}
      <div style={style} title={d.label} data-node-id={d.id} data-icon={d.icon ?? undefined}>
        <NodeHandles selected={d.selected} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          {d.icon && <IconGlyph iconId={d.icon} size={16} color={TOKEN.selected} />}
          <div
            style={{
              fontWeight: 600,
              color: TOKEN.textPrimary,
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
        </div>
        {d.subtitle && (
          <div
            style={{
              color: TOKEN.textSecondary,
              fontSize: 10,
              whiteSpace: 'nowrap',
              textOverflow: 'ellipsis',
              overflow: 'hidden',
            }}
          >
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
    padding: '8px 12px 12px 12px',
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    fontSize: 12,
    fontWeight: 600,
    color: '#1F2937',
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
          <span style={{ background: '#FFFFFFCC', padding: '0 4px', borderRadius: 3 }}>{d.label}</span>
        </span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sequence diagram components (FR-11 / UX-16)                        */
/* ------------------------------------------------------------------ */

function SequenceParticipantNode({ data }: NodeProps) {
  const d = data as unknown as LeafData;
  return (
    <div
      style={{ width: '100%', height: '100%', position: 'relative', pointerEvents: 'none' }}
      data-type="sequence-participant"
      data-node-id={d.id}
    >
      <div
        style={{
          pointerEvents: 'auto',
          height: SEQ_HEADER_H,
          boxSizing: 'border-box',
          background: d.color ?? TOKEN.nodeFill,
          border: `1px solid ${d.selected ? TOKEN.selected : TOKEN.nodeBorder}`,
          borderRadius: 8,
          padding: '6px 8px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          textAlign: 'center',
          boxShadow: d.selected ? `0 0 0 2px ${TOKEN.selected}33` : 'none',
          fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
          position: 'relative',
        }}
        title={d.label}
      >
        <NodeHandles selected={d.selected} />
        <div style={{ fontSize: 12, fontWeight: 600, color: TOKEN.textPrimary, lineHeight: 1.2 }}>{d.label}</div>
        {d.subtitle && (
          <div style={{ fontSize: 10, color: TOKEN.textSecondary, marginTop: 2 }}>{d.subtitle}</div>
        )}
        <LinkBadge nodeId={d.id} linkedTo={d.linkedTo} onDrillDown={d.onDrillDown} />
      </div>
      <div
        data-part="lifeline"
        style={{
          position: 'absolute',
          top: SEQ_HEADER_H,
          bottom: 0,
          left: '50%',
          width: 0,
          borderLeft: `1.5px dashed ${TOKEN.connector}`,
        }}
      />
    </div>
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
      {d.selected && d.resize && (
        <NodeResizeControl
          position="bottom-right"
          minWidth={120}
          minHeight={60}
          onResizeEnd={(_, size) => d.resize?.(d.id!, Math.round(size.width), Math.round(size.height))}
        />
      )}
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
                fontSize: 11,
                padding: '2px 10px',
                color: f.key === 'foreign' ? TOKEN.textPrimary : TOKEN.textSecondary,
                fontWeight: f.key === 'foreign' ? 600 : 400,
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
      {d.selected && d.resize && (
        <NodeResizeControl
          position="bottom-right"
          minWidth={40}
          minHeight={40}
          onResizeEnd={(_, size) => d.resize?.(d.id!, Math.round(size.width), Math.round(size.height))}
        />
      )}
      <div style={style} title={d.label} data-type="bpmn-event" data-node-id={d.id}>
        <NodeHandles selected={d.selected} />
        <span
          style={{
            position: 'absolute',
            top: 'calc(100% + 4px)',
            left: '50%',
            transform: 'translateX(-50%)',
            whiteSpace: 'nowrap',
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
      {d.selected && d.resize && (
        <NodeResizeControl
          position="bottom-right"
          minWidth={44}
          minHeight={44}
          onResizeEnd={(_, size) => d.resize?.(d.id!, Math.round(size.width), Math.round(size.height))}
        />
      )}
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

/* ------------------------------------------------------------------ */
/* Custom orthogonal & typed edge component                           */
/* ------------------------------------------------------------------ */

function buildOrthogonalPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  const [head, ...rest] = points;
  let path = `M ${head.x} ${head.y}`;
  let cursor = head;
  for (const p of rest) {
    if (p.x !== cursor.x && p.y !== cursor.y) {
      path += ` L ${p.x} ${cursor.y}`;
    }
    path += ` L ${p.x} ${p.y}`;
    cursor = p;
  }
  return path;
}

function findPathMidpoint(points: { x: number; y: number }[]): { x: number; y: number } {
  if (points.length < 2) return { x: 0, y: 0 };
  let totalLength = 0;
  const segmentLengths: number[] = [];
  for (let i = 1; i < points.length; i++) {
    const len = Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
    segmentLengths.push(len);
    totalLength += len;
  }
  const halfLength = totalLength / 2;
  let accumulated = 0;
  for (let i = 0; i < segmentLengths.length; i++) {
    if (accumulated + segmentLengths[i] >= halfLength) {
      const remaining = halfLength - accumulated;
      const ratio = segmentLengths[i] > 0 ? remaining / segmentLengths[i] : 0;
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * ratio,
        y: points[i].y + (points[i + 1].y - points[i].y) * ratio,
      };
    }
    accumulated += segmentLengths[i];
  }
  return points[points.length - 1];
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
}

function OrthogonalEdge(props: EdgeProps) {
  const { id, source, target, data, style: edgeStyle, selected, markerEnd, label } = props;
  const d = (data as CustomEdgeData | undefined) ?? {};
  const points = d.points ?? [];
  const sceneHighlight = d.sceneHighlight === true;
  const stroke = selected ? TOKEN.selected : d.strokeColor ?? TOKEN.connector;
  const midPoint = findPathMidpoint(points);
  const labelText = typeof label === 'string' ? label : undefined;
  const labelW = labelText ? Math.max(labelText.length * 6.2 + 10, 24) : 0;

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
        strokeDasharray={d.dash === 'dashed' ? '6 4' : d.dash === 'dotted' ? '2 3' : undefined}
        d={buildOrthogonalPath(points)}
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
          <rect
            x={midPoint.x - labelW / 2}
            y={midPoint.y - (d.isSequence ? 18 : 16)}
            width={labelW}
            height={14}
            rx={3}
            fill="#FFFFFF"
            fillOpacity={0.94}
          />
          <text
            x={midPoint.x}
            y={midPoint.y - (d.isSequence ? 8 : 6)}
            fontSize={10}
            fontWeight={500}
            textAnchor="middle"
            fill={TOKEN.textPrimary}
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
  onSelectEdge,
  onSelectionChange,
  onNodeMoved,
  onNodeResized,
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
  readOnly = false,
  onZoomChange,
  className,
}: DiagramCanvasProps) {
  const { nodes, groups, edges } = layout;
  const { fitView, zoomTo, setCenter, getNodes, getZoom } = useReactFlow();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [focusIds, setFocusIds] = useState<Set<string>>(new Set());
  const [highlightEdgeIds, setHighlightEdgeIds] = useState<Set<string>>(new Set());

  const isSequence = document?.diagram?.type === 'sequence';
  const isErd = document?.diagram?.type === 'erd';

  const nodeTypes = useMemo<NodeTypes>(
    () => ({
      serviceCard: ServiceCardNode,
      groupFrame: GroupFrameNode,
      erdEntity: ErdEntityNode,
      bpmnEvent: BpmnEventNode,
      bpmnGateway: BpmnGatewayNode,
      sequenceParticipant: SequenceParticipantNode,
      sequenceFragment: SequenceFragmentNode,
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

    const groupNodes: Node[] = (document?.groups ?? []).map((docGroup) => {
      const laid = groups.find((g: PositionedGroup) => g.id === docGroup.id);
      const style = groupStyle(docGroup.kind);
      const isCollapsed = collapsedSet.has(docGroup.id);
      const width = laid?.width ?? (isCollapsed ? 220 : 0);
      const height = laid?.height ?? (isCollapsed ? 48 : 0);
      const position = laid ? { x: laid.x, y: laid.y } : { x: 0, y: 0 };
      return {
        id: docGroup.id,
        type: isSequence ? 'sequenceFragment' : 'groupFrame',
        position,
        width,
        height,
        parentId: isSequence ? undefined : docGroup.parentId,
        expandParent: false,
        selectable: false,
        draggable: false,
        data: {
          label: docGroup.label,
          groupId: docGroup.id,
          hiddenCount: isCollapsed ? collapsedCounts?.[docGroup.id] ?? 0 : 0,
          onToggle: onToggleGroupCollapsed,
        },
        style: isSequence
          ? { width, height, pointerEvents: 'none' }
          : {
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
      const playbackDimmed = focusIds.size > 0 && !focusIds.has(n.id);
      const elementType = readElementType(docNode?.variant);
      let nodeType = 'serviceCard';
      if (isSequence) nodeType = 'sequenceParticipant';
      else if (isErd) nodeType = 'erdEntity';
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
        draggable: !readOnly && !isSequence,
        data: {
          id: n.id,
          label: docNode?.label ?? n.id,
          subtitle: docNode?.subtitle,
          color: docNode?.color,
          shape: docNode?.shape,
          resize: readOnly || isSequence ? undefined : onNodeResized,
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
    collapsedSet,
    collapsedCounts,
    fullGroups,
    onToggleGroupCollapsed,
    resolveLink,
    onDrillDown,
    focusIds,
    onNodeResized,
    readOnly,
    isSequence,
    isErd,
  ]);

  const rfEdges = useMemo<Edge[]>(() => {
    return edges.map((e) => {
      const incident = selectedIds.has(e.source) || selectedIds.has(e.target);
      const isSelected = selectedEdgeId === e.id || incident;
      const sceneHighlight = highlightEdgeIds.has(e.id);
      const highlighted = isSelected || sceneHighlight;
      const semantic = document?.edges.find((item) => item.id === e.id);
      const seqKind = isSequence ? readSequenceKind(semantic?.variant) : undefined;
      const dash = seqKind === 'reply' ? 'dashed' : semantic?.style;
      const strokeColor =
        seqKind === 'create'
          ? TOKEN.regionBorder
          : seqKind === 'delete'
            ? TOKEN.sgBorder
            : TOKEN.connector;
      const cardinality = isErd
        ? readCardinality(semantic?.variant) ?? readCardinalityFromLabel(semantic?.label)
        : undefined;
      const edgeLabel = isSequence && !semantic?.label && e.order !== undefined
        ? `${e.order + 1}. ${seqKind ?? 'message'}`
        : semantic?.label;

      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: 'orthogonal',
        markerEnd:
          semantic?.directed === false
            ? undefined
            : { type: MarkerType.ArrowClosed, color: strokeColor },
        label: edgeLabel,
        data: {
          points: e.points,
          dash,
          sceneHighlight,
          reducedMotion: playback?.reducedMotion ?? false,
          cardinality,
          strokeColor,
          isSequence,
        },
        selected: isSelected,
        style: highlighted
          ? { stroke: TOKEN.selected, strokeWidth: sceneHighlight ? 2.5 : 2 }
          : undefined,
        className: sceneHighlight && !playback?.reducedMotion ? 'sd-playback-edge' : undefined,
      };
    });
  }, [document, edges, selectedIds, selectedEdgeId, highlightEdgeIds, playback, isSequence, isErd]);

  const handleNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => {
      const additive = event.ctrlKey || event.metaKey;
      setSelectedEdgeId(null);
      onSelectEdge?.(null);
      setSelectedIds((prev) => {
        const next = new Set(additive ? prev : []);
        if (additive && prev.has(node.id)) next.delete(node.id);
        else next.add(node.id);
        return next;
      });
      onSelectNode?.(node.id);
    },
    [onSelectNode, onSelectEdge],
  );

  const handleEdgeClick = useCallback(
    (_: React.MouseEvent, edge: Edge) => {
      setSelectedIds(new Set());
      onSelectNode?.(null);
      setSelectedEdgeId(edge.id);
      onSelectEdge?.(edge.id);
    },
    [onSelectNode, onSelectEdge],
  );

  useEffect(() => {
    onSelectionChange?.([...selectedIds]);
  }, [selectedIds, onSelectionChange]);

  const handlePaneClick = useCallback(() => {
    setSelectedIds(new Set());
    setSelectedEdgeId(null);
    onSelectNode?.(null);
    onSelectEdge?.(null);
  }, [onSelectNode, onSelectEdge]);

  const handleNodeDragStop = useCallback(
    (_: unknown, node: Node) => {
      onNodeMoved?.(node.id, node.position.x, node.position.y);
    },
    [onNodeMoved],
  );

  const handleNodeDoubleClick = useCallback(
    (_: unknown, node: Node) => {
      if (readOnly) return;
      onNodeMoved?.(node.id, Number.NaN, Number.NaN);
    },
    [onNodeMoved, readOnly],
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

  useEffect(() => {
    const onZoom = (event: Event) => {
      const detail = (event as CustomEvent<{ factor: number }>).detail;
      if (!detail?.factor) return;
      const clamped = Math.min(2, Math.max(0.2, detail.factor));
      void zoomTo(clamped).then(() => onZoomChange?.(clamped));
    };
    const onFit = () => {
      void fitView({ padding: 0.15 }).then(() => onZoomChange?.(getZoom()));
    };
    window.addEventListener('sd-canvas-zoom', onZoom);
    window.addEventListener('sd-canvas-fit', onFit);
    return () => {
      window.removeEventListener('sd-canvas-zoom', onZoom);
      window.removeEventListener('sd-canvas-fit', onFit);
    };
  }, [fitView, zoomTo, getZoom, onZoomChange]);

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
          background: TOKEN.canvasBg,
        }}
      >
        No diagram content to render.
      </div>
    );
  }

  return (
    <div
      className={`${className ?? ''}${playback?.reducedMotion ? ' sd-reduced-motion' : ''}`}
      style={{ width: '100%', height: '100%', background: TOKEN.canvasBg, position: 'relative' }}
    >
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        connectionMode={ConnectionMode.Loose}
        onNodeClick={handleNodeClick}
        onEdgeClick={handleEdgeClick}
        onNodeDragStop={handleNodeDragStop}
        onNodeDoubleClick={handleNodeDoubleClick}
        onConnect={handleConnect}
        onReconnect={handleReconnect}
        onPaneClick={handlePaneClick}
        onInit={(inst) => onZoomChange?.(inst.getZoom())}
        onMove={(_, vp) => onZoomChange?.(vp.zoom)}
        nodesConnectable={!readOnly && !isSequence}
        edgesReconnectable={!readOnly && !isSequence}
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
              node.type === 'groupFrame' || node.type === 'sequenceFragment'
                ? TOKEN.vpcBorder
                : TOKEN.connector
            }
            nodeStrokeWidth={2}
            ariaLabel="Diagram minimap"
          />
        )}
      </ReactFlow>
      {legendItems.length > 0 && (
        <div
          data-testid="diagram-legend"
          aria-label="Diagram legend"
          className="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-[11px] text-slate-700 shadow-sm pointer-events-none max-w-[calc(100%-220px)]"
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
    streamingElements,
    streamingCursorPosition,
    streamingIsComplete,
    ...rest
  } = props;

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
