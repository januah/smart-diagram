import { useState } from 'react';
import { AlertTriangle } from 'lucide-react';

const SWATCHES = ['#fbbf24', '#a78bfa', '#4ade80', '#38bdf8', '#fb7185'];

const ASSUMPTIONS = [
  'Data subnets assumed multi-AZ by default.',
  'Transit Gateway placement inferred from Direct Connect mention.',
];

const WARNINGS = [
  'CIDR not supplied for us-west-2 — left blank per instruction "do not invent missing CIDRs".',
];

/** Right panel: selection inspector, layers/group tree, assumptions & warnings
 *  (PRD §4.1, FR-05). Fields are local UI state only for now. */
export function InspectorPanel() {
  const [tab, setTab] = useState<'inspector' | 'layers'>('inspector');
  const [label, setLabel] = useState('VPC Endpoints');
  const [subtitle, setSubtitle] = useState('S3 · Secrets Mgr');
  const [shape, setShape] = useState('Card');
  const [group, setGroup] = useState('Public subnets');
  const [swatch, setSwatch] = useState(SWATCHES[0]);
  const [notes, setNotes] = useState('Gateway endpoints for private S3 access.');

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
          <>
            <div className="text-xs text-slate-400">
              Selected: <span className="text-slate-700 font-medium">{label || 'unnamed'}</span> (node)
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1" htmlFor="insp-label">
                Label
              </label>
              <input
                id="insp-label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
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
                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1" htmlFor="insp-shape">
                  Shape
                </label>
                <select
                  id="insp-shape"
                  value={shape}
                  onChange={(e) => setShape(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2 py-1.5 bg-white"
                >
                  <option>Card</option>
                  <option>Round</option>
                  <option>Cylinder</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600 block mb-1" htmlFor="insp-group">
                  Group
                </label>
                <select
                  id="insp-group"
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2 py-1.5 bg-white"
                >
                  <option>Public subnets</option>
                  <option>App private subnets</option>
                  <option>Data private subnets</option>
                </select>
              </div>
            </div>

            <div>
              <span className="text-xs font-medium text-slate-600 block mb-1.5">Color</span>
              <div className="flex gap-2">
                {SWATCHES.map((c) => (
                  <button
                    key={c}
                    onClick={() => setSwatch(c)}
                    aria-label={`Use color ${c}`}
                    className={`w-6 h-6 rounded-md ${swatch === c ? 'ring-2 ring-offset-1 ring-blue-500' : ''}`}
                    style={{ background: c }}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600 block mb-1" htmlFor="insp-notes">
                Notes
              </label>
              <textarea
                id="insp-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 resize-y"
              />
            </div>

            {WARNINGS.length > 0 && (
              <div className="border border-amber-200 bg-amber-50 rounded-lg p-3 text-xs space-y-1.5">
                <div className="font-medium text-amber-800 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" /> Warnings ({WARNINGS.length})
                </div>
                {WARNINGS.map((w) => (
                  <p key={w} className="text-amber-700">
                    {w}
                  </p>
                ))}
              </div>
            )}

            <div className="text-xs text-slate-500 space-y-1">
              <div className="font-medium text-slate-600">Assumptions</div>
              {ASSUMPTIONS.map((a) => (
                <p key={a}>· {a}</p>
              ))}
            </div>
          </>
        ) : (
          <div className="text-xs text-slate-500 space-y-1">
            <p className="font-medium text-slate-600">Group tree</p>
            <p>· us-east-1 (region)</p>
            <p className="pl-3">· Payments VPC</p>
            <p className="pl-6">· Public subnets</p>
            <p className="pl-6">· App private subnets</p>
            <p className="pl-6">· Data private subnets</p>
            <p className="pt-2 text-slate-400">Collapse/expand and drag-to-regroup land with the canvas work.</p>
          </div>
        )}
      </div>
    </aside>
  );
}
