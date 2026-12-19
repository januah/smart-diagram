import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ChevronDown,
  ChevronRight,
  Grid3x3,
  Map as MapIcon,
  Import as ImportIcon,
  LayoutDashboard,
  Maximize,
  Minimize,
  Play,
  Redo2,
  RefreshCw,
  Trash2,
  Undo2,
  Waypoints,
} from 'lucide-react';
import { GraphTools } from '../editor/GraphTools';
import { ExportMenu } from '../editor/ExportMenu';
import { GeneratePanel } from '../editor/GeneratePanel';
import { ImportMermaidDialog } from '../editor/ImportMermaidDialog';
import { InspectorPanel, type InspectorNode } from '../editor/InspectorPanel';
import { JsonSourcePane } from '../editor/JsonSourcePane';
import { PlaybackBar } from '../editor/PlaybackBar';
import { ShellNav } from '../components/ShellNav';
import { ReferenceCanvas } from '../editor/ReferenceCanvas';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { DiagramCanvas, useElkLayout } from '../renderers';
import { useStore } from '../store/StoreContext';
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
    streamingIsComplete,
  } = useStore();
  const diagram = getDiagram(id ?? '');
  const storedDocument = getDocument(id ?? '') ?? null;
  // Collapse state hides descendant content on the canvas only; edits below all
  // operate on the stored document so nothing is lost when a group expands.
  const diagramDocument = storedDocument;
  const visibleDocument = viewDocument(id ?? '') ?? storedDocument;
  const layout = useElkLayout(visibleDocument);
  const [leftOpen, setLeftOpen] = useState(location.search !== '?blank');
  const [rightOpen, setRightOpen] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [useElkCanvas, setUseElkCanvas] = useState(true);
  const [showGrid, setShowGrid] = useState(()=>localStorage.getItem('sd-grid')!=='off');
  const [showMiniMap, setShowMiniMap] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [presenting, setPresenting] = useState(false);
  const [importOpen, setImportOpen] = useState(() => location.search === '?import');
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
      if (presentingRef.current || document.querySelector('dialog[open]') || target?.tagName === 'SELECT') return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNodeIds.length > 0) {
        e.preventDefault();
        deleteNodesRef.current(selectedNodeIds);
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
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

  const project = getProject(diagram?.projectId ?? '');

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
                to="/"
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
    <div className="h-screen flex flex-col overflow-hidden">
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
      {/* Present mode: fullscreen canvas overlay (Esc or the exit button). */}
      {presenting && diagramDocument && (
        <div className="fixed inset-0 z-50 bg-white flex flex-col">
          <div className="flex items-center gap-2 px-4 h-12 border-b border-slate-200 shrink-0">
            <span className="text-sm font-medium truncate">{diagramDocument.diagram.name}</span>
            <span className="text-[11px] text-slate-600 border border-slate-200 rounded px-1.5 py-0.5">
              {diagramDocument.diagram.type}
            </span>
            <div className="flex-1" />
            <span className="text-[11px] text-slate-600 hidden sm:inline">Esc to exit</span>
            <button
              onClick={exitPresent}
              className="p-1.5 rounded hover:bg-slate-100 text-slate-700"
              title="Exit present mode (Esc)"
              aria-label="Exit present mode"
            >
              <Minimize className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 min-h-0">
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
                className="w-full h-full"
                onSelectNode={() => undefined}
              />
            </ErrorBoundary>
          </div>
        </div>
      )}

      {/* Top bar */}
      <header className="bg-white border-b border-slate-200 h-12 flex items-center px-3 gap-2 shrink-0 z-10">
        <Link to="/" className="flex items-center gap-2 text-sm text-slate-500 hover:text-slate-700 mr-1" title="Dashboard">
          <Waypoints className="w-4 h-4 text-blue-600" />
        </Link>
        {/* AC-07: the trail reflects drill-down history. Each crumb navigates
            back to that diagram, so the user can always return to the original. */}
        <nav className="text-sm text-slate-500 flex items-center gap-1 min-w-0" aria-label="Diagram trail">
          <Link to="/" className="hover:text-slate-700 truncate">
            {project?.name ?? 'Dashboard'}
          </Link>
          <span className="text-slate-300">/</span>
          {/* Every crumb is a button, including the current diagram: clicking a
              crumb navigates (and the trail memo truncates), so the current one
              stays clickable rather than becoming dead text. */}
          {trail.map((entry, i) => (
            <span key={entry.id} className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                className={`truncate max-w-[10rem] ${
                  i === trail.length - 1 ? 'text-slate-800 font-medium' : 'hover:text-slate-700 hover:underline'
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
        <span className="text-[11px] text-slate-500 border border-slate-200 rounded px-1.5 py-0.5 shrink-0">
          {diagram?.type ?? 'architecture'}
        </span>
        <span
          className="text-xs text-emerald-600 flex items-center gap-1 shrink-0"
          title="Autosave (debounced revision commits, PRD FR-09)"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          <span role="status" className={saveStatus[id ?? '']==='Save failed'?'text-red-700 font-medium':'text-slate-700'}>
            {saveStatus[id ?? ''] === 'Save failed' ? "Couldn't save. Your changes are still here." : (saveStatus[id ?? ''] ?? (diagram?.latestRevisionId ? 'Saved' : 'Draft'))}
          </span>
          {saveStatus[id ?? ''] === 'Save failed' && (
            <>
              <button
                onClick={() => void retrySave(id)}
                className="p-0.5 rounded hover:bg-slate-100 text-red-700"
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

        <div className="flex items-center gap-1">
          <button
            onClick={() => diagramId && void undoDocument(diagramId)}
            disabled={!undoAvailable}
            className={`p-1.5 rounded ${undoAvailable ? 'hover:bg-slate-100 text-slate-500' : 'text-slate-300 cursor-not-allowed'}`}
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => diagramId && void redoDocument(diagramId)}
            disabled={!redoAvailable}
            className={`p-1.5 rounded ${redoAvailable ? 'hover:bg-slate-100 text-slate-500' : 'text-slate-300 cursor-not-allowed'}`}
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="w-4 h-4" />
          </button>
        </div>
        <div className="w-px h-5 bg-slate-200 mx-1" />
        <div className="flex items-center gap-1">
          <button
            onClick={handleRelayout}
            disabled={!diagramDocument}
            className={`p-1.5 rounded ${diagramDocument ? 'hover:bg-slate-100 text-slate-500' : 'text-slate-300 cursor-not-allowed'}`}
            title="Re-layout (ELK): clears all user pins and recomputes the layout"
          >
            <LayoutDashboard className="w-4 h-4" />
          </button>
          <button onClick={emitFit} className="p-1.5 rounded hover:bg-slate-100 text-slate-500" title="Fit view">
            <Maximize className="w-4 h-4" />
          </button>
          <button
            onClick={() =>
              setShowGrid((g) => {
                const next = !g;
                localStorage.setItem('sd-grid', next ? 'on' : 'off');
                return next;
              })
            }
            className={`p-1.5 rounded ${showGrid ? 'hover:bg-slate-100 text-slate-600' : 'text-slate-400'}`}
            title={showGrid ? 'Hide canvas grid' : 'Show canvas grid'}
            aria-label={showGrid ? 'Hide canvas grid' : 'Show canvas grid'}
            aria-pressed={showGrid}
          >
            <Grid3x3 className="w-4 h-4" />
          </button>
          <button
            onClick={() => setShowMiniMap((m) => !m)}
            className={`p-1.5 rounded ${showMiniMap ? 'hover:bg-slate-100 text-slate-500' : 'text-slate-300'}`}
            title={showMiniMap ? 'Hide minimap' : 'Show minimap'}
            aria-pressed={showMiniMap}
          >
            <MapIcon className="w-4 h-4" />
          </button>
          <button
            onClick={() => {
              const next = Math.max(0.2, zoom - 0.1);
              setZoom(next);
              emitZoom(next);
            }}
            className="text-xs text-slate-500 w-12 text-center select-none hover:bg-slate-100 rounded py-1"
            title="Zoom out"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            onClick={() => {
              const next = Math.min(2, zoom + 0.1);
              setZoom(next);
              emitZoom(next);
            }}
            className="text-xs text-slate-500 w-6 select-none hover:bg-slate-100 rounded"
            title="Zoom in"
          >
            +
          </button>
        </div>
        <div className="w-px h-5 bg-slate-200 mx-1" />
        {diagramDocument ? <ExportMenu
          getSvg={() => canvasSvg}
          filename={diagram?.name ?? 'diagram'}
          diagramId={id}
          getDocument={() => diagramDocument}
          selectedGroupId={inspectorNode?.groupId}
        /> : <button disabled title="Create a diagram before exporting" className="text-sm text-slate-500">Export</button>}
        <button
          onClick={() => setImportOpen(true)}
          className="text-sm px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center gap-1.5"
          title="Import Mermaid flowchart source (FR-16)"
        >
          <ImportIcon className="w-4 h-4" /> Import
        </button>
        <button
          onClick={enterPresent}
          disabled={!diagramDocument}
          className={`text-sm px-3 py-1.5 rounded-lg flex items-center gap-1.5 ${
            diagramDocument
              ? 'bg-blue-600 text-white hover:bg-blue-700'
              : 'bg-slate-200 text-slate-400 cursor-not-allowed'
          }`}
          title={diagramDocument ? 'Present (fullscreen canvas, Esc to exit)' : 'Open a diagram first'}
        >
          <Play className="w-4 h-4" /> Present
        </button>
      </header>

      {/* Body */}
      <div className="flex-1 flex min-h-0">
        <div
          style={!narrowScreen && leftOpen ? { width: leftWidth } : undefined}
          className={
            narrowScreen
              ? (leftOpen ? 'w-full fixed inset-0 z-40 bg-white border-r' : 'hidden')
              : leftOpen ? 'shrink-0 hidden md:flex' : 'hidden'
          }
        >
          <GeneratePanel key={id} diagramId={id} selectedIds={selectedNodeIds} />
        </div>
        {!narrowScreen && leftOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize prompt panel"
            onPointerDown={startDockResize('left')}
            className="hidden md:block w-1 cursor-col-resize bg-transparent hover:bg-blue-200 transition-colors shrink-0"
          />
        )}
        <button
          onClick={() =>
            setLeftOpen((o) => {
              const next = !o;
              if (next && singleDock) setRightOpen(false);
              return next;
            })
          }
          className={
            narrowScreen
              ? 'flex items-center px-2 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 absolute left-0 top-1/2 -translate-y-1/2 z-30 rounded-r-lg'
              : 'hidden md:flex items-center px-0.5 bg-slate-100 hover:bg-slate-200 text-slate-600'
          }
          title={leftOpen ? 'Hide prompt panel' : 'Show prompt panel'}
          aria-label={leftOpen ? 'Hide prompt panel' : 'Show prompt panel'}
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${leftOpen ? 'rotate-90' : '-rotate-90'}`} />
        </button>

        <main className={
          narrowScreen
            ? 'flex-1 flex flex-col min-w-0 bg-sd-canvas-alt'
            : 'flex-1 flex flex-col min-w-0 bg-sd-canvas-alt'
        }>
          {diagram && project && !load.loading && <div className="flex flex-wrap gap-3 px-4 py-2 bg-white border-b text-sm text-blue-700 [&>button:disabled]:text-slate-400">
            <GraphTools key={diagram.id} selected={selectedNodeId} document={storedDocument ?? {
              schemaVersion:1, diagram:{id:diagram.id,name:diagram.name,type:(diagram.type as DiagramDocument['diagram']['type']) || 'architecture'},project:{id:project.id,name:project.name},
              warnings:[],assumptions:[],groups:[], nodes:[], edges:[],layout:{pins:[]}
            }} save={doc=>updateDocument(diagram.id,doc)}/>
          </div>}
          <div className="flex-1 overflow-hidden p-3">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm min-h-0 h-full flex items-stretch">
              {useElkCanvas && diagramDocument ? (
                <ErrorBoundary
                  exportDoc={diagramDocument}
                  diagramName={diagram?.name}
                >
                  <DiagramCanvas
                    document={visibleDocument ?? diagramDocument}
                    layout={layout}
                    showGrid={showGrid}
                    showMiniMap={showMiniMap && !playbackFocus.focus.length}
                    className="w-full h-full"
                    onSelectNode={setSelectedNodeId}
                    onSelectEdge={setSelectedEdgeId}
                    onSelectionChange={setSelectedNodeIds}
                    onNodeMoved={handleNodeMoved}
                    onNodeResized={handleNodeResized}
                    onConnectEdge={handleConnectEdge}
                    onReconnectEdge={handleReconnectEdge}
                    onZoomChange={setZoom}
                    resolveLink={resolveLink}
                    onDrillDown={handleDrillDown}
                    collapsedGroups={collapsedGroups(diagram?.id ?? '')}
                    collapsedCounts={collapsedCounts}
                    onToggleGroupCollapsed={(groupId) => toggleGroupCollapsed(diagram?.id ?? '', groupId)}
                    fullGroups={storedDocument?.groups}
                    playback={effectivePlayback}
                    streamingElements={streamingElements}
                    streamingCursorPosition={streamingCursorPosition}
                    streamingIsComplete={streamingIsComplete}
                  />
                </ErrorBoundary>
              ) : (
                diagramDocument ? <ReferenceCanvas /> : <div className="m-auto text-center p-6"><h2 className="font-semibold text-lg">{load.loading ? 'Opening diagram…' : 'Start your diagram'}</h2><p className="text-sm text-slate-600 mt-2">Use Add node, describe it in Generate or import a Mermaid flowchart.</p><button className="mt-4 text-blue-700" onClick={() => setImportOpen(true)}>Import flowchart</button></div>
              )}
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
          <div className="px-3 pb-1 text-[11px] text-slate-400 flex items-center gap-2">
            {selectedNodeIds.length > 0 && (
              <button
                onClick={() => deleteNodes(selectedNodeIds)}
                className="flex items-center gap-1 text-red-500 hover:text-red-600 hover:underline"
                title="Delete selected nodes (Delete key)"
              >
                <Trash2 className="w-3 h-3" /> Delete {selectedNodeIds.length} node
                {selectedNodeIds.length === 1 ? '' : 's'}
              </button>
            )}
            <button
              onClick={() => setUseElkCanvas((v) => !v)}
              className="hover:text-slate-600 underline decoration-dotted"
              title="Toggle between the ELK/React Flow rendered canvas and the hand-built reference fixture"
            >
              {useElkCanvas ? 'Showing: ELK-rendered canvas' : 'Showing: reference fixture'}
            </button>
            {diagramDocument && useElkCanvas && layout.nodes.length === 0 && (
              <span className="text-amber-600">— no layout result (check console)</span>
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

        <button
          onClick={() =>
            setRightOpen((o) => {
              const next = !o;
              if (next && singleDock) setLeftOpen(false);
              return next;
            })
          }
          className={
            narrowScreen
              ? 'flex items-center px-2 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 absolute right-0 top-1/2 -translate-y-1/2 z-30 rounded-l-lg'
              : 'hidden md:flex items-center px-0.5 bg-slate-100 hover:bg-slate-200 text-slate-600'
          }
          title={rightOpen ? 'Hide inspector' : 'Show inspector'}
          aria-label={rightOpen ? 'Hide inspector' : 'Show inspector'}
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${rightOpen ? '-rotate-90' : 'rotate-90'}`} />
        </button>
        {!narrowScreen && rightOpen && (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize inspector panel"
            onPointerDown={startDockResize('right')}
            className="hidden md:block w-1 cursor-col-resize bg-transparent hover:bg-blue-200 transition-colors shrink-0"
          />
        )}
        {rightOpen && (
          <div
            style={!narrowScreen ? { width: rightWidth } : undefined}
            className={
              narrowScreen
                ? 'w-full fixed inset-0 z-40 bg-white border-l'
                : 'shrink-0 hidden md:flex'
            }
          >
            <InspectorPanel
              node={inspectorNode}
              edge={inspectorEdge}
              groups={groupOptions}
              onEdit={handleNodeEdit}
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
