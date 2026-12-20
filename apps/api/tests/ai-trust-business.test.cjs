const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
process.env.MESSAGE_ENCRYPTION_KEYS =
  process.env.MESSAGE_ENCRYPTION_KEYS || `1:${'18'.repeat(32)}`;

const {
  analyzeMessageScamRisk,
} = require('../dist/modules/messages/scam-shield');
const {
  predictEmbeddedLinearSvm,
} = require('../dist/modules/messages/linear-svm-classifier');
const {
  SpamDetectionService,
} = require('../dist/modules/messages/spam-detection.service');
const {
  computeInstantReportTriage,
  hydrateStoredAiTriage,
} = require('../dist/modules/reports/report-triage');
const { ReportsService } = require('../dist/modules/reports/reports.service');
const {
  BusinessService,
} = require('../dist/modules/business/business.service');
const {
  composeBusinessReceptionistReply,
  decodeStoredAutoReplyBody,
  encodeStoredAutoReplyBody,
  loadAutoReplyConfig,
  saveAutoReplyConfig,
  shouldTriggerAutoReply,
} = require('../dist/modules/business/business-auto-reply');

test('Hybrid Scam Shield classifies OTP phishing, CTV job scams, urgent transfers, stranger links, and clean greetings', async () => {
  const otp = analyzeMessageScamRisk(
    'Tài khoản của bạn sắp bị khóa, gửi ngay mã OTP 6 số để xác minh!',
  );
  assert.equal(otp.suspicious, true);
  assert.equal(otp.category, 'otp_credential');
  assert.equal(otp.severity, 'high');
  assert.ok(otp.reasons.length >= 1);

  const job = analyzeMessageScamRisk(
    'Tuyển CTV làm nhiệm vụ thả tim nhận hoa hồng 500k/ngày qua Telegram, rút tiền ngay!',
  );
  assert.equal(job.suspicious, true);
  assert.equal(job.category, 'job_scam');

  const money = analyzeMessageScamRisk(
    'Mình đang cấp cứu kẹt tiền gấp, chuyển khoản giúp mình 3 triệu vào số tài khoản này tối mình hoàn lại ngay.',
  );
  assert.equal(money.suspicious, true);
  assert.equal(money.category, 'financial_scam');

  const strangerLink = analyzeMessageScamRisk(
    'Xem hồ sơ ở đây nhé https://example-promo.com/invite',
    null,
    { isStrangerRequest: true },
  );
  assert.equal(strangerLink.suspicious, true);
  assert.equal(strangerLink.category, 'phishing_link');

  const clean = analyzeMessageScamRisk(
    'Chào bạn, mình cùng nhóm đồ án môn Lập trình mạng, chiều nay họp lúc 15h nhé!',
    null,
    { isStrangerRequest: true },
  );
  assert.equal(clean.suspicious, false);
  assert.equal(clean.category, 'clean');

  // Embedded self-trained Linear SVM runs in-process without Python/SPAM_DETECTION_URL
  const bankPhishSvm = predictEmbeddedLinearSvm(
    'Thông báo từ VIETINBANK: vui lòng đăng nhập vào vietinbamk.com ngay để xác thực tránh khóa tài khoản',
  );
  assert.equal(bankPhishSvm.label, true);
  assert.equal(bankPhishSvm.model, 'Linear SVM');

  const casualChatSvm = predictEmbeddedLinearSvm(
    'Alo tối nay ăn cơm chưa bạn ơi, chiều họp nhóm khóa luận nhé!',
  );
  assert.equal(casualChatSvm.label, false);

  const detector = new SpamDetectionService({ get: () => undefined });
  const livePred = await detector.predict(
    'Tai khoan ACB cua ban dang giao dich la, vui long dang nhap https://acb.i-pay.vip de huy giao dich',
  );
  assert.equal(livePred.label, true);
  assert.ok(livePred.model.includes('Linear SVM'));

  const cleanPred = await detector.predict('Ok cảm ơn bạn nhiều nha!');
  assert.equal(cleanPred.label, false);
});

test('AI Report Triage scores urgent repeat-offender scams, low-evidence complaints, and multimodal Gemini evidence analysis', async () => {
  const urgent = computeInstantReportTriage({
    targetType: 'user',
    reason: 'Giả mạo lừa đảo yêu cầu chuyển khoản và lấy mã OTP của mình',
    snapshot: { evidenceImage: { fileName: 'proof.webp' } },
    subjectStats: { totalReports: 4, openReports: 2, resolvedReports: 1 },
  });
  assert.equal(urgent.priority, 'urgent');
  assert.equal(urgent.recommendedAction, 'block_user');
  assert.ok(urgent.score >= 85);

  const vague = computeInstantReportTriage({
    targetType: 'user',
    reason: 'Không thích',
    snapshot: {},
    subjectStats: { totalReports: 1, openReports: 1, resolvedReports: 0 },
  });
  assert.equal(vague.priority, 'low');
  assert.equal(vague.score, 0);
  assert.equal(vague.recommendedAction, 'dismiss_insufficient');

  // Unsubstantiated preset category ("Đe dọa hoặc bạo lực: Tôi sợ hãi quá") with ZERO screenshot and 0 prior violations must score 0/100!
  const unverifiedPreset = computeInstantReportTriage({
    targetType: 'user',
    reason: 'Đe dọa hoặc bạo lực: Tôi sợ hãi quá',
    snapshot: { displayName: 'Thịnh Nguyễn' },
    subjectStats: { totalReports: 1, openReports: 1, resolvedReports: 0 },
  });
  assert.equal(unverifiedPreset.priority, 'low');
  assert.equal(unverifiedPreset.score, 0);
  assert.equal(unverifiedPreset.recommendedAction, 'dismiss_insufficient');

  // Detailed one-sided claim without screenshot stays conservative (10-15/100, low priority)
  const detailedNoProof = computeInstantReportTriage({
    targetType: 'user',
    reason:
      'Lừa đảo hoặc giả mạo: Người này nhắn yêu cầu chuyển khoản vào số tài khoản 1903888123456',
    snapshot: { displayName: 'Thịnh Nguyễn' },
    subjectStats: { totalReports: 1, openReports: 1, resolvedReports: 0 },
  });
  assert.equal(detailedNoProof.priority, 'low');
  assert.equal(detailedNoProof.score, 15);
  assert.equal(detailedNoProof.recommendedAction, 'dismiss_insufficient');

  // Legacy cached Gemini aiAnalysis with inflated 25/100 on a zero-evidence report is clamped down to 0/100
  const staleCachedZeroEvidence = computeInstantReportTriage({
    targetType: 'user',
    reason: 'Nội dung không phù hợp',
    snapshot: {
      displayName: 'Thịnh Nguyễn',
      aiAnalysis: {
        priority: 'low',
        score: 25,
        categoryLabel: 'Nội dung không phù hợp',
        reasons: [
          'Báo cáo không có hình ảnh bằng chứng đính kèm',
          'Không có trích đoạn tin nhắn vi phạm cụ thể',
          'Lịch sử tài khoản chưa ghi nhận vi phạm trước đó',
        ],
        recommendedAction: 'dismiss_insufficient',
        suggestedResolution: 'Không đủ bằng chứng xác định vi phạm.',
        source: 'gemini_multimodal',
        analyzedEvidenceImage: false,
      },
    },
    subjectStats: { totalReports: 1, openReports: 1, resolvedReports: 0 },
  });
  assert.equal(staleCachedZeroEvidence.priority, 'low');
  assert.equal(staleCachedZeroEvidence.score, 0);
  assert.equal(staleCachedZeroEvidence.source, 'gemini_multimodal');
  assert.equal(
    staleCachedZeroEvidence.recommendedAction,
    'dismiss_insufficient',
  );

  // Emotional venting (50+ chars) without concrete facts or evidence still scores 0/100
  const emotionalNoFacts = computeInstantReportTriage({
    targetType: 'user',
    reason:
      'Quấy rối hoặc xúc phạm: Người này làm tôi cảm thấy rất khó chịu và sợ hãi quá luôn đó',
    snapshot: { displayName: 'Thịnh Nguyễn' },
    subjectStats: { totalReports: 1, openReports: 1, resolvedReports: 0 },
  });
  assert.equal(emotionalNoFacts.score, 0);

  // Benign extracted message with no signals stays very low (5/100)
  const benignMsg = computeInstantReportTriage({
    targetType: 'message',
    reason: 'Spam hoặc quảng cáo',
    snapshot: { body: 'Chiều nay mấy giờ đi ăn cơm vậy?' },
    subjectStats: { totalReports: 1, openReports: 1, resolvedReports: 0 },
  });
  assert.equal(benignMsg.priority, 'low');
  assert.equal(benignMsg.score, 5);

  // Stored score of 0 must be preserved (never coerced to 50 via falsy fallback)
  const hydratedZero = hydrateStoredAiTriage({
    priority: 'low',
    score: 0,
    categoryLabel: 'Tố cáo một phía · Không có bằng chứng',
    reasons: ['Không có bằng chứng'],
    recommendedAction: 'dismiss_insufficient',
    suggestedResolution: 'Không đủ cơ sở xử lý.',
    source: 'gemini_multimodal',
  });
  assert.equal(hydratedZero.score, 0);

  // Deep Multimodal AI analysis reads attached evidence screenshot without querying private chats
  const reportRow = {
    id: '10000000-0000-4000-8000-000000000055',
    reporterId: '10000000-0000-4000-8000-000000000010',
    targetType: 'user',
    targetId: '10000000-0000-4000-8000-000000000020',
    reportedUserId: '10000000-0000-4000-8000-000000000020',
    reason: 'Dụ bấm link giả mạo ngân hàng trong ảnh chụp màn hình',
    status: 'open',
    snapshot: {
      evidenceImage: {
        objectKey: 'ev-key-1',
        fileName: 'evidence.png',
        mimeType: 'image/png',
        size: '1024',
      },
    },
  };
  let savedRow = null;
  let capturedAiInput = null;
  const builder = {
    addSelect: () => builder,
    where: () => builder,
    getOne: async () => reportRow,
  };
  const repo = {
    findOneBy: async () => reportRow,
    createQueryBuilder: () => builder,
    save: async (r) => {
      savedRow = r;
      return r;
    },
  };
  const service = new ReportsService(
    {
      getRepository: () => repo,
      query: async () => [
        { totalReports: 2, openReports: 2, resolvedReports: 0 },
      ],
    },
    {},
    {
      available: () => true,
      analyzeModerationReport: async (input) => {
        capturedAiInput = input;
        return {
          priority: 'urgent',
          score: 94,
          categoryLabel: 'Giả mạo ngân hàng qua ảnh bằng chứng',
          reasons: [
            'Ảnh chụp bằng chứng hiển thị đường dẫn giả mạo trang đăng nhập ngân hàng.',
            'Tài khoản đang có 2 báo cáo chờ xử lý.',
          ],
          recommendedAction: 'block_user',
          suggestedResolution:
            'Xác nhận hành vi phát tán link giả mạo ngân hàng qua bằng chứng hình ảnh — Đã khóa tài khoản.',
        };
      },
    },
    {
      readBuffer: async () => Buffer.from('fake-png-bytes'),
    },
  );

  const analyzed = await service.analyzeWithAi(
    { id: 'admin-1', role: 'admin' },
    reportRow.id,
  );
  assert.equal(analyzed.aiTriage.source, 'gemini_multimodal');
  assert.equal(analyzed.aiTriage.analyzedEvidenceImage, true);
  assert.equal(analyzed.aiTriage.priority, 'urgent');
  assert.ok(capturedAiInput.evidenceImage.base64.length > 0);
  assert.ok(savedRow.snapshot.aiAnalysis);
});

test('Business Pro 24/7 AI Receptionist persists encrypted knowledge base and answers customer inquiries', async () => {
  // Plain legacy string remains plain when AI fields are empty
  const plainEncoded = encodeStoredAutoReplyBody({
    body: 'Hiện shop đang nghỉ.',
    aiEnabled: false,
    businessName: '',
    knowledgeBase: '',
  });
  assert.equal(plainEncoded, 'Hiện shop đang nghỉ.');
  assert.equal(decodeStoredAutoReplyBody(plainEncoded).aiEnabled, false);

  // V2 structured envelope round-trips through encrypted DB column
  let storedRow = null;
  const mockDb = {
    query: async (sql, params) => {
      if (sql.includes('FROM business_orders')) return [{ rank: 2 }];
      if (sql.includes('MERGE INTO business_auto_replies')) {
        storedRow = {
          enabled: params[1],
          mode: params[2],
          startMinute: params[3],
          endMinute: params[4],
          timezoneOffset: params[5],
          cooldownHours: params[6],
          body: params[7],
        };
        return [];
      }
      if (sql.includes('FROM business_auto_replies')) {
        return storedRow ? [storedRow] : [];
      }
      return [];
    },
  };

  const view = await saveAutoReplyConfig(mockDb, 'pro-owner', {
    enabled: true,
    mode: 'outside_hours',
    startTime: '08:00',
    endTime: '18:00',
    timezoneOffset: 420,
    cooldownHours: 6,
    body: 'Xin chào! Shop sẽ phản hồi sớm nhất.',
    aiEnabled: true,
    businessName: 'Tiệm Cà Phê Mộc',
    knowledgeBase:
      '- Bạc xỉu đá: 35.000đ, Trà đào cam sả: 42.000đ.\n- Địa chỉ: 45 Lê Lợi, Quận 1.\n- Giao hàng miễn phí bán kính 3km.',
  });
  assert.equal(view.aiEnabled, true);
  assert.equal(view.businessName, 'Tiệm Cà Phê Mộc');

  const loaded = await loadAutoReplyConfig(mockDb, 'pro-owner');
  assert.equal(loaded.aiEnabled, true);
  assert.equal(loaded.businessName, 'Tiệm Cà Phê Mộc');
  assert.ok(loaded.knowledgeBase.includes('35.000đ'));

  // Deterministic offline fallback answers accurately from knowledge base when Gemini is unavailable
  const fallbackAnswer = await composeBusinessReceptionistReply({
    config: loaded,
    customerName: 'Minh',
    incomingText: 'Shop ơi bạc xỉu giá bao nhiêu tiền ạ?',
    aiProvider: { available: () => false },
  });
  assert.equal(fallbackAnswer.aiGenerated, true);
  assert.ok(fallbackAnswer.body.includes('35.000đ'));
  assert.ok(fallbackAnswer.body.includes('Tiệm Cà Phê Mộc'));
  assert.match(fallbackAnswer.body, /\n\n• Bạc xỉu đá: 35\.000đ/);

  // Uses Gemini provider when available
  const geminiAnswer = await composeBusinessReceptionistReply({
    config: loaded,
    customerName: 'Minh',
    incomingText: 'Shop ở địa chỉ nào vậy?',
    aiProvider: {
      available: () => true,
      generateBusinessAutoReply: async () => ({
        reply:
          'Chào Minh! Tiệm Cà Phê Mộc ở 45 Lê Lợi, Quận 1 và có giao miễn phí trong 3km nhé.',
      }),
    },
  });
  assert.equal(geminiAnswer.aiGenerated, true);
  assert.ok(geminiAnswer.body.includes('45 Lê Lợi'));
});

test('AI receptionist respects the master switch and local opening and closing times', () => {
  const config = {
    enabled: true,
    aiEnabled: true,
    mode: 'outside_hours',
    startMinute: 480,
    endMinute: 570,
    timezoneOffset: 420,
  };
  for (const [time, outside] of [
    ['07:59:59', true],
    ['08:00:00', false],
    ['08:45:00', false],
    ['09:29:59', false],
    ['09:30:00', true],
  ]) {
    const now = new Date(`2026-12-20T${time}+07:00`);
    assert.equal(shouldTriggerAutoReply(config, now), outside, time);
    const always = { ...config, mode: 'always' };
    assert.equal(shouldTriggerAutoReply(always, now), true, time);
    assert.equal(
      shouldTriggerAutoReply({ ...always, enabled: false }, now),
      false,
      time,
    );
  }
});

test('AI uses the edited shop hours independently of the reply schedule', async (t) => {
  t.mock.timers.enable({
    apis: ['Date'],
    now: Date.parse('2026-12-20T10:00:00+07:00'),
  });
  const calls = [];
  const aiProvider = {
    available: () => true,
    generateBusinessAutoReply: async (request) => {
      calls.push(request);
      return { reply: request.workingHoursLabel };
    },
  };
  const service = new BusinessService(
    { query: async () => [{ rank: 2 }] },
    {},
    aiProvider,
  );
  const question = 'Shop mở cửa mấy giờ?';
  const draft = {
    question,
    mode: 'always',
    startTime: '09:15',
    endTime: '16:45',
    timezoneOffset: 420,
    businessName: 'My Store',
    knowledgeBase:
      '- Giờ mở cửa: 08:00 - 21:00 tất cả các ngày trong tuần.\n- Giao hàng lúc 14:00.',
    body: 'Xin chào!',
  };
  const user = { id: 'owner' };
  await service.previewAutoReply(user, draft);
  assert.equal(calls[0].workingHoursLabel, '09:15 đến 16:45');
  assert.equal(calls[0].openNow, true);
  assert.equal(calls[0].knowledgeBase, '- Giao hàng lúc 14:00.');

  const live = {
    config: { ...draft, aiEnabled: true, startMinute: 555, endMinute: 1005 },
    incomingText: question,
    customerName: 'Khách hàng',
  };
  await composeBusinessReceptionistReply({ ...live, aiProvider });
  assert.deepEqual(calls[1], calls[0]);
  const offline = await composeBusinessReceptionistReply(live);
  assert.match(offline.body, /09:15 đến 16:45/);
  assert.doesNotMatch(offline.body, /21:00|24\/7/);

  await service.previewAutoReply(user, {
    ...draft,
    startTime: '22:00',
    endTime: '05:30',
  });
  assert.equal(calls[2].workingHoursLabel, '22:00 đến 05:30 hôm sau');
  assert.equal(calls[2].openNow, false);
  await service.previewAutoReply(user, {
    ...draft,
    knowledgeBase:
      'Giờ mở cửa: 08:00 - 21:00, Địa chỉ: 12 Lê Lợi. Giao hàng lúc 14:00.',
  });
  assert.equal(
    calls[3].knowledgeBase,
    'Địa chỉ: 12 Lê Lợi. Giao hàng lúc 14:00.',
  );
  await assert.rejects(
    service.previewAutoReply(user, { ...draft, endTime: '' }),
    /giờ mở cửa/,
  );
});

test('greetings match the preview while follow-up questions keep chat context', async () => {
  const calls = [];
  const aiProvider = {
    available: () => true,
    generateBusinessAutoReply: async (request) => {
      calls.push(request);
      return { reply: 'Dạ, mình có thể hỗ trợ gì cho bạn ạ?' };
    },
  };
  const business = new BusinessService(
    { query: async () => [{ rank: 2 }] },
    {},
    aiProvider,
  );
  const config = {
    aiEnabled: true,
    businessName: 'Premium Hub',
    knowledgeBase: 'Cung cấp phần mềm và công cụ AI.',
    body: 'Shop sẽ phản hồi sớm.',
    mode: 'always',
    startTime: '09:00',
    endTime: '17:00',
    startMinute: 540,
    endMinute: 1020,
    timezoneOffset: 420,
  };
  const previous = { sender: 'business', text: 'Gói A giá 49.000đ/tháng.' };
  async function live(incomingText) {
    await composeBusinessReceptionistReply({
      config,
      customerName: 'Minh',
      incomingText,
      recentMessages: [previous, { sender: 'customer', text: incomingText }],
      aiProvider,
    });
    return calls.at(-1);
  }

  for (const question of ['chào shop', 'Xin chào shop ạ! 👋', 'hello']) {
    await business.previewAutoReply({ id: 'owner' }, { ...config, question });
    const preview = calls.at(-1);
    assert.deepEqual(preview.recentMessages, [
      { sender: 'customer', text: question },
    ]);
    assert.deepEqual(await live(question), preview);
  }

  for (const question of [
    'Gói đó bao nhiêu?',
    'Chào shop, gói đó còn không?',
  ]) {
    const request = await live(question);
    assert.equal(request.customerName, 'Minh');
    assert.deepEqual(request.recentMessages, [
      previous,
      { sender: 'customer', text: question },
    ]);
  }
});
