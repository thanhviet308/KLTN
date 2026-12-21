export type AdminSection =
  'overview' | 'users' | 'business' | 'cloud' | 'reports' | 'activity';

export const sections: {
  id: AdminSection;
  label: string;
  description: string;
}[] = [
  {
    id: 'overview',
    label: 'Tổng quan',
    description:
      'Thống kê vận hành thời gian thực, phân tích lưu lượng và xuất báo cáo hệ thống.',
  },
  {
    id: 'users',
    label: 'Người dùng',
    description:
      'Quản lý tài khoản, phân quyền quản trị, tra cứu hồ sơ và xuất danh sách.',
  },
  {
    id: 'business',
    label: 'Doanh thu & Hóa đơn',
    description:
      'Báo cáo tổng doanh thu PingPong (Business & Cloud), đối soát giao dịch SePay, xuất CSV và in hóa đơn.',
  },
  {
    id: 'cloud',
    label: 'PingPong Cloud',
    description:
      'Quản lý gói dịch vụ, đăng ký, giao dịch và dung lượng cá nhân.',
  },
  {
    id: 'reports',
    label: 'Báo cáo vi phạm',
    description:
      'Tiếp nhận, đối chiếu bằng chứng và xử lý báo cáo vi phạm cộng đồng.',
  },
  {
    id: 'activity',
    label: 'Nhật ký & Tuân thủ',
    description:
      'Xem lịch sử thao tác của quản trị viên, xuất hồ sơ người dùng hoặc dọn dữ liệu cũ.',
  },
];

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  role: string;
  status: 'active' | 'blocked';
  joined: string;
  color: string;
}

export { initialReports, initialUsers } from './admin-demo';
