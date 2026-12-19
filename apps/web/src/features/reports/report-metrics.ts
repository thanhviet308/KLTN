type Status = 'open' | 'reviewing' | 'resolved' | 'dismissed';
type Target = 'user' | 'message' | 'attachment' | 'call' | 'conversation';

export type ReportQueueSummary = Record<Status, number> & {
  total: number;
  byTarget?: Partial<Record<Target, number>>;
};

// The queue summary covers the selected dates across all pages. Only older
// responses without a summary need counts from the loaded rows.
export function reportMetrics(
  summary: ReportQueueSummary | null,
  items: readonly { status: Status; targetType: string }[],
) {
  const count = (status: Status) =>
    summary?.[status] ?? items.filter((item) => item.status === status).length;
  const targetCount = (target: Target) =>
    summary?.byTarget?.[target] ??
    items.filter((item) => item.targetType === target).length;
  const total = summary?.total ?? items.length;
  const open = count('open');
  const reviewing = count('reviewing');
  const resolved = count('resolved');
  const dismissed = count('dismissed');
  const handledTotal = resolved + dismissed;
  return {
    total,
    open,
    reviewing,
    resolved,
    dismissed,
    byTarget: {
      message: targetCount('message'),
      user: targetCount('user'),
      attachment: targetCount('attachment'),
    },
    pendingTotal: open + reviewing,
    handledTotal,
    resolutionRate: total ? Math.round((handledTotal / total) * 100) : null,
  };
}
