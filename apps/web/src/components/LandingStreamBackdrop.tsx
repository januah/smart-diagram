import { useEffect, useMemo, useState } from 'react';
import { IconGlyph } from './IconGlyph';
import { useTheme } from './ThemeContext';

interface DemoGroup {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  borderLight: string;
  fillLight: string;
  borderDark: string;
  fillDark: string;
}

interface DemoNode {
  id: string;
  label: string;
  subtitle: string;
  icon: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DemoEdge {
  id: string;
  label: string;
  d: string;
  labelX: number;
  labelY: number;
  dashed?: boolean;
}

const ARCH_GROUPS: DemoGroup[] = [
  {
    id: 'g-edge',
    label: 'Edge & Identity',
    x: 110,
    y: 78,
    w: 1220,
    h: 170,
    borderLight: '#54b8ad',
    fillLight: 'rgba(243, 251, 250, 0.72)',
    borderDark: 'rgba(94, 234, 212, 0.45)',
    fillDark: 'rgba(20, 40, 42, 0.42)',
  },
  {
    id: 'g-core',
    label: 'Core Services',
    x: 110,
    y: 298,
    w: 1220,
    h: 176,
    borderLight: '#9476df',
    fillLight: 'rgba(244, 240, 255, 0.68)',
    borderDark: 'rgba(167, 139, 250, 0.45)',
    fillDark: 'rgba(34, 26, 56, 0.42)',
  },
  {
    id: 'g-data',
    label: 'Data & Event Mesh',
    x: 110,
    y: 524,
    w: 1220,
    h: 176,
    borderLight: '#48a7a9',
    fillLight: 'rgba(233, 247, 247, 0.70)',
    borderDark: 'rgba(56, 189, 248, 0.42)',
    fillDark: 'rgba(18, 36, 48, 0.44)',
  },
];

const ARCH_NODES: DemoNode[] = [
  { id: 'n-cf', label: 'Edge CDN', subtitle: 'CloudFront', icon: 'aws:cloudfront', x: 205, y: 142, w: 220, h: 68 },
  { id: 'n-apigw', label: 'Remittance Gateway', subtitle: 'AWS API Gateway', icon: 'aws:api-gateway', x: 610, y: 142, w: 220, h: 68 },
  { id: 'n-cognito', label: 'Identity Pool', subtitle: 'AWS Cognito', icon: 'aws:cognito', x: 1015, y: 142, w: 220, h: 68 },

  { id: 'n-eks', label: 'FX Quote Service', subtitle: 'Amazon EKS · mTLS', icon: 'aws:eks', x: 205, y: 364, w: 220, h: 68 },
  { id: 'n-lambda', label: 'AML Screener', subtitle: 'AWS Lambda', icon: 'aws:lambda', x: 610, y: 364, w: 220, h: 68 },
  { id: 'n-msk', label: 'Settlement Bus', subtitle: 'Amazon MSK', icon: 'aws:msk', x: 1015, y: 364, w: 220, h: 68 },

  { id: 'n-redis', label: 'Quote Cache', subtitle: 'Redis · Locks', icon: 'infra:redis', x: 205, y: 590, w: 220, h: 68 },
  { id: 'n-rds', label: 'Ledger DB', subtitle: 'Amazon RDS · PG16', icon: 'aws:rds', x: 610, y: 590, w: 220, h: 68 },
  { id: 'n-s3', label: 'Compliance Receipts', subtitle: 'Amazon S3', icon: 'aws:s3', x: 1015, y: 590, w: 220, h: 68 },
];

const ARCH_EDGES: DemoEdge[] = [
  { id: 'e-1', label: 'HTTPS', d: 'M 425 176 L 610 176', labelX: 517, labelY: 168 },
  { id: 'e-2', label: 'OAuth2', d: 'M 830 176 L 1015 176', labelX: 922, labelY: 168 },
  { id: 'e-3', label: 'mTLS', d: 'M 720 210 L 720 274 L 315 274 L 315 364', labelX: 500, labelY: 266 },
  { id: 'e-4', label: 'Screen', d: 'M 425 398 L 610 398', labelX: 517, labelY: 390 },
  { id: 'e-5', label: 'Events', d: 'M 830 398 L 1015 398', labelX: 922, labelY: 390 },
  { id: 'e-6', label: 'Cache', d: 'M 315 432 L 315 590', labelX: 315, labelY: 504 },
  { id: 'e-7', label: 'SQL', d: 'M 720 432 L 720 590', labelX: 720, labelY: 504 },
  { id: 'e-8', label: 'Archive', d: 'M 1125 432 L 1125 590', labelX: 1125, labelY: 504, dashed: true },
  { id: 'e-9', label: 'Reconcile', d: 'M 1015 416 L 950 416 L 950 624 L 830 624', labelX: 922, labelY: 616, dashed: true },
];

const SEQ_PARTICIPANTS: DemoNode[] = [
  { id: 'p-1', label: 'Client App', subtitle: 'Web / Mobile', icon: 'people:user', x: 145, y: 118, w: 186, h: 64 },
  { id: 'p-2', label: 'API Gateway', subtitle: 'AWS APIGW', icon: 'aws:api-gateway', x: 390, y: 118, w: 186, h: 64 },
  { id: 'p-3', label: 'Auth Service', subtitle: 'AWS Cognito', icon: 'aws:cognito', x: 635, y: 118, w: 186, h: 64 },
  { id: 'p-4', label: 'Payment Worker', subtitle: 'Amazon EKS', icon: 'aws:eks', x: 880, y: 118, w: 186, h: 64 },
  { id: 'p-5', label: 'Ledger DB', subtitle: 'Amazon RDS', icon: 'aws:rds', x: 1125, y: 118, w: 186, h: 64 },
];

const SEQ_MESSAGES: { id: string; from: number; to: number; y: number; label: string; reply?: boolean }[] = [
  { id: 'm-1', from: 0, to: 1, y: 248, label: 'POST /payouts (idempotency-key)' },
  { id: 'm-2', from: 1, to: 2, y: 314, label: 'Verify OIDC / JWT' },
  { id: 'm-3', from: 2, to: 1, y: 376, label: '200 OK · claims', reply: true },
  { id: 'm-4', from: 1, to: 3, y: 444, label: 'Initiate cross-border payout' },
  { id: 'm-5', from: 3, to: 4, y: 512, label: 'BEGIN · debit ledger + lock' },
  { id: 'm-6', from: 4, to: 3, y: 576, label: 'COMMIT · txn_id', reply: true },
  { id: 'm-7', from: 3, to: 1, y: 642, label: '202 Accepted · settled', reply: true },
  { id: 'm-8', from: 1, to: 0, y: 706, label: 'Receipt confirmation', reply: true },
];

const TOTAL_ARCH_STEPS = ARCH_GROUPS.length + ARCH_NODES.length + ARCH_EDGES.length;
const TOTAL_SEQ_STEPS = SEQ_PARTICIPANTS.length + SEQ_MESSAGES.length;
const HOLD_TICKS = 6;

const BACKDROP_STYLES = `
@keyframes sd-land-pop {
  from { opacity: 0; transform: scale(0.93) translateY(6px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}
@keyframes sd-land-draw {
  from { stroke-dashoffset: 1000; }
  to { stroke-dashoffset: 0; }
}
@keyframes sd-land-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.84); }
}
`;

export function LandingStreamBackdrop() {
  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const reducedMotion = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
    [],
  );

  const [scene, setScene] = useState<'arch' | 'seq'>('arch');
  const [step, setStep] = useState<number>(() => (reducedMotion ? TOTAL_ARCH_STEPS : 2));

  useEffect(() => {
    if (reducedMotion) {
      setScene('arch');
      setStep(TOTAL_ARCH_STEPS);
      return;
    }
    const timer = window.setInterval(() => {
      setStep((prev) => {
        const limit = scene === 'arch' ? TOTAL_ARCH_STEPS : TOTAL_SEQ_STEPS;
        if (prev >= limit + HOLD_TICKS) {
          setScene((s) => (s === 'arch' ? 'seq' : 'arch'));
          return 1;
        }
        return prev + 1;
      });
    }, 430);
    return () => window.clearInterval(timer);
  }, [scene, reducedMotion]);

  const activeCounts =
    scene === 'arch'
      ? {
          groups: Math.min(step, ARCH_GROUPS.length),
          nodes: Math.max(0, Math.min(step - ARCH_GROUPS.length, ARCH_NODES.length)),
          edges: Math.max(0, Math.min(step - ARCH_GROUPS.length - ARCH_NODES.length, ARCH_EDGES.length)),
          total: TOTAL_ARCH_STEPS,
        }
      : {
          groups: 0,
          nodes: Math.min(step, SEQ_PARTICIPANTS.length),
          edges: Math.max(0, Math.min(step - SEQ_PARTICIPANTS.length, SEQ_MESSAGES.length)),
          total: TOTAL_SEQ_STEPS,
        };

  const hint = useMemo(() => {
    if (scene === 'arch') {
      if (activeCounts.edges > 0) {
        const e = ARCH_EDGES[activeCounts.edges - 1]!;
        return `Linking ${e.label} flow…`;
      }
      if (activeCounts.nodes > 0) {
        const n = ARCH_NODES[activeCounts.nodes - 1]!;
        return `Drawing ${n.label}…`;
      }
      if (activeCounts.groups > 0) {
        const g = ARCH_GROUPS[activeCounts.groups - 1]!;
        return `Framing ${g.label}…`;
      }
      return 'Initializing layout…';
    }
    if (activeCounts.edges > 0) {
      const m = SEQ_MESSAGES[activeCounts.edges - 1]!;
      return `Streaming message: ${m.label}`;
    }
    if (activeCounts.nodes > 0) {
      const p = SEQ_PARTICIPANTS[activeCounts.nodes - 1]!;
      return `Adding participant ${p.label}…`;
    }
    return 'Preparing sequence lifelines…';
  }, [scene, activeCounts]);

  const pct = Math.min(100, Math.round((Math.min(step, activeCounts.total) / activeCounts.total) * 100));

  const renderCard = (node: DemoNode, isNewest: boolean, keyPrefix: string) => {
    const bg = isDark ? 'rgba(22, 25, 34, 0.92)' : 'rgba(255, 255, 255, 0.95)';
    const border = isNewest ? '#2563eb' : isDark ? 'rgba(255,255,255,0.16)' : '#cbd5e1';
    const titleColor = isDark ? '#f4f4f5' : '#0f172a';
    const subColor = isDark ? '#a1a1aa' : '#64748b';
    return (
      <div
        key={`${keyPrefix}-${node.id}`}
        style={{
          position: 'absolute',
          left: node.x,
          top: node.y,
          width: node.w,
          height: node.h,
          background: bg,
          border: `1.5px solid ${border}`,
          borderRadius: 12,
          padding: '0 12px',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          boxShadow: isNewest
            ? '0 0 0 4px rgba(37, 99, 235, 0.20), 0 8px 24px rgba(37, 99, 235, 0.16)'
            : isDark
              ? '0 6px 20px rgba(0, 0, 0, 0.35)'
              : '0 6px 18px rgba(15, 23, 42, 0.08)',
          animation: reducedMotion ? undefined : 'sd-land-pop 340ms cubic-bezier(0.22, 1, 0.36, 1) both',
        }}
      >
        <div
          style={{
            width: 34,
            height: 34,
            borderRadius: 8,
            background: '#ffffff',
            border: '1px solid rgba(15, 23, 42, 0.08)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            padding: 3,
          }}
        >
          <IconGlyph iconId={node.icon} size={22} color="#2563eb" />
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: titleColor, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {node.label}
          </div>
          <div style={{ fontSize: 11, color: subColor, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {node.subtitle}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      aria-hidden="true"
      data-testid="landing-stream-backdrop"
      className="fixed inset-0 overflow-hidden pointer-events-none select-none z-0"
    >
      <style>{BACKDROP_STYLES}</style>

      {/* Subtle architectural dot grid */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: isDark
            ? 'radial-gradient(rgba(148, 163, 184, 0.18) 1.25px, transparent 1.25px)'
            : 'radial-gradient(rgba(100, 116, 139, 0.24) 1.25px, transparent 1.25px)',
          backgroundSize: '26px 26px',
        }}
      />

      {/* Ambient neutral light washes */}
      <div className="absolute -left-24 -top-20 w-[34rem] h-[34rem] rounded-full bg-blue-400/10 dark:bg-blue-500/10 blur-3xl" />
      <div className="absolute -right-20 bottom-0 w-[30rem] h-[30rem] rounded-full bg-indigo-400/10 dark:bg-indigo-500/10 blur-3xl" />

      {/* Centered 1440×820 scaled live diagram stream */}
      <div
        className="absolute inset-0 flex items-center justify-center transition-opacity duration-700"
        style={{ opacity: isDark ? 0.44 : 0.56 }}
      >
        <div
          className="relative shrink-0"
          style={{
            width: 1440,
            height: 820,
            transform: 'scale(max(1, 100vw / 1440px))',
          }}
        >
          {scene === 'arch' ? (
            <>
              {/* Dashed layer bands */}
              {ARCH_GROUPS.slice(0, activeCounts.groups).map((g) => (
                <div
                  key={g.id}
                  style={{
                    position: 'absolute',
                    left: g.x,
                    top: g.y,
                    width: g.w,
                    height: g.h,
                    borderRadius: 16,
                    border: `1.5px dashed ${isDark ? g.borderDark : g.borderLight}`,
                    background: isDark ? g.fillDark : g.fillLight,
                    animation: reducedMotion ? undefined : 'sd-land-pop 380ms cubic-bezier(0.22, 1, 0.36, 1) both',
                  }}
                >
                  <div
                    style={{
                      position: 'absolute',
                      top: 12,
                      left: 16,
                      fontSize: 12,
                      fontWeight: 600,
                      letterSpacing: '0.02em',
                      color: isDark ? '#e4e4e7' : '#334155',
                    }}
                  >
                    {g.label}
                  </div>
                </div>
              ))}

              {/* Orthogonal SVG connectors drawing progressively */}
              <svg width={1440} height={820} className="absolute inset-0 overflow-visible">
                <defs>
                  <marker
                    id="sd-land-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill={isDark ? '#60a5fa' : '#475569'} />
                  </marker>
                </defs>
                {ARCH_EDGES.slice(0, activeCounts.edges).map((edge, idx) => {
                  const isNewest = idx === activeCounts.edges - 1 && !reducedMotion;
                  const stroke = isNewest ? '#2563eb' : isDark ? '#71717a' : '#64748b';
                  return (
                    <g key={edge.id}>
                      <path
                        d={edge.d}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={isNewest ? 2.2 : 1.6}
                        strokeDasharray={edge.dashed ? '7 5' : reducedMotion ? undefined : '1000'}
                        markerEnd="url(#sd-land-arrow)"
                        style={
                          !edge.dashed && !reducedMotion
                            ? { animation: 'sd-land-draw 650ms ease-out both' }
                            : undefined
                        }
                      />
                      <rect
                        x={edge.labelX - 30}
                        y={edge.labelY - 10}
                        width={60}
                        height={19}
                        rx={5}
                        fill={isDark ? '#181b24' : '#ffffff'}
                        stroke={isDark ? 'rgba(255,255,255,0.14)' : '#cbd5e1'}
                        strokeWidth={1}
                      />
                      <text
                        x={edge.labelX}
                        y={edge.labelY + 3}
                        fontSize={10.5}
                        fontWeight={600}
                        textAnchor="middle"
                        fill={isDark ? '#e4e4e7' : '#334155'}
                      >
                        {edge.label}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {/* Branded component cards */}
              {ARCH_NODES.slice(0, activeCounts.nodes).map((n, idx) =>
                renderCard(n, idx === activeCounts.nodes - 1 && activeCounts.edges === 0 && !reducedMotion, 'arch'),
              )}
            </>
          ) : (
            <>
              {/* Lifelines */}
              <svg width={1440} height={820} className="absolute inset-0 overflow-visible">
                <defs>
                  <marker
                    id="sd-land-seq-arrow"
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" fill={isDark ? '#60a5fa' : '#2563eb'} />
                  </marker>
                </defs>
                {SEQ_PARTICIPANTS.slice(0, activeCounts.nodes).map((p) => (
                  <line
                    key={`life-${p.id}`}
                    x1={p.x + p.w / 2}
                    y1={p.y + p.h}
                    x2={p.x + p.w / 2}
                    y2={748}
                    stroke={isDark ? 'rgba(148, 163, 184, 0.35)' : '#94a3b8'}
                    strokeWidth={1.5}
                    strokeDasharray="6 6"
                  />
                ))}
                {SEQ_MESSAGES.slice(0, activeCounts.edges).map((m, idx) => {
                  const s = SEQ_PARTICIPANTS[m.from]!;
                  const t = SEQ_PARTICIPANTS[m.to]!;
                  const x1 = s.x + s.w / 2;
                  const x2 = t.x + t.w / 2;
                  const midX = (x1 + x2) / 2;
                  const isNewest = idx === activeCounts.edges - 1;
                  const labelW = Math.max(96, m.label.length * 6.2 + 16);
                  return (
                    <g key={m.id} style={{ animation: 'sd-land-pop 280ms ease-out both' }}>
                      <line
                        x1={x1}
                        y1={m.y}
                        x2={x2}
                        y2={m.y}
                        stroke={isNewest ? '#2563eb' : isDark ? '#94a3b8' : '#475569'}
                        strokeWidth={isNewest ? 2.2 : 1.7}
                        strokeDasharray={m.reply ? '6 5' : undefined}
                        markerEnd="url(#sd-land-seq-arrow)"
                      />
                      <rect
                        x={midX - labelW / 2}
                        y={m.y - 24}
                        width={labelW}
                        height={19}
                        rx={5}
                        fill={isDark ? '#181b24' : '#ffffff'}
                        stroke={isDark ? 'rgba(255,255,255,0.14)' : '#cbd5e1'}
                        strokeWidth={1}
                      />
                      <text
                        x={midX}
                        y={m.y - 11}
                        fontSize={10.5}
                        fontWeight={600}
                        textAnchor="middle"
                        fill={isDark ? '#e4e4e7' : '#334155'}
                      >
                        {m.label}
                      </text>
                    </g>
                  );
                })}
              </svg>

              {SEQ_PARTICIPANTS.slice(0, activeCounts.nodes).map((p, idx) =>
                renderCard(p, idx === activeCounts.nodes - 1 && activeCounts.edges === 0, 'seq'),
              )}
            </>
          )}
        </div>
      </div>

      {/* Soft center radial fade so the hero glass card stays ultra legible */}
      <div
        className="absolute inset-0"
        style={{
          background: isDark
            ? 'radial-gradient(52% 48% at 50% 50%, rgba(12, 13, 16, 0.72) 0%, rgba(12, 13, 16, 0.18) 72%, rgba(12, 13, 16, 0.42) 100%)'
            : 'radial-gradient(52% 48% at 50% 50%, rgba(244, 245, 247, 0.78) 0%, rgba(244, 245, 247, 0.14) 72%, rgba(244, 245, 247, 0.36) 100%)',
        }}
      />

      {/* Subtle bottom-left live streaming HUD pill */}
      <div className="hidden sm:flex fixed bottom-5 left-5 z-10 lg-pill rounded-2xl px-3.5 py-2 flex-col gap-1.5 min-w-[260px] opacity-85">
        <div className="flex items-center gap-2 text-[11.5px]">
          <span
            className="w-2 h-2 rounded-full bg-blue-600 shrink-0"
            style={reducedMotion ? undefined : { animation: 'sd-land-pulse 1.15s ease-in-out infinite' }}
          />
          <span className="font-semibold text-slate-800 dark:text-slate-100 shrink-0">
            {scene === 'arch' ? 'Streaming Architecture' : 'Streaming Sequence'}
          </span>
          <span className="text-slate-500 dark:text-slate-400 truncate max-w-[180px]">{hint}</span>
        </div>
        <div className="flex items-center gap-2.5 text-[10.5px] text-slate-500 dark:text-slate-400">
          <span>
            {activeCounts.groups > 0 ? `${activeCounts.groups} tiers · ` : ''}
            {activeCounts.nodes} nodes · {activeCounts.edges} links
          </span>
          <div className="flex-1 h-1 rounded-full bg-slate-200/80 dark:bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-blue-600 transition-all duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
