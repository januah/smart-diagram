import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  FileSpreadsheet,
  FolderKanban,
  Moon,
  Play,
  Sparkles,
  Sun,
  Waypoints,
} from 'lucide-react';
import { LandingStreamBackdrop } from '../components/LandingStreamBackdrop';
import { navigateWithTransition, triggerRipple } from '../components/MotionPrimitives';
import { useTheme } from '../components/ThemeContext';
import { useStore } from '../store/StoreContext';

export function LandingPage() {
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const { connection, models, diagrams, projects } = useStore();
  const ollamaUp = models.length > 0;
  const recent = diagrams.find((d) => d.status !== 'archived' && projects.some((p) => p.id === d.projectId));

  return (
    <div className="lg-ambient-bg min-h-screen relative overflow-hidden flex flex-col">
      <LandingStreamBackdrop />

      {/* Floating Liquid Glass header bar */}
      <header className="relative z-20 px-5 pt-4">
        <div className="max-w-6xl mx-auto lg-pill rounded-2xl h-12 px-4 flex items-center gap-3">
          <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white tracking-tight">
            <span className="w-7 h-7 rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-sm">
              <Waypoints className="w-4 h-4" />
            </span>
            <span className="text-sm">Diagram Studio</span>
            <span className="text-[10px] font-medium text-slate-500 dark:text-slate-300 border border-slate-200/80 dark:border-white/15 bg-white/70 dark:bg-white/10 rounded-full px-2 py-0.5">
              local
            </span>
          </div>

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
            className="lg-ripple-host w-8 h-8 rounded-full lg-btn-ghost flex items-center justify-center text-slate-700 dark:text-amber-300"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <div
            className="hidden sm:flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 bg-white/60 dark:bg-white/10 border border-white/80 dark:border-white/15 px-3 py-1 rounded-full"
            title={ollamaUp ? 'AI provider reachable' : 'AI provider not reachable — check Settings'}
          >
            <span
              className={`w-2 h-2 rounded-full ${ollamaUp ? 'bg-emerald-500 shadow-[0_0_0_3px_rgba(16,185,129,0.18)]' : 'bg-red-400'}`}
            />
            <span className="truncate max-w-[12rem]">{connection}</span>
          </div>

          <Link
            to="/dashboard"
            onClick={(e) => {
              e.preventDefault();
              triggerRipple(e);
              navigateWithTransition(navigate, '/dashboard');
            }}
            className="lg-ripple-host text-xs font-medium px-3 py-1.5 rounded-full lg-btn-ghost text-slate-700 dark:text-slate-100"
          >
            Workspace
          </Link>
        </div>
      </header>

      {/* Centered Liquid Glass hero card over live-streaming diagram backdrop */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-6 py-12">
        <section className="lg-scale-in w-full max-w-2xl rounded-[2rem] bg-white/82 dark:bg-[#141720]/86 backdrop-blur-2xl border border-white/85 dark:border-white/15 shadow-[0_24px_70px_-14px_rgba(15,23,42,0.18),inset_0_1px_0_rgba(255,255,255,0.9)] dark:shadow-[0_28px_80px_-16px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.14)] p-8 sm:p-11 text-center space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full px-3.5 py-1 text-xs font-medium bg-blue-500/10 text-blue-700 dark:text-blue-300 border border-blue-500/20">
            <Sparkles className="w-3.5 h-3.5" />
            Local-First AI Diagramming Studio
          </div>

          <div className="space-y-3">
            <h1 className="text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.08]">
              Smart Diagram Studio
            </h1>
            <p className="text-lg sm:text-xl font-medium text-slate-700 dark:text-slate-200">
              Turn ideas into interactive architecture diagrams — live.
            </p>
            <p className="text-sm sm:text-[15px] text-slate-600 dark:text-slate-300 max-w-xl mx-auto leading-relaxed">
              Design cloud architectures, sequence flows, ERDs, BPMN workflows, and 3D layered stacks with
              shared project context, official AWS, Azure &amp; GCP icons, and one-click SVG, PNG, PDF,
              Excalidraw, and Excel tech-stack exports.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              data-testid="enter-workspace-btn"
              onClick={(e) => {
                triggerRipple(e);
                navigateWithTransition(navigate, '/dashboard');
              }}
              className="lg-btn-primary lg-ripple-host rounded-full px-7 py-3 text-sm font-semibold inline-flex items-center gap-2 shadow-lg"
            >
              Continue to Workspace
              <ArrowRight className="w-4 h-4" />
            </button>

            {recent ? (
              <button
                type="button"
                onClick={(e) => {
                  triggerRipple(e);
                  navigateWithTransition(navigate, `/diagrams/${recent.id}`);
                }}
                className="lg-pill lg-ripple-host rounded-full px-5 py-3 text-sm font-medium text-slate-700 dark:text-slate-100 inline-flex items-center gap-2 hover:bg-white dark:hover:bg-slate-800/80 max-w-[18rem]"
              >
                <Play className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                <span className="truncate">Resume “{recent.name}”</span>
              </button>
            ) : (
              <Link
                to="/settings"
                onClick={(e) => {
                  e.preventDefault();
                  triggerRipple(e);
                  navigateWithTransition(navigate, '/settings');
                }}
                className="lg-pill lg-ripple-host rounded-full px-5 py-3 text-sm font-medium text-slate-700 dark:text-slate-100 inline-flex items-center gap-2 hover:bg-white dark:hover:bg-slate-800/80"
              >
                Configure AI Provider
              </Link>
            )}
          </div>

          <div className="pt-4 border-t border-slate-200/70 dark:border-white/10 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="flex items-center justify-center gap-2 rounded-2xl px-3 py-2 bg-white/65 dark:bg-white/[0.05] border border-slate-200/60 dark:border-white/10 text-slate-700 dark:text-slate-200">
              <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="font-medium">Live AI Streaming</span>
            </div>
            <div className="flex items-center justify-center gap-2 rounded-2xl px-3 py-2 bg-white/65 dark:bg-white/[0.05] border border-slate-200/60 dark:border-white/10 text-slate-700 dark:text-slate-200">
              <FolderKanban className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
              <span className="font-medium">Shared Project Context</span>
            </div>
            <div className="flex items-center justify-center gap-2 rounded-2xl px-3 py-2 bg-white/65 dark:bg-white/[0.05] border border-slate-200/60 dark:border-white/10 text-slate-700 dark:text-slate-200">
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="font-medium">SVG · PNG · PDF · Excel</span>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
