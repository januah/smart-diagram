/**
 * FR-15 template gallery (PRD §4.1: dashboard shows templates).
 *
 * Lists the shared template catalog with a search box and category filter;
 * "Use template" prompts for the target project (same window.prompt pattern
 * the dashboard uses elsewhere) and creates a diagram seeded from the template.
 */
import { useEffect, useState, type CSSProperties } from 'react';
import { Search, Sparkles } from 'lucide-react';
import type { TemplateSummary } from '@smart-diagram/shared';
import { TEMPLATE_CATEGORIES } from '@smart-diagram/shared';
import * as api from '../api/client';
import { triggerRipple, useReveal } from './MotionPrimitives';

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
  onUse,
  busy,
}: {
  /** Projects offered as the target for "use template". */
  projects: { id: string; name: string }[];
  /** Invoked after a template-backed diagram is created. */
  onUse: (templateId: string, name: string) => Promise<void>;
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
    await onUse(template.id, template.name);
  };

  const { ref: galleryRef, visible: galleryVisible } = useReveal<HTMLElement>();

  return (
    <section ref={galleryRef} data-testid="template-gallery">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
          Templates
        </h2>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search templates…"
            aria-label="Search templates"
            data-testid="template-search"
            className="lg-input pl-9 pr-4 py-1.5 text-xs rounded-full w-full focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-1.5 mb-4" role="group" aria-label="Template categories">
        {([''].concat(TEMPLATE_CATEGORIES as readonly string[]) as string[]).map((c) => (
          <button
            key={c || 'all'}
            onClick={() => setCategory(c)}
            aria-pressed={category === c}
            className={`text-xs px-3 py-1 rounded-full transition font-medium ${
              category === c
                ? 'lg-btn-primary border border-transparent'
                : 'lg-pill text-slate-600 hover:bg-white/95'
            }`}
          >
            {c ? CATEGORY_LABELS[c] ?? c : 'All'}
          </button>
        ))}
      </div>
      {error && (
        <div className="mb-3 text-sm text-red-700 bg-red-50/90 border border-red-200 rounded-2xl px-4 py-2" data-testid="template-error">
          {error}
        </div>
      )}
      <ul className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3" data-testid="template-list">
        {templates.map((t, idx) => (
          <li
            key={t.id}
            style={{ '--stagger-i': Math.min(idx, 8) } as CSSProperties}
            className={`lg-surface lg-interactive-card lg-reveal ${galleryVisible ? 'is-visible' : ''} rounded-2xl p-4 hover:border-blue-300/80 flex flex-col`}
            data-testid={`template-card-${t.id}`}
          >
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-xl bg-violet-50 border border-violet-200/70 flex items-center justify-center shrink-0">
                <Sparkles className="w-3.5 h-3.5 text-violet-600" />
              </span>
              <h3 className="text-sm font-semibold text-slate-900 truncate flex-1" title={t.name}>
                {t.name}
              </h3>
              <span className="text-[10px] font-medium text-slate-600 bg-white/75 border border-slate-200/80 rounded-full px-2 py-0.5 shrink-0">
                {CATEGORY_LABELS[t.category] ?? t.category}
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-2 line-clamp-2 flex-1">{t.description}</p>
            <div className="mt-3 pt-2 border-t border-slate-200/50">
              <button
                onClick={(e) => {
                  triggerRipple(e);
                  void handleUse(t);
                }}
                disabled={busy}
                data-testid={`template-use-${t.id}`}
                className="lg-btn-primary lg-ripple-host text-xs px-3.5 py-1.5 rounded-full disabled:opacity-50"
              >
                Use template
              </button>
            </div>
          </li>
        ))}
        {templates.length === 0 && !error && (
          <li className="text-sm text-slate-500 py-6 sm:col-span-2 lg:col-span-3 text-center">
            {query ? `No templates match “${query}”.` : 'No templates available.'}
          </li>
        )}
      </ul>
    </section>
  );
}
