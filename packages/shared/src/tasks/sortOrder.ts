/**
 * Float `sort_order` helpers (plan.md §4 ordering convention).
 *
 * Drag-sort uses midpoint insertion; a rebalance renumbers a container when
 * the neighbor gap drops below MIN_SORT_GAP so float precision never runs out.
 */

/** Gap used when appending at the head/tail of a container. */
export const SORT_STEP = 1;

/** Below this neighbor gap the container must be renumbered. */
export const MIN_SORT_GAP = 1e-6;

/**
 * Sort value for inserting between two neighbors.
 * `before` = the row that ends up ABOVE (smaller sort), `after` = the row BELOW.
 * Either side may be null at the head/tail of the container.
 */
export function midpointSort(before: number | null, after: number | null): number {
  if (before !== null && after !== null) return (before + after) / 2;
  if (before !== null) return before + SORT_STEP; // dropped at the tail
  if (after !== null) return after - SORT_STEP; // dropped at the head
  return 0; // empty container
}

/** True when the gap between neighbors is too small for another midpoint. */
export function needsRebalance(before: number | null, after: number | null): boolean {
  return before !== null && after !== null && Math.abs(after - before) < MIN_SORT_GAP;
}

/** Evenly spaced sort values (1, 2, 3, …) for a container renumber. */
export function rebalancedSortOrders(count: number): number[] {
  return Array.from({ length: count }, (_, i) => (i + 1) * SORT_STEP);
}
