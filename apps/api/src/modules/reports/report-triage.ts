import { analyzeMessageScamRisk } from '../messages/scam-shield';

export type TriagePriority = 'urgent' | 'high' | 'medium' | 'low';
export type TriageRecommendedAction =
  'block_user' | 'delete_and_warn' | 'warn_user' | 'dismiss_insufficient';

export interface ReportAiTriage {
  priority: TriagePriority;
  priorityLabel: string;
  score: number;
  categoryLabel: string;
  reasons: string[];
  recommendedAction: TriageRecommendedAction;
  recommendedActionLabel: string;
  suggestedResolution: string;
  source: 'instant' | 'gemini_multimodal';
  analyzedEvidenceImage?: boolean;
  analyzedAt?: string;
}

const PRIORITY_LABELS: Record<TriagePriority, string> = {
  urgent: 'Khẩn cấp',
  high: 'Ưu tiên cao',
  medium: 'Trung bình',
  low: 'Thấp',
};

const ACTION_LABELS: Record<TriageRecommendedAction, string> = {
  block_user: 'Đề xuất: Khóa tài khoản vi phạm',
  delete_and_warn: 'Đề xuất: Gỡ nội dung & Cảnh cáo',
  warn_user: 'Đề xuất: Xem xét nhắc nhở / Cảnh cáo',
  dismiss_insufficient:
    'Đề xuất: Chưa đủ bằng chứng — Bác bỏ nếu không xác minh được',
};

const PRESET_PREFIXES = [
  'Spam hoặc quảng cáo',
  'Quấy rối hoặc xúc phạm',
  'Lừa đảo hoặc giả mạo',
  'Nội dung không phù hợp',
  'Đe dọa hoặc bạo lực',
  'Khác',
];

function normalizeFolded(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

export function splitReportReason(rawReason: string): {
  presetCategory: string | null;
  userDetail: string;
} {
  const trimmed = (rawReason ?? '').trim();
  for (const preset of PRESET_PREFIXES) {
    if (trimmed.toLowerCase() === preset.toLowerCase()) {
      return { presetCategory: preset, userDetail: '' };
    }
    const prefix = `${preset}:`;
    if (trimmed.toLowerCase().startsWith(prefix.toLowerCase())) {
      return {
        presetCategory: preset,
        userDetail: trimmed.slice(prefix.length).trim(),
      };
    }
  }
  return { presetCategory: null, userDetail: trimmed };
}

export function hasConcreteReportDetail(rawReason: string): boolean {
  const { userDetail } = splitReportReason(rawReason ?? '');
  if (!userDetail) return false;
  const foldedDetail = normalizeFolded(userDetail);
  if (
    /\b(stk|so tai khoan|chuyen khoan|http|https|www\.|bit\.ly|t\.me|zalo\.me|otp|cccd|cmnd|ngan hang|\d{6,}|\d+\s*(k|tr|trieu|nghin|ngan|vnd|dong))\b/.test(
      foldedDetail,
    )
  ) {
    return true;
  }
  return userDetail.length >= 100;
}

export function enforceEvidenceScoreGuardrail(
  triage: ReportAiTriage,
  context: {
    targetType: string;
    reason: string;
    hasEvidenceImage: boolean;
    hasReportedMessage: boolean;
    subjectStats?: {
      totalReports?: number;
      openReports?: number;
      resolvedReports?: number;
    } | null;
  },
): ReportAiTriage {
  const hasObjectiveEvidence = Boolean(
    context.hasEvidenceImage ||
    context.hasReportedMessage ||
    triage.analyzedEvidenceImage ||
    context.targetType === 'attachment',
  );
  const resolvedCount = context.subjectStats?.resolvedReports ?? 0;
  const openCount = context.subjectStats?.openReports ?? 0;
  const hasHistoryRisk = resolvedCount >= 1 || openCount >= 2;
  if (hasObjectiveEvidence || hasHistoryRisk) {
    return triage;
  }
  const concrete = hasConcreteReportDetail(context.reason);
  const cappedScore = concrete ? Math.min(triage.score, 15) : 0;
  return {
    ...triage,
    priority: 'low',
    priorityLabel: PRIORITY_LABELS.low,
    score: cappedScore,
    recommendedAction: 'dismiss_insufficient',
    recommendedActionLabel: ACTION_LABELS.dismiss_insufficient,
  };
}

export function hydrateStoredAiTriage(
  raw: unknown,
): ReportAiTriage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const p = obj.priority as TriagePriority;
  const act = obj.recommendedAction as TriageRecommendedAction;
  if (
    !['urgent', 'high', 'medium', 'low'].includes(p) ||
    ![
      'block_user',
      'delete_and_warn',
      'warn_user',
      'dismiss_insufficient',
    ].includes(act) ||
    typeof obj.categoryLabel !== 'string' ||
    typeof obj.suggestedResolution !== 'string'
  ) {
    return undefined;
  }
  const parsedScore = Number(obj.score);
  const score = Number.isFinite(parsedScore)
    ? Math.max(0, Math.min(100, Math.round(parsedScore)))
    : 0;
  return {
    priority: p,
    priorityLabel: PRIORITY_LABELS[p],
    score,
    categoryLabel: obj.categoryLabel,
    reasons: Array.isArray(obj.reasons)
      ? obj.reasons.filter((r): r is string => typeof r === 'string')
      : [],
    recommendedAction: act,
    recommendedActionLabel: ACTION_LABELS[act],
    suggestedResolution: obj.suggestedResolution,
    source:
      obj.source === 'gemini_multimodal' ? 'gemini_multimodal' : 'instant',
    analyzedEvidenceImage: Boolean(obj.analyzedEvidenceImage),
    analyzedAt: typeof obj.analyzedAt === 'string' ? obj.analyzedAt : undefined,
  };
}

export function computeInstantReportTriage(input: {
  targetType: string;
  reason: string;
  snapshot?: Record<string, unknown> | null;
  subjectStats?: {
    totalReports: number;
    openReports: number;
    resolvedReports: number;
    status?: string;
  } | null;
}): ReportAiTriage {
  const hasEvidenceImage = Boolean(
    (input.snapshot?.evidenceImage &&
      typeof input.snapshot.evidenceImage === 'object') ||
    input.targetType === 'attachment',
  );
  const isReportedMessage =
    input.targetType === 'message' && typeof input.snapshot?.body === 'string';

  const cached = hydrateStoredAiTriage(input.snapshot?.aiAnalysis);
  if (cached) {
    return enforceEvidenceScoreGuardrail(cached, {
      targetType: input.targetType,
      reason: input.reason ?? '',
      hasEvidenceImage,
      hasReportedMessage: isReportedMessage,
      subjectStats: input.subjectStats,
    });
  }

  const { presetCategory, userDetail } = splitReportReason(input.reason ?? '');
  const foldedDetail = normalizeFolded(userDetail);
  const foldedPreset = normalizeFolded(presetCategory ?? '');
  const msgBody = isReportedMessage ? String(input.snapshot?.body ?? '') : '';
  const foldedMsgBody = normalizeFolded(msgBody);

  const resolvedCount = input.subjectStats?.resolvedReports ?? 0;
  const openCount = input.subjectStats?.openReports ?? 0;
  const totalCount = input.subjectStats?.totalReports ?? 0;
  const hasHistoryRisk = resolvedCount >= 1 || openCount >= 2;
  const hasObjectiveEvidence = hasEvidenceImage || isReportedMessage;

  const reasons: string[] = [];
  let score: number;
  let categoryLabel: string;
  let recommendedAction: TriageRecommendedAction;

  // CASE A: Reported Message — we have the actual verifiable text sent by the accused user!
  if (isReportedMessage) {
    const msgScam = analyzeMessageScamRisk(msgBody, null, {
      isStrangerRequest: true,
    });
    const hasSevereAbuseInMsg =
      /(?:\b(?:giet|chem|tong tien|tung anh nong|clip nong|khieu dam|du ma|dit me|con cho|do ngu)\b|(?:^|[^a-z0-9])18\+(?:$|[^a-z0-9]))/.test(
        foldedMsgBody,
      );

    if (msgScam.suspicious && msgScam.severity === 'high') {
      score = 86;
      categoryLabel = msgScam.categoryLabel;
      reasons.push(
        `Tin nhắn gốc được hệ thống trích xuất có dấu hiệu rủi ro cao: ${msgScam.reasons[0] ?? 'nghi lừa đảo/chiếm đoạt'}.`,
      );
      recommendedAction = 'block_user';
    } else if (hasSevereAbuseInMsg) {
      score = 78;
      categoryLabel = 'Tin nhắn đe dọa / Xúc phạm nghiêm trọng';
      reasons.push(
        'Nội dung tin nhắn gốc chứa ngôn từ đe dọa, bạo lực hoặc xúc phạm nặng.',
      );
      recommendedAction = 'delete_and_warn';
    } else if (msgScam.suspicious) {
      score = 66;
      categoryLabel = msgScam.categoryLabel;
      reasons.push(
        msgScam.reasons[0] ??
          'Nội dung tin nhắn gốc có dấu hiệu spam hoặc liên kết đáng ngờ.',
      );
      recommendedAction = 'delete_and_warn';
    } else {
      score = 5;
      categoryLabel = 'Tin nhắn gốc chưa thấy dấu hiệu vi phạm rõ';
      reasons.push(
        'Bản chụp tin nhắn gốc chưa phát hiện mẫu lừa đảo, link độc hại hay từ khóa bạo lực.',
      );
      recommendedAction = 'dismiss_insufficient';
    }
  } else {
    // CASE B: User / Call / Attachment report — evaluate reporter's free-text detail separately from dropdown preset!
    const detailHasConcreteFacts = hasConcreteReportDetail(input.reason ?? '');
    const allegationSevere =
      /\b(lua dao|gia mao|de doa|bao luc)\b/.test(foldedPreset) ||
      /(?:\b(?:lua dao|chiem doat|chuyen khoan|ma otp|gia mao|tong tien|de doa|khieu dam)\b|(?:^|[^a-z0-9])18\+(?:$|[^a-z0-9]))/.test(
        foldedDetail,
      );
    const allegationModerate =
      /\b(quay roi|xuc pham|spam|quang cao|khong phu hop)\b/.test(
        foldedPreset,
      ) ||
      /\b(quay roi|lam phien|xuc pham|chui|spam|quang cao)\b/.test(
        foldedDetail,
      );

    if (!hasObjectiveEvidence && !hasHistoryRisk) {
      // CRITICAL ANTI-FALSE-REPORT GUARD:
      // 1-sided claim with ZERO screenshot/attachment evidence and ZERO prior/corroborated reports!
      if (!detailHasConcreteFacts) {
        score = 0;
        categoryLabel = 'Tố cáo một phía · Không có bằng chứng';
        reasons.push(
          userDetail
            ? `Mô tả của người báo cáo còn ngắn/cảm tính ("${userDetail.slice(0, 60)}${userDetail.length > 60 ? '…' : ''}"), chưa nêu tình tiết hay bằng chứng cụ thể.`
            : 'Người báo cáo chỉ chọn danh mục mẫu, không ghi mô tả chi tiết sự việc.',
        );
        reasons.push(
          'Không có hình ảnh bằng chứng hoặc tin nhắn gốc xác thực (0 điểm bằng chứng).',
        );
        reasons.push(
          'Tài khoản bị báo cáo chưa có lịch sử vi phạm (0 vi phạm trước đó).',
        );
        recommendedAction = 'dismiss_insufficient';
      } else {
        score = allegationSevere ? 15 : 10;
        categoryLabel = 'Cần xác minh thêm · Thiếu ảnh bằng chứng';
        reasons.push(
          'Người báo cáo có mô tả tình tiết cụ thể nhưng chưa đính kèm ảnh chụp màn hình bằng chứng.',
        );
        reasons.push(
          'Tài khoản bị báo cáo chưa có tiền sử vi phạm hay báo cáo trùng lặp từ người khác.',
        );
        recommendedAction = 'dismiss_insufficient';
      }
    } else if (hasEvidenceImage) {
      // Reporter DID attach visual screenshot / image attachment!
      if (allegationSevere) {
        score = detailHasConcreteFacts ? 76 : 68;
        categoryLabel = /\b(de doa|bao luc)\b/.test(foldedPreset)
          ? 'Nghi vấn đe dọa / Bạo lực (Có ảnh bằng chứng)'
          : 'Nghi vấn lừa đảo / Giả mạo (Có ảnh bằng chứng)';
        reasons.push(
          'Người báo cáo đã đính kèm ảnh bằng chứng — hệ thống tự động đối chiếu nội dung ảnh bằng Gemini AI.',
        );
        recommendedAction =
          input.targetType === 'attachment' ? 'delete_and_warn' : 'warn_user';
      } else if (allegationModerate) {
        score = 55;
        categoryLabel = 'Phản ánh vi phạm (Có ảnh bằng chứng)';
        reasons.push(
          'Đã có hình ảnh bằng chứng đính kèm để Quản trị viên và AI đối chiếu trực quan.',
        );
        recommendedAction =
          input.targetType === 'attachment' ? 'delete_and_warn' : 'warn_user';
      } else {
        score = 45;
        categoryLabel = 'Báo cáo kèm hình ảnh cần đối chiếu';
        reasons.push('Có tệp hình ảnh bằng chứng đính kèm.');
        recommendedAction = 'warn_user';
      }
    } else {
      // No image on this specific report, BUT hasHistoryRisk is true (repeat offender or multi-user reports)!
      score = allegationSevere ? 58 : 48;
      categoryLabel = allegationSevere
        ? 'Tố cáo nghiêm trọng từ nhiều nguồn / Tái phạm'
        : 'Tài khoản bị nhiều người dùng phản ánh';
      reasons.push(
        'Báo cáo riêng lẻ này chưa kèm ảnh, nhưng tài khoản có dấu hiệu bị tố cáo lặp lại hoặc từng vi phạm.',
      );
      recommendedAction = 'warn_user';
    }
  }

  // Escalate based on objective subject history (corroboration & repeat offenses)
  if (resolvedCount >= 1) {
    score += Math.min(22, resolvedCount * 12);
    reasons.push(
      `Tài khoản tái phạm: đã từng bị xác nhận ${resolvedCount} vi phạm trước đó.`,
    );
    if (hasObjectiveEvidence || resolvedCount >= 2 || openCount >= 2) {
      recommendedAction = 'block_user';
    }
  }
  if (openCount >= 2) {
    score += Math.min(18, (openCount - 1) * 9);
    reasons.push(
      `Có sự trùng khớp từ nhiều nguồn: đang có ${openCount} báo cáo chờ xử lý cùng nhắm vào tài khoản này.`,
    );
    if (openCount >= 3 && score >= 75) {
      recommendedAction = 'block_user';
    }
  } else if (totalCount >= 3 && resolvedCount === 0 && hasObjectiveEvidence) {
    score += 6;
    reasons.push(`Tài khoản đã bị phản ánh tổng cộng ${totalCount} lần.`);
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const priority: TriagePriority =
    score >= 82
      ? 'urgent'
      : score >= 64
        ? 'high'
        : score >= 40
          ? 'medium'
          : 'low';

  const suggestedResolution =
    recommendedAction === 'block_user'
      ? `Xác nhận vi phạm qua bằng chứng và lịch sử tài khoản (${categoryLabel.toLowerCase()}) — Đã khóa tài khoản.`
      : recommendedAction === 'delete_and_warn'
        ? `Xác nhận nội dung vi phạm (${categoryLabel.toLowerCase()}) — Đã gỡ nội dung và nhắc nhở cảnh cáo.`
        : recommendedAction === 'dismiss_insufficient'
          ? 'Báo cáo một phía chưa kèm hình ảnh bằng chứng xác thực và tài khoản chưa có lịch sử vi phạm — Chưa đủ cơ sở xử lý.'
          : `Đã kiểm tra bằng chứng phản ánh (${categoryLabel.toLowerCase()}) và nhắc nhở tài khoản tuân thủ quy tắc cộng đồng.`;

  return {
    priority,
    priorityLabel: PRIORITY_LABELS[priority],
    score,
    categoryLabel,
    reasons: reasons.slice(0, 4),
    recommendedAction,
    recommendedActionLabel: ACTION_LABELS[recommendedAction],
    suggestedResolution,
    source: 'instant',
    analyzedEvidenceImage: false,
  };
}
