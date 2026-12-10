/**
 * FR-13 / AC-07 drill-down trail: the ordered list of diagrams the user has
 * navigated through, oldest first.
 *
 * Deliberately not derived from `window.history`: the browser stack also holds
 * the dashboard and settings routes, and a full page reload resets it. Keeping
 * the trail here (session-scoped, keyed on diagram id) means "return to the
 * original view" always has a target and the order is ours to define.
 */

export interface TrailEntry {
  id: string;
  name: string;
}

/** Maximum trail length; older crumbs fall off the front. */
export const MAX_TRAIL = 6;

export function recordVisit(trail: readonly TrailEntry[], id: string, name: string): TrailEntry[] {
  if (!id) return [...trail];
  // Re-visiting an existing crumb moves it to the end: the trail always ends at
  // the diagram currently open, and duplicates would render two identical crumbs.
  const without = trail.filter((entry) => entry.id !== id);
  const next = [...without, { id, name: name || id }];
  return next.length > MAX_TRAIL ? next.slice(next.length - MAX_TRAIL) : next;
}

