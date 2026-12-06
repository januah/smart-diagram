/**
 * Static SVG reference fixture (PRD AC-02, §4.2): one region boundary, a VPC,
 * public/private subnets, a security-group overlay, service cards with
 * selection handles, orthogonal connectors with labels, an external Transit
 * Gateway and a legend. Rendered from the mockup editor.html as source of truth.
 */
export function ReferenceCanvas() {
  return (
    <svg
      id="sd-fixture-svg"
      viewBox="0 0 960 560"
      className="w-full h-full"
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label="Architecture diagram fixture: Payments VPC in us-east-1"
    >
      <defs>
        <marker
          id="arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0,0 L10,5 L0,10 z" fill="#82909c" />
        </marker>
      </defs>

      {/* Region boundary */}
      <rect x="20" y="20" width="700" height="520" rx="10" className="sd-region" strokeWidth="1.5" />
      <text x="36" y="44" className="sd-group-label" fill="#2a8f84">
        us-east-1
      </text>

      {/* VPC */}
      <rect x="48" y="60" width="644" height="452" rx="8" className="sd-vpc" fillOpacity="0.55" strokeWidth="1.2" />
      <text x="64" y="84" className="sd-group-label" fill="#7452c9">
        Payments VPC · 10.0.0.0/16
      </text>

      {/* Public subnet */}
      <rect x="72" y="100" width="596" height="110" rx="6" className="sd-subnet-pub" fillOpacity="0.6" strokeWidth="1.2" />
      <text x="88" y="122" className="sd-group-label" fill="#7c8a3e">
        Public subnets
      </text>

      {/* Private subnets */}
      <rect x="72" y="238" width="596" height="120" rx="6" className="sd-subnet-priv" fillOpacity="0.6" strokeWidth="1.2" />
      <text x="88" y="260" className="sd-group-label" fill="#2e8f91">
        App private subnets
      </text>

      <rect x="72" y="386" width="596" height="100" rx="6" className="sd-subnet-priv" fillOpacity="0.35" strokeWidth="1.2" />
      <text x="88" y="408" className="sd-group-label" fill="#2e8f91">
        Data private subnets
      </text>

      {/* Security group overlay */}
      <rect x="212" y="284" width="180" height="62" rx="6" className="sd-sg" strokeWidth="1.2" />
      <text x="220" y="280" className="sd-edge-label" fill="#c05f88">
        sg-payment-api
      </text>

      {/* Edges (orthogonal) */}
      <path d="M 196 172 H 260 V 300 H 300" className="sd-edge" markerEnd="url(#arrow)" />
      <path d="M 392 316 H 470 V 316" className="sd-edge" markerEnd="url(#arrow)" />
      <path d="M 392 330 V 424 H 300" className="sd-edge" markerEnd="url(#arrow)" />
      <path d="M 560 316 H 620 V 424 H 540" className="sd-edge" markerEnd="url(#arrow)" />
      <text x="410" y="308" className="sd-edge-label">
        HTTPS
      </text>
      <text x="410" y="398" className="sd-edge-label">
        TCP 5432
      </text>

      {/* Public subnet nodes */}
      <g>
        <rect x="96" y="136" width="100" height="56" rx="7" className="sd-node-card" />
        <circle cx="116" cy="156" r="9" fill="#8b3e0f" opacity="0.15" />
        <rect x="108" y="148" width="16" height="16" rx="3" fill="#f59e0b" opacity="0.85" />
        <text x="134" y="161" className="sd-node-label">
          ALB
        </text>
        <text x="108" y="182" className="sd-node-sub">
          Application LB
        </text>
      </g>
      <g>
        <rect x="236" y="136" width="110" height="56" rx="7" className="sd-node-card" />
        <rect x="248" y="148" width="16" height="16" rx="3" fill="#38bdf8" opacity="0.85" />
        <text x="274" y="161" className="sd-node-label">
          NAT GW
        </text>
        <text x="248" y="182" className="sd-node-sub">
          egress
        </text>
      </g>
      <g>
        <rect x="386" y="136" width="120" height="56" rx="7" className="sd-node-card sd-node-selected" />
        <rect x="398" y="148" width="16" height="16" rx="3" fill="#a78bfa" opacity="0.85" />
        <text x="424" y="161" className="sd-node-label">
          VPC Endpoints
        </text>
        <text x="398" y="182" className="sd-node-sub">
          S3 · Secrets Mgr
        </text>
        {/* selection handles */}
        <rect x="382" y="132" width="8" height="8" fill="#fff" stroke="#2563eb" />
        <rect x="502" y="132" width="8" height="8" fill="#fff" stroke="#2563eb" />
        <rect x="382" y="188" width="8" height="8" fill="#fff" stroke="#2563eb" />
        <rect x="502" y="188" width="8" height="8" fill="#fff" stroke="#2563eb" />
      </g>

      {/* App subnet nodes */}
      <g>
        <rect x="300" y="290" width="92" height="52" rx="7" className="sd-node-card" />
        <rect x="312" y="302" width="16" height="16" rx="3" fill="#22c55e" opacity="0.85" />
        <text x="338" y="314" className="sd-node-label">
          Payments API
        </text>
        <text x="312" y="334" className="sd-node-sub">
          ECS · Fargate
        </text>
      </g>
      <g>
        <rect x="470" y="290" width="92" height="52" rx="7" className="sd-node-card" />
        <rect x="482" y="302" width="16" height="16" rx="3" fill="#22c55e" opacity="0.85" />
        <text x="508" y="314" className="sd-node-label">
          Risk Scoring
        </text>
        <text x="482" y="334" className="sd-node-sub">
          SageMaker
        </text>
      </g>

      {/* Data subnet nodes */}
      <g>
        <rect x="200" y="412" width="100" height="52" rx="7" className="sd-node-card" />
        <ellipse cx="220" cy="410" rx="9" ry="7" fill="#3b82f6" opacity="0.25" />
        <rect x="212" y="424" width="16" height="16" rx="3" fill="#3b82f6" opacity="0.85" />
        <text x="238" y="436" className="sd-node-label">
          Ledger DB
        </text>
        <text x="212" y="456" className="sd-node-sub">
          Aurora
        </text>
      </g>
      <g>
        <rect x="440" y="412" width="100" height="52" rx="7" className="sd-node-card" />
        <rect x="452" y="424" width="16" height="16" rx="3" fill="#3b82f6" opacity="0.85" />
        <text x="478" y="436" className="sd-node-label">
          Card Vault
        </text>
        <text x="452" y="456" className="sd-node-sub">
          KMS · HSM
        </text>
      </g>

      {/* Transit gateway (outside VPC, right) */}
      <g>
        <rect x="760" y="240" width="120" height="56" rx="7" className="sd-node-card" />
        <rect x="772" y="252" width="16" height="16" rx="8" fill="#f472b6" opacity="0.85" />
        <text x="798" y="265" className="sd-node-label">
          Transit GW
        </text>
        <text x="772" y="286" className="sd-node-sub">
          Direct Connect
        </text>
      </g>
      <path d="M 692 300 H 740 V 268 H 760" className="sd-edge" markerEnd="url(#arrow)" />
      <text x="700" y="292" className="sd-edge-label">
        DX
      </text>

      {/* Legend */}
      <g transform="translate(760, 40)">
        <rect x="0" y="0" width="170" height="150" rx="8" fill="#ffffff" stroke="#d8dee8" />
        <text x="12" y="20" className="sd-group-label">
          Legend
        </text>
        <rect x="12" y="32" width="14" height="14" rx="2" fill="#f3fbfa" stroke="#54b8ad" strokeDasharray="3 2" />
        <text x="34" y="43" className="sd-edge-label">
          Region
        </text>
        <rect x="12" y="54" width="14" height="14" rx="2" fill="#f4f0ff" stroke="#9476df" />
        <text x="34" y="65" className="sd-edge-label">
          VPC
        </text>
        <rect x="12" y="76" width="14" height="14" rx="2" fill="#f4f7e5" stroke="#a0ad52" />
        <text x="34" y="87" className="sd-edge-label">
          Public subnet
        </text>
        <rect x="12" y="98" width="14" height="14" rx="2" fill="#e9f7f7" stroke="#48a7a9" />
        <text x="34" y="109" className="sd-edge-label">
          Private subnet
        </text>
        <rect x="12" y="120" width="14" height="14" rx="2" fill="transparent" stroke="#d77a9d" strokeDasharray="3 2" />
        <text x="34" y="131" className="sd-edge-label">
          Security group
        </text>
      </g>
    </svg>
  );
}
