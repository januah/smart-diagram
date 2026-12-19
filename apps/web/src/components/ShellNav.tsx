import { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { Waypoints } from 'lucide-react';
import { useStore } from '../store/StoreContext';

export type NavKey = 'dashboard' | 'editor' | 'settings';

/** Shared app-shell top bar for chrome pages (dashboard, settings). */
export function ShellNav({ active, children }: { active: NavKey; children: ReactNode }) {
  const { connection, models, diagrams, projects } = useStore();
  const ollamaUp = models.length > 0;
  // "Editor" points at the first real diagram; the dashboard handles the
  // empty case. A fake /diagrams/demo route would render an empty editor.
  const recent = diagrams.find(d=>d.status!=='archived' && projects.some(p=>p.id===d.projectId));
  const editorTo = recent ? `/diagrams/${recent.id}` : '/';
  const editorActive = active === 'editor' || (editorTo !== '/' && window.location.pathname === editorTo);

  const link = (key: NavKey, to: string, label: string) => {
    const isActive = key === 'editor' ? editorActive : active === key;
    return (
      <NavLink
        to={to}
        end
        className={`pb-0.5 h-14 flex items-center ${isActive ? 'active text-sd-selected' : ''}`}
      >
        {label}
      </NavLink>
    );
  };

  return (
    <>
    <header className="bg-white border-b border-slate-200 sticky top-0 z-10">
      <div className="max-w-6xl mx-auto px-6 h-14 flex items-center gap-6">
        <NavLink to="/" className="flex items-center gap-2 font-semibold">
          <Waypoints className="w-5 h-5 text-blue-600" />
          <span>Diagram Studio</span>
          <span className="text-xs font-normal text-slate-500 border border-slate-200 rounded px-1.5 py-0.5">
            local
          </span>
        </NavLink>
        <nav className="sd-nav flex items-center gap-5 text-sm text-slate-600 flex-1 ml-4">
          {link('dashboard', '/', 'Dashboard')}
          {recent && link('editor', editorTo, 'Editor')}
          {link('settings', '/settings', 'Settings')}
        </nav>
        <div
          className="flex items-center gap-2 text-xs text-slate-500"
          title={ollamaUp ? 'Ollama reachable' : 'Ollama not reachable — check Settings'}
        >
          <span
            className={`w-2 h-2 rounded-full inline-block ${ollamaUp ? 'bg-emerald-500' : 'bg-red-400'}`}
          />
          {connection}
        </div>
      </div>
    </header>
      {children}
    </>
  );
}
