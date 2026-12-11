/**
 * Demo fixtures shared by the seed script and the web UI.
 *
 * These live in packages/shared so both apps/web (fallback fixtures) and
 * apps/api/scripts/seed.ts read the same content — the API must not import from
 * the web package. Ids are stable and non-derived from names (PRD §7).
 */

import type { DiagramSummary, ProjectSummary } from "./types.js";
import type { DiagramDocument } from "./diagram-schema.js";

export const seedProjects: ProjectSummary[] = [
  {
    id: "p-payments",
    name: "Payment Platform",
    description: "Multi-region AWS architecture, security groups, on-prem connectivity",
    diagramCount: 3,
    createdAt: "2026-11-20T08:00:00.000Z",
    updatedAt: "2026-12-05T08:00:00.000Z",
  },
  {
    id: "p-order",
    name: "Order Service",
    description: "Order processing flowchart with decision branches",
    diagramCount: 1,
    createdAt: "2026-11-25T08:00:00.000Z",
    updatedAt: "2026-12-04T08:00:00.000Z",
  },
  {
    id: "p-warehouse",
    name: "Data Warehouse ERD",
    description: "Entity relationships for analytics store",
    diagramCount: 2,
    createdAt: "2026-11-28T08:00:00.000Z",
    updatedAt: "2026-12-01T08:00:00.000Z",
  },
  {
    id: "p-checkout",
    name: "Checkout Flow",
    description: "Payment authorization sequence and BPMN approval process",
    diagramCount: 2,
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-06T08:00:00.000Z",
  },
];

export const seedDiagrams: DiagramSummary[] = [
  {
    id: "d-vpc",
    projectId: "p-payments",
    name: "Payments VPC — us-east-1",
    type: "architecture",
    status: "validated",
    latestRevisionId: "rev-12",
    createdAt: "2026-11-20T08:00:00.000Z",
    updatedAt: "2026-12-05T08:00:00.000Z",
  },
  {
    id: "d-order-flow",
    projectId: "p-order",
    name: "Order retry flow",
    type: "flowchart",
    status: "draft",
    latestRevisionId: "rev-4",
    createdAt: "2026-11-25T08:00:00.000Z",
    updatedAt: "2026-12-04T08:00:00.000Z",
  },
  {
    id: "d-wh-erd",
    projectId: "p-warehouse",
    name: "Analytics schema v2",
    type: "erd",
    status: "generated",
    latestRevisionId: "rev-7",
    createdAt: "2026-11-28T08:00:00.000Z",
    updatedAt: "2026-12-01T08:00:00.000Z",
  },
  {
    id: "d-checkout-seq",
    projectId: "p-checkout",
    name: "Checkout authorization sequence",
    type: "sequence",
    status: "validated",
    latestRevisionId: "rev-1",
    createdAt: "2026-12-01T08:00:00.000Z",
    updatedAt: "2026-12-06T08:00:00.000Z",
  },
  {
    id: "d-approval-bpmn",
    projectId: "p-checkout",
    name: "Refund approval process",
    type: "bpmn",
    status: "validated",
    latestRevisionId: "rev-1",
    createdAt: "2026-12-02T08:00:00.000Z",
    updatedAt: "2026-12-06T08:00:00.000Z",
  },
];

/** Canonical diagram document fixture (PRD §7). Mirrors the reference
 *  architecture: region > VPC > subnets > services. */
export const seedDocuments: Record<string, DiagramDocument> = {
  "d-vpc": {
    schemaVersion: 1,
    project: { id: "p-payments", name: "Payment Platform" },
    diagram: { id: "d-vpc", type: "architecture", name: "Payments VPC — us-east-1" },
    groups: [
      { id: "region-us-east-1", label: "us-east-1", kind: "region" },
      { id: "vpc-payments", label: "Payments VPC · 10.0.0.0/16", kind: "vpc", parentId: "region-us-east-1" },
      { id: "subnet-public", label: "Public subnets", kind: "subnet", parentId: "vpc-payments" },
      { id: "subnet-app", label: "App private subnets", kind: "subnet", parentId: "vpc-payments" },
      { id: "subnet-data", label: "Data private subnets", kind: "subnet", parentId: "vpc-payments" },
      { id: "sg-payment-api", label: "sg-payment-api", kind: "securityGroup", parentId: "subnet-app" },
    ],
    nodes: [
      { id: "alb", label: "ALB", subtitle: "Application LB", kind: "service", groupId: "subnet-public" },
      { id: "nat", label: "NAT GW", subtitle: "egress", kind: "service", groupId: "subnet-public" },
      { id: "endpoints", label: "VPC Endpoints", subtitle: "S3 · Secrets Mgr", kind: "service", groupId: "subnet-public" },
      {
        id: "api",
        label: "Payments API",
        subtitle: "ECS · Fargate",
        kind: "service",
        groupId: "subnet-app",
        // FR-13 drill-down target: resolveLinkedDiagram matches by name when the
        // model does not emit a resolvable id.
        variant: { linkedDiagram: "d-order-flow" },
      },
      { id: "risk", label: "Risk Scoring", subtitle: "SageMaker", kind: "service", groupId: "subnet-app" },
      { id: "ledger", label: "Ledger DB", subtitle: "Aurora", kind: "database", groupId: "subnet-data" },
      { id: "vault", label: "Card Vault", subtitle: "KMS · HSM", kind: "storage", groupId: "subnet-data" },
      { id: "tgw", label: "Transit GW", subtitle: "Direct Connect", kind: "external" },
    ],
    edges: [
      { id: "e-alb-api", source: "alb", target: "api", label: "HTTPS", style: "solid" },
      { id: "e-api-risk", source: "api", target: "risk", style: "solid" },
      { id: "e-api-ledger", source: "api", target: "ledger", label: "TCP 5432", style: "solid" },
      { id: "e-risk-vault", source: "risk", target: "vault", style: "solid" },
      { id: "e-tgw", source: "api", target: "tgw", label: "DX", style: "dashed" },
    ],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [{ text: "Data subnets assumed multi-AZ by default." }],
    // FR-14 guided playback: a short narrative walk-through of the request path.
    // Scene references are validated at the boundary (checkSceneSemantics); these
    // ids all resolve against the nodes/edges above.
    scenes: [
      {
        id: "sc-ingress",
        caption: "Ingress: the ALB terminates HTTPS in the public subnets.",
        targetIds: ["alb"],
        highlightEdgeIds: [],
        duration: 2500,
      },
      {
        id: "sc-api",
        caption: "The Payments API (ECS/Fargate) runs in the app private subnets.",
        targetIds: ["api"],
        highlightEdgeIds: ["e-alb-api"],
        duration: 2500,
      },
      {
        id: "sc-risk",
        caption: "Scored requests fan out to risk scoring and the card vault.",
        targetIds: ["risk", "vault"],
        highlightEdgeIds: ["e-api-risk", "e-risk-vault"],
        duration: 3000,
      },
      {
        id: "sc-ledger",
        caption: "Settlement writes to the Ledger DB; on-prem links via Direct Connect.",
        targetIds: ["ledger", "tgw"],
        highlightEdgeIds: ["e-api-ledger", "e-tgw"],
        duration: 3000,
      },
      {
        id: "sc-drill",
        caption: "Drill into the order retry flow for the failure path.",
        targetIds: ["api"],
        highlightEdgeIds: [],
        linkedDiagramId: "d-order-flow",
        duration: 2000,
      },
    ],
  },
  "d-order-flow": {
    schemaVersion: 1,
    project: { id: "p-order", name: "Order Service" },
    diagram: { id: "d-order-flow", type: "flowchart", name: "Order retry flow" },
    groups: [{ id: "g-service", label: "Order service", kind: "boundary" }],
    nodes: [
      { id: "start", label: "Order placed", kind: "other" },
      { id: "validate", label: "Validate", kind: "service", groupId: "g-service" },
      { id: "retry?", label: "Retryable?", kind: "other", groupId: "g-service" },
      { id: "queue", label: "Retry queue", kind: "queue", groupId: "g-service" },
      { id: "done", label: "Fulfilled", kind: "other" },
      { id: "fail", label: "Failed", kind: "other" },
    ],
    edges: [
      { id: "e-1", source: "start", target: "validate" },
      { id: "e-2", source: "validate", target: "retry?" },
      { id: "e-3", source: "retry?", target: "queue", label: "yes" },
      { id: "e-4", source: "retry?", target: "fail", label: "no" },
      { id: "e-5", source: "queue", target: "done" },
    ],
    layout: { pins: [], direction: "TB" },
    warnings: [],
    assumptions: [],
  },
  "d-wh-erd": {
    schemaVersion: 1,
    project: { id: "p-warehouse", name: "Data Warehouse ERD" },
    diagram: { id: "d-wh-erd", type: "erd", name: "Analytics schema v2" },
    groups: [{ id: "g-core", label: "Core dimensions", kind: "boundary" }],
    nodes: [
      {
        id: "customers",
        label: "customers",
        kind: "database",
        groupId: "g-core",
        variant: {
          fields: [
            { name: "id", type: "uuid", key: "primary" },
            { name: "email", type: "text" },
            { name: "signup_at", type: "timestamptz" },
          ],
        },
      },
      {
        id: "orders",
        label: "orders",
        kind: "database",
        groupId: "g-core",
        variant: {
          fields: [
            { name: "id", type: "uuid", key: "primary" },
            { name: "customer_id", type: "uuid", key: "foreign" },
            { name: "total_cents", type: "bigint" },
            { name: "status", type: "text" },
          ],
        },
      },
      {
        id: "order_items",
        label: "order_items",
        kind: "database",
        groupId: "g-core",
        variant: {
          fields: [
            { name: "order_id", type: "uuid", key: "foreign" },
            { name: "product_id", type: "uuid", key: "foreign" },
            { name: "quantity", type: "int" },
          ],
        },
      },
      {
        id: "products",
        label: "products",
        kind: "database",
        groupId: "g-core",
        variant: {
          fields: [
            { name: "id", type: "uuid", key: "primary" },
            { name: "sku", type: "text" },
            { name: "price_cents", type: "bigint" },
          ],
        },
      },
      { id: "events", label: "events", kind: "storage" },
    ],
    edges: [
      { id: "e-c-o", source: "customers", target: "orders", label: "1:N", variant: { cardinality: "1:N" } },
      { id: "e-o-i", source: "orders", target: "order_items", label: "1:N", variant: { cardinality: "1:N" } },
      { id: "e-p-i", source: "products", target: "order_items", label: "1:N", variant: { cardinality: "1:N" } },
    ],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
  },
  "d-checkout-seq": {
    schemaVersion: 1,
    project: { id: "p-checkout", name: "Checkout Flow" },
    diagram: { id: "d-checkout-seq", type: "sequence", name: "Checkout authorization sequence" },
    groups: [],
    nodes: [
      { id: "client", label: "Client", kind: "person" },
      { id: "checkout-api", label: "Checkout API", kind: "service" },
      { id: "payment-gw", label: "Payment Gateway", kind: "external" },
      { id: "ledger-db", label: "Ledger", kind: "database" },
    ],
    edges: [
      { id: "m-1", source: "client", target: "checkout-api", label: "1. POST /checkout", variant: { sequenceKind: "request" } },
      { id: "m-2", source: "checkout-api", target: "payment-gw", label: "2. authorize(amount)", variant: { sequenceKind: "request" } },
      { id: "m-3", source: "payment-gw", target: "checkout-api", label: "3. auth approved", style: "dashed", variant: { sequenceKind: "reply" } },
      { id: "m-4", source: "checkout-api", target: "ledger-db", label: "4. INSERT ledger_entry", variant: { sequenceKind: "create" } },
      { id: "m-5", source: "checkout-api", target: "client", label: "5. 201 order created", style: "dashed", variant: { sequenceKind: "reply" } },
    ],
    layout: { pins: [], direction: "TB" },
    warnings: [],
    assumptions: [],
  },
  "d-approval-bpmn": {
    schemaVersion: 1,
    project: { id: "p-checkout", name: "Checkout Flow" },
    diagram: { id: "d-approval-bpmn", type: "bpmn", name: "Refund approval process" },
    groups: [{ id: "lane-support", label: "Support", kind: "lane" }],
    nodes: [
      { id: "start", label: "Refund requested", kind: "other", variant: { elementType: "startEvent" } },
      { id: "validate", label: "Validate refund policy", kind: "service", groupId: "lane-support", variant: { elementType: "task" } },
      { id: "gateway", label: "Amount ≤ $500?", kind: "other", groupId: "lane-support", variant: { elementType: "gateway", gatewayDirection: "xor" } },
      { id: "auto", label: "Auto-approve", kind: "service", variant: { elementType: "task" } },
      { id: "manual", label: "Manual review", kind: "service", variant: { elementType: "task" } },
      { id: "end", label: "Refund issued", kind: "other", variant: { elementType: "endEvent" } },
    ],
    edges: [
      { id: "be-1", source: "start", target: "validate" },
      { id: "be-2", source: "validate", target: "gateway" },
      { id: "be-3", source: "gateway", target: "auto", label: "yes" },
      { id: "be-4", source: "gateway", target: "manual", label: "no" },
      { id: "be-5", source: "auto", target: "end" },
      { id: "be-6", source: "manual", target: "end" },
    ],
    layout: { pins: [], direction: "LR" },
    warnings: [],
    assumptions: [],
  },
};

/** Prompt fixture for the demo generation flow (not persisted). */
export const seedPrompt =
  "Draw a payment platform spanning AWS us-east-1, us-west-2 and eu-west-1. Group VPCs by region, show public/app/data subnets, security groups, payment API, risk scoring, ledger, card vault, transit gateways and on-premises Direct Connect. Use orthogonal links and include a legend. Do not invent missing CIDRs.";