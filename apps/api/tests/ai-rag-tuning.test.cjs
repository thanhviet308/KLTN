const { test } = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');
const {
  PingPongRagService,
  normalizeVietnamese,
} = require('../dist/modules/ai/pingpong-rag.service');
const { AiProviderService } = require('../dist/modules/ai/ai-provider.service');

function makeConfig(values) {
  return {
    get(key) {
      return values[key];
    },
  };
}

test('normalizeVietnamese strips diacritics and handles Vietnamese đ cleanly', () => {
  assert.equal(
    normalizeVietnamese('Đơn VietQR SePay có hiệu lực 15 phút?'),
    'don vietqr sepay co hieu luc 15 phut',
  );
});

test('PingPongRagService retrieves relevant knowledge chunks for core PingPong domains', () => {
  const rag = new PingPongRagService();
  assert.ok(rag.chunkCount() >= 18);

  const bizHits = rag.retrieve('Gói Business Lite và Pro giá bao nhiêu?', 3);
  assert.equal(bizHits[0]?.chunk.id, 'business-plans');

  const secHits = rag.retrieve(
    'tin nhan ma hoa AES-256-GCM va Cloudflare R2',
    3,
  );
  assert.equal(secHits[0]?.chunk.id, 'encryption-security');

  const adminHits = rag.retrieve(
    'Admin xuất báo cáo PDF A4 ở những mục nào?',
    3,
  );
  assert.equal(adminHits[0]?.chunk.id, 'admin-dashboard-export');

  const gameHits = rag.retrieve('Chơi cờ vua caro sudoku trên PingPong', 3);
  assert.equal(gameHits[0]?.chunk.id, 'games-duel');
});

test('AiProviderService injects RAG context and routes to tuned Vertex model with fallback', async () => {
  const calls = [];
  const config = makeConfig({
    GEMINI_API_KEY: 'dev-key',
    GEMINI_MODEL: 'gemini-2.5-flash',
    GEMINI_VERTEX_PROJECT: 'pingpong-gcp-project',
    GEMINI_VERTEX_LOCATION: 'us-central1',
    GEMINI_CHAT_TUNED_MODEL:
      'projects/pingpong-gcp-project/locations/us-central1/endpoints/123456',
  });
  const provider = new AiProviderService(config, new PingPongRagService());

  const info = provider.chatRuntimeInfo();
  assert.equal(info.enabled, true);
  assert.equal(info.ragEnabled, true);
  assert.equal(info.usingTunedModel, true);
  assert.equal(info.chatProvider, 'vertex-ai');
  assert.ok(info.knowledgeChunks >= 18);

  // Stub SDK loader to inspect calls without hitting external network
  provider.loadSdk = async () => ({
    GoogleGenAI: class FakeGoogleGenAI {
      constructor(opts) {
        this.opts = opts;
        this.models = {
          generateContent: async (params) => {
            calls.push({ opts: this.opts, params });
            // Simulate Vertex tuned endpoint temporarily unavailable -> should fallback to base model
            if (this.opts.vertexai) {
              const err = new Error('Endpoint unavailable');
              err.status = 503;
              throw err;
            }
            return {
              text: JSON.stringify({
                reply:
                  'Gói Business Lite giá 29.000đ/tháng và Pro giá 59.000đ/tháng.',
                suggestions: ['Cách thanh toán VietQR SePay?'],
              }),
            };
          },
        };
      }
    },
  });

  const result = await provider.chat([
    { role: 'user', text: 'Gói Business Lite và Pro giá bao nhiêu?' },
  ]);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].opts.vertexai, true);
  assert.equal(
    calls[0].params.model,
    'projects/pingpong-gcp-project/locations/us-central1/endpoints/123456',
  );
  assert.equal(calls[1].opts.apiKey, 'dev-key');
  assert.equal(calls[1].params.model, 'gemini-2.5-flash');
  assert.ok(
    calls[0].params.config.systemInstruction.includes(
      'PINGPONG_KNOWLEDGE_BASE_CONTEXT',
    ),
  );
  assert.ok(calls[0].params.config.systemInstruction.includes('29.000đ/tháng'));
  assert.ok(result.reply.includes('29.000đ'));
});
