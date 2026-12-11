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
  architecture: { icon: Box, color: 'text-violet-500' },
  flowchart: { icon: Workflow, color: 'text-emerald-500' },
  erd: { icon: Table2, color: 'text-amber-500' },
};

function formatUpdated(iso: string): string {
  const then = new Date(iso);
  const hours = Math.round((Date.now() - then.getTime()) / 3_600_000);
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
  const firstDiagram = diagrams[0];
  return (
    <div className="relative bg-white rounded-xl border border-slate-200 p-5 hover:border-blue-400 hover:shadow-sm transition">
      <Link
        to={firstDiagram ? `/diagrams/${firstDiagram.id}` : '#'}
        className="block"
        aria-label={firstDiagram ? `Open ${project.name}` : `${project.name} has no diagrams yet`}
      >
        <div className="flex items-start gap-4">
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${icon.bg}`}>
            <Icon className={`w-5 h-5 ${icon.fg}`} />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="font-medium truncate">{project.name}</h3>
              <span className="text-[11px] text-slate-500 border border-slate-200 rounded px-1.5">
                {project.diagramCount} diagram{project.diagramCount === 1 ? '' : 's'}
              </span>
            </div>
            <p className="text-sm text-slate-500 mt-0.5">{project.description}</p>
            <p className="text-xs text-slate-400 mt-2">{formatUpdated(project.updatedAt)}</p>
          </div>
          <ChevronRight className="w-5 h-5 text-slate-300 self-center" />
        </div>
      </Link>
      <div className="absolute top-2 right-2">
        <button
          onClick={() => onRename(project)}
          title="Rename project"
          aria-label={`Rename ${project.name}`}
          className="p-1.5 rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600"
        >
          <Pencil className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => onDelete(project)}
          title="Delete project"
          aria-label={`Delete ${project.name}`}
          className="p-1.5 rounded text-slate-400 hover:bg-red-50 hover:text-red-500"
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
    models,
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

  const q = query.trim().toLowerCase();
  const filteredProjects = projects.filter(
    (p) => p.name.toLowerCase().includes(q) || (p.description ?? '').toLowerCase().includes(q),
  );
  // The search box covers diagrams too (its placeholder promises both).
  // Sort by updatedAt descending so "Recent diagrams" means recent, regardless
  // of where the API ordered the list or where local mutations inserted rows.
  const filteredDiagrams = diagrams
    .filter((d) => d.name.toLowerCase().includes(q))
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

  const handleRenameProject = (project: Project) => {
    const name = window.prompt('Project name', project.name);
    if (name === null) return;
    const trimmed = name.trim();
    if (!trimmed || trimmed === project.name) return;
    void runAction(() => renameProject(project.id, trimmed));
  };

  const handleDeleteProject = (project: Project) => {
    const count = project.diagramCount;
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

  const handleNewProject = () => {
    const name = window.prompt('Project name');
    if (name === null) return;
    void runAction(async () => {
      const project = await createProject(name.trim() || 'Untitled project');
      const diagram = await createDiagram(project.id, 'Untitled diagram', 'architecture');
      navigate(`/diagrams/${diagram.id}`);
    });
  };

  const handleNewDiagram = () => {
    if (projects.length === 0) {
      // No project to choose from — create one implicitly.
      void runAction(async () => {
        const project = await createProject('Untitled project');
        const diagram = await createDiagram(project.id, 'Untitled diagram', 'architecture');
        navigate(`/diagrams/${diagram.id}`);
      });
      return;
    }
    // Let the user pick the target project instead of silently using projects[0].
    const options = projects
      .map((p, i) => `${i + 1}. ${p.name} (${p.diagramCount} diagram${p.diagramCount === 1 ? '' : 's'})`)
      .join('\n');
    const answer = window.prompt(
      `Which project should the new diagram go in?\n\n${options}\n\nEnter a number (1–${projects.length}):`,
      '1',
    );
    if (answer === null) return;
    const index = Number(answer.trim()) - 1;
    const target = Number.isInteger(index) && index >= 0 && index < projects.length ? projects[index] : undefined;
    if (!target) {
      setActionError(`Enter a number between 1 and ${projects.length}.`);
      return;
    }
    void runAction(async () => {
      const diagram = await createDiagram(target.id, 'Untitled diagram', 'architecture');
      navigate(`/diagrams/${diagram.id}`);
    });
  };

  return (
    <main className="max-w-6xl mx-auto px-6 py-8">
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <h1 className="text-xl font-semibold mr-auto">Projects</h1>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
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

      {(load.error || actionError) && (
        <div className="mb-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {actionError ?? load.error}
        </div>
      )}

      <div className="mb-6">
        <TemplateGallery
          projects={projects}
          busy={busy}
          onUse={async (templateId, projectId) => {
            const diagram = await createDiagramFromTemplate(projectId, templateId);
            navigate(`/diagrams/${diagram.id}`);
          }}
        />
      </div>

      <div className="grid md:grid-cols-3 gap-6">
        <section className="md:col-span-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
            All projects
          </h2>
          <div className="space-y-3">
            {filteredProjects.map((p) => (
              <ProjectCard
                key={p.id}
                project={p}
                diagrams={diagrams.filter((d) => d.projectId === p.id)}
                onRename={handleRenameProject}
                onDelete={handleDeleteProject}
              />
            ))}
            {filteredProjects.length === 0 && (
              <p className="text-sm text-slate-400 py-6 text-center">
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
                      <span className="text-[11px] text-slate-400">{d.status}</span>
                    </Link>
                    <div className="absolute right-2 top-1/2 -translate-y-1/2 hidden group-hover:flex bg-white rounded border border-slate-200">
                      <button
                        onClick={() => handleRenameDiagram(d)}
                        title="Rename diagram"
                        aria-label={`Rename ${d.name}`}
                        className="p-1.5 rounded text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => handleDeleteDiagram(d)}
                        title="Delete diagram"
                        aria-label={`Delete ${d.name}`}
                        className="p-1.5 rounded text-slate-400 hover:bg-red-50 hover:text-red-500"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
              {filteredDiagrams.length === 0 && (
                <li className="text-sm text-slate-400 py-2">
                  {query ? `No diagrams match “${query}”.` : 'No diagrams yet.'}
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
                <span className="text-slate-500">Endpoint</span>
                <code className="text-xs bg-slate-100 rounded px-1.5 py-0.5">127.0.0.1:11434</code>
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
                    <span className="text-slate-400 ml-auto">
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
    </main>
  );
}
