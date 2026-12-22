const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const {
  selectedModel,
  embeddedRiskScore,
} = require('../dist/modules/messages/spam-classifier');
const {
  SpamDetectionService,
} = require('../dist/modules/messages/spam-detection.service');

const root = join(__dirname, '../../../ml/spam_detection');
const metadata = require(join(root, 'artifacts/model_metadata.json'));
const dashboard = require(join(root, 'web/data/dashboard_data.json'));

test('API, Python and dashboard publish the highest mean F1 across all 25 held-out folds', () => {
  const keys = ['char', 'linear', 'mlp', 'phobert', 'rbf'];
  assert.deepEqual(dashboard.models.map((m) => m.key).sort(), keys);
  for (const model of dashboard.models) {
    const rows = readFileSync(
      join(root, 'reports/benchmark_sms', model.key + '.csv'),
      'utf8',
    )
      .trim()
      .split(/\r?\n/);
    const header = rows.shift().split(',');
    const folds = rows.map((row) =>
      Object.fromEntries(row.split(',').map((v, i) => [header[i], Number(v)])),
    );
    assert.deepEqual(
      folds.map((row) => row.fold),
      [1, 2, 3, 4, 5],
    );
    assert.equal(
      folds.reduce((n, row) => n + row.test, 0),
      metadata.source_rows,
    );
    for (const metric of ['f1', 'recall', 'accuracy']) {
      const mean = folds.reduce((n, row) => n + row[metric], 0) / 5;
      assert.ok(
        Math.abs(mean - model[metric]) < 1e-12,
        model.key + ' ' + metric,
      );
    }
  }
  const [winner] = [...dashboard.models].sort(
    (a, b) => b.f1 - a.f1 || b.recall - a.recall || b.accuracy - a.accuracy,
  );
  assert.deepEqual(metadata.cv_metrics, winner);
  assert.equal(dashboard.best_model, winner.model);
  assert.equal(metadata.best_model, winner.model);
  assert.equal(selectedModel.name, winner.model);
  assert.equal(selectedModel.sha256, metadata.weights_sha256);
  assert.equal(
    createHash('sha256')
      .update(readFileSync(join(root, 'artifacts/best_spam_model.joblib')))
      .digest('hex'),
    metadata.joblib_sha256,
  );
});

test('stale Python weights cannot override the selected model', async (t) => {
  const detector = new SpamDetectionService({
    get: () => 'http://localhost:8501',
  });
  const message = 'Ok cảm ơn bạn nhiều nha!';
  const local = new SpamDetectionService({ get: () => undefined });
  const expected = await local.predict(message);
  let hash = 'outdated';
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      model: selectedModel.name,
      weights_sha256: hash,
      label: 1,
      risk_score: 0.99,
    }),
  );
  assert.deepEqual(await detector.predict(message), expected);
  hash = selectedModel.sha256;
  assert.equal((await detector.predict(message)).label, true);
  assert.equal(await detector.predict('  '), null);
});

test('embedded risk scores match the Python export fixtures', () => {
  for (const [message, score] of metadata.prediction_checks) {
    assert.ok(Math.abs(embeddedRiskScore(message) - score) <= 1e-6);
  }
});
