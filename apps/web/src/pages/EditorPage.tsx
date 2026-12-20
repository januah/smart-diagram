import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeftRight,
  Box,
  ChevronRight,
  Copy,
  Database,
  FileSpreadsheet,
  Globe,
  Grid3x3,
  Hand,
  Import as ImportIcon,
  Layers,
  LayoutDashboard,
  Map as MapIcon,
  Maximize,
  Minimize,
  Minus,
  Moon,
  MousePointer2,
  PanelLeft,
  PanelRight,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  SquareStack,
  Sun,
  Trash2,
  Undo2,
  Unlink,
  Waypoints,
  X,
} from 'lucide-react';
import { GraphTools } from '../editor/GraphTools';
import { ExportMenu } from '../editor/ExportMenu';
import { GeneratePanel } from '../editor/GeneratePanel';
import { ImportMermaidDialog } from '../editor/ImportMermaidDialog';
import { TechStackModal } from '../editor/TechStackModal';
import { InspectorPanel, type InspectorNode } from '../editor/InspectorPanel';
import { JsonSourcePane } from '../editor/JsonSourcePane';
import { PlaybackBar } from '../editor/PlaybackBar';
import { ShellNav } from '../components/ShellNav';
import { ReferenceCanvas } from '../editor/ReferenceCanvas';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { DiagramCanvas, StreamingCanvas, useElkLayout } from '../renderers';
import { StreamingHudPill } from '../renderers/StreamingCanvas';
import { useStore } from '../store/StoreContext';
import { useTheme } from '../components/ThemeContext';
import { useToast } from '../components/ToastContext';
import { triggerRipple } from '../components/MotionPrimitives';
import * as api from '../api/client';
import { readLinkedDiagramRef, resolveLinkedDiagram } from '@smart-diagram/shared';
import { recordVisit, truncateTrail, type TrailEntry } from '../store/drillTrail';
import type { DiagramDocument, DocumentScene } from '@smart-diagram/shared';

/** Editor screen (PRD §4.1): top bar, left prompt panel, center canvas, right
 *  inspector, bottom JSON dock. Side panels collapse on narrow viewports.
 *
 * FR-13: the canvas renders a *view* of the document (collapsed groups hidden),
 * while every edit writes the full stored document, so undo/history stays on
 * semantics. Sub-diagram drill-down (AC-07) pushes a router entry and records a
 * breadcrumb trail, so the user can always navigate back to the original view. */

/** Session-scoped drill-down trail (survives route changes, not a reload). */
let drillTrail: TrailEntry[] = [];

export function EditorPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  useEffect(()=>()=>{ if (!window.location.pathname.startsWith('/diagrams/')) drillTrail=[]; },[]);
  const {
    getDiagram,
    getDocument,
    updateDocument, saveStatus,
    retrySave,
    getUnsavedDocument,
    refresh,
    undoDocument,
    redoDocument,
    canUndo,
    canRedo,
    getProject,
    load,
    diagrams,
    collapsedGroups,
    toggleGroupCollapsed,
    viewDocument,
    // UX-16: streaming preview
    streamingElements,
    streamingCursorPosition,
    liveStream,
    proposalPreview,
  } = useStore();
  const diagram = getDiagram(id ?? '');
  const project = getProject(diagram?.projectId ?? '');
  const storedDocument = getDocument(id ?? '') ?? null;
  // Collapse state hides descendant content on the canvas only; edits below all
  // operate on the stored document so nothing is lost when a group expands.
  const diagramDocument = storedDocument;
  const visibleDocument = viewDocument(id ?? '') ?? storedDocument;
  const isStreamingHere = liveStream.active && liveStream.diagramId === id;
  const activeProposal = proposalPreview?.diagramId === id ? proposalPreview : null;
  const canvasDocument = activeProposal?.document ?? visibleDocument ?? diagramDocument;
  const layout = useElkLayout(canvasDocument);
  const [leftOpen, setLeftOpen] = useState(location.search !== '?blank');
  const [rightOpen, setRightOpen] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [useElkCanvas, setUseElkCanvas] = useState(true);
  const [showGrid, setShowGrid] = useState(()=>localStorage.getItem('sd-grid')!=='off');
  const [showMiniMap, setShowMiniMap] = useState(true);
  const [interactionMode, setInteractionMode] = useState<'select' | 'pan'>('select');
  const [layered3d, setLayered3d] = useState(false);
  useEffect(() => {
    setLayered3d(false);
  }, [id]);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [presenting, setPresenting] = useState(false);
  const [importOpen, setImportOpen] = useState(() => location.search === '?import');
  const [techStackOpen, setTechStackOpen] = useState(false);
  const [jsonDirty, setJsonDirty] = useState(false);
  // UX-13: resizable left/right dock widths and single-drawer responsive behavior
  const [leftWidth, setLeftWidth] = useState(300);
  const [rightWidth, setRightWidth] = useState(272);
  const [narrowScreen, setNarrowScreen] = useState(false);
  const [singleDock, setSingleDock] = useState(false);

  // UX-13: Adapt dock defaults for 1024/1280/1366 laptop viewports.
  useEffect(() => {
    const handleResize = () => {
      const width = window.innerWidth;
      setNarrowScreen(width < 768);
      const compact = width <= 1100;
      setSingleDock(compact);
      if (compact) setRightOpen(false);
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Warn before unloading when JSON source pane has unsaved edits (UX-03).
  useEffect(() => {
    if (!jsonDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [jsonDirty]);
  // FR-14 guided playback: the canvas focus contract. `seq` increments on every
  // scene change so the canvas effect can distinguish a new scene from a rerender.
  const [playbackFocus, setPlaybackFocus] = useState<{ seq: number; focus: string[]; highlight: string[]; reducedMotion: boolean }>({
    seq: 0,
    focus: [],
    highlight: [],
    reducedMotion: false,
  });
  const [playbackReducedMotion, setPlaybackReducedMotion] = useState(false);
  const effectivePlayback = useMemo(()=>({...playbackFocus,reducedMotion:playbackReducedMotion}),[playbackFocus,playbackReducedMotion]);
  const presentingRef = useRef(false);
  presentingRef.current = presenting;
  const deleteNodesRef = useRef<(ids: string[]) => void>(() => {});
  const prePresentFocusRef = useRef<HTMLElement | null>(null);
  const prePresentSelectionRef = useRef<{ id: string | null; ids: string[] }>({ id: null, ids: [] });

  const enterPresent = useCallback(() => {
    prePresentFocusRef.current = document.activeElement as HTMLElement | null;
    prePresentSelectionRef.current = { id: selectedNodeId, ids: selectedNodeIds };
    setPresenting(true);
  }, [selectedNodeId, selectedNodeIds]);

  const exitPresent = useCallback(() => {
    setPresenting(false);
    setSelectedNodeId(prePresentSelectionRef.current.id);
    setSelectedNodeIds(prePresentSelectionRef.current.ids);
    requestAnimationFrame(() => prePresentFocusRef.current?.focus());
  }, []);

  const diagramId = diagram?.id;
  const undoAvailable = diagramId ? canUndo(diagramId) : false;
  const redoAvailable = diagramId ? canRedo(diagramId) : false;

  // Keyboard shortcuts (PRD FR-04, UX-05): Ctrl/Cmd+Z undo, Ctrl/Cmd+Y or
  // Ctrl/Cmd+Shift+Z redo, Delete/Backspace removes selected nodes, Esc exits
  // present mode and restores focus + selection.
  useEffect(() => {
    if (!diagramId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'Escape' && presentingRef.current) {
        e.preventDefault();
        exitPresent();
        return;
      }
      if (e.key === 'Escape' && narrowScreen && (leftOpen || rightOpen)) {
        e.preventDefault();
        setLeftOpen(false);
        setRightOpen(false);
        return;
      }
      if (presentingRef.current || document.querySelector('dialog[open]') || target?.tagName === 'SELECT') return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNodeIds.length > 0) {
        e.preventDefault();
        deleteNodesRef.current(selectedNodeIds);
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod && !e.altKey) {
        const lower = e.key.toLowerCase();
        if (lower === 'v') {
          setInteractionMode('select');
          return;
        }
        if (lower === 'h') {
          setInteractionMode('pan');
          return;
        }
      }
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        void undoDocument(diagramId);
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault();
        void redoDocument(diagramId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [diagramId, undoDocument, redoDocument, selectedNodeIds, exitPresent]);

  const canvasSvg = useMemo(
    () => (useElkCanvas ? null : (document.getElementById('sd-fixture-svg') as SVGSVGElement | null)),
    [useElkCanvas, diagramDocument],
  );

  /** Persist a dragged node position as a layout pin (FR-04). Pins survive
   *  re-layout: useElkLayout applies them as a post-layout override.
   *  Passing non-finite coordinates (double-click) clears the pin instead. */
  const handleNodeMoved = useCallback(
    (nodeId: string, x: number, y: number) => {
      if (!diagramDocument) return;
      const pins = diagramDocument.layout.pins.filter((p) => p.nodeId !== nodeId);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        pins.push({ ...diagramDocument.layout.pins.find(p=>p.nodeId===nodeId), nodeId, x, y });
      }
      const next: DiagramDocument = {
        ...diagramDocument,
        layout: { ...diagramDocument.layout, pins },
      };
      void updateDocument(diagramDocument.diagram.id, next);
    },
    [diagramDocument, updateDocument],
  );

  /** FR-04: persist a node resize as a layout pin (width/height). Resizes
   *  survive re-layout just like position pins do. A resize of 0×0 clears it. */
  const handleNodeResized = useCallback(
    (nodeId: string, width: number, height: number) => {
      if (!diagramDocument) return;
      const pins = diagramDocument.layout.pins.filter((p) => p.nodeId !== nodeId);
      if (width > 0 && height > 0) {
        pins.push({ ...diagramDocument.layout.pins.find(p=>p.nodeId===nodeId), nodeId, width, height });
      }
      const next: DiagramDocument = {
        ...diagramDocument,
        layout: { ...diagramDocument.layout, pins },
      };
      void updateDocument(diagramDocument.diagram.id, next);
    },
    [diagramDocument, updateDocument],
  );

  /** Freeform atomic move + resize pin commit from 8-handle NodeResizer. */
  const handleNodeTransform = useCallback(
    (nodeId: string, x: number, y: number, width: number, height: number) => {
      if (!diagramDocument) return;
      const existing = diagramDocument.layout.pins.find((p) => p.nodeId === nodeId);
      const pins = diagramDocument.layout.pins.filter((p) => p.nodeId !== nodeId);
      pins.push({ ...existing, nodeId, x, y, width, height });
      void updateDocument(diagramDocument.diagram.id, {
        ...diagramDocument,
        layout: { ...diagramDocument.layout, pins },
      });
    },
    [diagramDocument, updateDocument],
  );

  const handleGroupMoved = useCallback(
    (groupId: string, x: number, y: number) => {
      if (!diagramDocument) return;
      const existing = diagramDocument.layout.pins.find((p) => p.groupId === groupId);
      const pins = diagramDocument.layout.pins.filter((p) => p.groupId !== groupId);
      if (Number.isFinite(x) && Number.isFinite(y)) {
        pins.push({ ...existing, groupId, x, y });
      }
      void updateDocument(diagramDocument.diagram.id, {
        ...diagramDocument,
        layout: { ...diagramDocument.layout, pins },
      });
    },
    [diagramDocument, updateDocument],
  );

  const handleGroupTransform = useCallback(
    (groupId: string, x: number, y: number, width: number, height: number) => {
      if (!diagramDocument) return;
      const existing = diagramDocument.layout.pins.find((p) => p.groupId === groupId);
      const pins = diagramDocument.layout.pins.filter((p) => p.groupId !== groupId);
      pins.push({ ...existing, groupId, x, y, width, height });
      void updateDocument(diagramDocument.diagram.id, {
        ...diagramDocument,
        layout: { ...diagramDocument.layout, pins },
      });
    },
    [diagramDocument, updateDocument],
  );

  const handleRenameElement = useCallback(
    (targetId: string, isGroup: boolean, label: string) => {
      if (!diagramDocument || !label.trim()) return;
      if (isGroup) {
        void updateDocument(diagramDocument.diagram.id, {
          ...diagramDocument,
          groups: diagramDocument.groups.map((g) => (g.id === targetId ? { ...g, label: label.trim() } : g)),
        });
      } else {
        void updateDocument(diagramDocument.diagram.id, {
          ...diagramDocument,
          nodes: diagramDocument.nodes.map((n) => (n.id === targetId ? { ...n, label: label.trim() } : n)),
        });
      }
    },
    [diagramDocument, updateDocument],
  );

  const handleEditGroup = useCallback(
    (groupId: string, patch: { label?: string; kind?: string }) => {
      if (!diagramDocument) return;
      void updateDocument(diagramDocument.diagram.id, {
        ...diagramDocument,
        groups: diagramDocument.groups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                ...(patch.label !== undefined ? { label: patch.label } : {}),
                ...(patch.kind !== undefined ? { kind: patch.kind as DiagramDocument['groups'][number]['kind'] } : {}),
              }
            : g,
        ),
      });
    },
    [diagramDocument, updateDocument],
  );

  const handleDeleteGroup = useCallback(
    (groupId: string) => {
      if (!diagramDocument) return;
      const targetGroup = diagramDocument.groups.find((g) => g.id === groupId);
      void updateDocument(diagramDocument.diagram.id, {
        ...diagramDocument,
        groups: diagramDocument.groups
          .filter((g) => g.id !== groupId)
          .map((g) => (g.parentId === groupId ? { ...g, parentId: targetGroup?.parentId } : g)),
        nodes: diagramDocument.nodes.map((n) =>
          n.groupId === groupId ? { ...n, groupId: targetGroup?.parentId } : n,
        ),
        layout: {
          ...diagramDocument.layout,
          pins: diagramDocument.layout.pins.filter((p) => p.groupId !== groupId),
        },
      });
      setSelectedGroupId(null);
    },
    [diagramDocument, updateDocument],
  );

  const handleUnpinElement = useCallback(
    (targetId: string, isGroup: boolean) => {
      if (!diagramDocument) return;
      void updateDocument(diagramDocument.diagram.id, {
        ...diagramDocument,
        layout: {
          ...diagramDocument.layout,
          pins: diagramDocument.layout.pins.filter((p) => (isGroup ? p.groupId !== targetId : p.nodeId !== targetId)),
        },
      });
    },
    [diagramDocument, updateDocument],
  );

  const ensureBaseDoc = useCallback((): DiagramDocument | null => {
    if (diagramDocument) return diagramDocument;
    if (!diagram || !project) return null;
    return {
      schemaVersion: 1,
      diagram: {
        id: diagram.id,
        name: diagram.name,
        type: (diagram.type as DiagramDocument['diagram']['type']) || 'architecture',
      },
      project: { id: project.id, name: project.name },
      warnings: [],
      assumptions: [],
      groups: [],
      nodes: [],
      edges: [],
      layout: { pins: [], direction: 'LR' },
    };
  }, [diagramDocument, diagram, project]);

  const handleQuickAddNode = useCallback(
    (kind: 'service' | 'database' | 'queue' | 'external', defaultLabel: string) => {
      const base = ensureBaseDoc();
      if (!base || !diagram) return;
      const newId = `n-${crypto.randomUUID().slice(0, 8)}`;
      const offset = (base.nodes.length % 5) * 28;
      const next: DiagramDocument = {
        ...base,
        nodes: [...base.nodes, { id: newId, label: defaultLabel, kind }],
        layout: {
          ...base.layout,
          pins: [...base.layout.pins, { nodeId: newId, x: 80 + offset, y: 80 + offset }],
        },
      };
      void updateDocument(diagram.id, next);
      setSelectedNodeId(newId);
      setSelectedNodeIds([newId]);
      showToast({ title: `Added ${defaultLabel}`, detail: 'Double-click to rename', tone: 'success', durationMs: 2200 });
    },
    [ensureBaseDoc, diagram, updateDocument, showToast],
  );

  const handleQuickAddGroup = useCallback(() => {
    const base = ensureBaseDoc();
    if (!base || !diagram) return;
    const newId = `g-${crypto.randomUUID().slice(0, 8)}`;
    const selSet = new Set(selectedNodeIds);
    const next: DiagramDocument = {
      ...base,
      groups: [
        ...base.groups,
        {
          id: newId,
          label: base.diagram.type === 'layered' ? 'New layer' : 'New group',
          kind: base.diagram.type === 'bpmn' ? 'lane' : 'boundary',
        },
      ],
      nodes:
        selSet.size > 0
          ? base.nodes.map((n) => (selSet.has(n.id) ? { ...n, groupId: newId } : n))
          : base.nodes,
    };
    void updateDocument(diagram.id, next);
    setSelectedGroupId(newId);
    setSelectedNodeId(null);
  }, [ensureBaseDoc, diagram, selectedNodeIds, updateDocument]);

  const handleDuplicateNode = useCallback(
    (nodeId: string) => {
      if (!diagramDocument) return;
      const orig = diagramDocument.nodes.find((n) => n.id === nodeId);
      if (!orig) return;
      const copyId = `n-${crypto.randomUUID().slice(0, 8)}`;
      const origPos = layout.nodes.find((n) => n.id === nodeId);
      const pins = [...diagramDocument.layout.pins];
      if (origPos) {
        pins.push({ nodeId: copyId, x: origPos.x + 36, y: origPos.y + 36, width: origPos.width, height: origPos.height });
      }
      void updateDocument(diagramDocument.diagram.id, {
        ...diagramDocument,
        nodes: [...diagramDocument.nodes, { ...orig, id: copyId, label: `${orig.label} copy` }],
        layout: { ...diagramDocument.layout, pins },
      });
      setSelectedNodeId(copyId);
      setSelectedNodeIds([copyId]);
    },
    [diagramDocument, layout.nodes, updateDocument],
  );

  const handleReverseEdge = useCallback(
    (edgeId: string) => {
      if (!diagramDocument) return;
      void updateDocument(diagramDocument.diagram.id, {
        ...diagramDocument,
        edges: diagramDocument.edges.map((e) =>
          e.id === edgeId ? { ...e, source: e.target, target: e.source } : e,
        ),
      });
    },
    [diagramDocument, updateDocument],
  );

  /** Edit the selected node's label/subtitle/group/icon/shape/color/notes. */
  const handleNodeEdit = useCallback(
    (
      nodeId: string,
      patch: {
        label?: string;
        subtitle?: string;
        groupId?: string | null;
        icon?: string | null;
        shape?: string | null;
        color?: string | null;
        notes?: string | null;
      },
    ) => {
      if (!diagramDocument) return;
      const nodes = diagramDocument.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              ...(patch.label !== undefined ? { label: patch.label } : {}),
              ...(patch.subtitle !== undefined ? { subtitle: patch.subtitle } : {}),
              ...(patch.groupId !== undefined ? { groupId: patch.groupId ?? undefined } : {}),
              ...(patch.icon !== undefined ? { icon: patch.icon ?? undefined } : {}),
              ...(patch.shape !== undefined ? { shape: patch.shape ?? undefined } : {}),
              ...(patch.color !== undefined ? { color: patch.color ?? undefined } : {}),
              ...(patch.notes !== undefined ? { notes: patch.notes ?? undefined } : {}),
            }
          : n,
      );
      const next: DiagramDocument = { ...diagramDocument, nodes };
      void updateDocument(diagramDocument.diagram.id, next);
    },
    [diagramDocument, updateDocument],
  );

  /** Direct canvas edge creation (UX-18 / FR-04). */
  const handleConnectEdge = useCallback(
    (source: string, target: string) => {
      if (!diagramDocument) return;
      const next: DiagramDocument = {
        ...diagramDocument,
        edges: [
          ...diagramDocument.edges,
          { id: crypto.randomUUID(), source, target, directed: true, style: 'solid' },
        ],
      };
      void updateDocument(diagramDocument.diagram.id, next);
    },
    [diagramDocument, updateDocument],
  );

  /** Direct canvas edge reconnection (UX-18 / FR-04). */
  const handleReconnectEdge = useCallback(
    (edgeId: string, source: string, target: string) => {
      if (!diagramDocument) return;
      const next: DiagramDocument = {
        ...diagramDocument,
        edges: diagramDocument.edges.map((e) => (e.id === edgeId ? { ...e, source, target } : e)),
      };
      void updateDocument(diagramDocument.diagram.id, next);
    },
    [diagramDocument, updateDocument],
  );

  const handleEditEdge = useCallback(
    (edgeId: string, patch: { label?: string; directed?: boolean; style?: 'solid' | 'dashed' | 'dotted' }) => {
      if (!diagramDocument) return;
      const next: DiagramDocument = {
        ...diagramDocument,
        edges: diagramDocument.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
      };
      void updateDocument(diagramDocument.diagram.id, next);
    },
    [diagramDocument, updateDocument],
  );

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      if (!diagramDocument) return;
      const next: DiagramDocument = {
        ...diagramDocument,
        edges: diagramDocument.edges.filter((e) => e.id !== edgeId),
        layout: {
          ...diagramDocument.layout,
          pins: diagramDocument.layout.pins.filter((p) => p.edgeId !== edgeId),
        },
      };
      void updateDocument(diagramDocument.diagram.id, next);
      setSelectedEdgeId(null);
    },
    [diagramDocument, updateDocument],
  );

  /** Delete the selected nodes (and any edges touching them) from the live
   *  document. Undoable: updateDocument records the previous state. */
  const deleteNodes = useCallback(
    (nodeIds: string[]) => {
      if (!diagramDocument || nodeIds.length === 0) return;
      const remove = new Set(nodeIds);
      const nodes = diagramDocument.nodes.filter((n) => !remove.has(n.id));
      const edges = diagramDocument.edges.filter((e) => !remove.has(e.source) && !remove.has(e.target));
      const pins = diagramDocument.layout.pins.filter((p) => !p.nodeId || !remove.has(p.nodeId));
      const next: DiagramDocument = {
        ...diagramDocument,
        nodes,
        edges,
        layout: { ...diagramDocument.layout, pins },
      };
      void updateDocument(diagramDocument.diagram.id, next);
      setSelectedNodeIds([]);
      setSelectedNodeId(null);
    },
    [diagramDocument, updateDocument],
  );
  deleteNodesRef.current = deleteNodes;

  /** Resolve the selected node into inspector-shaped data. */
  const inspectorNode = useMemo<InspectorNode | null>(() => {
    if (!selectedNodeId || !storedDocument) return null;
    const node = storedDocument.nodes.find((n) => n.id === selectedNodeId);
    if (!node) return null;
    const group = storedDocument.groups.find((g) => g.id === node.groupId);
    const pin = storedDocument.layout.pins.find((p) => p.nodeId === node.id);
    const linkedId = resolveLinkedDiagram(node.variant, diagrams);
    return {
      id: node.id,
      label: node.label,
      subtitle: node.subtitle,
      kind: node.kind,
      shape: node.shape,
      color: node.color,
      notes: node.notes,
      groupId: node.groupId,
      groupLabel: group?.label,
      icon: node.icon,
      pinned: pin !== undefined,
      position: pin && pin.x !== undefined && pin.y !== undefined ? { x: pin.x, y: pin.y } : null,
      linkedDiagramId: linkedId,
      linkedDiagramName: linkedId ? getDiagram(linkedId)?.name : undefined,
      brokenLink: Boolean(readLinkedDiagramRef(node.variant)) && !linkedId,
    };
  }, [selectedNodeId, storedDocument, diagrams, getDiagram]);

  const inspectorEdge = useMemo(
    () => (selectedEdgeId && storedDocument ? storedDocument.edges.find((e) => e.id === selectedEdgeId) ?? null : null),
    [selectedEdgeId, storedDocument],
  );

  const inspectorGroup = useMemo(() => {
    if (!selectedGroupId || !storedDocument) return null;
    const g = storedDocument.groups.find((gr) => gr.id === selectedGroupId);
    if (!g) return null;
    const pinned = storedDocument.layout.pins.some((p) => p.groupId === g.id);
    return { id: g.id, label: g.label, kind: g.kind, pinned };
  }, [selectedGroupId, storedDocument]);

  const groupOptions = useMemo(
    () => (storedDocument?.groups ?? []).map((g) => ({ id: g.id, label: g.label })),
    [storedDocument],
  );

  /** AC-07 breadcrumb trail: the diagrams visited through drill-down, oldest
   *  first, current one last. Kept in a module-level list so a full page reload
   *  does not resurrect a stale trail and the browser stack is not the only way
   *  back to the original view. Navigating back to an existing crumb truncates
   *  the trail at it (the diagrams after it are a left-behind branch, not
   *  ancestors); opening a fresh diagram appends it. */
  const trail = useMemo(() => {
    if (!diagram) return [];
    const isCurrentCrumb = drillTrail.some((entry) => entry.id === diagram.id);
    if (isCurrentCrumb) {
      drillTrail = truncateTrail(drillTrail, diagram.id);
    } else {
      drillTrail = recordVisit(drillTrail, diagram.id, diagram.name);
    }
    return drillTrail;
  }, [diagram]);

  /** FR-13: a group's collapsed frame reports how much content it hides. */
  const collapsedCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    const list = collapsedGroups(diagram?.id ?? '');
    if (!storedDocument || list.length === 0) return counts;
    const groupById = new Map(storedDocument.groups.map((g) => [g.id, g]));
    for (const collapsedId of list) {
      // Directly hidden content: nodes and groups whose nearest ancestor group
      // chain passes through the collapsed group.
      let hiddenNodes = 0;
      for (const n of storedDocument.nodes) {
        let cursor = n.groupId;
        const seen = new Set<string>();
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          if (cursor === collapsedId) {
            hiddenNodes++;
            break;
          }
          cursor = groupById.get(cursor)?.parentId;
        }
      }
      let hiddenGroups = 0;
      for (const g of storedDocument.groups) {
        if (g.id === collapsedId) continue;
        let cursor = g.parentId;
        const seen = new Set<string>();
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          if (cursor === collapsedId) {
            hiddenGroups++;
            break;
          }
          cursor = groupById.get(cursor)?.parentId;
        }
      }
      counts[collapsedId] = hiddenNodes + hiddenGroups;
    }
    return counts;
  }, [storedDocument, collapsedGroups, diagram?.id]);

  /** FR-13 link resolution: a node's declared reference is matched against the
   *  diagrams the store knows about (by id, then by name). */
  const resolveLink = useCallback(
    (variant: unknown) => resolveLinkedDiagram(variant, diagrams),
    [diagrams],
  );

  /** FR-13 drill-down: navigate to the linked diagram (AC-07). The router push
   *  gives Back/forward history for free, so the breadcrumb trail matches. */
  const handleDrillDown = useCallback(
    (_nodeId: string, linkedDiagramId: string) => {
      if (linkedDiagramId === diagram?.id) return;
      setSelectedNodeId(null);
      setSelectedNodeIds([]);
      navigate(`/diagrams/${encodeURIComponent(linkedDiagramId)}`);
    },
    [diagram?.id, navigate],
  );

  /** FR-14: a playback scene changed — hand the focus/highlight sets to the
   *  canvas and bump the sequence counter. */
  const handlePlaybackSceneChange = useCallback(
    (scene: DocumentScene | null, _index: number) => {
      setPlaybackFocus((prev) => ({
        seq: prev.seq + 1,
        focus: scene?.targetIds ?? [],
        highlight: scene?.highlightEdgeIds ?? [],
        reducedMotion: playbackReducedMotion,
      }));
    },
    [playbackReducedMotion],
  );

  const emitZoom = (factor: number) => {
    window.dispatchEvent(new CustomEvent('sd-canvas-zoom', { detail: { factor } }));
  };

  const emitFit = () => {
    window.dispatchEvent(new CustomEvent('sd-canvas-fit'));
  };

  /** Commit an imported Mermaid document as a new revision (FR-16). The parser
   *  has already schema-validated it; updateDocument records the previous state
   *  on the undo stack, so an import is reversible like any other edit. Loss
   *  warnings are surfaced through the store's load error channel.
   *
   *  UX-07: Return a Promise so the dialog can wait for save completion and
   *  retain pasted text on failure. */
  const handleMermaidImport = useCallback(
    async (document: DiagramDocument, warnings: string[]): Promise<boolean> => {
      const success = await updateDocument(diagram?.id ?? document.diagram.id, document);
      if (success) {
        setImportOpen(false);
        if (warnings.length > 0) {
          console.warn(`Mermaid import dropped ${warnings.length} semantic field(s):\n- ${warnings.join('\n- ')}`);
        }
      }
      return success;
    },
    [diagram?.id, updateDocument],
  );

  const handleMermaidImportAsCopy = useCallback(
    async (document: DiagramDocument): Promise<boolean> => {
      if (!diagram || !project) return false;
      const copyName = `${diagram.name} (Mermaid import)`;
      const copy = await api.createDiagram(project.id, { name: copyName, type: 'flowchart' });
      const stamped: DiagramDocument = {
        ...document,
        project: { id: project.id, name: project.name },
        diagram: { id: copy.id, name: copyName, type: 'flowchart' },
      };
      await api.saveDiagram(copy.id, {
        document: stamped,
        changeSummary: 'Imported from Mermaid as copy',
        source: 'mermaid-import',
      });
      await refresh();
      setImportOpen(false);
      navigate(`/diagrams/${encodeURIComponent(copy.id)}`);
      return true;
    },
    [diagram, project, refresh, navigate],
  );

  const handleSaveRecoveryCopy = useCallback(async () => {
    if (!diagram || !project) return;
    const unsaved = getUnsavedDocument(diagram.id) ?? diagramDocument;
    if (!unsaved) return;
    try {
      const copyName = `${diagram.name} (recovered copy)`;
      const copy = await api.createDiagram(project.id, { name: copyName, type: diagram.type });
      await api.saveDiagram(copy.id, {
        document: {
          ...unsaved,
          project: { id: project.id, name: project.name },
          diagram: { ...unsaved.diagram, id: copy.id, name: copyName },
        },
        changeSummary: 'Saved recovery copy after failed save',
        source: 'recovery',
      });
      await refresh();
      navigate(`/diagrams/${encodeURIComponent(copy.id)}`);
    } catch {
      // Fall back to local JSON download if API is completely unreachable.
      const blob = new Blob([JSON.stringify(unsaved, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${diagram.name.replace(/[^\w-]+/g, '-')}-unsaved.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }, [diagram, project, diagramDocument, getUnsavedDocument, refresh, navigate]);

  const startDockResize = (side: 'left' | 'right') => (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = side === 'left' ? leftWidth : rightWidth;
    const onMove = (ev: PointerEvent) => {
      const delta = side === 'left' ? ev.clientX - startX : startX - ev.clientX;
      if (side === 'left') setLeftWidth(Math.max(240, Math.min(480, startW + delta)));
      else setRightWidth(Math.max(240, Math.min(440, startW + delta)));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  /** Derive the current document's node ids for loss detection (UX-07). */
  const existingNodeIds = useMemo(() => diagramDocument?.nodes.map(n => n.id) ?? [], [diagramDocument]);

  /** Re-layout: drop all user pins so ELK recomputes every position. */
  const handleRelayout = () => {
    if (!diagramDocument) return;
    const next: DiagramDocument = {
      ...diagramDocument,
      layout: { ...diagramDocument.layout, pins: [] },
    };
    void updateDocument(diagramDocument.diagram.id, next);
    showToast({ title: 'Auto-layout applied', detail: 'Cleared manual pins', tone: 'info', durationMs: 2200 });
  };

  // The store starts with fixture data; once the live list has loaded, an id
  // that is not among the diagrams genuinely does not exist (deleted or bad URL).
  const diagramMissing = !load.loading && !load.error && Boolean(id) && !diagram;

  if (diagramMissing) {
    return (
      <div className="h-screen flex flex-col">
        <ShellNav active="editor">
          <main className="flex-1 flex items-center justify-center px-6">
            <div className="max-w-md text-center">
              <h1 className="text-xl font-semibold">Diagram not found</h1>
              <p className="text-sm text-slate-500 mt-2">
                Diagram <span className="font-mono">{id}</span> does not exist — it may have been deleted.
              </p>
              <Link
                to="/dashboard"
                className="inline-block mt-4 text-sm px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                Back to dashboard
              </Link>
            </div>
          </main>
        </ShellNav>
      </div>
    );
  }

  return (
    <div className="lg-ambient-bg h-screen flex flex-col overflow-hidden p-2 gap-2">
      <ImportMermaidDialog
        open={importOpen}
        projectId={diagram?.projectId ?? ''}
        projectName={project?.name ?? ''}
        diagramId={diagram?.id ?? ''}
        diagramName={diagram?.name ?? 'Imported'}
        existingNodes={existingNodeIds}
        onClose={() => setImportOpen(false)}
        onApply={handleMermaidImport}
        onImportAsCopy={diagram && project ? handleMermaidImportAsCopy : undefined}
      />
      <TechStackModal
        open={techStackOpen}
        onClose={() => setTechStackOpen(false)}
        diagramId={diagram?.id}
        diagramName={diagram?.name ?? 'diagram'}
        document={diagramDocument}
      />
      {/* Present mode: fullscreen canvas overlay (Esc or the exit button). */}
      {presenting && diagramDocument && (
        <div className="fixed inset-0 z-50 lg-ambient-bg flex flex-col p-2 gap-2 lg-scale-in">
          <div className="lg-pill rounded-2xl flex items-center gap-2 px-4 h-12 shrink-0">
            <span className="text-sm font-semibold truncate">{diagramDocument.diagram.name}</span>
            <span className="text-[11px] text-slate-600 dark:text-slate-300 border border-white/60 dark:border-white/15 bg-white/50 dark:bg-white/10 rounded-full px-2 py-0.5 capitalize">
              {diagramDocument.diagram.type}
            </span>
            <span className="text-[11px] text-slate-600 dark:text-slate-300 hidden md:inline ml-2">
              Drag to pan · Scroll to zoom
            </span>
            <div className="flex-1" />
            <span className="text-[11px] text-slate-600 dark:text-slate-300 hidden sm:inline">Esc to exit</span>
            <button
              onClick={(e) => {
                triggerRipple(e);
                exitPresent();
              }}
              className="lg-ripple-host p-1.5 rounded-full lg-btn-ghost"
              title="Exit present mode (Esc)"
              aria-label="Exit present mode"
            >
              <Minimize className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 min-h-0 rounded-2xl overflow-hidden shadow-xl border border-white/50 dark:border-white/15">
            <ErrorBoundary
              exportDoc={diagramDocument}
              diagramName={diagram?.name}
            >
              <DiagramCanvas
                document={visibleDocument ?? diagramDocument}
                layout={layout}
                showGrid={false}
                showMiniMap={false}
                readOnly
                layered3d={layered3d}
                onLayered3dChange={setLayered3d}
                className="w-full h-full"
                onSelectNode={() => undefined}
              />
            </ErrorBoundary>
          </div>
        </div>
      )}

      {/* Floating Liquid Glass Top Header Capsule (relative z-40 so Export menu renders above canvas controls) */}
      <header className="lg-pill relative z-40 rounded-2xl h-12 flex items-center px-3 gap-2 shrink-0">
        <Link
          to="/dashboard"
          className="w-8 h-8 rounded-xl bg-blue-50/80 hover:bg-blue-100/80 flex items-center justify-center text-blue-600 transition-colors shrink-0"
          title="Dashboard"
        >
          <Waypoints className="w-4 h-4" />
        </Link>
        {/* AC-07: clickable drill-down breadcrumb trail */}
        <nav className="text-sm text-slate-600 flex items-center gap-1 min-w-0" aria-label="Diagram trail">
          <Link to="/dashboard" className="hover:text-slate-900 truncate">
            {project?.name ?? 'Dashboard'}
          </Link>
          <span className="text-slate-300">/</span>
          {trail.map((entry, i) => (
            <span key={entry.id} className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                className={`truncate max-w-[11rem] ${
                  i === trail.length - 1 ? 'text-slate-900 font-semibold' : 'hover:text-slate-900 hover:underline'
                }`}
                title={i === trail.length - 1 ? `Viewing ${entry.name}` : `Back to ${entry.name}`}
                data-testid="crumb-current"
                data-current={i === trail.length - 1 ? 'true' : 'false'}
                onClick={() => navigate(`/diagrams/${encodeURIComponent(entry.id)}`)}
              >
                {entry.name}
              </button>
              {i < trail.length - 1 && <ChevronRight className="w-3.5 h-3.5 text-slate-300 shrink-0" />}
            </span>
          ))}
        </nav>
        <span className="text-[10.5px] font-medium uppercase tracking-wide text-slate-600 bg-white/80 border border-slate-200/80 rounded-full px-2 py-0.5 shrink-0">
          {diagram?.type ?? 'architecture'}
        </span>
        <span
          className="text-xs flex items-center gap-1.5 shrink-0 rounded-full bg-white/60 border border-white/80 px-2.5 py-0.5"
          title="Autosave (debounced revision commits, PRD FR-09)"
        >
          <span className={`w-1.5 h-1.5 rounded-full ${saveStatus[id ?? ''] === 'Save failed' ? 'bg-red-500' : 'bg-emerald-500'}`} />
          <span role="status" className={saveStatus[id ?? '']==='Save failed'?'text-red-700 font-medium':'text-slate-700'}>
            {saveStatus[id ?? ''] === 'Save failed' ? "Couldn't save. Your changes are still here." : (saveStatus[id ?? ''] ?? (diagram?.latestRevisionId ? 'Saved' : 'Draft'))}
          </span>
          {saveStatus[id ?? ''] === 'Save failed' && (
            <>
              <button
                onClick={() => void retrySave(id)}
                className="p-0.5 rounded-full hover:bg-red-50 text-red-700"
                title="Retry failed save (UX-03)"
                aria-label="Retry save"
              >
                <RefreshCw className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => void handleSaveRecoveryCopy()}
                className="text-[11px] text-blue-700 hover:underline"
              >
                Save a copy
              </button>
            </>
          )}
        </span>

        <div className="flex-1" />

        <div className="lg-segmented hidden sm:flex items-center gap-0.5">
          <button
            type="button"
            onClick={() =>
              setLeftOpen((o) => {
                const next = !o;
                if (next && singleDock) setRightOpen(false);
                return next;
              })
            }
            className={`px-2 py-1 rounded-full text-xs flex items-center gap-1 transition-all ${leftOpen ? 'lg-seg-active font-medium' : 'text-slate-600 hover:text-slate-900'}`}
            title={leftOpen ? 'Hide prompt panel' : 'Show prompt panel'}
            aria-label={leftOpen ? 'Hide prompt panel' : 'Show prompt panel'}
          >
            <PanelLeft className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">AI</span>
          </button>
          <button
            type="button"
            onClick={() =>
              setRightOpen((o) => {
                const next = !o;
                if (next && singleDock) setLeftOpen(false);
                return next;
              })
            }
            className={`px-2 py-1 rounded-full text-xs flex items-center gap-1 transition-all ${rightOpen ? 'lg-seg-active font-medium' : 'text-slate-600 hover:text-slate-900'}`}
            title={rightOpen ? 'Hide inspector' : 'Show inspector'}
            aria-label={rightOpen ? 'Hide inspector' : 'Show inspector'}
          >
            <PanelRight className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Inspector</span>
          </button>
        </div>

        <div className="flex items-center gap-0.5">
          <button
            onClick={() => diagramId && void undoDocument(diagramId)}
            disabled={!undoAvailable}
            className={`p-1.5 rounded-full ${undoAvailable ? 'lg-btn-ghost' : 'text-slate-300 cursor-not-allowed'}`}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => diagramId && void redoDocument(diagramId)}
            disabled={!redoAvailable}
            className={`p-1.5 rounded-full ${redoAvailable ? 'lg-btn-ghost' : 'text-slate-300 cursor-not-allowed'}`}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          <button
            onClick={handleRelayout}
            disabled={!diagramDocument}
            className={`p-1.5 rounded-full ${diagramDocument ? 'lg-btn-ghost' : 'text-slate-300 cursor-not-allowed'}`}
            title="Re-layout (ELK): clears all user pins and recomputes the layout"
          >
            <LayoutDashboard className="w-4 h-4" />
          </button>
        </div>
        <button
          type="button"
          data-testid="theme-toggle"
          onClick={(e) => {
            triggerRipple(e);
            toggleTheme();
          }}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="lg-ripple-host w-8 h-8 rounded-full lg-btn-ghost flex items-center justify-center shrink-0"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-slate-700" />}
        </button>
        <div className="w-px h-5 bg-slate-300/60 dark:bg-white/15 mx-0.5" />
        <button
          type="button"
          data-testid="open-tech-stack-btn"
          disabled={!diagramDocument}
          onClick={(e) => {
            triggerRipple(e);
            setTechStackOpen(true);
          }}
          className="lg-pill lg-ripple-host text-xs font-medium px-3 py-1.5 rounded-full text-slate-700 dark:text-slate-100 hover:bg-white/85 dark:hover:bg-slate-800/80 flex items-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed transition-all"
          title={diagramDocument ? 'Open Tech Stack Summary & Excel export' : 'Create a diagram first'}
        >
          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> Tech Stack
        </button>
        {diagramDocument ? <ExportMenu
          getSvg={() => canvasSvg}
          filename={diagram?.name ?? 'diagram'}
          diagramId={id}
          getDocument={() => diagramDocument}
          selectedGroupId={inspectorNode?.groupId}
          defaultView3d={layered3d}
          onOpenTechStack={() => setTechStackOpen(true)}
        /> : <button disabled title="Create a diagram before exporting" className="text-xs px-3 py-1.5 rounded-full text-slate-400">Export</button>}
        <button
          onClick={(e) => {
            triggerRipple(e);
            setImportOpen(true);
          }}
          className="lg-pill lg-ripple-host text-xs font-medium px-3 py-1.5 rounded-full text-slate-700 dark:text-slate-100 hover:bg-white/85 dark:hover:bg-slate-800/80 flex items-center gap-1.5 transition-all"
          title="Import Mermaid flowchart source (FR-16)"
        >
          <ImportIcon className="w-3.5 h-3.5" /> Import
        </button>
        <button
          onClick={(e) => {
            triggerRipple(e);
            enterPresent();
          }}
          disabled={!diagramDocument}
          className={`lg-ripple-host text-xs font-medium px-3.5 py-1.5 rounded-full flex items-center gap-1.5 ${
            diagramDocument
              ? 'lg-btn-primary'
              : 'bg-slate-200/80 text-slate-400 cursor-not-allowed'
          }`}
          title={diagramDocument ? 'Present (fullscreen canvas, Esc to exit)' : 'Open a diagram first'}
        >
          <Play className="w-3.5 h-3.5" /> Present
        </button>
      </header>

      {/* Body: detached Liquid Glass islands */}
      <div className="flex-1 flex min-h-0 gap-2 relative">
        <div
          style={!narrowScreen && leftOpen ? { width: leftWidth } : undefined}
          className={
            narrowScreen
              ? (leftOpen ? 'w-full fixed inset-2 z-40 lg-slide-left flex' : 'hidden')
              : leftOpen ? 'shrink-0 hidden md:flex lg-slide-left' : 'hidden'
          }
        >
          {narrowScreen && leftOpen && (
            <button
              type="button"
              onClick={() => setLeftOpen(false)}
              aria-label="Close prompt panel"
              className="lg-pill absolute top-3 right-3 z-50 w-7 h-7 rounded-full flex items-center justify-center text-slate-600 hover:text-slate-900"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <GeneratePanel key={id} diagramId={id} selectedIds={selectedNodeIds} />
        </div>
        {!narrowScreen && leftOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize prompt panel"
            onPointerDown={startDockResize('left')}
            className="hidden md:block w-1.5 -mx-1 cursor-col-resize rounded-full bg-transparent hover:bg-blue-400/35 transition-colors shrink-0 z-20"
          />
        )}

        <main className="flex-1 flex flex-col min-w-0 gap-2">
          <div className="flex-1 min-h-0 rounded-2xl bg-white dark:bg-[#111318] border border-white/85 dark:border-white/10 shadow-[0_8px_30px_-8px_rgba(15,23,42,0.08),0_0_0_1px_rgba(15,23,42,0.05)] flex items-stretch relative overflow-hidden">
            {/* Eraser-style Left Floating Mode Switcher + Creation Pill Rail */}
            {diagram && project && !load.loading && !activeProposal && !isStreamingHere && (
              <div
                data-testid="canvas-tool-rail"
                className="absolute left-3 top-3 z-20 flex flex-col gap-1.5"
              >
                <div
                  data-testid="canvas-mode-toggle"
                  role="group"
                  aria-label="Canvas interaction mode"
                  className="lg-pill rounded-2xl p-1 flex flex-col gap-0.5"
                >
                  <button
                    type="button"
                    aria-label="Select mode"
                    aria-pressed={interactionMode === 'select'}
                    onClick={(e) => { triggerRipple(e); setInteractionMode('select'); }}
                    title="Select & edit elements (V) — click, box-select, drag nodes, resize sides"
                    className={`lg-ripple-host w-8 h-8 rounded-xl flex items-center justify-center transition-all ${
                      interactionMode === 'select'
                        ? 'lg-btn-primary text-white'
                        : 'lg-btn-ghost text-slate-600'
                    }`}
                  >
                    <MousePointer2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Move canvas mode"
                    aria-pressed={interactionMode === 'pan'}
                    onClick={(e) => { triggerRipple(e); setInteractionMode('pan'); }}
                    title="Move / pan diagram (H, or hold Space) — drag anywhere to pan"
                    className={`lg-ripple-host w-8 h-8 rounded-xl flex items-center justify-center transition-all ${
                      interactionMode === 'pan'
                        ? 'lg-btn-primary text-white'
                        : 'lg-btn-ghost text-slate-600'
                    }`}
                  >
                    <Hand className="w-4 h-4" />
                  </button>
                </div>
                <div className="lg-pill rounded-2xl p-1 flex flex-col gap-0.5">
                  <button
                    type="button"
                    onClick={(e) => { triggerRipple(e); handleQuickAddNode('service', 'Service'); }}
                    title="Add service node"
                    aria-label="Add service node"
                    className="w-8 h-8 rounded-xl lg-btn-ghost lg-ripple-host lg-morph flex items-center justify-center"
                  >
                    <Box className="w-4 h-4 text-blue-600" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { triggerRipple(e); handleQuickAddNode('database', 'Database'); }}
                    title="Add database node"
                    aria-label="Add database node"
                    className="w-8 h-8 rounded-xl lg-btn-ghost lg-ripple-host lg-morph flex items-center justify-center"
                  >
                    <Database className="w-4 h-4 text-amber-600" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { triggerRipple(e); handleQuickAddNode('queue', 'Queue'); }}
                    title="Add queue node"
                    aria-label="Add queue node"
                    className="w-8 h-8 rounded-xl lg-btn-ghost lg-ripple-host lg-morph flex items-center justify-center"
                  >
                    <Layers className="w-4 h-4 text-emerald-600" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => { triggerRipple(e); handleQuickAddNode('external', 'External'); }}
                    title="Add external service / actor"
                    aria-label="Add external node"
                    className="w-8 h-8 rounded-xl lg-btn-ghost lg-ripple-host lg-morph flex items-center justify-center"
                  >
                    <Globe className="w-4 h-4 text-slate-600" />
                  </button>
                  <div className="h-px bg-slate-200/80 mx-1 my-0.5" />
                  <button
                    type="button"
                    onClick={(e) => { triggerRipple(e); handleQuickAddGroup(); }}
                    title={selectedNodeIds.length > 0 ? 'Group selected nodes' : 'Add container group'}
                    aria-label="Add container group"
                    className="w-8 h-8 rounded-xl lg-btn-ghost lg-ripple-host lg-morph flex items-center justify-center"
                  >
                    <SquareStack className="w-4 h-4 text-violet-600" />
                  </button>
                </div>
                <div className="lg-pill rounded-2xl p-1 flex flex-col gap-0.5">
                  <GraphTools
                    variant="rail"
                    key={diagram.id}
                    selected={selectedNodeId}
                    document={storedDocument ?? {
                      schemaVersion: 1,
                      diagram: { id: diagram.id, name: diagram.name, type: (diagram.type as DiagramDocument['diagram']['type']) || 'architecture' },
                      project: { id: project.id, name: project.name },
                      warnings: [],
                      assumptions: [],
                      groups: [],
                      nodes: [],
                      edges: [],
                      layout: { pins: [] },
                    }}
                    save={(doc) => updateDocument(diagram.id, doc)}
                  />
                </div>
              </div>
            )}

            {/* Contextual Floating Liquid Glass Selection Pill */}
            {!activeProposal && !isStreamingHere && diagramDocument && (inspectorNode || inspectorGroup || inspectorEdge) && (
              <div className="absolute top-3 inset-x-0 z-20 flex justify-center pointer-events-none px-4">
              <div
                data-testid="selection-toolbar"
                className="lg-pill lg-spring-in pointer-events-auto rounded-full flex items-center gap-1.5 px-2.5 py-1 text-xs max-w-[82%]"
              >
                {inspectorNode && (
                  <>
                    <div className="flex items-center gap-1 pr-1.5 border-r border-slate-200/80">
                      {(['#FFFFFF', '#EFF6FF', '#FFFBEB', '#ECFDF5', '#F5F3FF', '#FFF1F2'] as const).map((sw) => (
                        <button
                          key={sw}
                          type="button"
                          onClick={() => handleNodeEdit(inspectorNode.id, { color: sw })}
                          title={`Fill ${sw}`}
                          aria-label={`Set color ${sw}`}
                          style={{ background: sw }}
                          className={`w-4 h-4 rounded-full border ${inspectorNode.color === sw ? 'border-blue-600 ring-1 ring-blue-500/40' : 'border-slate-300'}`}
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-0.5 pr-1.5 border-r border-slate-200/80">
                      {(['rounded', 'pill', 'rectangle'] as const).map((sh) => (
                        <button
                          key={sh}
                          type="button"
                          onClick={() => handleNodeEdit(inspectorNode.id, { shape: sh })}
                          className={`px-2 py-0.5 rounded-full text-[11px] capitalize ${(inspectorNode.shape ?? 'rounded') === sh ? 'bg-blue-50 text-blue-700 font-medium' : 'text-slate-600 hover:bg-slate-100'}`}
                        >
                          {sh === 'rectangle' ? 'Rect' : sh}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDuplicateNode(inspectorNode.id)}
                      className="p-1 rounded-full lg-btn-ghost"
                      title="Duplicate node"
                      aria-label="Duplicate node"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    {inspectorNode.pinned && (
                      <button
                        type="button"
                        onClick={() => handleUnpinElement(inspectorNode.id, false)}
                        className="p-1 rounded-full lg-btn-ghost text-blue-700"
                        title="Unpin position and size"
                        aria-label="Unpin node"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => deleteNodes(selectedNodeIds.length > 0 ? selectedNodeIds : [inspectorNode.id])}
                      className="p-1 rounded-full text-red-600 hover:bg-red-50"
                      title="Delete selected (Delete key)"
                      aria-label="Delete selected node"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                {!inspectorNode && inspectorGroup && (
                  <>
                    <span className="font-medium text-slate-800 px-1 truncate max-w-[8rem]">{inspectorGroup.label}</span>
                    <select
                      aria-label="Group style"
                      value={inspectorGroup.kind}
                      onChange={(e) => handleEditGroup(inspectorGroup.id, { kind: e.target.value })}
                      className="text-[11px] bg-white/80 border border-slate-200 rounded-full px-2 py-0.5 text-slate-700"
                    >
                      <option value="vpc">VPC</option>
                      <option value="region">Region</option>
                      <option value="subnet">Subnet</option>
                      <option value="securityGroup">Security group</option>
                      <option value="boundary">Boundary</option>
                      <option value="lane">Lane</option>
                    </select>
                    {inspectorGroup.pinned && (
                      <button
                        type="button"
                        onClick={() => handleUnpinElement(inspectorGroup.id, true)}
                        className="p-1 rounded-full lg-btn-ghost text-blue-700"
                        title="Unpin group"
                      >
                        <Unlink className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleDeleteGroup(inspectorGroup.id)}
                      className="p-1 rounded-full text-red-600 hover:bg-red-50"
                      title="Remove group (keep child nodes)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                {!inspectorNode && !inspectorGroup && inspectorEdge && (
                  <>
                    <div className="flex items-center gap-0.5 pr-1.5 border-r border-slate-200/80">
                      {(['solid', 'dashed', 'dotted'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => handleEditEdge(inspectorEdge.id, { style: st })}
                          className={`px-2 py-0.5 rounded-full text-[11px] capitalize ${(inspectorEdge.style ?? 'solid') === st ? 'bg-blue-50 text-blue-700 font-medium' : 'text-slate-600 hover:bg-slate-100'}`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleEditEdge(inspectorEdge.id, { directed: inspectorEdge.directed === false })}
                      className={`px-2 py-0.5 rounded-full text-[11px] ${inspectorEdge.directed !== false ? 'bg-blue-50 text-blue-700 font-medium' : 'text-slate-600 hover:bg-slate-100'}`}
                    >
                      Arrow
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReverseEdge(inspectorEdge.id)}
                      className="p-1 rounded-full lg-btn-ghost"
                      title="Reverse direction"
                      aria-label="Reverse connection direction"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteEdge(inspectorEdge.id)}
                      className="p-1 rounded-full text-red-600 hover:bg-red-50"
                      title="Delete connection"
                      aria-label="Delete connection"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>
              </div>
            )}

            {isStreamingHere && (liveStream.kind === 'generate' || liveStream.nodes.length > 0 || liveStream.groups.length > 0) ? (
              <ErrorBoundary diagramName={diagram?.name}>
                <StreamingCanvas
                  streamingElements={streamingElements}
                  streamingCursorPosition={streamingCursorPosition}
                  streamingIsComplete={false}
                  groups={liveStream.groups}
                  nodes={liveStream.nodes}
                  edges={liveStream.edges}
                  diagramType={liveStream.diagramType}
                  statusHint={liveStream.statusHint}
                  stage={liveStream.stage}
                  charCount={liveStream.charCount}
                  hudLabel={liveStream.kind === 'refine' ? 'Drawing changes…' : 'Drawing…'}
                  onCancel={liveStream.onCancel}
                  showGrid={showGrid}
                  className="w-full h-full"
                />
              </ErrorBoundary>
            ) : useElkCanvas && canvasDocument ? (
              <>
                <ErrorBoundary
                  exportDoc={canvasDocument}
                  diagramName={diagram?.name}
                >
                  <DiagramCanvas
                    document={canvasDocument}
                    layout={layout}
                    showGrid={showGrid}
                    showMiniMap={showMiniMap && !playbackFocus.focus.length && !activeProposal && !isStreamingHere}
                    interactionMode={interactionMode}
                    layered3d={layered3d}
                    onLayered3dChange={setLayered3d}
                    onHideMiniMap={() => setShowMiniMap(false)}
                    readOnly={Boolean(activeProposal)}
                    className="w-full h-full"
                    onSelectNode={setSelectedNodeId}
                    onSelectGroup={setSelectedGroupId}
                    onSelectEdge={setSelectedEdgeId}
                    onSelectionChange={setSelectedNodeIds}
                    onNodeMoved={handleNodeMoved}
                    onGroupMoved={handleGroupMoved}
                    onNodeResized={handleNodeResized}
                    onNodeTransform={handleNodeTransform}
                    onGroupTransform={handleGroupTransform}
                    onRenameElement={handleRenameElement}
                    onConnectEdge={handleConnectEdge}
                    onReconnectEdge={handleReconnectEdge}
                    onZoomChange={setZoom}
                    resolveLink={resolveLink}
                    onDrillDown={handleDrillDown}
                    collapsedGroups={collapsedGroups(diagram?.id ?? '')}
                    collapsedCounts={collapsedCounts}
                    onToggleGroupCollapsed={(groupId) => toggleGroupCollapsed(diagram?.id ?? '', groupId)}
                    fullGroups={activeProposal ? activeProposal.document.groups : storedDocument?.groups}
                    playback={effectivePlayback}
                  />
                </ErrorBoundary>
                {isStreamingHere && liveStream.kind === 'refine' && (
                  <StreamingHudPill
                    label="Drawing changes…"
                    statusHint={liveStream.statusHint}
                    groupCount={liveStream.groups.length}
                    nodeCount={liveStream.nodes.length}
                    edgeCount={liveStream.edges.length}
                    onCancel={liveStream.onCancel}
                  />
                )}
                {activeProposal && (
                  <div className="absolute top-3 inset-x-0 z-20 flex justify-center pointer-events-none px-4">
                  <div
                    data-testid="canvas-proposal-banner"
                    role="status"
                    className="lg-pill lg-spring-in pointer-events-auto flex items-center gap-3 rounded-full px-4 py-1.5 text-xs text-slate-800 max-w-[92%]"
                  >
                    <span className="font-semibold text-blue-700 shrink-0">Previewing AI proposal</span>
                    <span className="text-slate-600 truncate">{activeProposal.summary}</span>
                    <button
                      type="button"
                      disabled={activeProposal.applying}
                      onClick={activeProposal.onApply}
                      className="lg-btn-primary rounded-full px-3 py-1 text-[11px] font-medium disabled:opacity-50 shrink-0"
                    >
                      Apply
                    </button>
                    <button
                      type="button"
                      disabled={activeProposal.applying}
                      onClick={activeProposal.onDiscard}
                      className="rounded-full border border-slate-300/80 bg-white/80 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-white disabled:opacity-50 shrink-0"
                    >
                      Discard
                    </button>
                  </div>
                  </div>
                )}
              </>
            ) : (
              diagramDocument ? <ReferenceCanvas /> : (
                <div className="m-auto text-center p-8 max-w-sm lg-fade-in">
                  {load.loading ? (
                    <div className="space-y-3 w-64 mx-auto" aria-label="Loading diagram">
                      <div className="h-5 w-40 mx-auto rounded-full lg-shimmer" />
                      <div className="h-14 w-full rounded-2xl lg-shimmer" />
                      <div className="h-14 w-52 mx-auto rounded-2xl lg-shimmer" />
                    </div>
                  ) : (
                    <>
                      <h2 className="font-semibold text-lg text-slate-900">Start your diagram</h2>
                      <p className="text-sm text-slate-500 mt-2">Pick a shape on the left rail, describe it in Generate, or import a Mermaid flowchart.</p>
                      <div className="mt-4 flex items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={(e) => { triggerRipple(e); handleQuickAddNode('service', 'Service'); }}
                          className="lg-btn-primary lg-ripple-host rounded-full px-4 py-1.5 text-xs font-medium"
                        >
                          + Add first node
                        </button>
                        <button
                          type="button"
                          className="rounded-full border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          onClick={() => setImportOpen(true)}
                        >
                          Import flowchart
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            )}

            {/* Compact Floating Liquid Glass Bottom-Right Viewport Capsule */}
            <div className="lg-pill rounded-full absolute bottom-3 right-3 z-20 flex items-center gap-0.5 px-1.5 py-1 text-xs text-slate-700">
              <button
                type="button"
                onClick={() => {
                  const next = Math.max(0.2, zoom - 0.1);
                  setZoom(next);
                  emitZoom(next);
                }}
                className="w-6 h-6 rounded-full lg-btn-ghost flex items-center justify-center"
                title="Zoom out"
                aria-label="Zoom out"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={emitFit}
                className="min-w-[42px] px-1 h-6 rounded-full lg-btn-ghost text-[11px] font-medium tabular-nums"
                title="Zoom to fit"
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = Math.min(2, zoom + 0.1);
                  setZoom(next);
                  emitZoom(next);
                }}
                className="w-6 h-6 rounded-full lg-btn-ghost flex items-center justify-center"
                title="Zoom in"
                aria-label="Zoom in"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <div className="w-px h-4 bg-slate-300/60 mx-0.5" />
              <button
                type="button"
                onClick={emitFit}
                className="w-6 h-6 rounded-full lg-btn-ghost active:scale-90 transition-transform flex items-center justify-center"
                title="Fit view"
                aria-label="Fit view"
              >
                <Maximize className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setShowGrid((g) => {
                    const next = !g;
                    localStorage.setItem('sd-grid', next ? 'on' : 'off');
                    return next;
                  })
                }
                className={`w-6 h-6 rounded-full active:scale-90 transition-all flex items-center justify-center ${showGrid ? 'bg-blue-50 text-blue-600' : 'lg-btn-ghost text-slate-400'}`}
                title={showGrid ? 'Hide canvas grid' : 'Show canvas grid'}
                aria-label={showGrid ? 'Hide canvas grid' : 'Show canvas grid'}
                aria-pressed={showGrid}
              >
                <Grid3x3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setShowMiniMap((m) => !m)}
                className={`w-6 h-6 rounded-full active:scale-90 transition-all flex items-center justify-center ${showMiniMap ? 'bg-blue-50 text-blue-600' : 'lg-btn-ghost text-slate-400'}`}
                title={showMiniMap ? 'Hide minimap' : 'Show minimap'}
                aria-pressed={showMiniMap}
              >
                <MapIcon className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {(storedDocument?.scenes?.length ?? 0) > 0 && (
            <PlaybackBar
              scenes={storedDocument!.scenes!}
              onSceneChange={handlePlaybackSceneChange}
              onReducedMotionChange={setPlaybackReducedMotion}
              onNavigate={(linkedDiagramId) => handleDrillDown('', linkedDiagramId)}
            />
          )}

          <div className="px-2 text-[11px] text-slate-500 flex items-center gap-3">
            {selectedNodeIds.length > 0 && (
              <button
                onClick={() => deleteNodes(selectedNodeIds)}
                className="flex items-center gap-1 text-red-600 hover:text-red-700 hover:underline font-medium"
                title="Delete selected nodes (Delete key)"
              >
                <Trash2 className="w-3 h-3" /> Delete {selectedNodeIds.length} node
                {selectedNodeIds.length === 1 ? '' : 's'}
              </button>
            )}
            <button
              onClick={() => setUseElkCanvas((v) => !v)}
              className="hover:text-slate-800 underline decoration-dotted"
              title="Toggle between the ELK/React Flow rendered canvas and the hand-built reference fixture"
            >
              {useElkCanvas ? 'Showing: ELK-rendered canvas' : 'Showing: reference fixture'}
            </button>
            <span className="hidden lg:inline text-slate-400">
              Double-click any node or group to rename · Drag any of 8 handles to resize
            </span>
            {diagramDocument && useElkCanvas && layout.nodes.length === 0 && (
              <span className="text-amber-700">— no layout result (check console)</span>
            )}
          </div>

          <JsonSourcePane key={id}
            document={diagramDocument}
            diagramId={diagram?.id}
            baseRevisionId={diagram?.latestRevisionId}
            onSaved={() => void refresh()}
            onDirtyChange={setJsonDirty}
          />
        </main>

        {!narrowScreen && rightOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize inspector panel"
            onPointerDown={startDockResize('right')}
            className="hidden md:block w-1.5 -mx-1 cursor-col-resize rounded-full bg-transparent hover:bg-blue-400/35 transition-colors shrink-0 z-20"
          />
        )}
        {rightOpen && (
          <div
            style={!narrowScreen ? { width: rightWidth } : undefined}
            className={
              narrowScreen
                ? 'w-full fixed inset-2 z-40 lg-slide-right flex'
                : 'shrink-0 hidden md:flex lg-slide-right'
            }
          >
            {narrowScreen && (
              <button
                type="button"
                onClick={() => setRightOpen(false)}
                aria-label="Close inspector panel"
                className="lg-pill absolute top-3 right-3 z-50 w-7 h-7 rounded-full flex items-center justify-center text-slate-600 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            )}
            <InspectorPanel
              node={inspectorNode}
              group={inspectorGroup}
              edge={inspectorEdge}
              groups={groupOptions}
              onEdit={handleNodeEdit}
              onEditGroup={handleEditGroup}
              onDeleteGroup={handleDeleteGroup}
              onUnpinElement={handleUnpinElement}
              onEditEdge={handleEditEdge}
              onDeleteEdge={handleDeleteEdge}
              document={diagramDocument}
              onOpenLinked={handleDrillDown}
            />
          </div>
        )}
      </div>
    </div>
  );
}
