import type { DiagramDocument } from '@smart-diagram/shared';

/** Per-diagram undo/redo history for local document edits (PRD FR-04/FR-09).
 *  Bounded so a long editing session cannot grow memory without limit.
 *
 *  Invariant: history[d].undo is oldest-first — its LAST element is the most
 *  recent previous document (what undo restores first). history[d].redo is
 *  newest-first — its FIRST element is the most recently undone document (what
 *  redo restores first). recordEdit/undo/redo maintain this ordering. */
export interface DocumentHistory {
  undo: DiagramDocument[];
  redo: DiagramDocument[];
}

export const MAX_HISTORY = 50;

/** Record an edit: the previous document moves onto the undo stack (oldest
 *  first) and the redo stack is cleared (a new edit invalidates the redo
 *  branch). Returns the same object when there is no previous document. */
export function recordEdit(
  history: Record<string, DocumentHistory>,
  diagramId: string,
  previous: DiagramDocument | undefined,
): Record<string, DocumentHistory> {
  if (!previous) return history;
  const entry = history[diagramId] ?? { undo: [], redo: [] };
  const undo = [...entry.undo, previous];
  if (undo.length > MAX_HISTORY) undo.splice(0, undo.length - MAX_HISTORY);
  return { ...history, [diagramId]: { undo, redo: [] } };
}

/** Undo: restore the most recent previous document (undo stack tail) and push
 *  the current document onto the redo stack (head). No-op when empty. */
export function undo(
  history: Record<string, DocumentHistory>,
  current: DiagramDocument | undefined,
  diagramId: string,
): { history: Record<string, DocumentHistory>; restored?: DiagramDocument } {
  const entry = history[diagramId];
  if (!entry || entry.undo.length === 0 || !current) return { history };
  const restored = entry.undo[entry.undo.length - 1]!;
  const undoStack = entry.undo.slice(0, -1);
  const redoStack = [current, ...entry.redo];
  if (redoStack.length > MAX_HISTORY) redoStack.length = MAX_HISTORY;
  return { history: { ...history, [diagramId]: { undo: undoStack, redo: redoStack } }, restored };
}

/** Redo: restore the most recently undone document (redo stack head) and push
 *  the current document onto the undo stack (tail). No-op when empty.
 *
 *  Ordering: the undo stack is oldest-first with the most recent previous
 *  state at the tail, so pushing the current document appends it there. */
export function redo(
  history: Record<string, DocumentHistory>,
  current: DiagramDocument | undefined,
  diagramId: string,
): { history: Record<string, DocumentHistory>; restored?: DiagramDocument } {
  const entry = history[diagramId];
  if (!entry || entry.redo.length === 0 || !current) return { history };
  const restored = entry.redo[0]!;
  const redoStack = entry.redo.slice(1);
  const undoStack = [...entry.undo, current];
  if (undoStack.length > MAX_HISTORY) undoStack.splice(0, undoStack.length - MAX_HISTORY);
  return { history: { ...history, [diagramId]: { undo: undoStack, redo: redoStack } }, restored };
}

/** Whether undo/redo is available for a diagram (toolbar button state). */
export function canUndo(history: Record<string, DocumentHistory>, diagramId: string): boolean {
  return (history[diagramId]?.undo.length ?? 0) > 0;
}

export function canRedo(history: Record<string, DocumentHistory>, diagramId: string): boolean {
  return (history[diagramId]?.redo.length ?? 0) > 0;
}