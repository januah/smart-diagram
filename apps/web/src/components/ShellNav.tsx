import { useEffect, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { Waypoints, Moon, Sun } from 'lucide-react';
import { useStore } from '../store/StoreContext';
import { useTheme } from './ThemeContext';
import { triggerRipple } from './MotionPrimitives';

export type NavKey = 'dashboard' | 'editor' | 'settings';

/** Shared app-shell top bar for chrome pages (dashboard, settings) with sticky collapsing Liquid Glass motion. */
export function ShellNav({ active, children }: { active: NavKey; children: ReactNode }) {
  const { connection, models, diagrams, projects } = useStore();
  const { theme, toggleTheme } = useTheme();
  const [scrolled, setScrolled] = useState(false);
  const ollamaUp = models.length > 0;
  // "Editor" points at the first real diagram; the dashboard handles the
  // empty case. A fake /diagrams/demo route would render an empty editor.
  const recent = diagrams.find(d=>d.status!=='archived' && projects.some(p=>p.id===d.projectId));
  const editorTo = recent ? `/diagrams/${recent.id}` : '/dashboard';
  const editorActive = active === 'editor' || (editorTo !== '/dashboard' && window.location.pathname === editorTo);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 14);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const link = (key: NavKey, to: string, label: string) => {
    const isActive = key === 'editor' ? editorActive : active === key;
    return (
      <NavLink
        to={to}
        end
        onClick={(e) => triggerRipple(e)}
        className={`lg-morph lg-ripple-host px-3 py-1.5 rounded-full text-xs font-medium ${
          isActive
            ? 'active lg-seg-active text-slate-900'
            : 'text-slate-600 hover:text-slate-900 hover:bg-white/50 dark:hover:bg-white/10'
        }`}
      >
        {label}
      </NavLink>
    );
  };

  return (
    <>
    <header
      data-scrolled={scrolled ? 'true' : 'false'}
      className={`lg-shell-header sticky top-0 z-40 border-b border-white/65 backdrop-blur-2xl transition-all duration-200 ${
        scrolled ? 'lg-header-stuck' : ''
      }`}
    >
      <div className={`max-w-6xl mx-auto px-6 flex items-center gap-5 transition-all duration-200 ${scrolled ? 'h-12' : 'h-14'}`}>
        <NavLink to="/" className="flex items-center gap-2 font-semibold text-slate-900 tracking-tight group whitespace-nowrap shrink-0">
          <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm transition-transform duration-200 group-hover:scale-105">
            <Waypoints className="w-4 h-4" />
          </span>
          <span>Diagram Studio</span>
          <span className="text-[10px] font-medium text-slate-500 border border-slate-200/80 bg-white/70 rounded-full px-2 py-0.5">
            local
          </span>
        </NavLink>
        <nav className="sd-nav lg-segmented flex items-center gap-0.5 p-1 rounded-full ml-2">
          {link('dashboard', '/dashboard', 'Dashboard')}
          {recent && link('editor', editorTo, 'Editor')}
          {link('settings', '/settings', 'Settings')}
        </nav>
        <div className="flex-1" />
        <button
          type="button"
          data-testid="theme-toggle"
          onClick={(e) => {
            triggerRipple(e);
            toggleTheme();
          }}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="lg-pill lg-ripple-host w-8 h-8 rounded-full flex items-center justify-center text-slate-700 dark:text-amber-300 hover:scale-105 active:scale-95 transition-transform"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>
        <div
          className="lg-pill flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 px-3 py-1 rounded-full"
          title={ollamaUp ? 'AI provider reachable' : 'AI provider not reachable — check Settings'}
        >
          <span
            className={`w-2 h-2 rounded-full inline-block ${ollamaUp ? 'bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.18)]' : 'bg-red-400'}`}
          />
          <span className="truncate max-w-[14rem]">{connection}</span>
        </div>
      </div>
    </header>
      {children}
    </>
  );
}
