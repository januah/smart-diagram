/**
 * Interactive 3D Isometric Stacked-Slab Canvas for `layered` diagrams.
 *
 * Pure vector SVG powered by `buildLayered3DScene` from `@smart-diagram/shared`
 * — zero WebGL dependency, razor sharp at every zoom level, supports drag-to-orbit,
 * Shift/middle-drag pan, scroll zoom, live Depth/Explode slider, camera presets,
 * click selection, double-click inline rename, and guided playback focus.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent, WheelEvent as ReactWheelEvent } from 'react';
import {
  DEFAULT_LAYERED_3D_CAMERA,
  LAYERED_3D_PALETTE,
  LAYERED_3D_PALETTE_DARK,
  LAYERED_3D_PRESETS,
  buildLayered3DScene,
  findIcon,
  resolveNodeIcon,
  type DiagramDocument,
  type Layered3DCamera,
  type Layered3DEdge,
  type Layered3DNode,
  type Point2D,
} from '@smart-diagram/shared';
import { useTheme } from '../components/ThemeContext';
import { semanticCardStyle } from './nodeStyles';
import type { PlaybackFocus } from './DiagramCanvas';

export interface Layered3DCanvasProps {
  document: DiagramDocument;
  readOnly?: boolean;
  showGrid?: boolean;
  showLegend?: boolean;
  selectedNodeId?: string | null;
  selectedGroupId?: string | null;
  selectedEdgeId?: string | null;
  onSelectNode?: (nodeId: string | null) => void;
  onSelectGroup?: (groupId: string | null) => void;
  onSelectEdge?: (edgeId: string | null) => void;
  onSelectionChange?: (nodeIds: string[]) => void;
  onRenameElement?: (id: string, isGroup: boolean, label: string) => void;
  onZoomChange?: (zoom: number) => void;
  playback?: PlaybackFocus;
  className?: string;
}

function ptsAttr(pts: Point2D[]): string {
  return pts.map((p) => `${p.x},${p.y}`).join(' ');
}

function pathAttr(pts: Point2D[]): string {
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
}

function truncateText(value: string, maxChars: number): string {
  return value.length > maxChars ? `${value.slice(0, maxChars - 1)}…` : value;
}

function parseViewBoxSize(viewBox?: string): { vw: number; vh: number } {
  if (!viewBox) return { vw: 24, vh: 24 };
  const parts = viewBox.trim().split(/[\s,]+/).map(Number);
  const vw = parts[2] && parts[2] > 0 ? parts[2] : 24;
  const vh = parts[3] && parts[3] > 0 ? parts[3] : 24;
  return { vw, vh };
}

function SvgIconGlyph({
  iconId,
  x,
  y,
  size,
  color,
}: {
  iconId: string;
  x: number;
  y: number;
  size: number;
  color: string;
}) {
  const def = findIcon(iconId);
  if (!def) {
    const scale = size / 24;
    return (
      <g
        transform={`translate(${x}, ${y}) scale(${scale})`}
        fill="none"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        data-icon-id="generic:service"
      >
        <rect x="4" y="4" width="16" height="16" rx="3" />
        <path d="M8 9h8M8 13h8M8 17h5" />
      </g>
    );
  }
  if (def.svgContent) {
    const { vw, vh } = parseViewBoxSize(def.viewBox);
    const scale = Math.min(size / vw, size / vh);
    const tx = x + (size - vw * scale) / 2;
    const ty = y + (size - vh * scale) / 2;
    return (
      <g
        transform={`translate(${tx}, ${ty}) scale(${scale})`}
        dangerouslySetInnerHTML={{ __html: def.svgContent }}
      />
    );
  }
  const scale = size / 24;
  return (
    <g
      transform={`translate(${x}, ${y}) scale(${scale})`}
      fill="none"
      stroke={color}
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={def.path} />
    </g>
  );
}

interface EditingTarget {
  id: string;
  isGroup: boolean;
  value: string;
  screenX: number;
  screenY: number;
}

export function Layered3DCanvas({
  document,
  readOnly = false,
  showGrid = true,
  showLegend = true,
  selectedNodeId,
  selectedGroupId,
  selectedEdgeId,
  onSelectNode,
  onSelectGroup,
  onSelectEdge,
  onSelectionChange,
  onRenameElement,
  onZoomChange,
  playback,
  className = '',
}: Layered3DCanvasProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const palette = isDark ? LAYERED_3D_PALETTE_DARK : LAYERED_3D_PALETTE;
  const canvasBg = isDark ? '#111318' : '#FFFFFF';
  const dotColor = isDark ? '#303540' : '#CBD5E1';

  const [camera, setCamera] = useState<Layered3DCamera>(DEFAULT_LAYERED_3D_CAMERA);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point2D>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<'orbit' | 'pan' | null>(null);
  const [editing, setEditing] = useState<EditingTarget | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const dragStartRef = useRef<{
    mode: 'orbit' | 'pan';
    clientX: number;
    clientY: number;
    moved: boolean;
    yawDeg: number;
    pitchDeg: number;
    panX: number;
    panY: number;
  } | null>(null);
  const suppressPaneClickRef = useRef(false);

  const scene = useMemo(() => buildLayered3DScene(document, camera), [document, camera]);

  const focusIds = useMemo(() => new Set(playback?.focus ?? []), [playback?.focus]);
  const highlightEdgeIds = useMemo(() => new Set(playback?.highlight ?? []), [playback?.highlight]);

  // Report zoom changes up to Editor toolbar.
  useEffect(() => {
    onZoomChange?.(zoom);
  }, [zoom, onZoomChange]);

  // Derive viewBox centered around scene bounds with pan & zoom applied.
  const viewBox = useMemo(() => {
    const { minX, minY, width, height } = scene.bounds;
    const vw = width / zoom;
    const vh = height / zoom;
    const cx = minX + width / 2 - pan.x;
    // Leave breathing room above Tier 01 for the floating 2D/3D + camera HUD pills.
    const cy = minY + height / 2 - pan.y - 34 / zoom;
    return { x: cx - vw / 2, y: cy - vh / 2, width: vw, height: vh };
  }, [scene.bounds, zoom, pan]);

  const resetView = useCallback(() => {
    setCamera(DEFAULT_LAYERED_3D_CAMERA);
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, []);

  const applyPreset = useCallback((preset: keyof typeof LAYERED_3D_PRESETS) => {
    const p = LAYERED_3D_PRESETS[preset];
    setCamera((prev) => ({ ...prev, yawDeg: p.yawDeg, pitchDeg: p.pitchDeg }));
    setPan({ x: 0, y: 0 });
  }, []);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-hud="true"]')) return;
    if ((e.target as HTMLElement).closest('input')) return;
    const isPan = e.button === 1 || e.button === 2 || e.shiftKey;
    const mode: 'orbit' | 'pan' = isPan ? 'pan' : 'orbit';
    dragStartRef.current = {
      mode,
      clientX: e.clientX,
      clientY: e.clientY,
      moved: false,
      yawDeg: camera.yawDeg,
      pitchDeg: camera.pitchDeg,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const dx = e.clientX - start.clientX;
    const dy = e.clientY - start.clientY;
    if (!start.moved && Math.hypot(dx, dy) > 3) {
      start.moved = true;
      setDragging(start.mode);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (!start.moved) return;
    if (start.mode === 'orbit') {
      setCamera((prev) => ({
        ...prev,
        yawDeg: Math.round((start.yawDeg + dx * 0.35) * 10) / 10,
        pitchDeg: Math.max(18, Math.min(78, Math.round((start.pitchDeg + dy * 0.25) * 10) / 10)),
      }));
    } else {
      const rect = containerRef.current?.getBoundingClientRect();
      const scaleX = rect ? viewBox.width / Math.max(rect.width, 1) : 1;
      const scaleY = rect ? viewBox.height / Math.max(rect.height, 1) : 1;
      const scale = Math.max(scaleX, scaleY);
      setPan({ x: start.panX + dx * scale, y: start.panY + dy * scale });
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (start?.moved) {
      suppressPaneClickRef.current = true;
      setTimeout(() => {
        suppressPaneClickRef.current = false;
      }, 60);
    }
    dragStartRef.current = null;
    setDragging(null);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.91;
    setZoom((z) => Math.max(0.35, Math.min(2.4, Math.round(z * factor * 100) / 100)));
  };

  const handleBackgroundClick = () => {
    if (suppressPaneClickRef.current) return;
    setEditing(null);
    onSelectNode?.(null);
    onSelectGroup?.(null);
    onSelectEdge?.(null);
    onSelectionChange?.([]);
  };

  const canHandleClick = () => !suppressPaneClickRef.current;

  const openInlineRename = (id: string, isGroup: boolean, value: string, clientX: number, clientY: number) => {
    if (readOnly || !onRenameElement) return;
    const rect = containerRef.current?.getBoundingClientRect();
    setEditing({
      id,
      isGroup,
      value,
      screenX: Math.max(12, Math.min((rect?.width ?? 600) - 180, clientX - (rect?.left ?? 0) - 70)),
      screenY: Math.max(12, Math.min((rect?.height ?? 400) - 44, clientY - (rect?.top ?? 0) - 16)),
    });
  };

  const commitRename = () => {
    if (!editing) return;
    const trimmed = editing.value.trim();
    if (trimmed) onRenameElement?.(editing.id, editing.isGroup, trimmed);
    setEditing(null);
  };

  // Separate intra-layer edges by tier and cross-layer shafts for clean depth layering.
  const { intraEdges, crossEdges } = useMemo(() => {
    const intra: Layered3DEdge[] = [];
    const cross: Layered3DEdge[] = [];
    for (const e of scene.edges) {
      if (e.isCrossLayer) cross.push(e);
      else intra.push(e);
    }
    return { intraEdges: intra, crossEdges: cross };
  }, [scene.edges]);

  const edgeStroke = (edge: Layered3DEdge, selected: boolean) => {
    if (selected) return '#2563EB';
    if (highlightEdgeIds.has(edge.id)) return '#2563EB';
    return isDark ? '#94A3B8' : '#64748B';
  };

  const renderEdge = (edge: Layered3DEdge) => {
    const selected = selectedEdgeId === edge.id;
    const highlighted = highlightEdgeIds.has(edge.id);
    const dimmed = highlightEdgeIds.size > 0 && !highlighted && !selected;
    const stroke = edgeStroke(edge, selected);
    const dash =
      edge.style === 'dashed' ? '6 4' : edge.style === 'dotted' ? '2 3' : undefined;
    const casingColor = isDark ? '#111318' : '#FFFFFF';
    const last = edge.points[edge.points.length - 1];
    const labelText = edge.label ? truncateText(edge.label, 24) : undefined;
    const labelW = labelText ? Math.max(labelText.length * 6.4 + 14, 34) : 0;

    return (
      <g
        key={edge.id}
        data-edge-id={edge.id}
        data-edge-cross-layer={edge.isCrossLayer ? 'true' : 'false'}
        className={highlighted && !playback?.reducedMotion ? 'sd-playback-edge' : undefined}
        style={{
          cursor: 'pointer',
          opacity: dimmed ? 0.25 : 1,
          transition: 'opacity 180ms ease',
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (!canHandleClick()) return;
          onSelectEdge?.(edge.id);
          onSelectNode?.(null);
          onSelectGroup?.(null);
          onSelectionChange?.([]);
        }}
      >
        {/* Subtle halo so cross-layer shafts stand out cleanly against slab decks */}
        <path
          d={pathAttr(edge.points)}
          fill="none"
          stroke={casingColor}
          strokeOpacity={0.72}
          strokeWidth={selected ? 5.2 : 3.8}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {/* Invisible wide click hit area */}
        <path d={pathAttr(edge.points)} fill="none" stroke="transparent" strokeWidth={12} />
        <path
          d={pathAttr(edge.points)}
          fill="none"
          stroke={stroke}
          strokeWidth={selected || highlighted ? 2.4 : 1.7}
          strokeDasharray={dash}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {edge.startAnchor && (
          <circle
            cx={edge.startAnchor.x}
            cy={edge.startAnchor.y}
            r={3.2}
            fill={casingColor}
            stroke={stroke}
            strokeWidth={1.6}
          />
        )}
        {edge.directed && last && (
          <g transform={`translate(${last.x}, ${last.y}) rotate(${edge.endAngleDeg})`}>
            <path d="M -9 -4.2 L 0 0 L -9 4.2 Z" fill={stroke} />
          </g>
        )}
        {labelText && (
          <g transform={`translate(${edge.midPoint.x}, ${edge.midPoint.y})`}>
            <title>{edge.label}</title>
            <rect
              x={-labelW / 2}
              y={-9}
              width={labelW}
              height={18}
              rx={5}
              fill={isDark ? '#181B22' : '#FFFFFF'}
              fillOpacity={0.95}
              stroke={selected ? '#2563EB' : isDark ? '#3F4552' : '#CBD5E1'}
              strokeWidth={selected ? 1.4 : 1}
            />
            <text
              x={0}
              y={3.5}
              fontSize={10}
              fontWeight={600}
              textAnchor="middle"
              fill={isDark ? '#E4E4E7' : '#334155'}
            >
              {labelText}
            </text>
          </g>
        )}
      </g>
    );
  };

  const renderNode = (node: Layered3DNode) => {
    const selected = selectedNodeId === node.id;
    const dimmed = focusIds.size > 0 && !focusIds.has(node.id) && !selected;
    const role = semanticCardStyle(node.kind, node.label, node.subtitle);
    const resolvedIcon = resolveNodeIcon(node.icon, node.kind, node.label, node.subtitle) ?? role.defaultIcon;
    const isBrandIcon = Boolean(findIcon(resolvedIcon)?.svgContent);
    const borderStroke = selected ? '#2563EB' : node.borderColor;
    const [a, b, c, d, e, f] = node.topMatrix;
    const hasSubtitle = Boolean(node.subtitle);

    return (
      <g
        key={node.id}
        data-node-id={node.id}
        data-layer-3d-node="true"
        style={{
          cursor: 'pointer',
          opacity: dimmed ? 0.28 : 1,
          transition: 'opacity 180ms ease',
        }}
        onClick={(ev) => {
          ev.stopPropagation();
          if (!canHandleClick()) return;
          onSelectNode?.(node.id);
          onSelectionChange?.([node.id]);
          onSelectGroup?.(null);
          onSelectEdge?.(null);
        }}
        onDoubleClick={(ev) => {
          ev.stopPropagation();
          openInlineRename(node.id, false, node.label, ev.clientX, ev.clientY);
        }}
      >
        <title>{node.subtitle ? `${node.label} — ${node.subtitle}` : node.label}</title>
        {/* Deck cast shadow */}
        <polygon
          points={ptsAttr(node.shadowPoints)}
          fill={isDark ? 'rgba(0,0,0,0.42)' : 'rgba(15,23,42,0.11)'}
        />
        {/* Extruded visible side/front walls */}
        {node.walls.map((w, idx) => (
          <polygon
            key={idx}
            points={ptsAttr(w.points)}
            fill={w.kind === 'front' ? node.frontFill : node.sideFill}
            stroke={borderStroke}
            strokeWidth={selected ? 1.8 : 1}
            strokeLinejoin="round"
          />
        ))}
        {/* Top face */}
        <polygon
          points={ptsAttr(node.topPoints)}
          fill={node.topFill}
          stroke={borderStroke}
          strokeWidth={selected ? 2.4 : 1.3}
          strokeDasharray={node.dashed ? '5 3' : undefined}
          strokeLinejoin="round"
        />
        {/* Plane-aligned icon, label & subtitle */}
        <g transform={`matrix(${a}, ${b}, ${c}, ${d}, ${e}, ${f})`} pointerEvents="none">
          <rect
            x={9}
            y={node.depthSize / 2 - 13}
            width={26}
            height={26}
            rx={6}
            fill={isBrandIcon ? '#FFFFFF' : node.iconBg}
            stroke={isBrandIcon ? 'rgba(15, 23, 42, 0.12)' : 'none'}
            strokeWidth={isBrandIcon ? 0.8 : 0}
          />
          <SvgIconGlyph
            iconId={resolvedIcon}
            x={isBrandIcon ? 12 : 15}
            y={isBrandIcon ? node.depthSize / 2 - 10 : node.depthSize / 2 - 7}
            size={isBrandIcon ? 20 : 14}
            color={node.iconColor}
          />
          <text
            x={42}
            y={hasSubtitle ? node.depthSize / 2 - 2 : node.depthSize / 2 + 4}
            fontSize={11.5}
            fontWeight={700}
            fill="#0F172A"
          >
            {truncateText(node.label, 18)}
          </text>
          {hasSubtitle && (
            <text
              x={42}
              y={node.depthSize / 2 + 13}
              fontSize={9.6}
              fontWeight={500}
              fill="#64748B"
            >
              {truncateText(node.subtitle!, 21)}
            </text>
          )}
        </g>
      </g>
    );
  };

  const activePreset =
    Math.abs(camera.yawDeg - LAYERED_3D_PRESETS.isometric.yawDeg) < 2 &&
    Math.abs(camera.pitchDeg - LAYERED_3D_PRESETS.isometric.pitchDeg) < 2
      ? 'isometric'
      : Math.abs(camera.yawDeg - LAYERED_3D_PRESETS.front.yawDeg) < 2 &&
          Math.abs(camera.pitchDeg - LAYERED_3D_PRESETS.front.pitchDeg) < 2
        ? 'front'
        : Math.abs(camera.yawDeg - LAYERED_3D_PRESETS.side.yawDeg) < 2 &&
            Math.abs(camera.pitchDeg - LAYERED_3D_PRESETS.side.pitchDeg) < 2
          ? 'side'
          : null;

  return (
    <div
      ref={containerRef}
      data-testid="layered-3d-canvas"
      className={`relative w-full h-full overflow-hidden select-none ${
        playback?.reducedMotion ? 'sd-reduced-motion' : ''
      } ${className}`}
      style={{
        background: canvasBg,
        cursor: dragging ? 'grabbing' : 'grab',
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onWheel={handleWheel}
      onClick={handleBackgroundClick}
      onContextMenu={(e) => e.preventDefault()}
    >
      <svg
        ref={svgRef}
        className="w-full h-full block"
        viewBox={`${viewBox.x} ${viewBox.y} ${viewBox.width} ${viewBox.height}`}
        preserveAspectRatio="xMidYMid meet"
        fontFamily="Inter, 'Segoe UI', system-ui, -apple-system, sans-serif"
      >
        <defs>
          {showGrid && (
            <pattern id="sd-3d-dots" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="1.2" fill={dotColor} />
            </pattern>
          )}
          {palette.map((pal, idx) => (
            <linearGradient key={idx} id={`sd-3d-slab-${idx}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={pal.top} stopOpacity={0.94} />
              <stop offset="100%" stopColor={pal.topEnd} stopOpacity={0.92} />
            </linearGradient>
          ))}
        </defs>

        {showGrid && (
          <rect
            x={viewBox.x - 500}
            y={viewBox.y - 500}
            width={viewBox.width + 1000}
            height={viewBox.height + 1000}
            fill="url(#sd-3d-dots)"
            pointerEvents="none"
          />
        )}

        {/* Stacked horizontal 3D slabs painted bottom -> top */}
        {scene.tiers.map((tier) => {
          const pal = palette[tier.paletteIndex % palette.length]!;
          const isGroupSelected = !tier.synthetic && selectedGroupId === tier.id;
          const borderStroke = isGroupSelected ? '#2563EB' : pal.border;
          const badgeLabel = `${String(tier.displayNumber).padStart(2, '0')} · ${tier.label}`;
          const badgeW = Math.max(96, badgeLabel.length * 6.9 + 20);
          const tierNodeIds = new Set(tier.nodes.map((n) => n.id));
          const tierIntraEdges = intraEdges.filter(
            (e) => tierNodeIds.has(e.source) && tierNodeIds.has(e.target),
          );

          return (
            <g key={tier.id} data-layer-3d-tier={tier.id}>
              {/* Slab cast shadow */}
              <polygon
                points={ptsAttr(tier.shadowPoints)}
                fill={isDark ? 'rgba(0,0,0,0.34)' : 'rgba(15,23,42,0.08)'}
                pointerEvents="none"
              />
              {/* Slab vertical thickness walls */}
              {tier.walls.map((w, idx) => (
                <polygon
                  key={idx}
                  points={ptsAttr(w.points)}
                  fill={w.kind === 'front' ? pal.front : pal.side}
                  stroke={borderStroke}
                  strokeOpacity={isGroupSelected ? 1 : 0.72}
                  strokeWidth={isGroupSelected ? 2 : 1.1}
                  strokeLinejoin="round"
                  style={{ cursor: tier.synthetic ? 'inherit' : 'pointer' }}
                  onClick={(e) => {
                    if (tier.synthetic) return;
                    e.stopPropagation();
                    if (!canHandleClick()) return;
                    onSelectGroup?.(tier.id);
                    onSelectNode?.(null);
                    onSelectEdge?.(null);
                    onSelectionChange?.([]);
                  }}
                />
              ))}
              {/* Slab top deck */}
              <polygon
                points={ptsAttr(tier.topPoints)}
                fill={`url(#sd-3d-slab-${tier.paletteIndex % palette.length})`}
                stroke={borderStroke}
                strokeWidth={isGroupSelected ? 2.5 : 1.5}
                strokeLinejoin="round"
                style={{ cursor: tier.synthetic ? 'inherit' : 'pointer' }}
                onClick={(e) => {
                  if (tier.synthetic) return;
                  e.stopPropagation();
                  if (!canHandleClick()) return;
                  onSelectGroup?.(tier.id);
                  onSelectNode?.(null);
                  onSelectEdge?.(null);
                  onSelectionChange?.([]);
                }}
              />
              {/* Specular rim along top deck edge */}
              <polyline
                points={ptsAttr(tier.topPoints)}
                fill="none"
                stroke={isDark ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.68)'}
                strokeWidth={1}
                transform="translate(0, 1)"
                pointerEvents="none"
              />

              {/* Upright tier callout pill anchored left of slab */}
              <g
                data-layer-3d-callout={tier.id}
                style={{ cursor: tier.synthetic ? 'inherit' : 'pointer' }}
                onClick={(e) => {
                  if (tier.synthetic) return;
                  e.stopPropagation();
                  if (!canHandleClick()) return;
                  onSelectGroup?.(tier.id);
                  onSelectNode?.(null);
                  onSelectEdge?.(null);
                  onSelectionChange?.([]);
                }}
                onDoubleClick={(e) => {
                  if (tier.synthetic) return;
                  e.stopPropagation();
                  openInlineRename(tier.id, true, tier.label, e.clientX, e.clientY);
                }}
              >
                <line
                  x1={tier.calloutAnchor.x}
                  y1={tier.calloutAnchor.y}
                  x2={tier.calloutEdge.x}
                  y2={tier.calloutEdge.y}
                  stroke={borderStroke}
                  strokeWidth={1.3}
                  strokeDasharray="3 3"
                  opacity={0.75}
                />
                <circle cx={tier.calloutEdge.x} cy={tier.calloutEdge.y} r={3} fill={borderStroke} />
                <rect
                  x={tier.calloutAnchor.x - badgeW}
                  y={tier.calloutAnchor.y - 13}
                  width={badgeW}
                  height={26}
                  rx={13}
                  fill={pal.badgeBg}
                  stroke={borderStroke}
                  strokeWidth={isGroupSelected ? 2 : 1.2}
                />
                <text
                  x={tier.calloutAnchor.x - badgeW / 2}
                  y={tier.calloutAnchor.y + 4}
                  fontSize={11}
                  fontWeight={700}
                  textAnchor="middle"
                  fill={pal.badgeText}
                >
                  {badgeLabel}
                </text>
              </g>

              {/* Nodes on this tier (painter's order back-to-front) */}
              {tier.nodes.map(renderNode)}

              {/* Intra-layer edges tucked neatly atop this deck */}
              {tierIntraEdges.map(renderEdge)}
            </g>
          );
        })}

        {/* True 3D cross-layer vertical shafts & labels */}
        <g data-layer-3d-cross-edges="true">{crossEdges.map(renderEdge)}</g>
      </svg>

      {/* Inline double-click rename input */}
      {editing && (
        <input
          autoFocus
          data-hud="true"
          value={editing.value}
          onChange={(e) => setEditing({ ...editing, value: e.target.value })}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitRename();
            if (e.key === 'Escape') setEditing(null);
          }}
          style={{ left: editing.screenX, top: editing.screenY }}
          className="absolute z-30 w-44 rounded-lg border border-blue-500 bg-white dark:bg-[#181B22] px-2.5 py-1 text-xs font-semibold text-slate-900 dark:text-slate-100 shadow-lg outline-none"
        />
      )}

      {/* Floating 3D camera & explode HUD bar aligned top-right beneath 2D/3D toggle */}
      <div
        data-hud="true"
        data-testid="layered-3d-controls"
        className="lg-pill absolute top-[52px] right-3 z-20 flex items-center gap-2 rounded-full px-3 py-1 text-[11px] text-slate-700 dark:text-slate-200 whitespace-nowrap"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lg-segmented flex items-center gap-0.5 rounded-full p-0.5">
          {(['isometric', 'front', 'side'] as const).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => applyPreset(preset)}
              className={`px-2 py-0.5 rounded-full capitalize text-[11px] font-medium transition ${
                activePreset === preset
                  ? 'lg-seg-active'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {preset}
            </button>
          ))}
        </div>
        <div className="w-px h-3.5 bg-slate-300/60 dark:bg-white/15" />
        <label className="flex items-center gap-1.5 text-[11px] font-medium">
          <span className="text-slate-500 dark:text-slate-400">Depth</span>
          <input
            type="range"
            aria-label="3D layer depth"
            min={85}
            max={230}
            value={camera.layerGapZ}
            onChange={(e) =>
              setCamera((prev) => ({ ...prev, layerGapZ: Number(e.target.value) }))
            }
            className="w-20 accent-blue-600 cursor-pointer"
          />
        </label>
        <div className="w-px h-3.5 bg-slate-300/60 dark:bg-white/15" />
        <button
          type="button"
          onClick={resetView}
          className="px-2 py-0.5 rounded-full text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-white/10 transition"
          title="Reset 3D camera"
        >
          Reset
        </button>
      </div>

      {/* Compact legend pill */}
      {showLegend && (
        <div
          data-testid="diagram-legend"
          aria-label="Diagram legend"
          className="lg-pill absolute bottom-3 left-3.5 z-10 hidden xl:flex items-center gap-2.5 rounded-full px-3 py-1.5 text-[11px] text-slate-700 dark:text-slate-200 pointer-events-none"
        >
          <span className="font-semibold text-slate-800 dark:text-slate-100">Legend:</span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-2.5 rounded-[2px] bg-blue-100 border border-blue-500" />
            3D Layer
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3 h-2.5 rounded-[2px] bg-white border border-slate-400" />
            Component
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block w-3.5 h-0.5 bg-slate-500" />
            Cross-layer flow
          </span>
        </div>
      )}
    </div>
  );
}
