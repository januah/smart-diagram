import { useEffect, useState } from 'react';
import { AlertTriangle, ExternalLink, MousePointerClick, Trash2, X } from 'lucide-react';
import type { DiagramDocument, DocumentEdge } from '@smart-diagram/shared';
import { searchIcons, type IconDefinition } from '@smart-diagram/shared';
import { IconGlyph } from '../components/IconGlyph';

export interface InspectorNode {
  id: string;
  label: string;
  subtitle?: string;
  kind: string;
  shape?: string;
  color?: string;
  notes?: string;
  groupId?: string;
  groupLabel?: string;
  icon?: string;
  pinned: boolean;
  position: { x: number; y: number } | null;
  linkedDiagramId?: string;
  linkedDiagramName?: string;
  brokenLink?: boolean;
}

export interface InspectorGroupOption {
  id: string;
  label: string;
}

export interface InspectorPanelProps {
  node: InspectorNode | null;
  group?: { id: string; label: string; kind: string; pinned: boolean } | null;
  edge?: DocumentEdge | null;
  groups: InspectorGroupOption[];
  onEdit: (
    nodeId: string,
    patch: {
      label?: string;
      subtitle?: string;
      groupId?: string | null;
      icon?: string | null;
      shape?: string | null;
      color?: string | null;
      notes?: string | null;
    },
  ) => void;
  onEditGroup?: (groupId: string, patch: { label?: string; kind?: string }) => void;
  onDeleteGroup?: (groupId: string) => void;
  onUnpinElement?: (id: string, isGroup: boolean) => void;
  onEditEdge?: (
    edgeId: string,
    patch: { label?: string; directed?: boolean; style?: 'solid' | 'dashed' | 'dotted' },
  ) => void;
  onDeleteEdge?: (edgeId: string) => void;
  document: DiagramDocument | null;
  onOpenLinked?: (nodeId: string, linkedDiagramId: string) => void;
}

/**
 * Right panel: selection inspector (nodes & edges), layers/group tree,
 * assumptions & warnings (PRD §4.1, FR-05, UX-18, UX-19).
 */
export function InspectorPanel({
  node,
  group,
  edge,
  groups,
  onEdit,
  onEditGroup,
  onDeleteGroup,
  onUnpinElement,
  onEditEdge,
  onDeleteEdge,
  document: doc,
  onOpenLinked,
}: InspectorPanelProps) {
  const [tab, setTab] = useState<'inspector' | 'layers'>('inspector');
  const [label, setLabel] = useState(node?.label ?? '');
  const [groupLabel, setGroupLabel] = useState(group?.label ?? '');
  const [subtitle, setSubtitle] = useState(node?.subtitle ?? '');
  const [shape, setShape] = useState(node?.shape ?? 'rounded');
  const [color, setColor] = useState(node?.color ?? '#ffffff');
  const [notes, setNotes] = useState(node?.notes ?? '');
  const [groupId, setGroupId] = useState<string>(node?.groupId ?? '');
  const [edgeLabel, setEdgeLabel] = useState(edge?.label ?? '');
  const [iconQuery, setIconQuery] = useState('');
  const [iconTab, setIconTab] = useState<'all' | 'aws' | 'azure' | 'gcp' | 'infra' | 'generic'>('all');
  const [iconPickerOpen, setIconPickerOpen] = useState(false);

  useEffect(() => {
    setGroupLabel(group?.label ?? '');
  }, [group?.id, group?.label]);

  useEffect(() => {
    setLabel(node?.label ?? '');
    setSubtitle(node?.subtitle ?? '');
    setShape(node?.shape ?? 'rounded');
    setColor(node?.color ?? '#ffffff');
    setNotes(node?.notes ?? '');
    setGroupId(node?.groupId ?? '');
    setIconQuery('');
    setIconPickerOpen(false);
  }, [node?.id, node?.label, node?.subtitle, node?.shape, node?.color, node?.notes, node?.groupId, node?.icon]);

  useEffect(() => {
    setEdgeLabel(edge?.label ?? '');
  }, [edge?.id, edge?.label]);

  const rawIconMatches = iconPickerOpen ? searchIcons(iconQuery) : [];
  const iconMatches = rawIconMatches.filter((ic) => {
    if (iconTab === 'all') return true;
    if (iconTab === 'generic') {
      return ic.category !== 'aws' && ic.category !== 'azure' && ic.category !== 'gcp' && ic.category !== 'infra';
    }
    return ic.category === iconTab;
  });
  const warnings = doc?.warnings ?? [];
  const assumptions = doc?.assumptions ?? [];

  const nodeLabelOf = (id: string) => doc?.nodes.find((n) => n.id === id)?.label ?? id;

  return (
    <aside className="lg-surface rounded-2xl flex flex-col h-full w-full overflow-hidden">
      <div className="p-2.5 border-b border-slate-200/60">
        <div className="lg-segmented flex text-xs font-medium">
          {(
            [
              ['inspector', 'Inspector'],
              ['layers', 'Layers'],
            ] as const
          ).map(([key, text]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className={`flex-1 py-1.5 rounded-full transition-all ${tab === key ? 'lg-seg-active font-semibold' : 'text-slate-600 hover:text-slate-900'}`}
            >
              {text}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-sm">
        {tab === 'inspector' ? (
          node ? (
            <>
              <div className="text-xs text-slate-600 flex items-center flex-wrap gap-1.5">
                <span>Selected:</span>
                <span className="text-slate-900 font-semibold">{node.label || 'unnamed'}</span>
                <span className="text-[10px] uppercase tracking-wide bg-slate-100/90 text-slate-600 px-1.5 py-0.5 rounded-full">
                  {node.kind}
                </span>
                {node.pinned && (
                  <button
                    type="button"
                    onClick={() => onUnpinElement?.(node.id, false)}
                    title="Clear pinned position and size"
                    className="ml-auto text-[10px] text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200/80 rounded-full px-2 py-0.5"
                  >
                    pinned {node.position ? `${Math.round(node.position.x)},${Math.round(node.position.y)}` : ''} ×
                  </button>
                )}
              </div>

              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-label">
                  Label
                </label>
                <input
                  id="insp-label"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  onBlur={() => {
                    // UX-19: skip no-op blur commits so history stays clean.
                    if (label !== node.label) onEdit(node.id, { label });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-sub">
                  Subtitle
                </label>
                <input
                  id="insp-sub"
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  onBlur={() => {
                    if (subtitle !== (node.subtitle ?? '')) onEdit(node.id, { subtitle });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-shape">
                    Shape
                  </label>
                  <select
                    id="insp-shape"
                    value={shape}
                    onChange={(e) => {
                      setShape(e.target.value);
                      onEdit(node.id, { shape: e.target.value });
                    }}
                    className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white text-xs"
                  >
                    <option value="rounded">Rounded</option>
                    <option value="rectangle">Rectangle</option>
                    <option value="pill">Pill</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-color">
                    Fill color
                  </label>
                  <input
                    id="insp-color"
                    type="color"
                    value={color}
                    onChange={(e) => {
                      setColor(e.target.value);
                      onEdit(node.id, { color: e.target.value });
                    }}
                    className="w-full h-8 rounded-lg border border-slate-300 p-0.5 bg-white"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-slate-700">Icon</span>
                  {node.icon && (
                    <button
                      type="button"
                      onClick={() => onEdit(node.id, { icon: null })}
                      className="text-[11px] text-slate-600 hover:text-red-600 flex items-center gap-0.5"
                      title="Remove icon"
                    >
                      <X className="w-3 h-3" /> clear
                    </button>
                  )}
                </div>
                {node.icon && !iconPickerOpen && (
                  <div className="flex items-center gap-2 mb-1.5">
                    <span className="inline-flex items-center gap-1.5 text-xs border border-slate-200 rounded-md px-2 py-1 bg-white">
                      <IconGlyph iconId={node.icon} size={16} />
                      <span className="font-mono text-[11px] text-slate-700">{node.icon}</span>
                    </span>
                  </div>
                )}
                {iconPickerOpen ? (
                  <div className="border border-slate-200 rounded-lg p-2 space-y-2" data-testid="icon-picker">
                    <input
                      type="search"
                      value={iconQuery}
                      onChange={(e) => setIconQuery(e.target.value)}
                      placeholder="Search AWS, Azure, GCP, infra…"
                      aria-label="Search icons"
                      data-testid="icon-search"
                      autoFocus
                      className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
                    />
                    <div className="flex flex-wrap gap-1" role="tablist" aria-label="Icon provider filter">
                      {(
                        [
                          ['all', 'All'],
                          ['aws', 'AWS'],
                          ['azure', 'Azure'],
                          ['gcp', 'GCP'],
                          ['infra', 'Infra'],
                          ['generic', 'Generic'],
                        ] as const
                      ).map(([tabKey, tabLabel]) => (
                        <button
                          key={tabKey}
                          type="button"
                          role="tab"
                          aria-selected={iconTab === tabKey}
                          onClick={() => setIconTab(tabKey)}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium transition ${
                            iconTab === tabKey
                              ? 'bg-blue-600 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          {tabLabel}
                        </button>
                      ))}
                    </div>
                    <div className="grid grid-cols-6 gap-1 max-h-40 overflow-y-auto">
                      {iconMatches.map((ic: IconDefinition) => (
                        <button
                          key={ic.id}
                          type="button"
                          title={`${ic.label} (${ic.id})`}
                          onClick={() => {
                            onEdit(node.id, { icon: ic.id });
                            setIconPickerOpen(false);
                          }}
                          data-testid={`icon-option-${ic.id}`}
                          className={`flex items-center justify-center p-1.5 rounded-md border ${
                            node.icon === ic.id
                              ? 'border-blue-500 bg-blue-50'
                              : 'border-slate-200 hover:border-blue-300'
                          }`}
                        >
                          <IconGlyph iconId={ic.id} size={18} />
                        </button>
                      ))}
                      {iconMatches.length === 0 && (
                        <p className="col-span-6 text-[11px] text-slate-600 py-2 text-center">
                          No icons match “{iconQuery}”.
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setIconPickerOpen(false)}
                      className="text-[11px] text-slate-600 hover:text-slate-900"
                    >
                      close
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setIconPickerOpen(true)}
                    className="text-xs px-2.5 py-1 rounded-md border border-slate-200 hover:border-blue-300 text-slate-700"
                    data-testid="open-icon-picker"
                  >
                    {node.icon ? 'Change icon…' : 'Choose icon…'}
                  </button>
                )}
              </div>

              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-group">
                  Group
                </label>
                <select
                  id="insp-group"
                  value={groupId}
                  onChange={(e) => {
                    setGroupId(e.target.value);
                    onEdit(node.id, { groupId: e.target.value || null });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
                >
                  <option value="">(ungrouped)</option>
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-notes">
                  Notes
                </label>
                <textarea
                  id="insp-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  onBlur={() => {
                    if (notes !== (node.notes ?? '')) onEdit(node.id, { notes });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs resize-y"
                />
              </div>

              {node.linkedDiagramId && onOpenLinked && (
                <div className="border border-blue-200 bg-blue-50 rounded-lg p-3 text-xs space-y-1.5">
                  <div className="font-medium text-blue-900 flex items-center gap-1.5">
                    <ExternalLink className="w-3.5 h-3.5" /> Linked diagram
                  </div>
                  <p className="text-blue-800 truncate">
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
                <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-xs text-amber-900">
                  This node declares a link to a diagram that does not exist. The
                  link is kept in the document but cannot be opened.
                </div>
              )}

              {warnings.length > 0 && (
                <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-xs space-y-1.5">
                  <div className="font-medium text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" /> Warnings ({warnings.length})
                  </div>
                  {warnings.map((w, i) => (
                    <p key={i} className="text-amber-800">
                      {typeof w === 'string' ? w : w.message}
                    </p>
                  ))}
                </div>
              )}

              {assumptions.length > 0 && (
                <div className="text-xs text-slate-700 space-y-1">
                  <div className="font-medium text-slate-800">Assumptions</div>
                  {assumptions.map((a, i) => (
                    <p key={i}>· {typeof a === 'string' ? a : a.text}</p>
                  ))}
                </div>
              )}
            </>
          ) : group && onEditGroup ? (
            <div className="space-y-4">
              <div className="text-xs text-slate-600 flex items-center gap-1.5 flex-wrap">
                <span>Group:</span>
                <span className="font-semibold text-slate-900">{group.label}</span>
                {group.pinned && (
                  <button
                    type="button"
                    onClick={() => onUnpinElement?.(group.id, true)}
                    className="ml-auto text-[10px] text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-full px-2 py-0.5"
                  >
                    Unpin ×
                  </button>
                )}
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-group-label">
                  Label
                </label>
                <input
                  id="insp-group-label"
                  value={groupLabel}
                  onChange={(e) => setGroupLabel(e.target.value)}
                  onBlur={() => {
                    if (groupLabel.trim() && groupLabel !== group.label) onEditGroup(group.id, { label: groupLabel.trim() });
                  }}
                  className="lg-input w-full rounded-lg px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-group-kind">
                  Frame style
                </label>
                <select
                  id="insp-group-kind"
                  value={group.kind}
                  onChange={(e) => onEditGroup(group.id, { kind: e.target.value })}
                  className="lg-input w-full rounded-lg px-2.5 py-1.5 text-sm"
                >
                  <option value="vpc">VPC (violet)</option>
                  <option value="region">Region (teal dashed)</option>
                  <option value="subnet">Subnet (cyan dashed)</option>
                  <option value="securityGroup">Security group (rose dashed)</option>
                  <option value="boundary">Boundary</option>
                  <option value="lane">Swimlane</option>
                  <option value="cluster">Cluster</option>
                  <option value="custom">Custom</option>
                </select>
              </div>
              {onDeleteGroup && (
                <button
                  type="button"
                  onClick={() => onDeleteGroup(group.id)}
                  className="flex items-center gap-1.5 text-xs text-red-700 hover:underline"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Remove group (keep nodes)
                </button>
              )}
            </div>
          ) : edge && onEditEdge ? (
            <div className="space-y-4">
              <div className="text-xs text-slate-700">
                Connection: <span className="font-medium">{nodeLabelOf(edge.source)}</span> →{' '}
                <span className="font-medium">{nodeLabelOf(edge.target)}</span>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-edge-label">
                  Edge label
                </label>
                <input
                  id="insp-edge-label"
                  value={edgeLabel}
                  onChange={(e) => setEdgeLabel(e.target.value)}
                  onBlur={() => {
                    if (edgeLabel !== (edge.label ?? '')) onEditEdge(edge.id, { label: edgeLabel });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700 block mb-1" htmlFor="insp-edge-style">
                  Line style
                </label>
                <select
                  id="insp-edge-style"
                  value={edge.style ?? 'solid'}
                  onChange={(e) =>
                    onEditEdge(edge.id, { style: e.target.value as 'solid' | 'dashed' | 'dotted' })
                  }
                  className="w-full rounded-lg border border-slate-300 px-2 py-1.5 bg-white"
                >
                  <option value="solid">Solid</option>
                  <option value="dashed">Dashed</option>
                  <option value="dotted">Dotted</option>
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edge.directed !== false}
                  onChange={(e) => onEditEdge(edge.id, { directed: e.target.checked })}
                  className="accent-blue-600"
                />
                Directed (show arrowhead)
              </label>
              {onDeleteEdge && (
                <button
                  type="button"
                  onClick={() => onDeleteEdge(edge.id)}
                  className="flex items-center gap-1.5 text-xs text-red-700 hover:underline"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete connection
                </button>
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-600 flex flex-col items-center gap-2 pt-8 text-center">
              <MousePointerClick className="w-6 h-6 text-slate-600" />
              <p>Select a node or connection on the canvas to inspect and edit it.</p>
              <p>Drag a node to pin its position, or drag from a handle to connect.</p>
            </div>
          )
        ) : (
          <div className="text-xs text-slate-700 space-y-2 lg-fade-in">
            <p className="font-medium text-slate-800">Layers</p>
            {doc && (doc.groups.length > 0 || doc.nodes.length > 0) ? (
              <GroupTree groups={doc.groups} nodes={doc.nodes} />
            ) : (
              <p className="text-slate-600">No groups or nodes in this diagram.</p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}

function GroupTree({
  groups,
  nodes,
}: {
  groups: DiagramDocument['groups'];
  nodes: DiagramDocument['nodes'];
}) {
  const groupIds = new Set(groups.map((g) => g.id));
  const byParent = new Map<string | undefined, DiagramDocument['groups'][number][]>();
  for (const g of groups) {
    const key = g.parentId && groupIds.has(g.parentId) ? g.parentId : undefined;
    const list = byParent.get(key) ?? [];
    list.push(g);
    byParent.set(key, list);
  }
  const nodesByGroup = new Map<string | undefined, DiagramDocument['nodes'][number][]>();
  for (const n of nodes) {
    const key = n.groupId && groupIds.has(n.groupId) ? n.groupId : undefined;
    const list = nodesByGroup.get(key) ?? [];
    list.push(n);
    nodesByGroup.set(key, list);
  }

  const renderLevel = (parentId: string | undefined, depth: number): React.ReactNode =>
    (byParent.get(parentId) ?? []).map((g) => (
      <div key={g.id} className="space-y-0.5">
        <p className={`font-medium text-slate-800 ${depth === 0 ? '' : depth === 1 ? 'pl-3' : 'pl-6'}`}>
          ▾ {g.label} <span className="text-slate-500 font-normal">({g.kind})</span>
        </p>
        {(nodesByGroup.get(g.id) ?? []).map((n) => (
          <p key={n.id} className={`text-slate-600 ${depth === 0 ? 'pl-4' : depth === 1 ? 'pl-7' : 'pl-10'}`}>
            · {n.label} <span className="text-slate-400">({n.kind})</span>
          </p>
        ))}
        {renderLevel(g.id, depth + 1)}
      </div>
    ));

  const ungrouped = nodesByGroup.get(undefined) ?? [];

  return (
    <div className="space-y-1">
      {renderLevel(undefined, 0)}
      {ungrouped.length > 0 && (
        <div className="pt-1 space-y-0.5">
          {groups.length > 0 && <p className="text-[11px] text-slate-500 font-medium">Ungrouped</p>}
          {ungrouped.map((n) => (
            <p key={n.id} className="text-slate-600 pl-2">
              · {n.label} <span className="text-slate-400">({n.kind})</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
