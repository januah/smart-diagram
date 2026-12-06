/**
 * Pure construction of the ELK input graph from the canonical diagram
 * document (PRD §7). No DOM access — unit-testable.
 *
 * Groups become ELK compound nodes (children); document nodes become leaf
 * nodes parented to their group (or the root). Edges connect leaf nodes.
 * Layout options follow PRD §4.3: layered direction, orthogonal edges,
 * nested-group support, reserved header space for group labels.
 */
import type { DiagramDocument } from '@smart-diagram/shared';
import type { ElkNode, LayoutOptions } from 'elkjs/lib/elk.bundled.js';

export interface ElkInput {
  root: ElkNode;
  options: LayoutOptions;
}

/** Map a document layout direction hint to ELK's direction option. */
function directionOption(direction?: string): 'RIGHT' | 'DOWN' | 'LEFT' | 'UP' {
  switch (direction) {
    case 'LR':
    case 'R':
      return 'RIGHT';
    case 'RL':
    case 'L':
      return 'LEFT';
    case 'DL':
    case 'D':
      return 'DOWN';
    case 'UD':
    case 'U':
      return 'UP';
    default:
      return 'RIGHT';
  }
}

/** Default leaf-node size; ELK will grow it to fit labels. */
const NODE_WIDTH = 120;
const NODE_HEIGHT = 56;
/** Header clearance reserved at the top of each group for its label (PRD §4.2). */
const GROUP_HEADER = 28;
const GROUP_PADDING = 20;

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
    const elkNode: ElkNode = {
      id: node.id,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
      labels: [{ id: `${node.id}-label`, text: node.label, width: NODE_WIDTH, height: NODE_HEIGHT }],
      layoutOptions: {
        'org.eclipse.elk.padding': `[top=${GROUP_HEADER},left=${GROUP_PADDING},bottom=${GROUP_PADDING},right=${GROUP_PADDING}]`,
      },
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
    return {
      id: group.id,
      children: [...childGroups.map((cg) => buildGroup(cg.id)), ...children],
      labels: [{ id: `${group.id}-label`, text: group.label }],
      layoutOptions: {
        'org.eclipse.elk.padding': `[top=${GROUP_HEADER + 8},left=${GROUP_PADDING},bottom=${GROUP_PADDING},right=${GROUP_PADDING}]`,
      },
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
      'org.eclipse.elk.spacing.nodeNode': '40',
      'org.eclipse.elk.spacing.edgeNode': '20',
      'org.eclipse.elk.padding': `[top=${GROUP_PADDING},left=${GROUP_PADDING},bottom=${GROUP_PADDING},right=${GROUP_PADDING}]`,
    },
  };

  const options: LayoutOptions = {
    ...root.layoutOptions,
  };
  delete (options as Record<string, string | undefined>)['org.eclipse.elk.padding'];

  return { root, options };
}
