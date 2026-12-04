export const groupInfoSections = [
  ['members', 'Thành viên'],
  ['invite', 'Mời vào nhóm'],
  ['settings', 'Tùy chỉnh nhóm'],
  ['privacy', 'Quyền riêng tư và lịch sử'],
] as const;
export type GroupInfoSection = (typeof groupInfoSections)[number][0];
