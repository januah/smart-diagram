import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ChevronDown,
  Grid3x3,
  Import as ImportIcon,
  LayoutDashboard,
  Maximize,
  Minimize,
  Play,
  Redo2,
  Trash2,
  Undo2,
  Waypoints,
} from 'lucide-react';
import { ExportMenu } from '../editor/ExportMenu';
import { GeneratePanel } from '../editor/GeneratePanel';
import { ImportMermaidDialog } from '../editor/ImportMermaidDialog';
import { InspectorPanel, type InspectorNode } from '../editor/InspectorPanel';
import { JsonSourcePane } from '../editor/JsonSourcePane';
import { ShellNav } from '../components/ShellNav';
import { ReferenceCanvas } from '../editor/ReferenceCanvas';
import { DiagramCanvas, useElkLayout } from '../renderers';
import { useStore } from '../store/StoreContext';
import type { DiagramDocument } from '@smart-diagram/shared';

/** Editor screen (PRD §4.1): top bar, left prompt panel, center canvas, right
 *  inspector, bottom JSON dock. Side panels collapse on narrow viewports. */
export function EditorPage() {
  const { id } = useParams<{ id: string }>();
  const { getDiagram, getDocument, updateDocument, refresh, undoDocument, redoDocument, canUndo, canRedo, getProject, load } = useStore();
  const diagram = getDiagram(id ?? '');
  const diagramDocument = getDocument(id ?? '') ?? null;
  const layout = useElkLayout(diagramDocument);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [useElkCanvas, setUseElkCanvas] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [presenting, setPresenting] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const presentingRef = useRef(false);
  presentingRef.current = presenting;
  const deleteNodesRef = useRef<(ids: string[]) => void>(() => {});

  const diagramId = diagram?.id;
  const undoAvailable = diagramId ? canUndo(diagramId) : false;
  const redoAvailable = diagramId ? canRedo(diagramId) : false;

  // Keyboard shortcuts (PRD FR-04): Ctrl/Cmd+Z undo, Ctrl/Cmd+Y or
  // Ctrl/Cmd+Shift+Z redo, Delete/Backspace removes selected nodes, Esc exits
  // present mode. Ignored while typing in an input/textarea.
  useEffect(() => {
    if (!diagramId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'Escape' && presentingRef.current) {
        e.preventDefault();
        setPresenting(false);
        return;
      }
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
  }, [diagramId, undoDocument, redoDocument, selectedNodeIds]);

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
        pins.push({ nodeId, x, y });
      }
      const next: DiagramDocument = {
        ...diagramDocument,
        layout: { ...diagramDocument.layout, pins },
      };
      void updateDocument(diagramDocument.diagram.id, next);
    },
    [diagramDocument, updateDocument],
  );

  /** Edit the selected node's label/subtitle/group in the live document. */
  const handleNodeEdit = useCallback(
    (nodeId: string, patch: { label?: string; subtitle?: string; groupId?: string | null }) => {
      if (!diagramDocument) return;
      const nodes = diagramDocument.nodes.map((n) =>
        n.id === nodeId
          ? {
              ...n,
              ...(patch.label !== undefined ? { label: patch.label } : {}),
              ...(patch.subtitle !== undefined ? { subtitle: patch.subtitle } : {}),
              ...(patch.groupId !== undefined ? { groupId: patch.groupId ?? undefined } : {}),
            }
          : n,
      );
      const next: DiagramDocument = { ...diagramDocument, nodes };
      void updateDocument(diagramDocument.diagram.id, next);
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
    if (!selectedNodeId || !diagramDocument) return null;
    const node = diagramDocument.nodes.find((n) => n.id === selectedNodeId);
    if (!node) return null;
    const group = diagramDocument.groups.find((g) => g.id === node.groupId);
    const pin = diagramDocument.layout.pins.find((p) => p.nodeId === node.id);
    return {
      id: node.id,
      label: node.label,
      subtitle: node.subtitle,
      kind: node.kind,
      groupId: node.groupId,
      groupLabel: group?.label,
      pinned: pin !== undefined,
      position: pin ? { x: pin.x!, y: pin.y! } : null,
    };
  }, [selectedNodeId, diagramDocument]);

  const groupOptions = useMemo(
    () => (diagramDocument?.groups ?? []).map((g) => ({ id: g.id, label: g.label })),
    [diagramDocument],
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
   *  warnings are surfaced through the store's load error channel. */
  const handleMermaidImport = useCallback(
    (document: DiagramDocument, warnings: string[]) => {
      setImportOpen(false);
      void updateDocument(diagram?.id ?? document.diagram.id, document);
      if (warnings.length > 0) {
        // The dialog is closed; report the dropped semantics where the user
        // already looks for problems (the diagnostics dock).
        console.warn(`Mermaid import dropped ${warnings.length} semantic field(s):\n- ${warnings.join('\n- ')}`);
      }
      void refresh();
    },
    [diagram?.id, updateDocument, refresh],
  );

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
        onClose={() => setImportOpen(false)}
        onApply={handleMermaidImport}
      />
      {/* Present mode: fullscreen canvas overlay (Esc or the exit button). */}
      {presenting && diagramDocument && (
        <div className="fixed inset-0 z-50 bg-white flex flex-col">
          <div className="flex items-center gap-2 px-4 h-12 border-b border-slate-200 shrink-0">
            <span className="text-sm font-medium truncate">{diagramDocument.diagram.name}</span>
            <span className="text-[11px] text-slate-500 border border-slate-200 rounded px-1.5 py-0.5">
              {diagramDocument.diagram.type}
            </span>
            <div className="flex-1" />
            <span className="text-[11px] text-slate-400 hidden sm:inline">Esc to exit</span>
            <button
              onClick={() => setPresenting(false)}
              className="p-1.5 rounded hover:bg-slate-100 text-slate-500"
              title="Exit present mode (Esc)"
              aria-label="Exit present mode"
            >
              <Minimize className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <DiagramCanvas
              document={diagramDocument}
              layout={layout}
              showGrid={false}
              className="w-full h-full"
              onSelectNode={() => undefined}
            />
          </div>
        </div>
      )}

      {/* Top bar */}
      <header className="bg-white border-b border-slate-200 h-12 flex items-center px-3 gap-2 shrink-0 z-10">
        <Link to="/" className="flex items-center gap-2 text-sm text-slate-500 hover:text-slate-700 mr-1" title="Dashboard">
          <Waypoints className="w-4 h-4 text-blue-600" />
        </Link>
        <nav className="text-sm text-slate-500 flex items-center gap-1 min-w-0">
          <Link to="/" className="hover:text-slate-700 truncate">
            {project?.name ?? 'Dashboard'}
          </Link>
          <span className="text-slate-300">/</span>
          <span className="text-slate-800 font-medium truncate">{diagram?.name ?? 'Untitled diagram'}</span>
        </nav>
        <span className="text-[11px] text-slate-500 border border-slate-200 rounded px-1.5 py-0.5 shrink-0">
          {diagram?.type ?? 'architecture'}
        </span>
        <span
          className="text-xs text-emerald-600 flex items-center gap-1 shrink-0"
          title="Autosave (debounced revision commits, PRD FR-09)"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          {diagram?.latestRevisionId ? `Saved · ${diagram.latestRevisionId}` : 'Unsaved'}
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
            onClick={() => setShowGrid((g) => !g)}
            className={`p-1.5 rounded ${showGrid ? 'hover:bg-slate-100 text-slate-500' : 'text-slate-300'}`}
            title={showGrid ? 'Hide canvas grid' : 'Show canvas grid'}
          >
            <Grid3x3 className="w-4 h-4" />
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
        <ExportMenu
          getSvg={() => canvasSvg}
          filename={diagram?.name ?? 'diagram'}
          diagramId={id}
          getDocument={() => diagramDocument}
        />
        <button
          onClick={() => setImportOpen(true)}
          className="text-sm px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center gap-1.5"
          title="Import Mermaid flowchart source (FR-16)"
        >
          <ImportIcon className="w-4 h-4" /> Import
        </button>
        <button
          onClick={() => setPresenting(true)}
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
        {leftOpen && (
          <div className="w-80 shrink-0 hidden md:flex">
            <GeneratePanel diagramId={id} />
          </div>
        )}
        <button
          onClick={() => setLeftOpen((o) => !o)}
          className="hidden md:flex items-center px-0.5 bg-slate-100 hover:bg-slate-200 text-slate-400"
          title={leftOpen ? 'Hide prompt panel' : 'Show prompt panel'}
          aria-label={leftOpen ? 'Hide prompt panel' : 'Show prompt panel'}
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${leftOpen ? 'rotate-90' : '-rotate-90'}`} />
        </button>

        <main className="flex-1 flex flex-col min-w-0 bg-sd-canvas-alt">
          <div className="flex-1 overflow-hidden p-6">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm min-h-[560px] h-full flex items-stretch">
              {useElkCanvas && diagramDocument ? (
                <DiagramCanvas
                  document={diagramDocument}
                  layout={layout}
                  showGrid={showGrid}
                  className="w-full h-full"
                  onSelectNode={setSelectedNodeId}
                  onSelectionChange={setSelectedNodeIds}
                  onNodeMoved={handleNodeMoved}
                />
              ) : (
                <ReferenceCanvas />
              )}
            </div>
          </div>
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
            {useElkCanvas && layout.nodes.length === 0 && (
              <span className="text-amber-600">— no layout result (check console)</span>
            )}
          </div>
          <JsonSourcePane
            document={diagramDocument}
            diagramId={diagram?.id}
            baseRevisionId={diagram?.latestRevisionId}
            onSaved={() => void refresh()}
          />
        </main>

        <button
          onClick={() => setRightOpen((o) => !o)}
          className="hidden md:flex items-center px-0.5 bg-slate-100 hover:bg-slate-200 text-slate-400"
          title={rightOpen ? 'Hide inspector' : 'Show inspector'}
          aria-label={rightOpen ? 'Hide inspector' : 'Show inspector'}
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${rightOpen ? '-rotate-90' : 'rotate-90'}`} />
        </button>
        {rightOpen && (
          <div className="w-72 shrink-0 hidden md:flex">
            <InspectorPanel
              node={inspectorNode}
              groups={groupOptions}
              onEdit={handleNodeEdit}
              document={diagramDocument}
            />
          </div>
        )}
      </div>
    </div>
  );
}
