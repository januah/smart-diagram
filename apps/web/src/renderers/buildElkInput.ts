/**
 * Pure construction of the ELK input graph from the canonical diagram
 * document (PRD §7). No DOM access — unit-testable.
 *
 * Groups become ELK compound nodes (children); document nodes become leaf
 * nodes parented to their group (or the root). Edges connect leaf nodes.
 * Layout options follow PRD §4.3: layered direction, orthogonal edges,
 * nested-group support, reserved header space for group labels.
 */
import { readElementType, readFields } from '@smart-diagram/shared';
import type { DiagramDocument } from '@smart-diagram/shared';
import type { ElkNode, LayoutOptions } from 'elkjs/lib/elk.bundled.js';

export interface ElkInput {
  root: ElkNode;
  options: LayoutOptions;
}

/** Map a document layout direction hint to ELK's direction option. */
export function directionOption(direction?: string): 'RIGHT' | 'DOWN' | 'LEFT' | 'UP' {
  switch (direction?.toUpperCase()) {
    case 'LR':
    case 'R':
      return 'RIGHT';
    case 'RL':
    case 'L':
      return 'LEFT';
    case 'TB':
    case 'TD':
    case 'DL':
    case 'D':
      return 'DOWN';
    case 'BT':
    case 'UD':
    case 'U':
      return 'UP';
    default:
      return 'RIGHT';
  }
}

/** Default leaf-node size; ELK will grow it to fit labels. */
const NODE_WIDTH = 160;
const NODE_HEIGHT = 58;
/** Header clearance reserved at the top of each group for its label (PRD §4.2). */
const GROUP_HEADER = 32;
const GROUP_PADDING = 24;
/** Explicit box for childless compound groups (e.g. empty security groups) so they render visibly. */
const EMPTY_GROUP_WIDTH = 148;
const EMPTY_GROUP_HEIGHT = 42;

/** FR-11: per-type node sizing so ERD tables/gateways/events keep meaningful
 *  geometry. Mirrors apps/api/src/exports/renderSvg.ts — keep in sync. */
export function nodeSizeFor(document: DiagramDocument, node: DiagramDocument['nodes'][number]): { width: number; height: number } {
  // Respect user-pinned resize dimensions so ELK routes edges around resized cards.
  const pin = document.layout?.pins?.find((p) => p.nodeId === node.id);
  const pinnedW = typeof pin?.width === 'number' && Number.isFinite(pin.width) && pin.width > 0 ? pin.width : undefined;
  const pinnedH = typeof pin?.height === 'number' && Number.isFinite(pin.height) && pin.height > 0 ? pin.height : undefined;
  const type = document.diagram?.type;
  let base: { width: number; height: number };
  if (type === 'erd') {
    const fields = readFields(node.variant);
    const rows = Math.max(fields.length, 1);
    base = { width: 196, height: 32 + rows * 22 + 12 };
  } else if (type === 'bpmn') {
    const elementType = readElementType(node.variant);
    if (elementType === 'startEvent' || elementType === 'endEvent') base = { width: 52, height: 52 };
    else if (elementType === 'gateway') base = { width: 56, height: 56 };
    else base = { width: 156, height: 58 };
  } else {
    base = { width: NODE_WIDTH, height: NODE_HEIGHT };
  }
  return {
    width: pinnedW ?? base.width,
    height: pinnedH ?? base.height,
  };
}

export function buildElkInput(document: DiagramDocument): ElkInput {
  const groupById = new Map(document.groups.map((g) => [g.id, g]));

  // Root-level groups: those whose parent is missing or not itself a group.
  const rootGroups = document.groups.filter(
    (g) => !g.parentId || !groupById.has(g.parentId),
  );

  // Nodes keyed by their owning group; ungrouped nodes go to root.
  // Note: ELK's bundled algorithms do not honor per-node fixed positions
  // (verified: `elk.fixedPosition` and node x/y are ignored by `layered`),
  // so user pins are applied as a post-layout override in useElkLayout.
  const nodesByGroup = new Map<string, ElkNode[]>();
  const rootNodes: ElkNode[] = [];
  for (const node of document.nodes) {
    const size = nodeSizeFor(document, node);
    const elkNode: ElkNode = {
      id: node.id,
      width: size.width,
      height: size.height,
      labels: [{ id: `${node.id}-label`, text: node.label, width: size.width, height: size.height }],
    };
    if (node.groupId && groupById.has(node.groupId)) {
      const list = nodesByGroup.get(node.groupId) ?? [];
      list.push(elkNode);
      nodesByGroup.set(node.groupId, list);
    } else {
      rootNodes.push(elkNode);
    }
  }

  // Group compound nodes (recursive by parentId).
  const buildGroup = (groupId: string): ElkNode => {
    const group = groupById.get(groupId)!;
    const children = nodesByGroup.get(groupId) ?? [];
    const childGroups = document.groups.filter((g) => g.parentId === groupId);
    const isEmpty = children.length === 0 && childGroups.length === 0;
    const gPin = document.layout?.pins?.find((p) => p.groupId === groupId);
    const pinW =
      typeof gPin?.width === 'number' && Number.isFinite(gPin.width) && gPin.width > 0
        ? gPin.width
        : undefined;
    const pinH =
      typeof gPin?.height === 'number' && Number.isFinite(gPin.height) && gPin.height > 0
        ? gPin.height
        : undefined;
    const layoutOptions: LayoutOptions = {
      'org.eclipse.elk.padding': `[top=${GROUP_HEADER + 12},left=${GROUP_PADDING},bottom=${GROUP_PADDING},right=${GROUP_PADDING}]`,
    };
    if (pinW !== undefined || pinH !== undefined) {
      layoutOptions['org.eclipse.elk.nodeSize.constraints'] = '[MINIMUM_SIZE]';
      layoutOptions['org.eclipse.elk.nodeSize.minimum'] = `(${pinW ?? EMPTY_GROUP_WIDTH},${pinH ?? EMPTY_GROUP_HEIGHT})`;
    }
    return {
      id: group.id,
      ...(isEmpty
        ? { width: pinW ?? EMPTY_GROUP_WIDTH, height: pinH ?? EMPTY_GROUP_HEIGHT }
        : {}),
      children: [...childGroups.map((cg) => buildGroup(cg.id)), ...children],
      labels: [{ id: `${group.id}-label`, text: group.label }],
      layoutOptions,
    };
  };

  const rootChildGroups = rootGroups.map((g) => buildGroup(g.id));

  const root: ElkNode = {
    id: 'root',
    width: NODE_WIDTH,
    height: NODE_HEIGHT,
    children: [...rootChildGroups, ...rootNodes],
    edges: document.edges.map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target],
    })),
    layoutOptions: {
      'org.eclipse.elk.algorithm': 'layered',
      'org.eclipse.elk.direction': directionOption(document.layout.direction),
      'org.eclipse.elk.edgeRouting': 'ORTHOGONAL',
      'org.eclipse.elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'org.eclipse.elk.spacing.nodeNode': '36',
      'org.eclipse.elk.layered.spacing.nodeNodeBetweenLayers': '68',
      'org.eclipse.elk.layered.spacing.edgeNodeBetweenLayers': '26',
      'org.eclipse.elk.layered.spacing.edgeEdgeBetweenLayers': '18',
      'org.eclipse.elk.spacing.edgeNode': '24',
      'org.eclipse.elk.spacing.edgeEdge': '16',
      'org.eclipse.elk.spacing.componentComponent': '48',
      'org.eclipse.elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
      'org.eclipse.elk.padding': `[top=${GROUP_PADDING},left=${GROUP_PADDING},bottom=${GROUP_PADDING},right=${GROUP_PADDING}]`,
    },
  };

  const options: LayoutOptions = {
    ...root.layoutOptions,
  };
  delete (options as Record<string, string | undefined>)['org.eclipse.elk.padding'];

  return { root, options };
}
