/**
 * FR-15 templates + local icon library (PRD FR-15, P1).
 *
 * "Templates for AWS, Azure, GCP, generic architecture, microservices,
 * workflows and database schemas; local icon library and search."
 *
 * Design rules:
 *  - Templates are canonical DiagramDocument skeletons (PRD §7). They carry
 *    no geometry — layout is renderer-generated — and no fabricated facts
 *    (PRD §3.2): labels are generic placeholders the user renames.
 *  - applyTemplate stamps the target project/diagram and mints fresh ids, so
 *    two applications never collide.
 *  - The icon catalog is original generic symbols (PRD §11 risk table:
 *    "use original generic symbols where needed"). No vendor assets ship with
 *    this package; vendor icon packs can be added later under assets/icons/
 *    without changing these interfaces.
 */

import type { DiagramDocument, DiagramType } from './diagram-schema.js';
import { BRAND_ICONS } from './brand-icons.js';

/** Template catalog categories (PRD FR-15 list). */
export const TEMPLATE_CATEGORIES = [
  'aws',
  'azure',
  'gcp',
  'generic',
  'microservices',
  'workflow',
  'database',
] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

/** Icon library categories. */
export const ICON_CATEGORIES = [
  'aws',
  'azure',
  'gcp',
  'infra',
  'compute',
  'data',
  'network',
  'security',
  'people',
  'other',
] as const;
export type IconCategory = (typeof ICON_CATEGORIES)[number];

export interface TemplateSummary {
  id: string;
  name: string;
  category: TemplateCategory;
  diagramType: DiagramType;
  description: string;
  /** Lowercased search keywords (name + category + description + tags). */
  keywords: string[];
}

export interface TemplateDefinition extends TemplateSummary {
  /** The canonical document skeleton. applyTemplate stamps it. */
  document: DiagramDocument;
}

export interface IconDefinition {
  id: string;
  label: string;
  category: IconCategory;
  /** Lowercased search keywords. */
  keywords: string[];
  /** Inline SVG path data (24x24 viewBox, stroke-based). Original artwork. */
  path: string;
  /** Optional multi-color official SVG logo viewBox (e.g. "0 0 256 256"). */
  viewBox?: string;
  /** Optional sanitized multi-color inner SVG markup (namespaced IDs, offline). */
  svgContent?: string;
}

/* ------------------------------------------------------------------ */
/* Icon library (original generic symbols, PRD §11)                    */
/* ------------------------------------------------------------------ */

function icon(
  id: string,
  label: string,
  category: IconCategory,
  keywords: string[],
  path: string,
): IconDefinition {
  return { id, label, category, keywords, path };
}

/**
 * Original, vendor-neutral icon set. Every path is simple line art on a 24x24
 * grid (stroke: currentColor, strokeWidth 1.5, round caps/joins). Deliberately
 * NOT vendor logos — PRD §11 requires original generic symbols where licences
 * are unclear; vendor packs can be layered on later via assets/icons/.
 */
export const ICON_LIBRARY: readonly IconDefinition[] = [
  icon('compute:server', 'Server', 'compute', ['server', 'compute', 'vm', 'host', 'machine', 'ec2', 'instance'],
    'M4 4h16v7H4zM4 13h16v7H4zM7 7.5h.01M7 16.5h.01'),
  icon('compute:container', 'Container', 'compute', ['container', 'docker', 'pod', 'kubernetes', 'k8s', 'ecs', 'aks', 'gke'],
    'M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10'),
  icon('compute:serverless', 'Serverless function', 'compute', ['serverless', 'function', 'faas', 'lambda', 'cloud function'],
    'M13 2L4 14h6l-1 8 9-12h-6z'),
  icon('compute:load-balancer', 'Load balancer', 'compute', ['load balancer', 'balancer', 'elb', 'alb', 'nlb', 'traffic', 'distribution'],
    'M12 3v4M12 17v4M5 7h14M5 7l-2 5h4zM19 7l-2 5h4zM5 17h14'),
  icon('compute:auto-scale', 'Auto scaling', 'compute', ['auto scaling', 'autoscale', 'scale', 'scaling', 'asg', 'replicas'],
    'M4 20V10M10 20V4M16 20v-8M22 20H2'),
  icon('data:database', 'Database', 'data', ['database', 'db', 'sql', 'postgres', 'rds', 'mysql', 'store', 'storage'],
    'M12 3c4.4 0 8 1.3 8 3v12c0 1.7-3.6 3-8 3s-8-1.3-8-3V6c0-1.7 3.6-3 8-3zM4 6c0 1.7 3.6 3 8 3s8-1.3 8-3M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'),
  icon('data:object-storage', 'Object storage', 'data', ['object storage', 'bucket', 's3', 'blob', 'gcs', 'storage', 'archive'],
    'M3 7l9-4 9 4-9 4zM3 7v10l9 4 9-4V7M12 11v10'),
  icon('data:queue', 'Queue', 'data', ['queue', 'message', 'broker', 'sqs', 'kafka', 'sns', 'pub/sub', 'topics', 'stream'],
    'M4 6h16M4 6v4h16V6M4 10v4h16v-4M4 14v4h16v-4'),
  icon('data:cache', 'Cache', 'data', ['cache', 'redis', 'memcached', 'elasticache', 'in-memory'],
    'M13 2L4 14h6l-1 8 9-12h-6z'),
  icon('data:warehouse', 'Warehouse', 'data', ['warehouse', 'redshift', 'bigquery', 'synapse', 'analytics', 'olap'],
    'M3 9l9-6 9 6v11H3zM7 20v-6h4v6M13 20v-6h4v6'),
  icon('network:globe', 'Internet', 'network', ['internet', 'globe', 'world', 'wan', 'public', 'external'],
    'M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c2.5 2.4 3.8 5.4 3.8 9s-1.3 6.6-3.8 9c-2.5-2.4-3.8-5.4-3.8-9S9.5 5.4 12 3z'),
  icon('network:cdn', 'CDN / edge', 'network', ['cdn', 'edge', 'cloudfront', 'front door', 'traffic manager', 'delivery'],
    'M12 3l8 4v10l-8 4-8-4V7zM12 3v18M4 7l8 4 8-4'),
  icon('network:firewall', 'Firewall', 'security', ['firewall', 'wall', 'filter', 'ingress', 'egress', 'acl'],
    'M4 5h16v5H4zM4 14h16v5H4zM9 10v4M15 10v4M12 5v5'),
  icon('network:gateway', 'Gateway', 'network', ['gateway', 'nat', 'router', 'egress', 'transit gateway', 'apigw'],
    'M12 2l4 4-4 4-4-4zM12 14l4 4-4 4-4-4zM4 10h16v4H4z'),
  icon('security:shield', 'Security group', 'security', ['security', 'shield', 'sg', 'nsG', 'protection', 'guard'],
    'M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z'),
  icon('security:lock', 'Encryption / secrets', 'security', ['lock', 'encryption', 'secrets', 'kms', 'key vault', 'secret manager', 'tls'],
    'M6 10h12v10H6zM8 10V7a4 4 0 018 0v3M12 14v3'),
  icon('security:identity', 'Identity / IAM', 'security', ['identity', 'iam', 'auth', 'oauth', 'oidc', 'entra', 'ad', 'principal', 'role'],
    'M12 4a4 4 0 100 8 4 4 0 000-8zM4 21c0-3.9 3.6-7 8-7s8 3.1 8 7'),
  icon('people:user', 'User', 'people', ['user', 'person', 'client', 'customer', 'actor', 'end user'],
    'M12 5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM5 21c0-3.6 3.1-6.5 7-6.5s7 2.9 7 6.5'),
  icon('people:team', 'Team', 'people', ['team', 'group', 'squad', 'admins', 'operators'],
    'M9 6a3 3 0 100 6 3 3 0 000-6zM3 20c0-3 2.7-5.5 6-5.5s6 2.5 6 5.5M17 8a2.5 2.5 0 100 5M21 20c0-2.5-1.8-4.6-4-5.3'),
  icon('other:clock', 'Scheduler', 'other', ['schedule', 'timer', 'cron', 'eventbridge', 'clock', 'periodic', 'jobs'],
    'M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3.5 2'),
  icon('other:email', 'Email', 'other', ['email', 'mail', 'ses', 'smtp', 'notifications'],
    'M3 6h18v12H3zM3 6l9 7 9-7'),
  icon('other:mobile', 'Mobile client', 'other', ['mobile', 'app', 'phone', 'client', 'frontend'],
    'M8 2h8v20H8zM11 19h2'),
  icon('other:workflow', 'Workflow', 'other', ['workflow', 'process', 'pipeline', 'flow', 'step', 'orchestration'],
    'M4 5h5v5H4zM15 14h5v5h-5zM9 7.5h6a2 2 0 012 2V14M6.5 10v5a2 2 0 002 2H15'),
  icon('other:bucket', 'Bucket', 'other', ['bucket', 'bin', 'collection', 'folder'],
    'M5 7h14l-1.5 13h-11zM5 7L4 4h16l-1 3'),
  ...BRAND_ICONS,
];

/**
 * Infer a locally bundled official multi-color brand logo from a node's label
 * and subtitle. Returns undefined when no specific vendor/product matches so
 * generic nodes keep clean semantic line icons.
 */
export function inferBrandIcon(_kind?: string, label?: string, subtitle?: string): string | undefined {
  const text = `${label ?? ''} ${subtitle ?? ''}`.toLowerCase();
  if (!text.trim()) return undefined;

  // Google Maps Platform & APIs
  if (/\b(google maps|maps js|google routes|google roads|geocoding|places api|distance matrix)\b/.test(text)) {
    return 'gcp:google-maps';
  }
  // AWS
  if (/\b(ec2|auto scaling)\b/.test(text)) return 'aws:ec2';
  if (/\b(amazon bedrock|aws bedrock|\bbedrock\b)\b/.test(text)) return 'aws:bedrock';
  if (/\b(cloudformation|cloud formation)\b/.test(text)) return 'aws:cloudformation';
  if (/\b(step functions?|stepfunctions)\b/.test(text)) return 'aws:step-functions';
  if (/\b(amazon ecr|aws ecr|\becr\b|elastic container registry)\b/.test(text)) return 'aws:elastic-container-registry';
  if (/\b(amazon efs|aws efs|\befs\b|elastic file system)\b/.test(text)) return 'aws:efs';
  if (/\b(opensearch|open search)\b/.test(text)) return 'aws:opensearch-service';
  if (/\b(redshift)\b/.test(text)) return 'aws:redshift';
  if (/\b(aws lambda|\blambda\b)\b/.test(text)) return 'aws:lambda';
  if (/\b(amazon s3|\bs3\b)\b/.test(text)) return 'aws:s3';
  if (/\b(dynamodb)\b/.test(text)) return 'aws:dynamodb';
  if (/\b(elasticache)\b/.test(text)) return 'aws:elasticache';
  if (/\b(rds|aurora)\b/.test(text)) return 'aws:rds';
  if (/\b(amazon msk|aws msk|\bmsk\b|managed streaming)\b/.test(text)) return 'aws:msk';
  if (/\b(amazon cognito|aws cognito|\bcognito\b)\b/.test(text)) return 'aws:cognito';
  if (/\b(eventbridge|event bridge)\b/.test(text)) return 'aws:eventbridge';
  if (/\b(kinesis)\b/.test(text)) return 'aws:kinesis';
  if (/\b(amazon sqs|aws sqs)\b/.test(text)) return 'aws:sqs';
  if (/\b(kafka)\b/.test(text)) return 'infra:kafka';
  if (/\b(sqs)\b/.test(text)) return 'aws:sqs';
  if (/\b(sns)\b/.test(text)) return 'aws:sns';
  if (/\b(cloudfront)\b/.test(text)) return 'aws:cloudfront';
  if (/\b(elb|alb|nlb)\b/.test(text)) return 'aws:elb';
  if (/\b(eks)\b/.test(text)) return 'aws:eks';
  if (/\b(ecs|fargate)\b/.test(text)) return 'aws:ecs';
  if (/\b(route ?53)\b/.test(text)) return 'aws:route53';
  if (/\b(cloudwatch)\b/.test(text)) return 'aws:cloudwatch';
  if (/\b(aws iam|\biam\b)\b/.test(text)) return 'aws:iam';
  if (/\b(aws kms|\bkms\b)\b/.test(text)) return 'aws:kms';
  if (/\b(aws waf|\bwaf\b)\b/.test(text)) return 'aws:waf';
  if (/\b(aws vpc)\b/.test(text)) return 'aws:vpc';
  if (/\b(aws api gateway|amazon api gateway|apigw)\b/.test(text)) return 'aws:api-gateway';
  // Azure
  if (/\b(azure app service|azure web app|app services?)\b/.test(text)) return 'azure:app-services';
  if (/\b(azure application gateway|application gateways?)\b/.test(text)) return 'azure:application-gateways';
  if (/\b(azure container apps?|container apps?)\b/.test(text)) return 'azure:container-apps-environments';
  if (/\b(azure functions?|function app)\b/.test(text)) return 'azure:functions';
  if (/\b(event grid)\b/.test(text)) return 'azure:event-grid-topics';
  if (/\b(logic apps?)\b/.test(text)) return 'azure:logic-apps';
  if (/\b(azure monitor)\b/.test(text)) return 'azure:monitor';
  if (/\b(azure vm|virtual machine)\b/.test(text)) return 'azure:vm';
  if (/\b(aks)\b/.test(text)) return 'azure:aks';
  if (/\b(blob storage|storage account)\b/.test(text)) return 'azure:blob-storage';
  if (/\b(cosmos ?db|cosmos)\b/.test(text)) return 'azure:cosmos-db';
  if (/\b(service bus)\b/.test(text)) return 'azure:service-bus';
  if (/\b(front door)\b/.test(text)) return 'azure:front-door';
  if (/\b(entra ?id|entra|active directory|\baad\b)\b/.test(text)) return 'azure:entra-id';
  if (/\b(key vault)\b/.test(text)) return 'azure:key-vault';
  if (/\b(api management|\bapim\b)\b/.test(text)) return 'azure:api-management';
  if (/\b(azure sql|managed sql)\b/.test(text)) return 'azure:sql-database';
  if (/\b(azure firewall)\b/.test(text)) return 'azure:firewall';
  if (/\b(azure load balancer)\b/.test(text)) return 'azure:load-balancer';
  if (/\b(azure vnet|virtual network|\bvnet\b)\b/.test(text)) return 'azure:vnet';
  // GCP
  if (/\b(bigquery)\b/.test(text)) return 'gcp:bigquery';
  if (/\b(cloud run)\b/.test(text)) return 'gcp:cloud-run';
  if (/\b(gke)\b/.test(text)) return 'gcp:gke';
  if (/\b(pub\/?sub|pubsub)\b/.test(text)) return 'gcp:pubsub';
  if (/\b(cloud sql)\b/.test(text)) return 'gcp:cloud-sql';
  if (/\b(cloud storage|\bgcs\b)\b/.test(text)) return 'gcp:cloud-storage';
  if (/\b(cloud functions?)\b/.test(text)) return 'gcp:cloud-functions';
  if (/\b(compute engine|\bgce\b)\b/.test(text)) return 'gcp:compute-engine';
  if (/\b(google cloud vpc|shared vpc)\b/.test(text)) return 'gcp:vpc';
  // Popular Infra & Data
  if (/\b(postgres|postgresql|timescaledb)\b/.test(text)) return 'infra:postgresql';
  if (/\b(redis)\b/.test(text)) return 'infra:redis';
  if (/\b(kafka)\b/.test(text)) return 'infra:kafka';
  if (/\b(kubernetes|\bk8s\b)\b/.test(text)) return 'infra:kubernetes';
  if (/\b(docker)\b/.test(text)) return 'infra:docker';
  if (/\b(nginx)\b/.test(text)) return 'infra:nginx';
  if (/\b(mongodb|\bmongo\b)\b/.test(text)) return 'infra:mongodb';
  if (/\b(rabbitmq|\bamqp\b)\b/.test(text)) return 'infra:rabbitmq';
  if (/\b(graphql)\b/.test(text)) return 'infra:graphql';

  return undefined;
}

/**
 * Resolve the display icon for a node: keeps an explicit brand logo untouched,
 * auto-upgrades stored generic icons when label/subtitle matches a bundled
 * cloud/infra brand logo, otherwise keeps valid explicit icons.
 */
export function resolveNodeIcon(
  explicitIcon: string | undefined,
  kind?: string,
  label?: string,
  subtitle?: string,
): string | undefined {
  if (explicitIcon && findIcon(explicitIcon)?.svgContent) {
    return explicitIcon;
  }
  const brand = inferBrandIcon(kind, label, subtitle);
  if (brand) return brand;
  if (explicitIcon && findIcon(explicitIcon)) {
    return explicitIcon;
  }
  return undefined;
}

/** Look up an icon by id. */
export function findIcon(id: string | undefined | null): IconDefinition | undefined {
  if (!id) return undefined;
  return ICON_LIBRARY.find((i) => i.id === id);
}

/**
 * Convert an icon's path data to a list of absolute subpath point arrays,
 * M/L-only (the library is stroke line art — no curves). Used by the
 * server-side SVG renderer, whose rasterizer subset only understands M/L
 * strokes. Returns [] for unknown ids.
 */
export function iconPathPoints(path: string): { x: number; y: number }[][] {
  const subs: { x: number; y: number }[][] = [];
  let current: { x: number; y: number }[] = [];
  const tokens = path.match(/[ML]|-?\d+(?:\.\d+)?/g) ?? [];
  let i = 0;
  let pen = { x: 0, y: 0 };
  while (i < tokens.length) {
    const tok = tokens[i]!;
    if (tok === 'M') {
      if (current.length > 0) subs.push(current);
      current = [];
      pen = { x: Number(tokens[i + 1]!), y: Number(tokens[i + 2]!) };
      current.push(pen);
      i += 3;
    } else if (tok === 'L') {
      pen = { x: Number(tokens[i + 1]!), y: Number(tokens[i + 2]!) };
      current.push(pen);
      i += 3;
    } else {
      i += 1;
    }
  }
  if (current.length > 0) subs.push(current);
  return subs;
}

/**
 * Search the icon library. Case-insensitive; matches id, label, category and
 * keywords. Empty/whitespace query returns the whole library.
 */
export function searchIcons(query: string, category?: IconCategory): IconDefinition[] {
  const q = query.trim().toLowerCase();
  return ICON_LIBRARY.filter((i) => {
    if (category && i.category !== category) return false;
    if (!q) return true;
    return (
      i.id.toLowerCase().includes(q) ||
      i.label.toLowerCase().includes(q) ||
      i.category.includes(q) ||
      i.keywords.some((k) => k.includes(q))
    );
  });
}

/* ------------------------------------------------------------------ */
/* Templates                                                            */
/* ------------------------------------------------------------------ */

let templateSeq = 0;
function nextId(prefix: string): string {
  templateSeq += 1;
  return `${prefix}-${templateSeq}`;
}

interface TemplateSpec {
  id: string;
  name: string;
  category: TemplateCategory;
  diagramType: DiagramType;
  description: string;
  keywords: string[];
  build: () => DiagramDocument;
}

/** Minimal document frame shared by every template skeleton. */
function frame(category: TemplateCategory, diagramType: DiagramType, name: string): DiagramDocument {
  return {
    schemaVersion: 1,
    project: { id: 'template', name: 'Templates' },
    diagram: { id: nextId('tpl'), type: diagramType, name },
    groups: [],
    nodes: [],
    edges: [],
    layout: { pins: [], direction: diagramType === 'flowchart' || diagramType === 'bpmn' || diagramType === 'layered' ? 'TB' : 'LR' },
    warnings: [],
    assumptions: [],
  };
}

function node(
  id: string,
  label: string,
  kind: DiagramDocument['nodes'][number]['kind'],
  opts: { subtitle?: string; groupId?: string; icon?: string; variant?: Record<string, unknown> } = {},
): DiagramDocument['nodes'][number] {
  return { id, label, kind, ...opts };
}

function edge(
  id: string,
  source: string,
  target: string,
  opts: { label?: string; style?: 'solid' | 'dashed' | 'dotted'; directed?: boolean; variant?: Record<string, unknown> } = {},
): DiagramDocument['edges'][number] {
  return { id, source, target, ...opts };
}

/* --- AWS reference-style multi-AZ architecture (PRD §4.2 preset) --- */
function awsTemplate(): DiagramDocument {
  const doc = frame('aws', 'architecture', 'AWS — multi-AZ web architecture');
  doc.groups = [
    { id: 'aws-region', label: 'AWS Region', kind: 'region' },
    { id: 'vpc', label: 'VPC 10.0.0.0/16', kind: 'vpc', parentId: 'aws-region' },
    { id: 'subnet-public', label: 'Public subnet', kind: 'subnet', parentId: 'vpc' },
    { id: 'subnet-private-a', label: 'Private subnet — AZ-a', kind: 'subnet', parentId: 'vpc' },
    { id: 'subnet-private-b', label: 'Private subnet — AZ-b', kind: 'subnet', parentId: 'vpc' },
    { id: 'sg-app', label: 'App security group', kind: 'securityGroup', parentId: 'subnet-private-a' },
  ];
  doc.nodes = [
    node('internet', 'Internet', 'external', { icon: 'network:globe' }),
    node('cdn', 'CDN', 'service', { icon: 'aws:cloudfront', groupId: 'aws-region' }),
    node('alb', 'Load balancer', 'service', { icon: 'aws:elb', groupId: 'subnet-public' }),
    node('app-a', 'App server', 'service', { icon: 'aws:ec2', groupId: 'sg-app' }),
    node('app-b', 'App server (AZ-b)', 'service', { icon: 'aws:ec2', groupId: 'subnet-private-b' }),
    node('db-primary', 'Primary database', 'database', { icon: 'aws:rds', groupId: 'subnet-private-a' }),
    node('db-replica', 'Read replica', 'database', { icon: 'aws:rds', groupId: 'subnet-private-b' }),
    node('queue', 'Message queue', 'queue', { icon: 'aws:sqs', groupId: 'aws-region' }),
  ];
  doc.edges = [
    edge('e-internet-alb', 'internet', 'alb', { label: 'HTTPS' }),
    edge('e-cdn-alb', 'cdn', 'alb', { label: 'origin pull', style: 'dashed' }),
    edge('e-alb-appa', 'alb', 'app-a', { label: 'route' }),
    edge('e-alb-appb', 'alb', 'app-b', { label: 'route' }),
    edge('e-appa-db', 'app-a', 'db-primary', { label: 'SQL' }),
    edge('e-appb-dbreplica', 'app-b', 'db-replica', { label: 'SQL read' }),
    edge('e-db-repl', 'db-primary', 'db-replica', { label: 'replication', style: 'dashed' }),
    edge('e-app-queue', 'app-a', 'queue', { label: 'publish' }),
  ];
  return doc;
}

/* --- Azure landing-zone style architecture --- */
function azureTemplate(): DiagramDocument {
  const doc = frame('azure', 'architecture', 'Azure — hub-and-spoke network');
  doc.groups = [
    { id: 'sub-connectivity', label: 'Connectivity subscription', kind: 'region' },
    { id: 'vnet-hub', label: 'Hub VNet', kind: 'vpc', parentId: 'sub-connectivity' },
    { id: 'vnet-spoke-a', label: 'Spoke VNet — workload A', kind: 'vpc', parentId: 'sub-connectivity' },
    { id: 'vnet-spoke-b', label: 'Spoke VNet — workload B', kind: 'vpc', parentId: 'sub-connectivity' },
    { id: 'nsg-app', label: 'App NSG', kind: 'securityGroup', parentId: 'vnet-spoke-a' },
  ];
  doc.nodes = [
    node('onprem', 'On-premises network', 'external', { icon: 'network:globe' }),
    node('vgw', 'VPN gateway', 'service', { icon: 'azure:vnet', groupId: 'vnet-hub' }),
    node('fw', 'Firewall', 'service', { icon: 'azure:firewall', groupId: 'vnet-hub' }),
    node('app-a', 'Workload A', 'service', { icon: 'azure:aks', groupId: 'nsg-app' }),
    node('app-b', 'Workload B', 'service', { icon: 'azure:vm', groupId: 'vnet-spoke-b' }),
    node('sql', 'Managed SQL', 'database', { icon: 'azure:sql-database', groupId: 'vnet-spoke-a' }),
    node('kv', 'Key vault', 'storage', { icon: 'azure:key-vault', groupId: 'vnet-spoke-a' }),
  ];
  doc.edges = [
    edge('e-onprem-vgw', 'onprem', 'vgw', { label: 'site-to-site VPN', style: 'dashed' }),
    edge('e-vgw-fw', 'vgw', 'fw', { label: 'inspect' }),
    edge('e-fw-appa', 'fw', 'app-a', { label: 'peering' }),
    edge('e-fw-appb', 'fw', 'app-b', { label: 'peering' }),
    edge('e-appa-sql', 'app-a', 'sql', { label: 'TDS' }),
    edge('e-appa-kv', 'app-a', 'kv', { label: 'secrets' }),
  ];
  return doc;
}

/* --- GCP style architecture --- */
function gcpTemplate(): DiagramDocument {
  const doc = frame('gcp', 'architecture', 'GCP — shared VPC service architecture');
  doc.groups = [
    { id: 'host-project', label: 'Host project (shared VPC)', kind: 'region' },
    { id: 'vpc', label: 'Shared VPC', kind: 'vpc', parentId: 'host-project' },
    { id: 'subnet-app', label: 'App subnet', kind: 'subnet', parentId: 'vpc' },
    { id: 'subnet-data', label: 'Data subnet', kind: 'subnet', parentId: 'vpc' },
    { id: 'svc-project', label: 'Service project', kind: 'cluster', parentId: 'host-project' },
  ];
  doc.nodes = [
    node('lb', 'Global load balancer', 'service', { icon: 'gcp:vpc', groupId: 'host-project' }),
    node('gke', 'Container cluster', 'service', { icon: 'gcp:gke', groupId: 'subnet-app' }),
    node('fn', 'Serverless function', 'service', { icon: 'gcp:cloud-functions', groupId: 'subnet-app' }),
    node('bigquery', 'Warehouse', 'database', { icon: 'gcp:bigquery', groupId: 'subnet-data' }),
    node('bucket', 'Object storage', 'storage', { icon: 'gcp:cloud-storage', groupId: 'subnet-data' }),
    node('clients', 'Clients', 'person', { icon: 'people:user' }),
  ];
  doc.edges = [
    edge('e-clients-lb', 'clients', 'lb', { label: 'HTTPS' }),
    edge('e-lb-gke', 'lb', 'gke', { label: 'route' }),
    edge('e-gke-fn', 'gke', 'fn', { label: 'invoke', style: 'dashed' }),
    edge('e-fn-bigquery', 'fn', 'bigquery', { label: 'query' }),
    edge('e-gke-bucket', 'gke', 'bucket', { label: 'read/write' }),
  ];
  return doc;
}

/* --- Generic three-tier architecture --- */
function genericTemplate(): DiagramDocument {
  const doc = frame('generic', 'architecture', 'Generic three-tier architecture');
  doc.groups = [
    { id: 'edge', label: 'Edge', kind: 'boundary' },
    { id: 'app-tier', label: 'Application tier', kind: 'boundary' },
    { id: 'data-tier', label: 'Data tier', kind: 'boundary' },
  ];
  doc.nodes = [
    node('users', 'Users', 'person', { icon: 'people:user' }),
    node('lb', 'Load balancer', 'service', { icon: 'compute:load-balancer', groupId: 'edge' }),
    node('api', 'API service', 'service', { icon: 'compute:server', groupId: 'app-tier' }),
    node('worker', 'Background worker', 'service', { icon: 'other:workflow', groupId: 'app-tier' }),
    node('db', 'Primary database', 'database', { icon: 'data:database', groupId: 'data-tier' }),
    node('cache', 'Cache', 'storage', { icon: 'data:cache', groupId: 'data-tier' }),
  ];
  doc.edges = [
    edge('e-users-lb', 'users', 'lb', { label: 'HTTPS' }),
    edge('e-lb-api', 'lb', 'api', { label: 'route' }),
    edge('e-api-cache', 'api', 'cache', { label: 'read' }),
    edge('e-api-db', 'api', 'db', { label: 'read/write' }),
    edge('e-worker-db', 'worker', 'db', { label: 'batch' }),
    edge('e-api-worker', 'api', 'worker', { label: 'enqueue', style: 'dashed' }),
  ];
  return doc;
}

/* --- Microservices --- */
function microservicesTemplate(): DiagramDocument {
  const doc = frame('microservices', 'architecture', 'Microservices — gateway, services, events');
  doc.groups = [
    { id: 'mesh', label: 'Service mesh', kind: 'cluster' },
    { id: 'eventing', label: 'Event backbone', kind: 'boundary' },
  ];
  doc.nodes = [
    node('clients', 'Clients', 'person', { icon: 'people:user' }),
    node('gateway', 'API gateway', 'service', { icon: 'network:gateway', groupId: 'mesh' }),
    node('auth', 'Auth service', 'service', { icon: 'security:identity', groupId: 'mesh' }),
    node('orders', 'Orders service', 'service', { icon: 'compute:container', groupId: 'mesh' }),
    node('payments', 'Payments service', 'service', { icon: 'security:lock', groupId: 'mesh' }),
    node('broker', 'Event broker', 'queue', { icon: 'data:queue', groupId: 'eventing' }),
    node('orders-db', 'Orders store', 'database', { icon: 'data:database', groupId: 'mesh' }),
    node('payments-db', 'Payments store', 'database', { icon: 'data:database', groupId: 'mesh' }),
  ];
  doc.edges = [
    edge('e-clients-gw', 'clients', 'gateway', { label: 'HTTPS' }),
    edge('e-gw-auth', 'gateway', 'auth', { label: 'verify' }),
    edge('e-gw-orders', 'gateway', 'orders', { label: 'route' }),
    edge('e-gw-payments', 'gateway', 'payments', { label: 'route' }),
    edge('e-orders-broker', 'orders', 'broker', { label: 'order.created', style: 'dashed' }),
    edge('e-payments-broker', 'payments', 'broker', { label: 'payment.settled', style: 'dashed' }),
    edge('e-orders-db', 'orders', 'orders-db', { label: 'read/write' }),
    edge('e-payments-db', 'payments', 'payments-db', { label: 'read/write' }),
  ];
  return doc;
}

/* --- Workflow flowchart --- */
function workflowTemplate(): DiagramDocument {
  const doc = frame('workflow', 'flowchart', 'Approval workflow');
  doc.nodes = [
    node('start', 'Request submitted', 'other', { icon: 'other:workflow' }),
    node('validate', 'Validate request', 'service', { icon: 'compute:server' }),
    node('decision', 'Approved?', 'other', { icon: 'other:workflow' }),
    node('fulfil', 'Fulfil', 'service', { icon: 'compute:container' }),
    node('reject', 'Reject & notify', 'service', { icon: 'people:user' }),
    node('end', 'Done', 'other', { icon: 'other:workflow' }),
  ];
  doc.edges = [
    edge('e-start-validate', 'start', 'validate'),
    edge('e-validate-decision', 'validate', 'decision'),
    edge('e-decision-fulfil', 'decision', 'fulfil', { label: 'yes' }),
    edge('e-decision-reject', 'decision', 'reject', { label: 'no' }),
    edge('e-fulfil-end', 'fulfil', 'end'),
    edge('e-reject-end', 'reject', 'end'),
  ];
  return doc;
}

/* --- Database schema (ERD) --- */
function databaseTemplate(): DiagramDocument {
  const doc = frame('database', 'erd', 'Database schema — users, orders, items');
  doc.groups = [{ id: 'core', label: 'Core entities', kind: 'boundary' }];
  doc.nodes = [
    node('users', 'users', 'database', {
      icon: 'data:database',
      groupId: 'core',
      variant: {
        fields: [
          { name: 'id', type: 'uuid', key: 'primary' },
          { name: 'email', type: 'text' },
          { name: 'created_at', type: 'timestamptz' },
        ],
      },
    }),
    node('orders', 'orders', 'database', {
      icon: 'data:database',
      groupId: 'core',
      variant: {
        fields: [
          { name: 'id', type: 'uuid', key: 'primary' },
          { name: 'user_id', type: 'uuid', key: 'foreign' },
          { name: 'total_cents', type: 'bigint' },
        ],
      },
    }),
    node('order_items', 'order_items', 'database', {
      icon: 'data:database',
      groupId: 'core',
      variant: {
        fields: [
          { name: 'order_id', type: 'uuid', key: 'foreign' },
          { name: 'sku', type: 'text' },
          { name: 'quantity', type: 'int' },
        ],
      },
    }),
  ];
  doc.edges = [
    edge('e-users-orders', 'users', 'orders', { label: '1:N', variant: { cardinality: '1:N' } }),
    edge('e-orders-items', 'orders', 'order_items', { label: '1:N', variant: { cardinality: '1:N' } }),
  ];
  return doc;
}

function layeredTemplate(): DiagramDocument {
  const doc = frame('generic', 'layered', 'Layered N-Tier Architecture');
  doc.groups = [
    { id: 'tier-presentation', label: 'Presentation Layer', kind: 'boundary' },
    { id: 'tier-api', label: 'API & Edge Layer', kind: 'boundary' },
    { id: 'tier-app', label: 'Application Layer', kind: 'boundary' },
    { id: 'tier-data', label: 'Data & Infrastructure Layer', kind: 'boundary' },
  ];
  doc.nodes = [
    node('web-app', 'Web App', 'external', { subtitle: 'React SPA', icon: 'network:globe', groupId: 'tier-presentation' }),
    node('mobile-app', 'Mobile App', 'external', { subtitle: 'iOS / Android', icon: 'other:mobile', groupId: 'tier-presentation' }),
    node('cdn', 'CDN', 'service', { subtitle: 'Static assets', icon: 'network:cdn', groupId: 'tier-presentation' }),
    node('api-gw', 'API Gateway', 'service', { subtitle: 'Rate limit & TLS', icon: 'network:gateway', groupId: 'tier-api' }),
    node('auth', 'Auth Service', 'service', { subtitle: 'OAuth 2.0 / JWT', icon: 'security:identity', groupId: 'tier-api' }),
    node('order-svc', 'Order Service', 'service', { subtitle: 'REST / gRPC', icon: 'infra:docker', groupId: 'tier-app' }),
    node('billing-svc', 'Billing Service', 'service', { subtitle: 'Payments', icon: 'infra:docker', groupId: 'tier-app' }),
    node('worker', 'Async Worker', 'service', { subtitle: 'Background jobs', icon: 'compute:serverless', groupId: 'tier-app' }),
    node('pg-db', 'Primary DB', 'database', { subtitle: 'PostgreSQL 16', icon: 'infra:postgresql', groupId: 'tier-data' }),
    node('redis', 'Cache', 'storage', { subtitle: 'Redis', icon: 'infra:redis', groupId: 'tier-data' }),
    node('queue', 'Event Bus', 'queue', { subtitle: 'Kafka / SQS', icon: 'infra:kafka', groupId: 'tier-data' }),
  ];
  doc.edges = [
    edge('l-1', 'web-app', 'api-gw', { label: 'HTTPS' }),
    edge('l-2', 'mobile-app', 'api-gw', { label: 'HTTPS' }),
    edge('l-3', 'web-app', 'cdn', { label: 'Assets', style: 'dashed' }),
    edge('l-4', 'api-gw', 'auth', { label: 'Verify JWT' }),
    edge('l-5', 'api-gw', 'order-svc', { label: 'Orders' }),
    edge('l-6', 'api-gw', 'billing-svc', { label: 'Billing' }),
    edge('l-7', 'order-svc', 'pg-db', { label: 'SQL' }),
    edge('l-8', 'order-svc', 'redis', { label: 'Cache' }),
    edge('l-9', 'order-svc', 'queue', { label: 'Publish', style: 'dashed' }),
    edge('l-10', 'queue', 'worker', { label: 'Consume', style: 'dashed' }),
    edge('l-11', 'billing-svc', 'pg-db', { label: 'Ledger' }),
  ];
  return doc;
}

function usecaseTemplate(): DiagramDocument {
  const doc = frame('workflow', 'usecase', 'UML Use Case — online banking');
  doc.groups = [
    { id: 'sys-banking', label: 'Online Banking System', kind: 'boundary' },
  ];
  doc.nodes = [
    node('actor-customer', 'Customer', 'person', { variant: { elementType: 'actor', side: 'left' } }),
    node('actor-support', 'Support Agent', 'person', { variant: { elementType: 'actor', side: 'left' } }),
    node('actor-payment-net', 'Payment Network', 'external', { subtitle: 'External clearing', variant: { elementType: 'actor', side: 'right' } }),
    node('uc-balance', 'Check Balance', 'other', { groupId: 'sys-banking', variant: { elementType: 'useCase' } }),
    node('uc-transfer', 'Transfer Funds', 'other', { groupId: 'sys-banking', variant: { elementType: 'useCase' } }),
    node('uc-bills', 'Pay Bills', 'other', { groupId: 'sys-banking', variant: { elementType: 'useCase' } }),
    node('uc-auth', 'Authenticate User', 'other', { groupId: 'sys-banking', variant: { elementType: 'useCase' } }),
    node('uc-fraud', 'Flag Fraud Alert', 'other', { groupId: 'sys-banking', variant: { elementType: 'useCase' } }),
    node('uc-dispute', 'Resolve Dispute', 'other', { groupId: 'sys-banking', variant: { elementType: 'useCase' } }),
  ];
  doc.edges = [
    edge('uc-e1', 'actor-customer', 'uc-balance', { directed: false, variant: { relation: 'association' } }),
    edge('uc-e2', 'actor-customer', 'uc-transfer', { directed: false, variant: { relation: 'association' } }),
    edge('uc-e3', 'actor-customer', 'uc-bills', { directed: false, variant: { relation: 'association' } }),
    edge('uc-e4', 'actor-support', 'uc-dispute', { directed: false, variant: { relation: 'association' } }),
    edge('uc-e5', 'uc-transfer', 'actor-payment-net', { directed: false, variant: { relation: 'association' } }),
    edge('uc-e6', 'uc-bills', 'actor-payment-net', { directed: false, variant: { relation: 'association' } }),
    edge('uc-e7', 'uc-transfer', 'uc-auth', { label: '«include»', style: 'dashed', variant: { relation: 'include' } }),
    edge('uc-e8', 'uc-bills', 'uc-auth', { label: '«include»', style: 'dashed', variant: { relation: 'include' } }),
    edge('uc-e9', 'uc-fraud', 'uc-transfer', { label: '«extend»', style: 'dashed', variant: { relation: 'extend' } }),
  ];
  return doc;
}

const TEMPLATE_SPECS: TemplateSpec[] = [
  { id: 'aws-multi-az', name: 'AWS — multi-AZ web architecture', category: 'aws', diagramType: 'architecture',
    description: 'Region with public/private subnets across two availability zones, load balancing, primary + replica database.',
    keywords: ['aws', 'amazon', 'vpc', 'subnet', 'availability zone', 'az', 'rds', 'elb', 'multi-az', 'regions'],
    build: awsTemplate },
  { id: 'azure-hub-spoke', name: 'Azure — hub-and-spoke network', category: 'azure', diagramType: 'architecture',
    description: 'Connectivity subscription with hub VNet, firewall inspection and spoke VNets for workloads.',
    keywords: ['azure', 'microsoft', 'vnet', 'hub', 'spoke', 'nsg', 'peering', 'vpn gateway'],
    build: azureTemplate },
  { id: 'gcp-shared-vpc', name: 'GCP — shared VPC services', category: 'gcp', diagramType: 'architecture',
    description: 'Host project with shared VPC, app/data subnets, container cluster, warehouse and object storage.',
    keywords: ['gcp', 'google', 'shared vpc', 'host project', 'gke', 'bigquery', 'cloud storage'],
    build: gcpTemplate },
  { id: 'generic-three-tier', name: 'Generic three-tier architecture', category: 'generic', diagramType: 'architecture',
    description: 'Cloud-neutral edge, application and data tiers with load balancer, cache and primary database.',
    keywords: ['generic', 'three-tier', 'tiered', 'classic', 'simple', 'cloud neutral'],
    build: genericTemplate },
  { id: 'microservices', name: 'Microservices — gateway and events', category: 'microservices', diagramType: 'architecture',
    description: 'API gateway in front of independent services with per-service stores and an event backbone.',
    keywords: ['microservices', 'gateway', 'event', 'broker', 'services', 'ddd', 'bounded context'],
    build: microservicesTemplate },
  { id: 'approval-workflow', name: 'Approval workflow flowchart', category: 'workflow', diagramType: 'flowchart',
    description: 'Submit, validate, decide, fulfil or reject — the classic approval loop as a flowchart.',
    keywords: ['workflow', 'flowchart', 'approval', 'process', 'decision', 'steps'],
    build: workflowTemplate },
  { id: 'erd-users-orders', name: 'Database schema — users & orders', category: 'database', diagramType: 'erd',
    description: 'Three-entity ERD skeleton (users, orders, order_items) with primary/foreign keys and 1:N edges.',
    keywords: ['erd', 'database', 'schema', 'tables', 'relations', 'foreign key', 'entity'],
    build: databaseTemplate },
  { id: 'layered-n-tier', name: 'Layered N-Tier Architecture', category: 'generic', diagramType: 'layered',
    description: 'Stacked horizontal layers from presentation and API down to application services and data infrastructure.',
    keywords: ['layered', 'n-tier', 'multi-tier', 'layers', 'presentation', 'application', 'data', 'tiers'],
    build: layeredTemplate },
  { id: 'usecase-online-banking', name: 'UML Use Case — online banking', category: 'workflow', diagramType: 'usecase',
    description: 'Actors outside a system boundary connected to oval use cases with «include» and «extend» relationships.',
    keywords: ['use case', 'usecase', 'uml', 'actor', 'actors', 'system boundary', 'include', 'extend', 'banking'],
    build: usecaseTemplate },
];

/** Catalog summaries for gallery UIs (no document payload). */
export const templateCatalog: readonly TemplateSummary[] = TEMPLATE_SPECS.map(({ build: _build, ...summary }) => summary);

/** Build a fresh document for a template by id. Throws when unknown. */
export function getTemplate(id: string): TemplateDefinition {
  const spec = TEMPLATE_SPECS.find((s) => s.id === id);
  if (!spec) throw new Error(`unknown template: ${id}`);
  const summary = templateCatalog.find((s) => s.id === id)!;
  return { ...summary, document: spec.build() };
}

/** Search templates by free text (matches name, category, description, keywords). */
export function searchTemplates(query: string, category?: TemplateCategory): TemplateSummary[] {
  const q = query.trim().toLowerCase();
  return templateCatalog.filter((t) => {
    if (category && t.category !== category) return false;
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.category.includes(q) ||
      t.description.toLowerCase().includes(q) ||
      t.keywords.some((k) => k.includes(q))
    );
  });
}

/**
 * Stamp a template document for use as a new diagram in a project:
 * fresh diagram id, target project, user-chosen name. Ids inside the document
 * (nodes/groups/edges) are template-scoped and stay stable — they are never
 * user-facing, and renaming them would break nothing but gains nothing.
 */
export function applyTemplate(templateId: string, target: { projectId: string; diagramId: string; name?: string }): DiagramDocument {
  const def = getTemplate(templateId);
  const doc = def.document;
  return {
    ...doc,
    project: { id: target.projectId, name: '' },
    diagram: { ...doc.diagram, id: target.diagramId, name: target.name ?? def.name },
  };
}
