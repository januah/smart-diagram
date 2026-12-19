/**
 * Eraser.io-inspired semantic card styles and fallback icon inference
 * shared by DiagramCanvas and StreamingCanvas.
 */
export interface SemanticCardStyle {
  bg: string;
  border: string;
  borderStyle: 'solid' | 'dashed';
  iconBg: string;
  iconColor: string;
  defaultIcon: string;
}

const STYLES: Record<string, SemanticCardStyle> = {
  service: {
    bg: '#FFFFFF',
    border: '#CBD5E1',
    borderStyle: 'solid',
    iconBg: '#EFF6FF',
    iconColor: '#2563EB',
    defaultIcon: 'compute:server',
  },
  database: {
    bg: '#FFFBEB',
    border: '#F59E0B',
    borderStyle: 'solid',
    iconBg: '#FEF3C7',
    iconColor: '#D97706',
    defaultIcon: 'data:database',
  },
  queue: {
    bg: '#ECFDF5',
    border: '#34D399',
    borderStyle: 'solid',
    iconBg: '#D1FAE5',
    iconColor: '#059669',
    defaultIcon: 'data:queue',
  },
  storage: {
    bg: '#F0FDFA',
    border: '#2DD4BF',
    borderStyle: 'solid',
    iconBg: '#CCFBF1',
    iconColor: '#0D9488',
    defaultIcon: 'data:object-storage',
  },
  external: {
    bg: '#F8FAFC',
    border: '#94A3B8',
    borderStyle: 'dashed',
    iconBg: '#F1F5F9',
    iconColor: '#475569',
    defaultIcon: 'network:globe',
  },
  person: {
    bg: '#EFF6FF',
    border: '#60A5FA',
    borderStyle: 'solid',
    iconBg: '#DBEAFE',
    iconColor: '#2563EB',
    defaultIcon: 'people:user',
  },
  other: {
    bg: '#FFFFFF',
    border: '#CBD5E1',
    borderStyle: 'solid',
    iconBg: '#F1F5F9',
    iconColor: '#475569',
    defaultIcon: 'other:workflow',
  },
};

export function inferFallbackIcon(kind?: string, label?: string): string {
  const text = (label ?? '').toLowerCase();
  if (kind === 'database') return 'data:database';
  if (kind === 'queue') return 'data:queue';
  if (kind === 'storage') {
    if (/\b(vault|kms|hsm|secret|key)\b/.test(text)) return 'security:lock';
    return 'data:object-storage';
  }
  if (kind === 'person') return 'people:user';
  if (kind === 'external') {
    if (/\b(gateway|gw|transit|dx|vpn|router)\b/.test(text)) return 'network:gateway';
    return 'network:globe';
  }
  if (kind === 'service') {
    if (/\b(alb|elb|nlb|load balanc|balancer)\b/.test(text)) return 'compute:load-balancer';
    if (/\b(gateway|gw|nat|apigw|ingress|proxy)\b/.test(text)) return 'network:gateway';
    if (/\b(auth|iam|oidc|oauth|identity|login)\b/.test(text)) return 'security:identity';
    if (/\b(vault|kms|hsm|secret|encrypt)\b/.test(text)) return 'security:lock';
    if (/\b(lambda|function|serverless|faas)\b/.test(text)) return 'compute:serverless';
    if (/\b(cache|redis|memcached|elasticache)\b/.test(text)) return 'data:cache';
    if (/\b(firewall|waf|acl|shield)\b/.test(text)) return 'network:firewall';
    if (/\b(cdn|cloudfront|edge)\b/.test(text)) return 'network:cdn';
    if (/\b(queue|kafka|sqs|sns|broker|bus|event)\b/.test(text)) return 'data:queue';
    if (/\b(db|sql|postgres|aurora|mongo|ledger|store|rds)\b/.test(text)) return 'data:database';
    return 'compute:server';
  }
  return STYLES[kind ?? 'other']?.defaultIcon ?? 'other:workflow';
}

export function semanticCardStyle(kind?: string, label?: string): SemanticCardStyle {
  const base = STYLES[kind ?? 'other'] ?? STYLES.other;
  return {
    ...base,
    defaultIcon: inferFallbackIcon(kind, label),
  };
}
