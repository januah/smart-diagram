import * as api from '../api/client';
import type { DiagramDocument } from '@smart-diagram/shared';
import { useState } from 'react';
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
  Search,
  Table2,
  Trash2,
  Workflow,
} from 'lucide-react';
import { useStore } from '../store/StoreContext';
import type { DiagramSummary, Project } from '../store/types';
import { TemplateGallery } from '../components/TemplateGallery';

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
  onRename,
  onDelete,
}: {
  project: Project;
  diagrams: DiagramSummary[];
  onRename: (project: Project) => void;
  onDelete: (project: Project) => void;
}) {
  const icon = projectIcons[project.id] ?? { icon: FolderPlus, bg: 'bg-slate-50', fg: 'text-slate-500' };
  const Icon = icon.icon;
  const [expanded,setExpanded]=useState(false);
  return (
    <div className="relative bg-white rounded-xl border border-slate-200 p-5 hover:border-blue-400 hover:shadow-sm transition">
      <button type="button" onClick={()=>setExpanded(v=>!v)} className="block w-full text-left pr-14" aria-expanded={expanded} aria-label={'Open '+project.name}>
        <div className="flex items-start gap-4">
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${icon.bg}`}>
            <Icon className={`w-5 h-5 ${icon.fg}`} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-medium truncate">{project.name}</h3>
              <span className="text-[11px] text-slate-500 border border-slate-200 rounded px-1.5">
                {diagrams.length} diagram{diagrams.length === 1 ? '' : 's'}
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">{project.description}</p>
            <p className="text-xs text-slate-600 mt-2">{formatUpdated(project.updatedAt)}</p>
          </div>
          <ChevronRight className="w-5 h-5 text-slate-300 self-center" />
        </div>
      </button>
      {expanded && <div className="pl-14 pt-2 space-y-2 text-sm">
        {diagrams.map(d=><Link key={d.id} className="block text-blue-700 hover:underline" to={'/diagrams/'+d.id}>{d.name}</Link>)}
        {!diagrams.length && <p>No diagrams in this project.</p>}
      </div>}
      <div className="absolute top-2 right-2">
        <button
          onClick={() => onRename(project)}
          title="Rename project"
          aria-label={`Rename ${project.name}`}
          className="p-1.5 rounded text-slate-600 hover:bg-slate-100 hover:text-slate-600"
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => onDelete(project)}
          title="Delete project"
          aria-label={`Delete ${project.name}`}
          className="p-1.5 rounded text-slate-600 hover:bg-red-50 hover:text-red-500"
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
  const navigate = useNavigate();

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
    <main className="max-w-6xl mx-auto px-6 py-8">
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <h1 className="text-xl font-semibold mr-auto">Projects</h1>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, diagrams…"
            aria-label="Search projects and diagrams"
            className="pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 bg-white w-72 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
        <button
          onClick={handleNewProject}
          disabled={busy}
          className="text-sm px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center gap-2 disabled:opacity-50"
        >
          <FolderPlus className="w-4 h-4" /> New project…
        </button>
        <button
          onClick={handleNewDiagram}
          disabled={busy}
          className="text-sm px-4 py-2 rounded-lg bg-blue-600 text-white hover:bg-blue-700 flex items-center gap-2 disabled:opacity-50"
        >
          <Plus className="w-4 h-4" /> New diagram
        </button>
      </div>

      {creation && <dialog aria-labelledby="create-title" ref={d=>{if(d && !d.open)d.showModal();}} onCancel={e=>{if(busy)e.preventDefault();else setCreation(null);}}
        className="m-auto w-[26rem] rounded-2xl shadow-xl p-6 backdrop:bg-slate-900/40">
        <form className="space-y-4 text-sm" onSubmit={e=>{
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          void runAction(async ()=>{
            const projectId = target || (await createProject(String(data.get('project')).trim())).id;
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
          <h2 id="create-title" className="font-semibold text-lg">{creation.mode==='Project'?'New project':'New diagram'}</h2>
          {creation.mode!=='Project' && <label className="block">Project<select value={target} onChange={e=>setTarget(e.target.value)} className="block w-full border p-2 mt-1 rounded-lg">
            {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}<option value="">Create a project…</option>
          </select></label>}
          {!target && <label className="block">Project name<input required pattern=".*\S.*" name="project" className="block w-full border rounded-lg mt-1 p-2"/></label>}
          {creation.mode!=='Project' && <>
            <label className="block">Diagram name<input required pattern=".*\S.*" className="block w-full border rounded-lg mt-1 p-2" value={creation.name} onChange={e=>setCreation({...creation,name:e.target.value})}/></label>
            {!creation.template && (
              <label className="block">Diagram type
                <select
                  aria-label="Diagram type"
                  value={creation.diagramType}
                  onChange={e=>setCreation({...creation,diagramType:e.target.value})}
                  className="block w-full border p-2 mt-1 rounded-lg bg-white"
                >
                  <option value="architecture">Architecture / network</option>
                  <option value="flowchart">Flowchart</option>
                  <option value="erd">ERD</option>
                  <option value="sequence">Sequence</option>
                  <option value="bpmn">BPMN</option>
                </select>
              </label>
            )}
            {creation.template ? <p>Starting from the selected template</p> : <div className="flex gap-2">{['Generate','Blank','Import','Template'].map(mode=><button type="button" key={mode} aria-pressed={creation.mode===mode} className="border rounded-lg px-2 py-1 aria-pressed:bg-blue-600 aria-pressed:text-white" onClick={()=>{if(mode==='Template'){setCreation(null);document.querySelector('[data-testid=template-gallery]')?.scrollIntoView();}else setCreation({...creation,mode,diagramType:mode==='Import'?'flowchart':creation.diagramType});}}>{mode}</button>)}</div>}
          </>}
          {actionError && <p role="alert" className="text-red-700">{actionError}</p>}
          <div className="flex justify-end gap-4"><button type="button" disabled={busy} onClick={()=>setCreation(null)}>Cancel</button><button disabled={busy} className="bg-blue-600 text-white px-4 py-2 rounded-lg">{busy?'Creating…':'Create'}</button></div>
        </form>
      </dialog>}
      {load.error && <button onClick={()=>void refresh()}>Retry loading projects</button>}
      {(load.error || actionError) && (
        <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {actionError ?? load.error}
        </div>
      )}

      <button className="mb-4 mr-5 text-sm text-blue-700" onClick={()=>document.getElementById('template-picker')?.scrollIntoView()}>Browse templates</button>
      <button className="mb-4 text-sm text-blue-700" onClick={()=>void runAction(async()=>setArchived(archived?null:await api.listProjects(true)))}>{archived?'Close archive':'View archive'}</button>
      {archived && <section className="bg-white rounded-xl border p-4 mb-4 text-sm space-y-2">
        <h2 className="font-semibold">Archive</h2>
        {archived.map(p=><p key={p.id}>{p.name} · <button className="text-blue-700" onClick={()=>void toggleArchive(p.id,'project',false)}>Restore project</button></p>)}
        {diagrams.filter(d=>d.status==='archived').map(d=><p key={d.id}>{d.name} · <button className="text-blue-700" onClick={()=>void toggleArchive(d.id,'diagram',false)}>Restore diagram</button></p>)}
        {!archived.length && !diagrams.some(d=>d.status==='archived') && <p>Nothing archived.</p>}
      </section>}


      <div className="grid md:grid-cols-3 gap-6">
        <section className="md:col-span-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
            All projects
          </h2>
          <div className="space-y-3">
            {filteredProjects.map((p) => (
              <div key={p.id}><ProjectCard
                project={p}
                diagrams={live.filter((d) => d.projectId === p.id)}
                onRename={handleRenameProject}
                onDelete={handleDeleteProject}
              />
              <div className="flex gap-4 text-xs px-4 py-2 text-blue-700">
                <button onClick={()=>{openCreate('Generate');setTarget(p.id);}}>Add diagram</button>
                <button disabled={busy} title="Copy active diagrams without their histories or attachments" onClick={()=>void runAction(async()=>{
                  const copy=await api.createProject({name:p.name+' copy',description:p.description});
                  for(const d of live.filter(d=>d.projectId===p.id))await duplicate(d,copy,d.name);
                  await refresh();
                })}>Duplicate project</button>
                <button disabled={busy} onClick={()=>void toggleArchive(p.id,'project',true)}>Archive project</button>
              </div></div>
            ))}
            {filteredProjects.length === 0 && (
              <p className="text-sm text-slate-600 py-6 text-center">
                {query ? `No projects match “${query}”.` : 'No projects yet — create one above.'}
              </p>
            )}
          </div>
        </section>

        <aside className="space-y-6">
          <section>
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
              Recent diagrams
            </h2>
            <ul className="space-y-2">
              {filteredDiagrams.map((d) => {
                const kind = kindIcons[d.type] ?? kindIcons.architecture;
                const Icon = kind.icon;
                return (
                  <li key={d.id} className="group relative">
                    <Link
                      to={`/diagrams/${d.id}`}
                      className="flex items-center gap-2 bg-white rounded-lg border border-slate-200 px-3 py-2.5 text-sm hover:border-blue-400"
                    >
                      <Icon className={`w-4 h-4 ${kind.color}`} />
                      <span className="truncate flex-1">{d.name}</span>
                      <span className="text-[11px] text-slate-600">{d.status}</span>
                    </Link>
                    <div className="flex items-center gap-3 text-xs text-blue-700 pl-3">
                      <button disabled={busy} onClick={()=>void runAction(async()=>{await duplicate(d,projects.find(p=>p.id===d.projectId)!);await refresh();})}>Duplicate</button>
                      <button disabled={busy} onClick={()=>void toggleArchive(d.id,'diagram',true)}>Archive</button>
                      <button
                        onClick={() => handleRenameDiagram(d)}
                        title="Rename diagram"
                        aria-label={`Rename ${d.name}`}
                        className="p-1.5 rounded text-slate-600 hover:bg-slate-100 hover:text-slate-600"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteDiagram(d)}
                        title="Delete diagram"
                        aria-label={`Delete ${d.name}`}
                        className="p-1.5 rounded text-slate-600 hover:bg-red-50 hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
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
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
              Local Ollama
            </h2>
            <div className="bg-white rounded-xl border border-slate-200 p-4 text-sm space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Connection</span>
                <code className="text-xs bg-slate-100 rounded px-1.5 py-0.5">{connection}</code>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Installed models</span>
                <span>{models.length}</span>
              </div>
              <ul className="text-xs space-y-1.5 pt-1 border-t border-slate-100">
                {models.map((m) => (
                  <li key={m.name} className="flex items-center gap-2">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        m.structuredOutputOk ? 'bg-emerald-500' : 'bg-slate-300'
                      }`}
                    />
                    <span className="font-mono">{m.name}</span>
                    <span className="text-slate-600 ml-auto">
                      {m.structuredOutputOk
                        ? 'capability probe: pass'
                        : m.isDefault
                          ? 'fast fallback'
                          : 'not probed'}
                    </span>
                  </li>
                ))}
              </ul>
              <Link to="/settings" className="inline-flex items-center gap-1 text-blue-600 hover:underline text-xs">
                Manage models <ArrowRight className="w-3 h-3" />
              </Link>
            </div>
          </section>
        </aside>
      </div>
      <div className="mb-6" id="template-picker">
        <TemplateGallery
          projects={projects}
          busy={busy}
          onUse={async (templateId, name) => openCreate('Template',name,templateId)}
        />
      </div>
    </main>
  );
}
