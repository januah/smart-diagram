import type { DiagramDocument, DiagramSummary, ProjectSummary } from '@smart-diagram/shared';
import type { ModelUiState } from './types';

/** Fake in-memory fixtures used by the UI until the API client is live.
 *  Shapes mirror packages/shared (PRD §8) so swapping in the real client is a
 *  data-source change, not a type change. */

export const fakeProjects: ProjectSummary[] = [
  {
    id: 'p-payments',
    name: 'Payment Platform',
    description: 'Multi-region AWS architecture, security groups, on-prem connectivity',
    diagramCount: 3,
    createdAt: '2026-11-20T08:00:00.000Z',
    updatedAt: '2026-12-05T08:00:00.000Z',
  },
  {
    id: 'p-order',
    name: 'Order Service',
    description: 'Order processing flowchart with decision branches',
    diagramCount: 1,
    createdAt: '2026-11-25T08:00:00.000Z',
    updatedAt: '2026-12-04T08:00:00.000Z',
  },
  {
    id: 'p-warehouse',
    name: 'Data Warehouse ERD',
    description: 'Entity relationships for analytics store',
    diagramCount: 2,
    createdAt: '2026-11-28T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
  },
];

export const fakeDiagrams: DiagramSummary[] = [
  {
    id: 'd-vpc',
    projectId: 'p-payments',
    name: 'Payments VPC — us-east-1',
    type: 'architecture',
    status: 'validated',
    latestRevisionId: 'rev-12',
    createdAt: '2026-11-20T08:00:00.000Z',
    updatedAt: '2026-12-05T08:00:00.000Z',
  },
  {
    id: 'd-order-flow',
    projectId: 'p-order',
    name: 'Order retry flow',
    type: 'flowchart',
    status: 'draft',
    latestRevisionId: 'rev-4',
    createdAt: '2026-11-25T08:00:00.000Z',
    updatedAt: '2026-12-04T08:00:00.000Z',
  },
  {
    id: 'd-wh-erd',
    projectId: 'p-warehouse',
    name: 'Analytics schema v2',
    type: 'erd',
    status: 'generated',
    latestRevisionId: 'rev-7',
    createdAt: '2026-11-28T08:00:00.000Z',
    updatedAt: '2026-12-01T08:00:00.000Z',
  },
];

/** UI-only model list state: the API's OllamaModelDetail has no isDefault field
 *  (the active model lives in AppSettings.activeModel). See store/types.ts. */
export const fakeModels: ModelUiState[] = [
  { name: 'qwen3:32b-q4_k_m', size: 20_000_000_000, probed: true, structuredOutputOk: true, isDefault: true },
  { name: 'llama3.1:8b', size: 4_900_000_000, probed: false, isDefault: false },
];

/** Canonical diagram document fixture (PRD §7) for the ELK-rendered canvas.
 *  Mirrors the reference architecture: region > VPC > subnets > services. */
export const fakeDocuments: Record<string, DiagramDocument> = {
  'd-vpc': {
    schemaVersion: 1,
    project: { id: 'p-payments', name: 'Payment Platform' },
    diagram: { id: 'd-vpc', type: 'architecture', name: 'Payments VPC — us-east-1' },
    groups: [
      { id: 'region-us-east-1', label: 'us-east-1', kind: 'region' },
      { id: 'vpc-payments', label: 'Payments VPC · 10.0.0.0/16', kind: 'vpc', parentId: 'region-us-east-1' },
      { id: 'subnet-public', label: 'Public subnets', kind: 'subnet', parentId: 'vpc-payments' },
      { id: 'subnet-app', label: 'App private subnets', kind: 'subnet', parentId: 'vpc-payments' },
      { id: 'subnet-data', label: 'Data private subnets', kind: 'subnet', parentId: 'vpc-payments' },
      { id: 'sg-payment-api', label: 'sg-payment-api', kind: 'securityGroup', parentId: 'subnet-app' },
    ],
    nodes: [
      { id: 'alb', label: 'ALB', subtitle: 'Application LB', kind: 'service', groupId: 'subnet-public' },
      { id: 'nat', label: 'NAT GW', subtitle: 'egress', kind: 'service', groupId: 'subnet-public' },
      { id: 'endpoints', label: 'VPC Endpoints', subtitle: 'S3 · Secrets Mgr', kind: 'service', groupId: 'subnet-public' },
      { id: 'api', label: 'Payments API', subtitle: 'ECS · Fargate', kind: 'service', groupId: 'subnet-app' },
      { id: 'risk', label: 'Risk Scoring', subtitle: 'SageMaker', kind: 'service', groupId: 'subnet-app' },
      { id: 'ledger', label: 'Ledger DB', subtitle: 'Aurora', kind: 'database', groupId: 'subnet-data' },
      { id: 'vault', label: 'Card Vault', subtitle: 'KMS · HSM', kind: 'storage', groupId: 'subnet-data' },
      { id: 'tgw', label: 'Transit GW', subtitle: 'Direct Connect', kind: 'external' },
    ],
    edges: [
      { id: 'e-alb-api', source: 'alb', target: 'api', label: 'HTTPS', style: 'solid' },
      { id: 'e-api-risk', source: 'api', target: 'risk', style: 'solid' },
      { id: 'e-api-ledger', source: 'api', target: 'ledger', label: 'TCP 5432', style: 'solid' },
      { id: 'e-risk-vault', source: 'risk', target: 'vault', style: 'solid' },
      { id: 'e-tgw', source: 'api', target: 'tgw', label: 'DX', style: 'dashed' },
    ],
    layout: { pins: [], direction: 'LR' },
    warnings: [],
    assumptions: [{ text: 'Data subnets assumed multi-AZ by default.' }],
  },
};

export const defaultPrompt =
  'Draw a payment platform spanning AWS us-east-1, us-west-2 and eu-west-1. Group VPCs by region, show public/app/data subnets, security groups, payment API, risk scoring, ledger, card vault, transit gateways and on-premises Direct Connect. Use orthogonal links and include a legend. Do not invent missing CIDRs.';