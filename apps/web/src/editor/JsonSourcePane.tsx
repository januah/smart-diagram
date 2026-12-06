import { ChevronDown } from 'lucide-react';
import { useState } from 'react';

const SAMPLE = `{
  "groups": [
    { "id": "region1", "label": "us-east-1", "kind": "region" },
    { "id": "vpc1", "label": "Payments VPC", "kind": "vpc", "parentId": "region1" },
    { "id": "sub1", "label": "App private subnets", "kind": "privateSubnet", "parentId": "vpc1" }
  ],
  "nodes": [
    { "id": "api", "label": "Payments API", "subtitle": "ECS · Fargate", "kind": "service", "groupId": "sub1" }
  ],
  "edges": [
    { "id": "e1", "source": "alb", "target": "api", "label": "HTTPS", "style": "solid" }
  ]
}`;

function highlight(src: string): string {
  const escaped = src.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return escaped
    .replace(/"([^"]+)":/g, '<span class="k">"$1"</span>:')
    .replace(/: "([^"]+)"/g, ': <span class="s">"$1"</span>');
}

const highlighted = highlight(SAMPLE);

/** Bottom dock: JSON source / diagnostics / revisions tabs (mockup editor). */
export function JsonSourcePane() {
  const [tab, setTab] = useState<'json' | 'diagnostics' | 'revisions'>('json');
  const [collapsed, setCollapsed] = useState(false);

  const tabBtn = (key: typeof tab, label: React.ReactNode) => (
    <button
      onClick={() => setTab(key)}
      className={`h-9 px-1 ${tab === key ? 'text-blue-600 border-b-2 border-blue-600 font-medium' : 'text-slate-500 hover:text-slate-700'}`}
    >
      {label}
    </button>
  );

  return (
    <div className="border-t border-slate-200 bg-white shrink-0">
      <div className="flex items-center text-xs px-3 h-9 gap-4">
        {tabBtn('json', 'JSON source')}
        {tabBtn(
          'diagnostics',
          <>
            Diagnostics <span className="ml-1 bg-amber-100 text-amber-700 rounded px-1">1</span>
          </>,
        )}
        {tabBtn('revisions', 'Revisions')}
        <div className="flex-1" />
        <button
          onClick={() => setCollapsed((c) => !c)}
          aria-label={collapsed ? 'Expand panel' : 'Collapse panel'}
          className="text-slate-400 hover:text-slate-600"
        >
          <ChevronDown className={`w-4 h-4 transition-transform ${collapsed ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {!collapsed && (
        <div className="max-h-40 overflow-auto px-4 pb-3 sd-json">
          {tab === 'json' && <div dangerouslySetInnerHTML={{ __html: highlighted }} />}
          {tab === 'diagnostics' && (
            <p className="text-xs text-amber-700 py-1">
              Warning: CIDR not supplied for us-west-2 — left blank per instruction "do not invent missing
              CIDRs".
            </p>
          )}
          {tab === 'revisions' && (
            <p className="text-xs text-slate-500 py-1">Revision history loads from the API once connected.</p>
          )}
        </div>
      )}
    </div>
  );
}
