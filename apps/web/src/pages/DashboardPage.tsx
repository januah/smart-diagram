import * as api from '../api/client';
import type { DiagramDocument } from '@smart-diagram/shared';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Box,
  ChevronRight,
  Database,
  FolderPlus,
  GitBranch,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Table2,
  Trash2,
  Workflow,
} from 'lucide-react';
import { useStore } from '../store/StoreContext';
import type { DiagramSummary, Project } from '../store/types';
import { TemplateGallery } from '../components/TemplateGallery';
import { GlassSpinner, navigateWithTransition, triggerRipple, useReveal } from '../components/MotionPrimitives';
import { useToast } from '../components/ToastContext';

const projectIcons: Record<string, { icon: typeof Network; bg: string; fg: string }> = {
  'p-payments': { icon: Network, bg: 'bg-violet-50', fg: 'text-violet-600' },
  'p-order': { icon: GitBranch, bg: 'bg-emerald-50', fg: 'text-emerald-600' },
  'p-warehouse': { icon: Database, bg: 'bg-amber-50', fg: 'text-amber-600' },
};

const kindIcons: Record<string, { icon: typeof Box; color: string }> = {
  architecture: { icon: Box, color: 'text-violet-600' },
  flowchart: { icon: Workflow, color: 'text-emerald-600' },
  erd: { icon: Table2, color: 'text-amber-600' },
  sequence: { icon: GitBranch, color: 'text-blue-600' },
  bpmn: { icon: Network, color: 'text-pink-600' },
  usecase: { icon: Workflow, color: 'text-sky-600' },
};

function formatUpdated(iso: string): string {
  const then = new Date(iso);
  const hours = Math.round((Date.now() - then.getTime()) / 3_600_000);
  if (hours < 1) return 'Updated recently';
  if (hours < 24) return `Updated ${hours || 1} hour${hours === 1 ? '' : 's'} ago`;
  if (hours < 48) return 'Updated yesterday';
  return `Updated ${Math.round(hours / 24)} days ago`;
}

function ProjectCard({
  project,
  diagrams,
  busy,
  staggerIndex,
  revealed,
  onOpenDiagram,
  onRename,
  onDelete,
  onAddDiagram,
  onEditContext,
  onDuplicate,
  onArchive,
}: {
  project: Project;
  diagrams: DiagramSummary[];
  busy: boolean;
  staggerIndex: number;
  revealed: boolean;
  onOpenDiagram: (id: string) => void;
  onRename: (project: Project) => void;
  onDelete: (project: Project) => void;
  onAddDiagram: (project: Project) => void;
  onEditContext: (project: Project) => void;
  onDuplicate: (project: Project) => void;
  onArchive: (project: Project) => void;
}) {
  const icon = projectIcons[project.id] ?? { icon: FolderPlus, bg: 'bg-slate-100/80', fg: 'text-slate-600' };
  const Icon = icon.icon;
  const [expanded,setExpanded]=useState(false);
  return (
    <div
      style={{ '--stagger-i': Math.min(staggerIndex, 8) } as CSSProperties}
      className={`relative lg-surface lg-interactive-card lg-reveal ${revealed ? 'is-visible' : ''} rounded-2xl p-5 hover:border-blue-300/80`}
    >
      <button type="button" onClick={()=>setExpanded(v=>!v)} className="block w-full text-left pr-14" aria-expanded={expanded} aria-label={'Open '+project.name}>
        <div className="flex items-start gap-4">
          <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border border-white/80 shadow-sm ${icon.bg}`}>
            <Icon className={`w-5 h-5 ${icon.fg}`} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="font-semibold text-slate-900 truncate">{project.name}</h3>
              <span className="text-[11px] font-medium text-slate-600 bg-white/70 border border-slate-200/80 rounded-full px-2 py-0.5">
                {diagrams.length} diagram{diagrams.length === 1 ? '' : 's'}
              </span>
              {project.contextNotes && (
                <span className="text-[11px] font-medium text-emerald-700 bg-emerald-50/90 border border-emerald-200/80 rounded-full px-2 py-0.5">
                  Context brief
                </span>
              )}
            </div>
            {project.description && <p className="text-sm text-slate-600 mt-0.5 line-clamp-2">{project.description}</p>}
            <p className="text-xs text-slate-500 mt-1.5">{formatUpdated(project.updatedAt)}</p>
          </div>
          <ChevronRight className={`w-4 h-4 text-slate-400 self-center transition-transform duration-200 ${expanded ? 'rotate-90' : ''}`} />
        </div>
      </button>
      <div className="lg-accordion" data-open={expanded ? 'true' : 'false'}>
        <div>
          <div className="pl-14 pt-3 mt-2 border-t border-slate-200/50 space-y-1.5 text-sm">
            {diagrams.map(d => (
              <Link
                key={d.id}
                onClick={(e) => {
                  e.preventDefault();
                  onOpenDiagram(d.id);
                }}
                className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl text-blue-700 hover:bg-blue-50/70 transition"
                to={'/diagrams/' + d.id}
              >
                <span className="truncate flex-1 font-medium">{d.name}</span>
                <span className="text-[11px] text-slate-500 capitalize">{d.type}</span>
              </Link>
            ))}
            {!diagrams.length && <p className="text-xs text-slate-500">No diagrams in this project.</p>}
          </div>
        </div>
      </div>
      <div className="pl-14 pt-3 mt-3 border-t border-slate-200/50 flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => onAddDiagram(project)}
          className="px-2.5 py-1 rounded-full bg-blue-50/80 text-blue-700 font-medium hover:bg-blue-100/80 transition"
        >
          Add diagram
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onEditContext(project)}
          className="px-2.5 py-1 rounded-full lg-btn-ghost text-slate-700 disabled:opacity-50"
        >
          Project context
        </button>
        <button
          type="button"
          disabled={busy}
          title="Copy active diagrams without their histories or attachments"
          onClick={() => onDuplicate(project)}
          className="px-2.5 py-1 rounded-full lg-btn-ghost text-slate-600 disabled:opacity-50"
        >
          Duplicate project
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onArchive(project)}
          className="px-2.5 py-1 rounded-full lg-btn-ghost text-slate-600 disabled:opacity-50"
        >
          Archive project
        </button>
      </div>
      <div className="absolute top-3 right-3 flex items-center gap-0.5">
        <button
          onClick={() => onRename(project)}
          title="Rename project"
          aria-label={`Rename ${project.name}`}
          className="p-1.5 rounded-full text-slate-500 hover:bg-slate-900/5 hover:text-slate-800 transition"
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => onDelete(project)}
          title="Delete project"
          aria-label={`Delete ${project.name}`}
          className="p-1.5 rounded-full text-slate-500 hover:bg-red-50 hover:text-red-600 transition"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

export function DashboardPage() {
  const {
    projects,
    diagrams,
    models, connection, refresh,
    load,
    createProject,
    updateProject,
    renameProject,
    deleteProject,
    createDiagram,
    createDiagramFromTemplate,
    renameDiagram,
    deleteDiagram,
  } = useStore();
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [scrollY, setScrollY] = useState(0);
  const [pullDist, setPullDist] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const pullStartYRef = useRef<number | null>(null);
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { ref: projectsListRef, visible: projectsRevealed } = useReveal<HTMLDivElement>();

  // Subtle ambient parallax drift on scroll
  useEffect(() => {
    const onScroll = () => setScrollY(window.scrollY);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const triggerPullRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await refresh();
      showToast({ title: 'Workspace refreshed', tone: 'success' });
    } finally {
      setRefreshing(false);
      setPullDist(0);
    }
  };

  const openDiagramHero = (diagramId: string) => {
    navigateWithTransition(navigate, `/diagrams/${diagramId}`);
  };

  const [archived,setArchived] = useState<Project[]|null>(null);
  const live = diagrams.filter(d=>d.status!=='archived' && projects.some(p=>p.id===d.projectId));
  const q = query.trim().toLowerCase();
  const filteredProjects = projects.filter(
    (p) => p.name.toLowerCase().includes(q) || (p.description ?? '').toLowerCase().includes(q),
  );
  // The search box covers diagrams too (its placeholder promises both).
  // Sort by updatedAt descending so "Recent diagrams" means recent, regardless
  // of where the API ordered the list or where local mutations inserted rows.
  const filteredDiagrams = live
    .filter((d) => d.name.toLowerCase().includes(q) || filteredProjects.some(p=>p.id===d.projectId))
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

  const runAction = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setActionError(null);
    try {
      await fn();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const duplicate = async (d:DiagramSummary, project:Project, name=d.name+' copy') => {
    const revision=d.latestRevisionId ? await api.getRevision(d.id,d.latestRevisionId) : null;
    const copy=await api.createDiagram(project.id,{name,type:d.type});
    if(revision) {
      const doc=revision.document as DiagramDocument;
      await api.saveDiagram(copy.id,{document:{...doc,
        diagram:{...doc.diagram,id:copy.id,name},project:{id:project.id,name:project.name},
        attachmentIds:project.id===d.projectId?doc.attachmentIds:[]},changeSummary:'Copied from '+d.name});
    }
  };
  const toggleArchive = (id:string,kind:'project'|'diagram',hide:boolean) => runAction(async()=>{
    if(kind==='project')await api.updateProject(id,{archived:hide});
    else await api.updateDiagram(id,{status:hide?'archived':diagrams.find(d=>d.id===id)?.latestRevisionId?'validated':'draft'});
    await refresh();
    if(archived)setArchived(await api.listProjects(true));
  });

  const handleRenameProject = (project: Project) => {
    const name = window.prompt('Project name', project.name);
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed === project.name) return;
    void runAction(() => renameProject(project.id, trimmed));
  };

  const handleDeleteProject = (project: Project) => {
    const count = diagrams.filter(d=>d.projectId===project.id).length;
    const message =
      count > 0
        ? `Delete project “${project.name}” and its ${count} diagram${count === 1 ? '' : 's'}? This cannot be undone.`
        : `Delete project “${project.name}”? This cannot be undone.`;
    if (!window.confirm(message)) return;
    void runAction(async () => {
      await deleteProject(project.id);
    });
  };

  const handleRenameDiagram = (diagram: DiagramSummary) => {
    const name = window.prompt('Diagram name', diagram.name);
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed === diagram.name) return;
    void runAction(() => renameDiagram(diagram.id, trimmed));
  };

  const handleDeleteDiagram = (diagram: DiagramSummary) => {
    if (!window.confirm(`Delete diagram “${diagram.name}”? This cannot be undone.`)) return;
    void runAction(() => deleteDiagram(diagram.id));
  };

  const [creation, setCreation] = useState<{
    mode: string;
    template?: string;
    name: string;
    diagramType: string;
    contextNotes?: string;
  } | null>(null);
  const [contextEditor, setContextEditor] = useState<{
    project: Project;
    description: string;
    contextNotes: string;
  } | null>(null);
  const [target, setTarget] = useState('');
  const openCreate = (mode: string, name = '', template?: string, diagramType = 'architecture') => {
    setTarget(mode === 'Project' ? '' : projects[0]?.id ?? '');
    setActionError(null);
    setCreation({ mode, name, template, diagramType });
  };
  const handleNewProject = () => openCreate('Project');
  const handleNewDiagram = () => openCreate('Generate');

  return (
    <div
      className="lg-ambient-bg min-h-[calc(100vh-3.5rem)] relative overflow-x-clip"
      onTouchStart={(e) => {
        if (window.scrollY <= 0) pullStartYRef.current = e.touches[0]?.clientY ?? null;
      }}
      onTouchMove={(e) => {
        if (pullStartYRef.current === null || window.scrollY > 0) return;
        const delta = (e.touches[0]?.clientY ?? 0) - pullStartYRef.current;
        if (delta > 0) setPullDist(Math.min(72, delta * 0.45));
      }}
      onTouchEnd={() => {
        if (pullDist >= 44) void triggerPullRefresh();
        else setPullDist(0);
        pullStartYRef.current = null;
      }}
    >
      {/* Scroll-linked parallax ambient glass light orbs */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-14 h-96 -z-0 overflow-hidden"
      >
        <div
          style={{ transform: `translate3d(0, ${Math.round(scrollY * 0.14)}px, 0)` }}
          className="absolute -left-20 -top-12 w-80 h-80 rounded-full bg-blue-300/20 blur-3xl"
        />
        <div
          style={{ transform: `translate3d(0, ${Math.round(scrollY * 0.08)}px, 0)` }}
          className="absolute right-8 top-4 w-72 h-72 rounded-full bg-violet-300/20 blur-3xl"
        />
      </div>

      {/* Pull-to-Refresh indicator */}
      {(pullDist > 6 || refreshing) && (
        <div
          className="flex justify-center pt-2 transition-all duration-200"
          style={{ height: refreshing ? 40 : Math.max(24, pullDist) }}
        >
          <span className="lg-pill rounded-full px-3 py-1 text-xs text-slate-600 inline-flex items-center gap-1.5">
            {refreshing ? <GlassSpinner size={12} /> : <RefreshCw className="w-3 h-3" style={{ transform: `rotate(${pullDist * 4}deg)` }} />}
            {refreshing ? 'Refreshing…' : pullDist >= 44 ? 'Release to refresh' : 'Pull to refresh'}
          </span>
        </div>
      )}

    <main className="max-w-6xl mx-auto px-6 py-8 relative z-10">
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Projects</h1>
          <p className="text-xs text-slate-500 mt-0.5">Architecture, sequence, flow, ERD, and BPMN workspaces</p>
        </div>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, diagrams…"
            aria-label="Search projects and diagrams"
            className="lg-input lg-morph pl-9 pr-4 py-2 text-sm rounded-full w-64 focus:w-80 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
        <button
          onClick={(e) => {
            triggerRipple(e);
            handleNewProject();
          }}
          disabled={busy}
          className="lg-pill lg-ripple-host text-sm px-4 py-2 rounded-full text-slate-700 hover:bg-white/95 flex items-center gap-2 disabled:opacity-50 font-medium"
        >
          <FolderPlus className="w-4 h-4 text-slate-600" /> New project…
        </button>
        <button
          onClick={(e) => {
            triggerRipple(e);
            handleNewDiagram();
          }}
          disabled={busy}
          className="lg-btn-primary lg-ripple-host text-sm px-4 py-2 rounded-full flex items-center gap-1.5 disabled:opacity-50"
        >
          <Plus className="w-4 h-4" /> New diagram
        </button>
      </div>

      {creation && <dialog aria-labelledby="create-title" ref={d=>{if(d && !d.open)d.showModal();}} onCancel={e=>{if(busy)e.preventDefault();else setCreation(null);}}
        className="lg-surface m-auto w-[26rem] rounded-2xl p-6 backdrop:bg-slate-900/25 backdrop:backdrop-blur-sm">
        <form className="space-y-4 text-sm" onSubmit={e=>{
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          void runAction(async ()=>{
            const projectId =
              target ||
              (
                await createProject(
                  String(data.get('project')).trim(),
                  undefined,
                  String(data.get('contextNotes') ?? '').trim() || undefined,
                )
              ).id;
            setTarget(projectId);
            if(creation.mode==='Project'){setCreation(null);return;}
            const name=creation.name.trim();
            const item = creation.template
              ? await createDiagramFromTemplate(projectId, creation.template, name)
              : await createDiagram(projectId, name, creation.diagramType);
            setCreation(null);
            navigate('/diagrams/'+item.id+(creation.mode==='Import'?'?import':creation.mode==='Blank'?'?blank':''));
          });
        }}>
          <h2 id="create-title" className="font-semibold text-lg text-slate-900">{creation.mode==='Project'?'New project':'New diagram'}</h2>
          {creation.mode!=='Project' && <label className="block text-xs font-medium text-slate-700">Project<select value={target} onChange={e=>setTarget(e.target.value)} className="lg-input block w-full p-2 mt-1 rounded-xl text-sm">
            {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}<option value="">Create a project…</option>
          </select></label>}
          {!target && (
            <>
              <label className="block text-xs font-medium text-slate-700">Project name<input required pattern=".*\S.*" name="project" className="lg-input block w-full rounded-xl mt-1 p-2 text-sm"/></label>
              <label className="block text-xs font-medium text-slate-700">Project context / constraints (optional)
                <textarea
                  name="contextNotes"
                  rows={3}
                  placeholder="Shared stack, cloud region, naming conventions, compliance rules…"
                  className="lg-input block w-full rounded-xl mt-1 p-2 text-xs resize-y"
                />
              </label>
            </>
          )}
          {creation.mode!=='Project' && <>
            <label className="block text-xs font-medium text-slate-700">Diagram name<input required pattern=".*\S.*" className="lg-input block w-full rounded-xl mt-1 p-2 text-sm" value={creation.name} onChange={e=>setCreation({...creation,name:e.target.value})}/></label>
            {!creation.template && (
              <label className="block text-xs font-medium text-slate-700">Diagram type
                <select
                  aria-label="Diagram type"
                  value={creation.diagramType}
                  onChange={e=>setCreation({...creation,diagramType:e.target.value})}
                  className="lg-input block w-full p-2 mt-1 rounded-xl text-sm"
                >
                  <option value="architecture">Architecture / network</option>
                  <option value="flowchart">Flowchart</option>
                  <option value="erd">ERD</option>
                  <option value="sequence">Sequence</option>
                  <option value="bpmn">BPMN</option>
                  <option value="layered">Layered diagram</option>
                  <option value="usecase">Use case diagram</option>
                </select>
              </label>
            )}
            {creation.template ? <p className="text-xs text-slate-600">Starting from the selected template</p> : <div className="lg-segmented inline-flex gap-0.5 p-1 rounded-full">{['Generate','Blank','Import','Template'].map(mode=><button type="button" key={mode} aria-pressed={creation.mode===mode} className="rounded-full px-3 py-1 text-xs font-medium text-slate-600 aria-pressed:bg-white aria-pressed:text-slate-900 aria-pressed:shadow-sm transition" onClick={()=>{if(mode==='Template'){setCreation(null);document.querySelector('[data-testid=template-gallery]')?.scrollIntoView();}else setCreation({...creation,mode,diagramType:mode==='Import'?'flowchart':creation.diagramType});}}>{mode}</button>)}</div>}
          </>}
          {actionError && <p role="alert" className="text-red-700 text-xs">{actionError}</p>}
          <div className="flex justify-end gap-2 pt-2"><button type="button" disabled={busy} onClick={()=>setCreation(null)} className="px-4 py-2 rounded-full text-xs font-medium lg-btn-ghost text-slate-600">Cancel</button><button disabled={busy} className="lg-btn-primary px-5 py-2 rounded-full text-xs">{busy?'Creating…':'Create'}</button></div>
        </form>
      </dialog>}
      {contextEditor && (
        <dialog
          aria-labelledby="project-context-title"
          ref={(d) => { if (d && !d.open) d.showModal(); }}
          onCancel={(e) => { if (busy) e.preventDefault(); else setContextEditor(null); }}
          className="lg-surface m-auto w-[32rem] rounded-2xl p-6 backdrop:bg-slate-900/25 backdrop:backdrop-blur-sm"
        >
          <form
            className="space-y-4 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(async () => {
                await updateProject(contextEditor.project.id, {
                  description: contextEditor.description,
                  contextNotes: contextEditor.contextNotes,
                });
                setContextEditor(null);
                showToast({ title: 'Project context updated', tone: 'success', durationMs: 2400 });
              });
            }}
          >
            <h2 id="project-context-title" className="font-semibold text-lg text-slate-900">
              Project context — {contextEditor.project.name}
            </h2>
            <p className="text-xs text-slate-600">
              This brief and summaries of sibling diagrams are automatically included when generating or refining any diagram in this project.
            </p>
            <label className="block text-xs font-medium text-slate-700">
              Description
              <input
                value={contextEditor.description}
                onChange={(e) => setContextEditor({ ...contextEditor, description: e.target.value })}
                className="lg-input block w-full rounded-xl mt-1 p-2 text-sm"
              />
            </label>
            <label className="block text-xs font-medium text-slate-700">
              Shared AI brief &amp; constraints
              <textarea
                rows={5}
                value={contextEditor.contextNotes}
                onChange={(e) => setContextEditor({ ...contextEditor, contextNotes: e.target.value })}
                placeholder="Cloud provider & region, core stack, compliance rules, naming conventions…"
                className="lg-input block w-full rounded-xl mt-1 p-2 text-xs resize-y"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setContextEditor(null)}
                className="px-4 py-2 rounded-full text-xs font-medium lg-btn-ghost text-slate-600"
              >
                Cancel
              </button>
              <button disabled={busy} className="lg-btn-primary px-5 py-2 rounded-full text-xs">
                {busy ? 'Saving…' : 'Save context'}
              </button>
            </div>
          </form>
        </dialog>
      )}
      {load.error && <button className="mb-3 px-3 py-1.5 rounded-full lg-pill text-xs font-medium" onClick={()=>void refresh()}>Retry loading projects</button>}
      {(load.error || actionError) && (
        <div className="mb-4 text-sm text-red-700 bg-red-50/90 border border-red-200 rounded-2xl px-4 py-2.5 lg-shake">
          {actionError ?? load.error}
        </div>
      )}

      <div className="flex items-center gap-2 mb-5">
        <button className="px-3.5 py-1.5 rounded-full lg-pill text-xs font-medium text-blue-700 hover:bg-white/95" onClick={()=>document.getElementById('template-picker')?.scrollIntoView({ behavior: 'smooth' })}>Browse templates</button>
        <button className="px-3.5 py-1.5 rounded-full lg-pill text-xs font-medium text-slate-600 hover:bg-white/95" onClick={()=>void runAction(async()=>setArchived(archived?null:await api.listProjects(true)))}>{archived?'Close archive':'View archive'}</button>
        <button
          type="button"
          disabled={refreshing}
          onClick={() => void triggerPullRefresh()}
          title="Refresh projects and diagrams"
          className="px-3 py-1.5 rounded-full lg-pill text-xs font-medium text-slate-600 hover:bg-white/95 inline-flex items-center gap-1.5 disabled:opacity-50"
        >
          {refreshing ? <GlassSpinner size={12} /> : <RefreshCw className="w-3 h-3" />}
          Refresh
        </button>
      </div>
      {archived && <section className="lg-surface rounded-2xl p-4 mb-5 text-sm space-y-2">
        <h2 className="font-semibold text-slate-900">Archive</h2>
        {archived.map(p=><p key={p.id}>{p.name} · <button className="text-blue-700 hover:underline" onClick={()=>void toggleArchive(p.id,'project',false)}>Restore project</button></p>)}
        {diagrams.filter(d=>d.status==='archived').map(d=><p key={d.id}>{d.name} · <button className="text-blue-700 hover:underline" onClick={()=>void toggleArchive(d.id,'diagram',false)}>Restore diagram</button></p>)}
        {!archived.length && !diagrams.some(d=>d.status==='archived') && <p className="text-xs text-slate-500">Nothing archived.</p>}
      </section>}


      <div className="grid md:grid-cols-3 gap-6">
        <section className="md:col-span-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-3">
            All projects
          </h2>
          <div ref={projectsListRef} className="space-y-3">
            {load.loading && projects.length === 0 && (
              <>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="lg-surface rounded-2xl p-5 space-y-3" aria-hidden="true">
                    <div className="flex items-center gap-4">
                      <div className="w-10 h-10 rounded-xl lg-shimmer" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 w-44 rounded-full lg-shimmer" />
                        <div className="h-3 w-72 rounded-full lg-shimmer" />
                      </div>
                    </div>
                  </div>
                ))}
              </>
            )}
            {filteredProjects.map((p, idx) => (
              <ProjectCard
                key={p.id}
                project={p}
                diagrams={live.filter((d) => d.projectId === p.id)}
                busy={busy}
                staggerIndex={idx}
                revealed={projectsRevealed}
                onOpenDiagram={openDiagramHero}
                onRename={handleRenameProject}
                onDelete={handleDeleteProject}
                onAddDiagram={(proj) => { openCreate('Generate'); setTarget(proj.id); }}
                onEditContext={(proj) =>
                  setContextEditor({
                    project: proj,
                    description: proj.description ?? '',
                    contextNotes: proj.contextNotes ?? '',
                  })
                }
                onDuplicate={(proj) => void runAction(async () => {
                  const copy = await api.createProject({ name: proj.name + ' copy', description: proj.description });
                  for (const d of live.filter(d => d.projectId === proj.id)) await duplicate(d, copy, d.name);
                  await refresh();
                  showToast({ title: `Duplicated ${proj.name}`, tone: 'success' });
                })}
                onArchive={(proj) => {
                  void toggleArchive(proj.id, 'project', true);
                  showToast({ title: `Archived ${proj.name}`, tone: 'info' });
                }}
              />
            ))}
            {filteredProjects.length === 0 && (
              <div className="lg-surface rounded-2xl py-10 text-center text-sm text-slate-600">
                {query ? `No projects match “${query}”.` : 'No projects yet — create one above.'}
              </div>
            )}
          </div>
        </section>

        <aside className="space-y-6">
          <section>
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-3">
              Recent diagrams
            </h2>
            <ul className="space-y-2">
              {filteredDiagrams.map((d, idx) => {
                const kind = kindIcons[d.type] ?? kindIcons.architecture;
                const Icon = kind.icon;
                return (
                  <li
                    key={d.id}
                    style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
                    className={`lg-surface lg-interactive-card lg-reveal ${projectsRevealed ? 'is-visible' : ''} rounded-2xl p-2 hover:border-blue-300/80`}
                  >
                    <Link
                      to={`/diagrams/${d.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        openDiagramHero(d.id);
                      }}
                      className="flex items-center gap-2.5 px-1.5 py-1 text-sm text-slate-800"
                    >
                      <Icon className={`w-4 h-4 shrink-0 ${kind.color}`} />
                      <span className="truncate flex-1 font-medium">{d.name}</span>
                      <span className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100/80 text-slate-600 capitalize">{d.status}</span>
                    </Link>
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-600 pl-7 pt-1 mt-1 border-t border-slate-200/40">
                      <button className="px-2 py-0.5 rounded-full lg-btn-ghost text-blue-700" disabled={busy} onClick={()=>void runAction(async()=>{await duplicate(d,projects.find(p=>p.id===d.projectId)!);await refresh();})}>Duplicate</button>
                      <button className="px-2 py-0.5 rounded-full lg-btn-ghost" disabled={busy} onClick={()=>void toggleArchive(d.id,'diagram',true)}>Archive</button>
                      <div className="flex-1" />
                      <button
                        onClick={() => handleRenameDiagram(d)}
                        title="Rename diagram"
                        aria-label={`Rename ${d.name}`}
                        className="p-1 rounded-full text-slate-500 hover:bg-slate-900/5 hover:text-slate-800"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => handleDeleteDiagram(d)}
                        title="Delete diagram"
                        aria-label={`Delete ${d.name}`}
                        className="p-1 rounded-full text-slate-500 hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </li>
                );
              })}
              {filteredDiagrams.length === 0 && (
                <li className="text-sm text-slate-600 py-2">
                  {query
                    ? filteredProjects.length > 0
                      ? 'Matching projects have no diagrams yet.'
                      : `No diagrams match “${query}”.`
                    : 'No diagrams yet.'}
                </li>
              )}
            </ul>
          </section>

          <section>
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-3">
              AI Provider
            </h2>
            <div className="lg-surface rounded-2xl p-4 text-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600 text-xs">Connection</span>
                <code className="text-[11px] bg-white/75 border border-slate-200/70 rounded-full px-2.5 py-0.5 truncate max-w-[12rem]">{connection}</code>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600 text-xs">Available models</span>
                <span className="text-xs font-semibold text-slate-800">{models.length}</span>
              </div>
              <ul className="text-xs space-y-1.5 pt-2 border-t border-slate-200/50">
                {models.map((m) => (
                  <li key={m.name} className="flex items-center gap-2">
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        m.structuredOutputOk ? 'bg-emerald-500' : 'bg-slate-300'
                      }`}
                    />
                    <span className="font-mono text-[11px] truncate">{m.name}</span>
                    <span className="text-slate-500 text-[10px] ml-auto shrink-0">
                      {m.structuredOutputOk
                        ? 'probe: pass'
                        : m.isDefault
                          ? 'fast fallback'
                          : 'not probed'}
                    </span>
                  </li>
                ))}
              </ul>
              <Link to="/settings" className="inline-flex items-center gap-1 text-blue-700 hover:underline text-xs font-medium">
                Manage models <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
          </section>
        </aside>
      </div>
      <div className="mt-8 pb-6" id="template-picker">
        <TemplateGallery
          projects={projects}
          busy={busy}
          onUse={async (templateId, name) => openCreate('Template',name,templateId)}
        />
      </div>
    </main>
    </div>
  );
}
