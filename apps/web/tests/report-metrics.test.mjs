import assert from 'node:assert/strict';
import test from 'node:test';
import { reportMetrics } from '../src/features/reports/report-metrics.ts';

const rows = [
  { status: 'open', targetType: 'message' },
  { status: 'reviewing', targetType: 'user' },
];

test('all-time totals include pending reports beyond the current queue page', () => {
  const metrics = reportMetrics(
    {
      total: 25,
      open: 1,
      reviewing: 1,
      resolved: 20,
      dismissed: 3,
      byTarget: { message: 15, user: 6, attachment: 4 },
    },
    rows.slice(0, 1),
  );
  assert.equal(metrics.total, 25);
  assert.equal(metrics.pendingTotal, 2);
  assert.equal(metrics.handledTotal, 23);
  assert.equal(metrics.resolutionRate, 92);
  assert.deepEqual(metrics.byTarget, { message: 15, user: 6, attachment: 4 });
});

test('an empty period has no completion rate and does not reuse previous counts', () => {
  const empty = reportMetrics(
    {
      total: 0,
      open: 0,
      reviewing: 0,
      resolved: 0,
      dismissed: 0,
      byTarget: { message: 0, user: 0, attachment: 0 },
    },
    rows,
  );
  assert.equal(empty.total, 0);
  assert.equal(empty.pendingTotal, 0);
  assert.equal(empty.resolutionRate, null);
  assert.equal(empty.byTarget.user, 0);
});

test('rows supply status and target counts when a legacy response omits summary', () => {
  const metrics = reportMetrics(null, rows);
  assert.equal(metrics.total, 2);
  assert.equal(metrics.pendingTotal, 2);
  assert.equal(metrics.resolutionRate, 0);
  assert.deepEqual(metrics.byTarget, { message: 1, user: 1, attachment: 0 });
});
