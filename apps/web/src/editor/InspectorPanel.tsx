import { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, MousePointerClick, X } from 'lucide-react';
import type { DiagramDocument } from '@smart-diagram/shared';
import { searchIcons, type IconDefinition } from '@smart-diagram/shared';
import { IconGlyph } from '../components/IconGlyph';

export interface InspectorNode {
  id: string;
  label: string;
  subtitle?: string;
  kind: string;
  groupId?: string;
  groupLabel?: string;
  /** FR-15 icon library id, when the node carries one. */
  icon?: string;
  /** Whether the node has a user-pinned position (layout pin). */
  pinned: boolean;
  position: { x: number; y: number } | null;
  /** FR-13: resolved id of the linked sub-diagram, when the node has one. */
  linkedDiagramId?: string;
  /** FR-13: display name of the linked diagram (resolved against the store). */
  linkedDiagramName?: string;
  /** FR-13: true when the node declares a link that cannot be resolved. */
  brokenLink?: boolean;
}

export interface InspectorGroupOption {
  id: string;
  label: string;
}

export interface InspectorPanelProps {
  /** The node selected on the canvas, or null when nothing is selected. */
  node: InspectorNode | null;
  /** Groups available for re-parenting the selected node. */
  groups: InspectorGroupOption[];
  /** Commit a label/subtitle/group/icon edit to the live document. */
  onEdit: (nodeId: string, patch: { label?: string; subtitle?: string; groupId?: string | null; icon?: string | null }) => void;
  /** The live document, for warnings/assumptions (may be null). */
  document: DiagramDocument | null;
  /** FR-13: open the linked sub-diagram (drill-down). */
  onOpenLinked?: (nodeId: string, linkedDiagramId: string) => void;
}

/**
 * Right panel: selection inspector, layers/group tree, assumptions & warnings
 * (PRD §4.1, FR-05). Fields write through to the live document via onEdit,
 * which saves a new revision (PRD FR-09).
 */
export function InspectorPanel({ node, groups, onEdit, document: doc, onOpenLinked }: InspectorPanelProps) {
  const [tab, setTab] = useState<'inspector' | 'layers'>('inspector');
  // Local edit buffers keyed by node id so typing doesn't fight the store.
  const [label, setLabel] = useState(node?.label ?? '');
  const [subtitle, setSubtitle] = useState(node?.subtitle ?? '');
  const [groupId, setGroupId] = useState<string>(node?.groupId ?? '');
  // FR-15 icon picker state.
  const [iconQuery, setIconQuery] = useState('');
  const [iconPickerOpen, setIconPickerOpen] = useState(false);

  // Re-sync buffers when the selection changes.
  useEffect(() => {
    setLabel(node?.label ?? '');
    setSubtitle(node?.subtitle ?? '');
    setGroupId(node?.groupId ?? '');
    setIconQuery('');
    setIconPickerOpen(false);
  }, [node?.id, node?.label, node?.subtitle, node?.groupId, node?.icon]);

  const iconMatches = iconPickerOpen ? searchIcons(iconQuery) : [];

  const warnings = doc?.warnings ?? [];
  const assumptions = doc?.assumptions ?? [];

  return (
    <aside className="bg-white border-l border-slate-200 flex flex-col h-full w-full">
      <div className="flex border-b border-slate-200 text-sm">
        {(
          [
            ['inspector', 'Inspector'],
            ['layers', 'Layers'],
          ] as const
        ).map(([key, text]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`flex-1 py-2.5 ${tab === key ? 'text-blue-600 border-b-2 border-blue-600 font-medium' : 'text-slate-500 hover:text-slate-700'}`}
          >
            {text}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-sm">
        {tab === 'inspector' ? (
          node ? (
            <>
              <div className="text-xs text-slate-400">
                Selected: <span className="text-slate-700 font-medium">{node.label || 'unnamed'}</span>{' '}
                <span className="text-slate-400">({node.kind})</span>
                {node.pinned && (
                  <span className="ml-1 text-[10px] text-blue-600 border border-blue-200 rounded px-1">
                    pinned {node.position ? `${Math.round(node.position.x)},${Math.round(node.position.y)}` : ''}
                  </span>
                )}
              </div>

              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1" htmlFor="insp-label">
                  Label
                </label>
                <input
                  id="insp-label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  onBlur={() => onEdit(node.id, { label })}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1" htmlFor="insp-sub">
                  Subtitle
                </label>
                <input
                  id="insp-sub"
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  onBlur={() => onEdit(node.id, { subtitle })}
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1" htmlFor="insp-group">
                  Group
                </label>
                <select
                  id="insp-group"
                  value={groupId}
                  onChange={(e) => {
                    setGroupId(e.target.value);
                    onEdit(node.id, { groupId: e.target.value || null });
                  }}
                  className="w-full rounded-lg border border-slate-200 px-2 py-1.5 bg-white"
                >
                  <option value="">(ungrouped)</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* FR-13 sub-diagram drill-down (AC-07 navigation). */}
              {node.linkedDiagramId && onOpenLinked && (
                <div className="border border-blue-200 bg-blue-50 rounded-lg p-3 text-xs space-y-1.5">
                  <div className="font-medium text-blue-800 flex items-center gap-1.5">
                    <ExternalLink className="w-3.5 h-3.5" /> Linked diagram
                  </div>
                  <p className="text-blue-700 truncate">
                    {node.linkedDiagramName ?? node.linkedDiagramId}
                  </p>
                  <button
                    type="button"
                    onClick={() => onOpenLinked(node.id, node.linkedDiagramId!)}
                    className="rounded-md bg-blue-600 text-white px-2.5 py-1 hover:bg-blue-700"
                  >
                    Open linked diagram
                  </button>
                </div>
              )}
              {node.brokenLink && (
                <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-xs text-amber-800">
                  This node declares a link to a diagram that does not exist. The
                  link is kept in the document but cannot be opened.
                </div>
              )}

              {warnings.length > 0 && (
                <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-xs space-y-1.5">
                  <div className="font-medium text-amber-800 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" /> Warnings ({warnings.length})
                  </div>
                  {warnings.map((w, i) => (
                    <p key={i} className="text-amber-700">
                      {typeof w === 'string' ? w : JSON.stringify(w)}
                    </p>
                  ))}
                </div>
              )}

              {assumptions.length > 0 && (
                <div className="text-xs text-slate-500 space-y-1">
                  <div className="font-medium text-slate-600">Assumptions</div>
                  {assumptions.map((a, i) => (
                    <p key={i}>· {typeof a === 'string' ? a : JSON.stringify(a)}</p>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="text-xs text-slate-400 flex flex-col items-center gap-2 pt-8 text-center">
              <MousePointerClick className="w-6 h-6 text-slate-300" />
              <p>Select a node on the canvas to inspect and edit it.</p>
              <p className="text-slate-300">Drag a node to pin its position.</p>
            </div>
          )
        ) : (
          <div className="text-xs text-slate-500 space-y-1">
            <p className="font-medium text-slate-600">Group tree</p>
            {doc && doc.groups.length > 0 ? (
              <GroupTree groups={doc.groups} />
            ) : (
              <p className="text-slate-400">No groups in this diagram.</p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

/** Renders the group hierarchy from the live document (parentId links). */
function GroupTree({ groups }: { groups: DiagramDocument['groups'] }) {
  const byParent = new Map<string | undefined, DiagramDocument['groups'][number][]>();
  for (const g of groups) {
    const key = g.parentId;
    const list = byParent.get(key) ?? [];
    list.push(g);
    byParent.set(key, list);
  }

  const renderLevel = (parentId: string | undefined, depth: number): React.ReactNode =>
    (byParent.get(parentId) ?? []).map((g) => (
      <div key={g.id}>
        <p className={depth === 0 ? '' : depth === 1 ? 'pl-3' : 'pl-6'}>
          · {g.label} <span className="text-slate-400">({g.kind})</span>
        </p>
        {renderLevel(g.id, depth + 1)}
      </div>
    ));

  return <>{renderLevel(undefined, 0)}</>;
}