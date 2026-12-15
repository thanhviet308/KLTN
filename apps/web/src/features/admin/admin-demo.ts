import type { AdminDashboardData } from './admin-export';
import type { AdminUser } from './admin-model';

export const demoSeries = [
  32, 47, 38, 62, 51, 73, 64, 85, 69, 93, 82, 108, 96, 124,
];

export function chartDate(index: number, period: string) {
  return new Date(
    Date.UTC(2026, 10, 13 - Number(period) + index),
  ).toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    timeZone: 'UTC',
  });
}

export function formatShortIsoDate(isoDate: string) {
  const parts = isoDate.split('-');
  if (parts.length === 2) {
    const [y, m] = parts;
    return m && y ? `${m}/${y.slice(-2)}` : isoDate;
  }
  const [, m, d] = parts;
  return d && m ? `${d}/${m}` : isoDate;
}

export function buildDemoDashboard(
  daysCount: number,
  pendingCount: number,
): AdminDashboardData {
  const slice = demoSeries.slice(-Math.min(daysCount, demoSeries.length));
  return {
    days: daysCount,
    users: {
      total: 2846,
      active: 2790,
      blocked: 42,
      deleted: 14,
      admins: 5,
      active24h: 612,
      active7d: 1840,
      newPeriod: 128,
      newPreviousPeriod: 112,
    },
    totals: {
      messagesToday: 1829,
      messagesPeriod: 18294,
      messagesPreviousPeriod: 16905,
      callsPeriod: 412,
      callsPreviousPeriod: 378,
      gamesPeriod: 196,
      gamesPreviousPeriod: 165,
      groupsTotal: 326,
      directConversationsTotal: 1480,
      pendingReports: pendingCount,
      spamDetectedPeriod: 19,
      recalledMessagesPeriod: 64,
      uploadFilesTotal: 1284,
      uploadBytesTotal: String(428 * 1024 * 1024),
      revenuePeriod: 2950000,
      revenuePreviousPeriod: 2360000,
      revenueTotal: 14800000,
      paidOrdersPeriod: 18,
      activeBusinessSubscribers: 42,
    },
    series: slice.map((val, idx) => ({
      date: `2026-11-${String(Math.max(1, 18 - slice.length + idx + 1)).padStart(2, '0')}`,
      newUsers: Math.max(2, Math.round(val / 10)),
      messages: val * 12,
      calls: Math.max(1, Math.round(val / 3)),
      games: Math.max(1, Math.round(val / 5)),
      revenue: idx % 3 === 0 ? 59000 * Math.max(1, Math.round(val / 30)) : 0,
    })),
    breakdown: {
      messageTypes: {
        text: 14120,
        image: 2460,
        file: 680,
        voice: 520,
        location: 102,
        call: 412,
      },
      calls: {
        audio: 248,
        video: 164,
        completed: 336,
        missedOrRejected: 76,
        totalDurationSeconds: 94200,
        aiSummaries: 82,
      },
      aiJobs: {
        total: 645,
        completed: 638,
        chat: 310,
        summary: 145,
        replySuggestions: 190,
      },
      reports: {
        total: 48,
        open: pendingCount,
        reviewing: 2,
        resolved: 36,
        dismissed: 7,
        byTarget: {
          user: 9,
          message: 26,
          attachment: 8,
          call: 5,
          conversation: 0,
        },
      },
    },
  };
}

export const initialUsers: AdminUser[] = [
  {
    id: 'PP001',
    name: 'Nguyễn Minh Anh',
    email: 'minhanh@example.com',
    role: 'Thành viên',
    status: 'active',
    joined: '12/11/2026',
    color: 'peach',
  },
  {
    id: 'PP002',
    name: 'Trần Hoàng Nam',
    email: 'hoangnam@example.com',
    role: 'Thành viên',
    status: 'active',
    joined: '12/11/2026',
    color: 'sage',
  },
  {
    id: 'PP003',
    name: 'Lê Thảo Vy',
    email: 'thaovy@example.com',
    role: 'Quản trị viên',
    status: 'active',
    joined: '11/11/2026',
    color: 'lilac',
  },
  {
    id: 'PP004',
    name: 'Phạm Đức Huy',
    email: 'duchuy@example.com',
    role: 'Thành viên',
    status: 'blocked',
    joined: '10/11/2026',
    color: 'sand',
  },
  {
    id: 'PP005',
    name: 'Võ Ngọc Linh',
    email: 'ngoclinh@example.com',
    role: 'Thành viên',
    status: 'active',
    joined: '10/11/2026',
    color: 'peach',
  },
  {
    id: 'PP006',
    name: 'Đặng Gia Bảo',
    email: 'giabao@example.com',
    role: 'Thành viên',
    status: 'active',
    joined: '09/11/2026',
    color: 'sage',
  },
];

export const initialReports = [
  {
    id: 'BC001',
    name: 'Phạm Đức Huy',
    reason: 'Tin nhắn rác',
    detail: 'Gửi liên tiếp nội dung quảng cáo trong nhóm học tập.',
    priority: 'Cao',
    resolved: false,
  },
  {
    id: 'BC002',
    name: 'Trần Hoàng Nam',
    reason: 'Nội dung không phù hợp',
    detail: 'Người dùng yêu cầu xem xét ngôn từ trong cuộc trò chuyện.',
    priority: 'Vừa',
    resolved: false,
  },
  {
    id: 'BC003',
    name: 'Võ Ngọc Linh',
    reason: 'Giả mạo tài khoản',
    detail: 'Tên và ảnh đại diện bị báo cáo là trùng với người khác.',
    priority: 'Vừa',
    resolved: false,
  },
];
