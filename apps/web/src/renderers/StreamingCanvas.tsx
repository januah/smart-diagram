/**
 * StreamingCanvas.tsx — Progressive live diagram renderer (UX-16, Eraser-inspired).
 *
 * Unlike the earlier overlay that looked up node IDs inside the OLD document's
 * layout (dropping 100% of newly generated elements), this canvas constructs a
 * live partial DiagramDocument directly from the streamed groups/nodes/edges,
 * renders an instant topological fallback layout on frame 0, upgrades seamlessly
 * to real ELK geometry whenever a new complete object arrives, and displays a
 * sleek Eraser.io-style bottom status pill with Stop control.
 */
import { useEffect, useMemo } from 'react';
import type { CSSProperties } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  MarkerType,
  useReactFlow,
  type Edge,
  type EdgeProps,
  type EdgeTypes,
  type Node,
  type NodeProps,
  type NodeTypes,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  findIcon,
  resolveNodeIcon,
  type DiagramDocument,
  type DiagramType,
  type DocumentEdge,
  type DocumentGroup,
  type DocumentNode,
} from '@smart-diagram/shared';
import type { StreamingElement } from '../utils/streamingParser';
import { IconGlyph } from '../components/IconGlyph';
import { buildOrthogonalPath, findPathMidpoint, GroupFrameNode } from './DiagramCanvas';
import { semanticCardStyle } from './nodeStyles';
import { useElkLayout, type LayoutResult } from './useElkLayout';
import { useTheme } from '../components/ThemeContext';

const TOKEN = {
  canvasBg: '#FFFFFF',
  canvasGrid: '#F1F5F9',
  regionFill: '#F3FBFA',
  regionBorder: '#54B8AD',
  vpcFill: '#F4F0FF',
  vpcBorder: '#9476DF',
  subnetPrivFill: '#E9F7F7',
  subnetPrivBorder: '#48A7A9',
  sgBorder: '#D77A9D',
  connector: '#82909C',
  selected: '#2563EB',
} as const;

export interface StreamingCanvasProps {
  streamingElements: StreamingElement[];
  streamingCursorPosition: number;
  streamingIsComplete: boolean;
  /** Live structured objects parsed from the stream. */
  groups?: DocumentGroup[];
  nodes?: DocumentNode[];
  edges?: DocumentEdge[];
  diagramType?: DiagramType;
  statusHint?: string;
  stage?: string;
  charCount?: number;
  onCancel?: () => void;
  /** Kept optional for backwards compatibility with older callers. */
  layout?: LayoutResult;
  showGrid?: boolean;
  showMiniMap?: boolean;
  cursorLabel?: string;
  hudLabel?: string;
  className?: string;
}

function groupStyle(kind: string): { fill: string; border: string; dashed: boolean } {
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

interface StreamingNodeData {
  label: string;
  subtitle?: string;
  kind?: string;
  icon?: string;
  color?: string;
  shape?: string;
  isNewest: boolean;
}

function StreamingCardNode({ data }: NodeProps) {
  const d = data as unknown as StreamingNodeData;
  const role = semanticCardStyle(d.kind, d.label, d.subtitle);
  const resolvedIcon = resolveNodeIcon(d.icon, d.kind, d.label, d.subtitle) ?? role.defaultIcon;
  const isBrandIcon = Boolean(findIcon(resolvedIcon)?.svgContent);
  const wrapper: CSSProperties = {
    width: '100%',
    height: '100%',
    boxSizing: 'border-box',
    background: d.color ?? role.bg,
    border: `1.25px ${role.borderStyle} ${d.isNewest ? TOKEN.selected : role.border}`,
    borderRadius: d.shape === 'pill' ? 999 : d.shape === 'rectangle' ? 0 : 8,
    padding: '8px 12px',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
    fontSize: 12,
    lineHeight: 1.25,
    boxShadow: d.isNewest
      ? `0 0 0 3px ${TOKEN.selected}26, 0 2px 8px rgba(37, 99, 235, 0.14)`
      : '0 1px 2px rgba(15, 23, 42, 0.05)',
    overflow: 'hidden',
    transition: 'box-shadow 250ms ease, border-color 250ms ease',
    animation: 'sd-stream-pop 240ms ease-out',
  };

  return (
    <div style={wrapper} data-streaming-node={d.label}>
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
        {d.subtitle && (
          <div style={{ color: '#64748B', fontSize: 10.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {d.subtitle}
          </div>
        )}
      </div>
    </div>
  );
}

function StreamingEdgeComponent(props: EdgeProps) {
  const { id, data, markerEnd, label } = props;
  const d = (data as { points?: { x: number; y: number }[]; dash?: string; isNewest?: boolean } | undefined) ?? {};
  const points = d.points ?? [];
  const stroke = d.isNewest ? TOKEN.selected : TOKEN.connector;
  const labelText = typeof label === 'string' ? label : undefined;
  const labelW = labelText ? Math.max(labelText.length * 6.2 + 12, 24) : 0;
  const mid = findPathMidpoint(points);

  return (
    <g data-streaming-edge={id} style={{ animation: 'sd-stream-pop 200ms ease-out' }}>
      <path
        d={buildOrthogonalPath(points)}
        fill="none"
        stroke={stroke}
        strokeWidth={d.isNewest ? 2 : 1.5}
        strokeDasharray={d.dash === 'dashed' ? '6 4' : d.dash === 'dotted' ? '2 3' : undefined}
        markerEnd={markerEnd}
      />
      {labelText && points.length > 1 && (
        <g pointerEvents="none">
          <rect
            x={mid.x - (labelW + 4) / 2}
            y={mid.y - 8}
            width={labelW + 4}
            height={16}
            rx={4}
            fill="#FFFFFF"
            stroke="#E2E8F0"
            strokeWidth={0.8}
          />
          <text x={mid.x} y={mid.y + 3.5} fontSize={10} fontWeight={500} textAnchor="middle" fill="#334155">
            {labelText}
          </text>
        </g>
      )}
    </g>
  );
}

/** Instant zero-latency fallback layout so streamed nodes appear on frame 0 before ELK resolves. */
function buildInstantFallbackLayout(nodes: DocumentNode[], edges: DocumentEdge[]): LayoutResult {
  const colW = 220;
  const rowH = 92;
  const cardW = 160;
  const cardH = 58;
  const incoming = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const n of nodes) incoming.set(n.id, 0);
  for (const e of edges) {
    if (!incoming.has(e.source) || !incoming.has(e.target)) continue;
    adj.set(e.source, [...(adj.get(e.source) ?? []), e.target]);
    incoming.set(e.target, (incoming.get(e.target) ?? 0) + 1);
  }

  const rank = new Map<string, number>();
  const queue: string[] = [];
  for (const n of nodes) {
    if ((incoming.get(n.id) ?? 0) === 0) {
      rank.set(n.id, 0);
      queue.push(n.id);
    }
  }
  let bfsSteps = 0;
  const maxSteps = Math.max(64, nodes.length * 8);
  while (queue.length > 0 && bfsSteps++ < maxSteps) {
    const cur = queue.shift()!;
    const r = rank.get(cur) ?? 0;
    const nextRank = Math.min(r + 1, 6);
    for (const next of adj.get(cur) ?? []) {
      if ((rank.get(next) ?? -1) < nextRank) {
        rank.set(next, nextRank);
        queue.push(next);
      }
    }
  }

  const rowsByCol = new Map<number, number>();
  const posNodes = nodes.map((n, idx) => {
    const col = rank.get(n.id) ?? Math.floor(idx / 3);
    const row = rowsByCol.get(col) ?? 0;
    rowsByCol.set(col, row + 1);
    return {
      id: n.id,
      x: 40 + col * colW,
      y: 40 + row * rowH,
      width: cardW,
      height: cardH,
    };
  });

  const posById = new Map(posNodes.map((n) => [n.id, n]));
  const posEdges = edges
    .filter((e) => posById.has(e.source) && posById.has(e.target))
    .map((e) => {
      const s = posById.get(e.source)!;
      const t = posById.get(e.target)!;
      const p1 = { x: s.x + s.width, y: s.y + s.height / 2 };
      const p2 = { x: t.x, y: t.y + t.height / 2 };
      const midX = (p1.x + p2.x) / 2;
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        points: [p1, { x: midX, y: p1.y }, { x: midX, y: p2.y }, p2],
      };
    });

  return { nodes: posNodes, groups: [], edges: posEdges, width: 800, height: 500 };
}

function AutoFitOnGrowth({ signature }: { signature: string }) {
  const { fitView } = useReactFlow();
  useEffect(() => {
    const t = setTimeout(() => {
      void fitView({ padding: 0.22, duration: 280 });
    }, 60);
    return () => clearTimeout(t);
  }, [signature, fitView]);
  return null;
}

const STREAMING_STYLES = `
@keyframes sd-stream-pop {
  from { opacity: 0; transform: scale(0.96); }
  to { opacity: 1; transform: scale(1); }
}
@keyframes sd-stream-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.85); }
}
`;

export function StreamingHudPill({
  label,
  statusHint,
  groupCount,
  nodeCount,
  edgeCount,
  onCancel,
}: {
  label: string;
  statusHint: string;
  groupCount: number;
  nodeCount: number;
  edgeCount: number;
  onCancel?: () => void;
}) {
  const counts: string[] = [];
  if (groupCount > 0) counts.push(`${groupCount} group${groupCount === 1 ? '' : 's'}`);
  if (nodeCount > 0) counts.push(`${nodeCount} node${nodeCount === 1 ? '' : 's'}`);
  if (edgeCount > 0) counts.push(`${edgeCount} link${edgeCount === 1 ? '' : 's'}`);

  const pct = edgeCount > 0 ? 86 : nodeCount > 0 ? Math.min(78, 42 + nodeCount * 6) : groupCount > 0 ? 34 : 18;

  return (
    <div className="absolute bottom-4 inset-x-0 z-20 flex justify-center pointer-events-none px-4">
    <div
      data-testid="streaming-hud"
      role="status"
      aria-live="polite"
      className="lg-pill lg-spring-in pointer-events-auto flex flex-col gap-1.5 rounded-2xl px-4 py-2 text-xs text-slate-700 max-w-[92%]"
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className="w-2.5 h-2.5 rounded-full bg-blue-600 shrink-0"
          style={{ animation: 'sd-stream-pulse 1.1s ease-in-out infinite' }}
        />
        <span className="font-semibold text-slate-900 shrink-0">{label}</span>
        {statusHint && <span className="text-slate-500 truncate">{statusHint}</span>}
        {counts.length > 0 && (
          <span className="text-[11px] text-slate-500 bg-slate-100 rounded-full px-2 py-0.5 shrink-0">
            {counts.join(' · ')}
          </span>
        )}
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="ml-1 inline-flex items-center gap-1 rounded-full bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-700 shrink-0"
            title="Stop generation"
          >
            <span className="inline-block w-2 h-2 bg-white rounded-[1px]" aria-hidden="true" />
            Stop
          </button>
        )}
      </div>
      <div className="lg-progress-bar w-full" aria-hidden="true">
        <div className="lg-progress-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
    </div>
  );
}

function StreamingCanvasInner({
  streamingElements,
  groups: propGroups,
  nodes: propNodes,
  edges: propEdges,
  diagramType,
  statusHint,
  stage,
  onCancel,
  showGrid = true,
  hudLabel = 'Drawing…',
  className = '',
}: StreamingCanvasProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const canvasBg = isDark ? '#111318' : TOKEN.canvasBg;
  // Derive nodes/edges from streamingElements if caller didn't pass structured arrays.
  const nodes = useMemo<DocumentNode[]>(() => {
    if (propNodes) return propNodes;
    return streamingElements
      .filter((e) => e.type === 'node')
      .map((e) => e.content as DocumentNode);
  }, [propNodes, streamingElements]);

  const edges = useMemo<DocumentEdge[]>(() => {
    if (propEdges) return propEdges;
    return streamingElements
      .filter((e) => e.type === 'edge')
      .map((e) => e.content as DocumentEdge);
  }, [propEdges, streamingElements]);

  const groups = useMemo<DocumentGroup[]>(() => propGroups ?? [], [propGroups]);

  // Throttle ELK recomputation strictly to structural count changes (never raw chars).
  const structureKey = `${diagramType ?? 'architecture'}:${groups.length}:${nodes.length}:${edges.length}`;
  const partialDoc = useMemo<DiagramDocument | null>(() => {
    if (nodes.length === 0) return null;
    const groupIds = new Set(groups.map((g) => g.id));
    const nodeIds = new Set(nodes.map((n) => n.id));
    const isSeq = diagramType === 'sequence';
    const rawParentMap = new Map(groups.map((g) => [g.id, g.parentId]));
    const createsCycle = (id: string, candidateParent: string | undefined): boolean => {
      let cursor = candidateParent;
      const seen = new Set<string>([id]);
      while (cursor) {
        if (seen.has(cursor)) return true;
        seen.add(cursor);
        cursor = rawParentMap.get(cursor);
      }
      return false;
    };
    const safeGroups = groups.map((g) => ({
      ...g,
      parentId:
        !isSeq && g.parentId && groupIds.has(g.parentId) && !createsCycle(g.id, g.parentId)
          ? g.parentId
          : undefined,
    }));
    const safeNodes = nodes.map((n) => ({
      ...n,
      groupId: n.groupId && groupIds.has(n.groupId) ? n.groupId : undefined,
    }));
    const safeEdges = edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
    return {
      schemaVersion: 1,
      project: { id: '__stream__', name: 'Streaming' },
      diagram: { id: '__stream__', type: diagramType ?? 'architecture', name: 'Live preview' },
      groups: safeGroups,
      nodes: safeNodes,
      edges: safeEdges,
      layout: { pins: [], direction: diagramType === 'sequence' ? 'TB' : 'LR' },
      warnings: [],
      assumptions: [],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [structureKey]);

  const elkLayout = useElkLayout(partialDoc);
  const fallbackLayout = useMemo(
    () => buildInstantFallbackLayout(nodes, edges),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [structureKey],
  );
  const activeLayout = elkLayout.nodes.length > 0 ? elkLayout : fallbackLayout;

  const nodeTypes = useMemo<NodeTypes>(
    () => ({ streamingNode: StreamingCardNode, groupFrame: GroupFrameNode }),
    [],
  );
  const edgeTypes = useMemo<EdgeTypes>(() => ({ streamingEdge: StreamingEdgeComponent }), []);

  const newestNodeId = nodes[nodes.length - 1]?.id;
  const newestEdgeId = edges[edges.length - 1]?.id;

  const rfNodes = useMemo<Node[]>(() => {
    const docNodeById = new Map(nodes.map((n) => [n.id, n]));
    const docGroupById = new Map(groups.map((g) => [g.id, g]));
    const rawGroupNodes: Node[] = activeLayout.groups
      .filter((g) => docGroupById.has(g.id))
      .map((g) => {
        const docGroup = docGroupById.get(g.id)!;
        const style = groupStyle(docGroup.kind);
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
          data: { label: docGroup.label, groupId: docGroup.id },
          style: {
            width: g.width,
            height: g.height,
            background: style.fill,
            border: `1.5px ${style.dashed ? 'dashed' : 'solid'} ${style.border}`,
          },
        };
      });
    // Topologically order parent group frames strictly before children for React Flow.
    const groupDepth = (id: string, byId: Map<string, Node>, seen = new Set<string>()): number => {
      if (seen.has(id)) return 0;
      seen.add(id);
      const pid = byId.get(id)?.parentId;
      if (!pid || !byId.has(pid)) return 0;
      return 1 + groupDepth(pid, byId, seen);
    };
    const groupNodeById = new Map(rawGroupNodes.map((n) => [n.id, n]));
    const groupNodes = [...rawGroupNodes].sort(
      (a, b) => groupDepth(a.id, groupNodeById) - groupDepth(b.id, groupNodeById),
    );

    const positionedIds = new Set(activeLayout.nodes.map((n) => n.id));
    const leafNodes: Node[] = activeLayout.nodes
      .filter((n) => docNodeById.has(n.id))
      .map((n) => {
        const docNode = docNodeById.get(n.id)!;
        const w = Math.max(n.width, 156);
        const h = Math.max(n.height, 58);
        return {
          id: n.id,
          type: 'streamingNode',
          position: { x: n.x, y: n.y },
          width: w,
          height: h,
          parentId: n.parentId,
          expandParent: false,
          draggable: false,
          selectable: false,
          data: {
            label: docNode.label,
            subtitle: docNode.subtitle,
            kind: docNode.kind,
            icon: docNode.icon,
            color: docNode.color,
            shape: docNode.shape,
            isNewest: n.id === newestNodeId && edges.length === 0,
          },
          style: { width: w, height: h },
        };
      });

    // Place any brand-new node that just finished streaming before ELK catches up.
    let extraIndex = 0;
    for (const docNode of nodes) {
      if (positionedIds.has(docNode.id)) continue;
      leafNodes.push({
        id: docNode.id,
        type: 'streamingNode',
        position: { x: 40 + extraIndex * 185, y: Math.max(40, activeLayout.height + 24) },
        width: 160,
        height: 58,
        draggable: false,
        selectable: false,
        data: {
          label: docNode.label,
          subtitle: docNode.subtitle,
          kind: docNode.kind,
          icon: docNode.icon,
          color: docNode.color,
          shape: docNode.shape,
          isNewest: true,
        },
        style: { width: 160, height: 58 },
      });
      extraIndex++;
    }

    return [...groupNodes, ...leafNodes];
  }, [activeLayout, nodes, groups, edges.length, newestNodeId]);

  // Only render edges once ELK supplies routes; fallback cards don't expose handles.
  const rfEdges = useMemo<Edge[]>(() => {
    if (elkLayout.edges.length === 0) return [];
    const docEdgeById = new Map(edges.map((e) => [e.id, e]));
    return activeLayout.edges
      .filter((e) => docEdgeById.has(e.id))
      .map((e) => {
        const docEdge = docEdgeById.get(e.id)!;
        const isNewest = e.id === newestEdgeId;
        return {
          id: e.id,
          source: e.source,
          target: e.target,
          type: 'streamingEdge',
          label: docEdge.label,
          markerEnd:
            docEdge.directed === false
              ? undefined
              : { type: MarkerType.ArrowClosed, color: isNewest ? TOKEN.selected : TOKEN.connector, width: 15, height: 15 },
          data: {
            points: e.points,
            dash: docEdge.style,
            isNewest,
          },
        };
      });
  }, [elkLayout.edges.length, activeLayout.edges, edges, newestEdgeId]);

  const hintText =
    statusHint ||
    (stage === 'probing_model'
      ? 'Checking model capabilities…'
      : stage === 'repairing'
        ? 'Refining output structure…'
        : stage === 'validating'
          ? 'Validating diagram…'
          : 'Waiting for first element…');

  return (
    <div
      className={className}
      data-testid="streaming-canvas"
      style={{ width: '100%', height: '100%', background: canvasBg, position: 'relative' }}
    >
      <style>{STREAMING_STYLES}</style>

      {nodes.length === 0 ? (
        <div className="w-full h-full flex flex-col items-center justify-center gap-4 px-6 text-center">
          <div className="flex items-center gap-2.5 text-slate-800">
            <span
              className="w-3 h-3 rounded-full bg-blue-600"
              style={{ animation: 'sd-stream-pulse 1.1s ease-in-out infinite' }}
            />
            <span className="text-base font-semibold">Drawing diagram…</span>
          </div>
          <p className="text-sm text-slate-500 max-w-md">{hintText}</p>
          {groups.length > 0 && (
            <div className="flex flex-wrap justify-center gap-2 max-w-lg mt-1">
              {groups.map((g) => (
                <span
                  key={g.id}
                  data-streaming-group={g.id}
                  className="text-xs px-2.5 py-1 rounded-md border border-dashed border-violet-300 bg-violet-50 text-violet-800 font-medium"
                  style={{ animation: 'sd-stream-pop 240ms ease-out' }}
                >
                  {g.label}
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <ReactFlow
          nodes={rfNodes}
          edges={rfEdges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onPaneClick={() => undefined}
          nodesConnectable={false}
          elementsSelectable={false}
          nodesDraggable={false}
          fitView
          fitViewOptions={{ padding: 0.22, minZoom: 0.15 }}
          minZoom={0.15}
          proOptions={{ hideAttribution: true }}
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
          <AutoFitOnGrowth signature={`${activeLayout.groups.length}:${activeLayout.nodes.length}:${activeLayout.edges.length}`} />
        </ReactFlow>
      )}

      <StreamingHudPill
        label={hudLabel}
        statusHint={hintText}
        groupCount={groups.length}
        nodeCount={nodes.length}
        edgeCount={edges.length}
        onCancel={onCancel}
      />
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
