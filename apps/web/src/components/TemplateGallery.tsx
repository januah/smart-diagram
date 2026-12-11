/**
 * FR-15 template gallery (PRD §4.1: dashboard shows templates).
 *
 * Lists the shared template catalog with a search box and category filter;
 * "Use template" prompts for the target project (same window.prompt pattern
 * the dashboard uses elsewhere) and creates a diagram seeded from the template.
 */
import { useEffect, useState } from 'react';
import { Search, Sparkles } from 'lucide-react';
import type { TemplateSummary } from '@smart-diagram/shared';
import { TEMPLATE_CATEGORIES } from '@smart-diagram/shared';
import * as api from '../api/client';

const CATEGORY_LABELS: Record<string, string> = {
  aws: 'AWS',
  azure: 'Azure',
  gcp: 'GCP',
  generic: 'Generic',
  microservices: 'Microservices',
  workflow: 'Workflow',
  database: 'Database',
};

export function TemplateGallery({
  projects,
  onUse,
  busy,
}: {
  /** Projects offered as the target for "use template". */
  projects: { id: string; name: string }[];
  /** Invoked after a template-backed diagram is created. */
  onUse: (templateId: string, projectId: string) => Promise<void>;
  busy: boolean;
}) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('');
  const [templates, setTemplates] = useState<TemplateSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listTemplates(query || undefined, category || undefined)
      .then((list) => {
        if (!cancelled) {
          setTemplates(list);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [query, category]);

  const handleUse = async (template: TemplateSummary) => {
    if (projects.length === 0) {
      setError('Create a project first — templates need a target project.');
      return;
    }
    const options = projects.map((p, i) => `${i + 1}. ${p.name}`).join('\n');
    const answer = window.prompt(
      `Which project should “${template.name}” go in?\n\n${options}\n\nEnter a number (1–${projects.length}):`,
      '1',
    );
    if (answer === null) return;
    const index = Number(answer.trim()) - 1;
    const target = Number.isInteger(index) && index >= 0 && index < projects.length ? projects[index] : undefined;
    if (!target) {
      setError(`Enter a number between 1 and ${projects.length}.`);
      return;
    }
    setError(null);
    await onUse(template.id, target.id);
  };

  return (
    <section data-testid="template-gallery">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 mb-3">
        Templates
      </h2>
      <div className="relative mb-3">
        <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search templates…"
          aria-label="Search templates"
          data-testid="template-search"
          className="pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 bg-white w-full focus:outline-none focus:ring-2 focus:ring-blue-500/30"
        />
      </div>
      <div className="flex flex-wrap gap-1.5 mb-3" role="tablist" aria-label="Template categories">
        {([''].concat(TEMPLATE_CATEGORIES as readonly string[]) as string[]).map((c) => (
          <button
            key={c || 'all'}
            onClick={() => setCategory(c)}
            role="tab"
            aria-selected={category === c}
            className={`text-xs px-2.5 py-1 rounded-full border ${
              category === c
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300'
            }`}
          >
            {c ? CATEGORY_LABELS[c] ?? c : 'All'}
          </button>
        ))}
      </div>
      {error && (
        <div className="mb-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2" data-testid="template-error">
          {error}
        </div>
      )}
      <ul className="grid sm:grid-cols-2 gap-2" data-testid="template-list">
        {templates.map((t) => (
          <li
            key={t.id}
            className="bg-white rounded-lg border border-slate-200 p-3 hover:border-blue-400 transition"
            data-testid={`template-card-${t.id}`}
          >
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-violet-500 shrink-0" />
              <h3 className="text-sm font-medium truncate flex-1" title={t.name}>
                {t.name}
              </h3>
              <span className="text-[10px] text-slate-500 border border-slate-200 rounded px-1.5 py-0.5 shrink-0">
                {CATEGORY_LABELS[t.category] ?? t.category}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-1.5 line-clamp-2">{t.description}</p>
            <button
              onClick={() => void handleUse(t)}
              disabled={busy}
              data-testid={`template-use-${t.id}`}
              className="mt-2 text-xs px-2.5 py-1 rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Use template
            </button>
          </li>
        ))}
        {templates.length === 0 && !error && (
          <li className="text-sm text-slate-400 py-4 sm:col-span-2 text-center">
            {query ? `No templates match “${query}”.` : 'No templates available.'}
          </li>
        )}
      </ul>
    </section>
  );
}
