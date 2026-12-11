import type { ExploreNode } from '../engine/types';

const MAX_STACK = 25;

/**
 * Push a new drill-down node onto the exploration trail.
 * Deduplicates consecutive identical nodes and always preserves the origin node (index 0)
 * even on very deep rabbit-hole trails.
 */
export function pushExploreNode(stack: ExploreNode[], node: ExploreNode): ExploreNode[] {
  const top = stack[stack.length - 1];
  if (top && top.kind === node.kind && top.id === node.id) {
    if (node.kind === 'word' && node.contextWordIds && node.contextWordIds.length > 0) {
      return [...stack.slice(0, -1), node];
    }
    return stack;
  }
  const next = [...stack, node];
  if (next.length > MAX_STACK) {
    return [next[0], ...next.slice(-(MAX_STACK - 1))];
  }
  return next;
}

/**
 * Replace the current top node (used for sibling prev/next arrows in WordSpotlightModal
 * so browsing siblings in the same family doesn't clutter the drill-down trail).
 */
export function replaceTopExploreNode(stack: ExploreNode[], node: ExploreNode): ExploreNode[] {
  if (stack.length === 0) return [node];
  return [...stack.slice(0, -1), node];
}

/**
 * Step back 1 level in the exploration trail.
 */
export function popExploreNode(stack: ExploreNode[]): ExploreNode[] {
  if (stack.length <= 1) return [];
  return stack.slice(0, -1);
}

/**
 * Jump directly back to any earlier node in the breadcrumb trail.
 */
export function jumpExploreToIndex(stack: ExploreNode[], index: number): ExploreNode[] {
  if (stack.length === 0) return [];
  const clamped = Math.max(0, Math.min(index, stack.length - 1));
  return stack.slice(0, clamped + 1);
}
