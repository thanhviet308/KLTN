export type ScamCategory =
  | 'otp_credential'
  | 'financial_scam'
  | 'job_scam'
  | 'phishing_link'
  | 'spam_promo'
  | 'clean';

export type ScamSeverity = 'low' | 'medium' | 'high';

export interface ScamShieldAssessment {
  suspicious: boolean;
  score: number;
  model: string;
  severity: ScamSeverity;
  category: ScamCategory;
  categoryLabel: string;
  reasons: string[];
  safetyTip: string;
}

interface RuleSignal {
  category: Exclude<ScamCategory, 'clean'>;
  weight: number;
  reason: string;
}

const CATEGORY_LABELS: Record<ScamCategory, string> = {
  otp_credential: 'Nguy cơ chiếm đoạt tài khoản / Mã OTP',
  financial_scam: 'Dấu hiệu lừa đảo tài chính / Chuyển khoản',
  job_scam: 'Tuyển dụng / Nhiệm vụ hoa hồng đáng ngờ',
  phishing_link: 'Liên kết lạ / Giả mạo xác minh',
  spam_promo: 'Tin nhắn rác / Quảng cáo phát tán',
  clean: 'Chưa phát hiện dấu hiệu bất thường',
};

const SAFETY_TIPS: Record<ScamCategory, string> = {
  otp_credential:
    'Tuyệt đối không cung cấp mã OTP, mật khẩu, mã PIN hoặc ảnh chụp CCCD cho bất kỳ ai qua tin nhắn.',
  financial_scam:
    'Hãy gọi điện hoặc gọi video xác minh trực tiếp chính chủ trước khi chuyển khoản, cho vay hoặc đầu tư.',
  job_scam:
    'Cảnh giác với lời mời làm cộng tác viên chốt đơn, nạp tiền làm nhiệm vụ hoặc nhận hoa hồng qua link lạ.',
  phishing_link:
    'Không bấm vào đường dẫn rút gọn, tên miền lạ hoặc đăng nhập tài khoản ngân hàng/mạng xã hội trên trang ngoài.',
  spam_promo:
    'Tin nhắn có mẫu quảng cáo phát tán tự động. Bạn có thể xóa tin nhắn chờ hoặc báo cáo nếu bị làm phiền.',
  clean:
    'Vẫn nên cẩn trọng khi chia sẻ thông tin cá nhân hoặc giao dịch tiền bạc với người chưa quen biết.',
};

function normalizeFolded(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase();
}

function extractUrls(raw: string): string[] {
  const matches = raw.match(
    /\b(?:https?:\/\/|www\.)[^\s<>()"]+|\b(?:bit\.ly|tinyurl\.com|t\.me|zalo\.me|cutt\.ly|rb\.gy|shorturl\.at|is\.gd)\/[^\s<>()"]+/gi,
  );
  return matches ? [...new Set(matches.slice(0, 8))] : [];
}

function evaluateRuleSignals(rawText: string): RuleSignal[] {
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();
  const folded = normalizeFolded(trimmed);
  const urls = extractUrls(trimmed);
  const signals: RuleSignal[] = [];

  // 1. OTP / Password / Account takeover
  if (
    /\b(ma otp|otp|ma xac minh|ma xac thuc|mat khau|password|passcode|ma pin|cccd|cmnd)\b/.test(
      folded,
    ) &&
    /\b(gui|cho|nhap|cung cap|xac nhan|xac minh|doc|chup|kiem tra|cap nhat|khoa tai khoan)\b/.test(
      folded,
    )
  ) {
    signals.push({
      category: 'otp_credential',
      weight: 0.88,
      reason: 'Yêu cầu cung cấp mã OTP, mật khẩu hoặc thông tin định danh.',
    });
  } else if (
    /\b(tai khoan cua ban sap bi khoa|xac minh tai khoan ngay|dang nhap lai de tranh khoa|verify your account|account suspended)\b/.test(
      folded,
    )
  ) {
    signals.push({
      category: 'otp_credential',
      weight: 0.82,
      reason: 'Giả mạo thông báo khóa tài khoản để thúc ép xác minh khẩn cấp.',
    });
  }

  // 2. Financial scam / Emergency money transfer / Crypto / Prize fee
  if (
    /\b(chuyen khoan|muon tien|vay nong|chuyen gap|ung truoc|stk|so tai khoan|qr ngan hang)\b/.test(
      folded,
    ) &&
    /\b(gap|khan cap|ngay bay gio|dang cap cuu|ket tien|tra ngay|hoan lai|lai suat|hoa hong)\b/.test(
      folded,
    )
  ) {
    signals.push({
      category: 'financial_scam',
      weight: 0.84,
      reason: 'Thúc giục chuyển khoản hoặc vay mượn tiền trong tình huống gấp.',
    });
  }
  if (
    /\b(trung thuong|nhan thuong|qua tang tri gia|hoan tien|phi nhan qua|dong phi ho so|dau tu sinh loi|loi nhuan cam ket|san tien ao|keo lenh|x2 tai khoan)\b/.test(
      folded,
    )
  ) {
    signals.push({
      category: 'financial_scam',
      weight: 0.83,
      reason:
        'Hứa hẹn trúng thưởng, hoàn tiền hoặc đầu tư cam kết lợi nhuận bất thường.',
    });
  }

  // 3. Job / Task scam (CTV chốt đơn, việc nhẹ lương cao)
  if (
    /\b(tuyen ctv|cong tac vien|viec nhe luong cao|lam tai nha|chot don|tang tuong tac|xem video nhan tien|tha tim nhan hoa hong|lam nhiem vu)\b/.test(
      folded,
    ) &&
    /\b(thu nhap|hoa hong|ngay|0d|khong coc|rut tien|zalo|telegram|t\.me|dang ky)\b/.test(
      folded,
    )
  ) {
    signals.push({
      category: 'job_scam',
      weight: 0.85,
      reason:
        'Mẫu tin tuyển cộng tác viên làm nhiệm vụ / hưởng hoa hồng phổ biến trong lừa đảo trực tuyến.',
    });
  }

  // 4. Suspicious / Shortened / IP / Punycode URLs
  if (urls.length > 0) {
    const hasShortener = urls.some((u) =>
      /\b(bit\.ly|tinyurl\.com|cutt\.ly|rb\.gy|shorturl\.at|is\.gd|t\.me)\b/i.test(
        u,
      ),
    );
    const hasSuspiciousHost = urls.some(
      (u) =>
        /https?:\/\/\d{1,3}(?:\.\d{1,3}){3}/i.test(u) ||
        /xn--/i.test(u) ||
        /\.(?:top|xyz|click|vip|work|loan|win|shop|buzz)(?:\/|$)/i.test(u),
    );
    if (hasSuspiciousHost) {
      signals.push({
        category: 'phishing_link',
        weight: 0.84,
        reason:
          'Chứa đường dẫn tên miền lạ, địa chỉ IP trực tiếp hoặc ký tự giả mạo (Punycode).',
      });
    } else if (
      hasShortener &&
      /\b(nhan|bam|click|binh chon|dang nhap|xac minh|qua|thuong|tien|ho tro|link)\b/.test(
        folded,
      )
    ) {
      signals.push({
        category: 'phishing_link',
        weight: 0.78,
        reason:
          'Chứa liên kết rút gọn/chuyển hướng đi kèm lời mời bấm link xác minh hoặc nhận thưởng.',
      });
    } else if (
      urls.length >= 2 ||
      /\b(binh chon cho be|bau chon|dang nhap nhan qua|click link)\b/.test(
        folded,
      )
    ) {
      signals.push({
        category: 'phishing_link',
        weight: 0.74,
        reason:
          'Gửi nhiều liên kết ngoài hoặc mẫu tin dụ bấm link bình chọn/đăng nhập.',
      });
    }
  }

  // 5. Generic spam / Casino / Illegal lending promo
  if (
    /\b(nohu|tai xiu|nha cai|ca cuoc|vay nhanh khong the chap|giai ngan trong 5 phut|tang code tan thu|khuyen mai nạp dau)\b/.test(
      folded,
    ) ||
    (/\b(free money|winner|claim your prize|urgent wire transfer|crypto giveaway)\b/.test(
      lower,
    ) &&
      trimmed.length > 15)
  ) {
    signals.push({
      category: 'spam_promo',
      weight: 0.86,
      reason:
        'Nội dung quảng cáo cờ bạc, tín dụng đen hoặc phát tán rác tự động.',
    });
  }

  return signals;
}

export function analyzeMessageScamRisk(
  rawText: string | null | undefined,
  mlPrediction?: {
    label: boolean;
    score: number;
    model: string;
  } | null,
  options?: { isStrangerRequest?: boolean },
): ScamShieldAssessment {
  const text = (rawText ?? '').trim();
  const signals = evaluateRuleSignals(text);
  const strangerBoost = options?.isStrangerRequest ? 0.06 : 0;

  let ruleScore = 0;
  if (signals.length > 0) {
    const sorted = [...signals].sort((a, b) => b.weight - a.weight);
    ruleScore = sorted[0]!.weight;
    for (let i = 1; i < sorted.length; i++) {
      ruleScore += (1 - ruleScore) * sorted[i]!.weight * 0.35;
    }
    ruleScore = Math.min(0.98, ruleScore + strangerBoost);
  } else if (options?.isStrangerRequest && extractUrls(text).length > 0) {
    ruleScore = 0.58;
    signals.push({
      category: 'phishing_link',
      weight: 0.58,
      reason:
        'Người lạ chưa kết bạn gửi đường dẫn bên ngoài ngay trong tin nhắn chờ.',
    });
  }

  const mlScore =
    mlPrediction && Number.isFinite(mlPrediction.score)
      ? Math.max(0, Math.min(1, mlPrediction.score))
      : null;
  const mlSuspicious = Boolean(mlPrediction?.label);

  const combinedScore =
    mlScore !== null
      ? signals.length > 0
        ? Math.min(0.99, Math.max(ruleScore, mlScore * 0.65 + ruleScore * 0.45))
        : mlScore
      : ruleScore;

  const suspicious =
    mlSuspicious ||
    signals.some((s) => s.weight >= 0.72) ||
    (options?.isStrangerRequest === true && combinedScore >= 0.55) ||
    combinedScore >= 0.7;

  const primaryCategory: ScamCategory = suspicious
    ? (signals.sort((a, b) => b.weight - a.weight)[0]?.category ??
      (extractUrls(text).length > 0 ? 'phishing_link' : 'spam_promo'))
    : 'clean';

  const reasons = suspicious
    ? signals.length > 0
      ? [...new Set(signals.map((s) => s.reason))].slice(0, 3)
      : [
          'Mô hình học máy phát hiện cấu trúc từ vựng tương đồng với tin nhắn rác hoặc lừa đảo.',
        ]
    : [];

  const severity: ScamSeverity = !suspicious
    ? 'low'
    : combinedScore >= 0.8 || primaryCategory === 'otp_credential'
      ? 'high'
      : 'medium';

  const modelName = mlPrediction?.model
    ? signals.length > 0
      ? `${mlPrediction.model}+shield-v1`
      : mlPrediction.model
    : 'pingpong-shield-v1';

  return {
    suspicious,
    score: Math.round(combinedScore * 100) / 100,
    model: modelName,
    severity,
    category: primaryCategory,
    categoryLabel: CATEGORY_LABELS[primaryCategory],
    reasons,
    safetyTip: SAFETY_TIPS[primaryCategory],
  };
}
