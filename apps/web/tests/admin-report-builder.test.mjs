import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAuditLogsReportHtml,
  buildDashboardCsvContent,
  buildFormalReportHtml,
  buildReportsListReportHtml,
  buildUsersListReportHtml,
  computeChartAxisTicks,
  computeGrowthBadge,
  escapeCsvCell,
  formatDurationSeconds,
} from '../src/features/admin/admin-report-builder.ts';

const sampleDashboard = {
  days: 7,
  users: {
    total: 25,
    active: 22,
    blocked: 2,
    deleted: 1,
    admins: 2,
    active24h: 9,
    active7d: 18,
    newPeriod: 6,
    newPreviousPeriod: 4,
  },
  totals: {
    messagesToday: 40,
    messagesPeriod: 320,
    messagesPreviousPeriod: 200,
    callsPeriod: 15,
    callsPreviousPeriod: 15,
    gamesPeriod: 8,
    gamesPreviousPeriod: 10,
    groupsTotal: 5,
    directConversationsTotal: 19,
    pendingReports: 2,
    spamDetectedPeriod: 3,
    recalledMessagesPeriod: 5,
    uploadFilesTotal: 14,
    uploadBytesTotal: String(5 * 1024 * 1024),
  },
  series: [
    { date: '2026-11-12', newUsers: 1, messages: 50, calls: 2, games: 1 },
    { date: '2026-11-13', newUsers: 2, messages: 70, calls: 3, games: 2 },
    { date: '2026-11-14', newUsers: 3, messages: 200, calls: 10, games: 5 },
  ],
  breakdown: {
    messageTypes: {
      text: 250,
      image: 40,
      file: 12,
      voice: 8,
      location: 4,
      call: 6,
    },
    calls: {
      audio: 9,
      video: 6,
      completed: 12,
      missedOrRejected: 3,
      totalDurationSeconds: 3720,
      aiSummaries: 4,
    },
    aiJobs: {
      total: 22,
      completed: 21,
      chat: 10,
      summary: 6,
      replySuggestions: 6,
    },
    reports: {
      total: 10,
      open: 1,
      reviewing: 1,
      resolved: 6,
      dismissed: 2,
      byTarget: {
        user: 2,
        message: 5,
        attachment: 2,
        call: 1,
        conversation: 0,
      },
    },
  },
};

test('computeChartAxisTicks avoids duplicate Y-axis ticks even for 0 or 1 max values', () => {
  assert.deepEqual(computeChartAxisTicks(0), [3, 2, 1, 0]);
  assert.deepEqual(computeChartAxisTicks(1), [3, 2, 1, 0]);
  assert.deepEqual(computeChartAxisTicks(10), [12, 8, 4, 0]);
});

test('computeGrowthBadge formats positive, negative, flat and zero-baseline deltas', () => {
  assert.deepEqual(computeGrowthBadge(0, 0), {
    label: 'Ổn định',
    tone: 'neutral',
    direction: 'flat',
  });
  assert.equal(computeGrowthBadge(5, 0).direction, 'up');
  assert.equal(computeGrowthBadge(150, 100).direction, 'up');
  assert.equal(computeGrowthBadge(150, 100).tone, 'positive');
  assert.equal(computeGrowthBadge(80, 100).direction, 'down');
  assert.equal(computeGrowthBadge(80, 100).tone, 'warning');
  assert.equal(computeGrowthBadge(15, 15).direction, 'flat');
});

test('formatDurationSeconds formats hours, minutes and seconds cleanly in Vietnamese', () => {
  assert.equal(formatDurationSeconds(0), '0 phút');
  assert.equal(formatDurationSeconds(45), '45 giây');
  assert.equal(formatDurationSeconds(120), '2 phút');
  assert.equal(formatDurationSeconds(3720), '1g 02p');
});

test('buildDashboardCsvContent generates UTF-8 BOM CSV with KPIs, breakdowns and daily totals', () => {
  const csv = buildDashboardCsvContent(sampleDashboard, {
    displayName: 'Admin Viet',
    email: 'admin@pingpong.id.vn',
  });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('BÁO CÁO THỐNG KÊ VẬN HÀNH HỆ THỐNG PINGPONG'));
  assert.ok(csv.includes('TỔNG CỘNG TRONG KỲ'));
  assert.ok(csv.includes('TRUNG BÌNH / NGÀY'));
  assert.ok(csv.includes('5.00 MB'));
});

test('escapeCsvCell neutralizes Excel formula injection while keeping numeric deltas intact', () => {
  assert.equal(
    escapeCsvCell('=HYPERLINK("http://evil")'),
    '"\'=HYPERLINK(""http://evil"")"',
  );
  assert.equal(escapeCsvCell('+CMD|/C calc'), '"\'+CMD|/C calc"');
  assert.equal(escapeCsvCell('+12,8%'), '"+12,8%"');
  assert.equal(escapeCsvCell('-5%'), '"-5%"');
});

test('buildFormalReportHtml escapes untrusted admin names and includes printable sections', () => {
  const html = buildFormalReportHtml(sampleDashboard, {
    displayName: 'Admin <script>alert(1)</script>',
    email: 'admin@example.com',
  });
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('Báo Cáo Thống Kê Vận Hành'));
  assert.ok(html.includes('2026-11-14'));
  assert.ok(html.includes('<svg viewBox='));
});

test('buildUsersListReportHtml renders user KPIs and escapes HTML safely', () => {
  const html = buildUsersListReportHtml(
    [
      {
        id: 'u-1',
        displayName: 'Nguyen <b>An</b>',
        email: 'an@example.com',
        role: 'admin',
        status: 'active',
        lastActiveAt: '2026-11-14T10:00:00.000Z',
        createdAt: '2026-10-01T08:00:00.000Z',
      },
      {
        id: 'u-2',
        displayName: 'Tran Binh',
        email: 'binh@example.com',
        role: 'user',
        status: 'blocked',
        lastActiveAt: null,
        createdAt: '2026-10-05T08:00:00.000Z',
      },
    ],
    {
      exportedBy: { displayName: 'Admin Viet', email: 'admin@pingpong.id.vn' },
      scopeDescription: 'Tất cả người dùng',
    },
  );
  assert.ok(html.includes('Báo Cáo Danh Sách Tài Khoản Người Dùng'));
  assert.ok(!html.includes('Nguyen <b>An</b>'));
  assert.ok(html.includes('Nguyen &lt;b&gt;An&lt;/b&gt;'));
  assert.ok(html.includes('Quản trị viên'));
  assert.ok(html.includes('Đã khóa'));
});

test('buildReportsListReportHtml renders moderation counts and report rows', () => {
  const html = buildReportsListReportHtml(
    [
      {
        id: 'rep-1',
        reporterId: 'u-2',
        targetType: 'message',
        targetId: 'msg-123456789012',
        reason: 'Spam <img src=x onerror=alert(1)>',
        status: 'open',
        reviewerId: null,
        resolution: null,
        createdAt: '2026-11-14T09:30:00.000Z',
        reporterProfile: {
          displayName: 'Tran Binh',
          email: 'binh@example.com',
        },
        subjectUser: {
          id: 'u-3',
          displayName: 'Spammer',
          email: 'spam@example.com',
          status: 'active',
        },
      },
    ],
    {
      exportedBy: { displayName: 'Admin Viet' },
      scopeDescription: 'Trạng thái: Chờ xử lý',
    },
  );
  assert.ok(html.includes('Báo Cáo Thống Kê &amp; Xử Lý Vi Phạm Cộng Đồng'));
  assert.ok(!html.includes('<img src=x onerror=alert(1)>'));
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('Chờ xử lý'));
});

test('buildAuditLogsReportHtml renders audit summary and metadata safely', () => {
  const html = buildAuditLogsReportHtml(
    [
      {
        id: 'aud-1',
        actorId: 'u-1',
        actor: {
          id: 'u-1',
          displayName: 'Admin Viet',
          email: 'admin@pingpong.id.vn',
        },
        action: 'admin.user.block',
        targetType: 'user',
        targetId: 'u-2-1234567890',
        requestId: 'req-1',
        metadata: { reason: '<script>x</script>' },
        createdAt: '2026-11-14T11:00:00.000Z',
      },
    ],
    {
      exportedBy: { displayName: 'Admin Viet' },
    },
  );
  assert.ok(html.includes('Báo Cáo Nhật Ký Kiểm Toán &amp; Tuân Thủ Hệ Thống'));
  assert.ok(html.includes('admin.user.block'));
  assert.ok(!html.includes('<script>x</script>'));
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;'));
});

test('buildDashboardCsvContent and buildFormalReportHtml render dynamic month counts and custom period labels', () => {
  const fiveMonthDashboard = {
    ...sampleDashboard,
    days: 151,
    series: [
      { date: '2026-01', newUsers: 1, messages: 10, calls: 1, games: 0 },
      { date: '2026-02', newUsers: 2, messages: 20, calls: 2, games: 1 },
      { date: '2026-03', newUsers: 3, messages: 30, calls: 3, games: 1 },
      { date: '2026-04', newUsers: 4, messages: 40, calls: 4, games: 2 },
      { date: '2026-05', newUsers: 5, messages: 50, calls: 5, games: 2 },
    ],
  };
  const customLabel = '01/01/2026 – 31/05/2026 (151 ngày)';
  const csv = buildDashboardCsvContent(
    fiveMonthDashboard,
    { displayName: 'Admin Viet' },
    customLabel,
  );
  assert.ok(csv.includes(customLabel));
  assert.ok(csv.includes('IV. BIẾN ĐỘNG CHI TIẾT THEO THÁNG (5 THÁNG)'));
  assert.ok(!csv.includes('12 THÁNG'));

  const html = buildFormalReportHtml(
    fiveMonthDashboard,
    { displayName: 'Admin Viet' },
    customLabel,
  );
  assert.ok(html.includes(customLabel));
  assert.ok(html.includes('TỔNG CỘNG (5 THÁNG)'));
  assert.ok(!html.includes('12 THÁNG'));
  assert.ok(!html.includes('151 ngày gần nhất'));
});
