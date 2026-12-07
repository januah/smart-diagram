import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ChevronDown,
  Grid3x3,
  LayoutDashboard,
  Maximize,
  Play,
  Redo2,
  Undo2,
  Waypoints,
} from 'lucide-react';
import { ExportMenu } from '../editor/ExportMenu';
import { GeneratePanel } from '../editor/GeneratePanel';
import { InspectorPanel, type InspectorNode } from '../editor/InspectorPanel';
import { JsonSourcePane } from '../editor/JsonSourcePane';
import { ReferenceCanvas } from '../editor/ReferenceCanvas';
import { DiagramCanvas, useElkLayout } from '../renderers';
import { useStore } from '../store/StoreContext';
import type { DiagramDocument } from '@smart-diagram/shared';

/** Editor screen (PRD §4.1): top bar, left prompt panel, center canvas, right
 *  inspector, bottom JSON dock. Side panels collapse on narrow viewports. */
export function EditorPage() {
  const { id } = useParams<{ id: string }>();
  const { getDiagram, getDocument, updateDocument, refresh, undoDocument, redoDocument, canUndo, canRedo, getProject } = useStore();
  const diagram = getDiagram(id ?? '');
  const diagramDocument = getDocument(id ?? '') ?? null;
  const layout = useElkLayout(diagramDocument);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [useElkCanvas, setUseElkCanvas] = useState(true);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const diagramId = diagram?.id;
  const undoAvailable = diagramId ? canUndo(diagramId) : false;
  const redoAvailable = diagramId ? canRedo(diagramId) : false;

  // Keyboard shortcuts (PRD FR-04): Ctrl/Cmd+Z undo, Ctrl/Cmd+Y or
  // Ctrl/Cmd+Shift+Z redo. Ignored while typing in an input/textarea.
  useEffect(() => {
    if (!diagramId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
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
  }, [diagramId, undoDocument, redoDocument]);

  const canvasSvg = useMemo(
    () => (useElkCanvas ? null : (document.getElementById('sd-fixture-svg') as SVGSVGElement | null)),
    [useElkCanvas, diagramDocument],
  );

  /** Persist a dragged node position as a layout pin (FR-04). Pins survive
   *  re-layout: useElkLayout applies them as a post-layout override. */
  const handleNodeMoved = useCallback(
    (nodeId: string, x: number, y: number) => {
      if (!diagramDocument) return;
      const pins = diagramDocument.layout.pins.filter((p) => p.nodeId !== nodeId);
      pins.push({ nodeId, x, y });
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

  return (
    <div className="h-screen flex flex-col overflow-hidden">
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
          <button className="p-1.5 rounded hover:bg-slate-100 text-slate-500" title="Re-layout (ELK)">
            <LayoutDashboard className="w-4 h-4" />
          </button>
          <button onClick={emitFit} className="p-1.5 rounded hover:bg-slate-100 text-slate-500" title="Fit view">
            <Maximize className="w-4 h-4" />
          </button>
          <button className="p-1.5 rounded hover:bg-slate-100 text-slate-500" title="Toggle grid">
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
        <ExportMenu getSvg={() => canvasSvg} filename={diagram?.name ?? 'diagram'} diagramId={id} />
        <button className="text-sm px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 flex items-center gap-1.5">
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
                  className="w-full h-full"
                  onSelectNode={setSelectedNodeId}
                  onNodeMoved={handleNodeMoved}
                />
              ) : (
                <ReferenceCanvas />
              )}
            </div>
          </div>
          <div className="px-3 pb-1 text-[11px] text-slate-400 flex items-center gap-2">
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
