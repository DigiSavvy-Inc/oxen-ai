export type HistoryStep = {
  batchId: string;
  itemId: string;
};

/**
 * Every output in the continuous history, in grid order: days stay in list order,
 * and each opened set is walked from its first output to its last.
 */
export function historyStageOrder(
  batches: readonly { id: string; items: readonly { id: string }[] }[],
): HistoryStep[] {
  const order: HistoryStep[] = [];
  for (const batch of batches) {
    for (const item of batch.items) {
      order.push({ batchId: batch.id, itemId: item.id });
    }
  }
  return order;
}

/** The previous and next output around the one on the stage. The ends do not wrap. */
export function historyNeighbor(
  order: readonly HistoryStep[],
  itemId: string | null | undefined,
): { prev: HistoryStep | null; next: HistoryStep | null } {
  if (!itemId) return { prev: null, next: null };
  const index = order.findIndex((step) => step.itemId === itemId);
  if (index < 0) return { prev: null, next: null };
  return {
    prev: index > 0 ? (order[index - 1] ?? null) : null,
    next: index < order.length - 1 ? (order[index + 1] ?? null) : null,
  };
}
