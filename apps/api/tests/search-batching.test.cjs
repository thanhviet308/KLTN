const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate } = require('node:timers/promises');
require('reflect-metadata');
const {
  WorkspaceService,
} = require('../dist/modules/workspace/workspace.service');
const {
  RealtimeEvents,
} = require('../dist/modules/realtime/realtime-events.module');

test('recovery indexes 100 texts in two database calls without storing plaintext', async () => {
  const calls = [];
  const rows = Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    conversation_id: 'group',
    body: 'private text',
  }));
  const manager = {
    async query(sql, params) {
      calls.push({ sql, params });
      return rows;
    },
  };
  const db = { transaction: (run) => run(manager) };
  const workspace = new WorkspaceService(db, null, null, null);
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    assert.equal(await workspace.indexBatch(), 100);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].params, []);
    const [batch] = calls[1].params;
    assert.equal(JSON.parse(batch).length, 100);
    assert.ok(!batch.includes('private text'));
  } finally {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});

test('index only changed texts, deduplicate events, recover missed work and stop cleanly', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const events = new RealtimeEvents();
  const workspace = new WorkspaceService(null, null, null, events);
  const batches = [];
  workspace.indexBatch = async (ids) => {
    batches.push(ids);
    return 0;
  };
  const tick = async (ms) => {
    t.mock.timers.tick(ms);
    await setImmediate();
  };
  workspace.onModuleInit();
  await tick(250);
  await tick(5000);
  assert.deepEqual(batches, [undefined]);
  const publish = (name, messageId, type) =>
    events.publish({ name, messageId, payload: { type } });
  publish('message:created', 'a', 'text');
  publish('message:updated', 'a', 'text');
  publish('message:updated', 'b', 'text');
  publish('message:created', 'c', 'image');
  publish('message:deleted', 'd', 'text');
  await tick(250);
  assert.deepEqual(batches[1], ['a', 'b']);
  await tick(54_500);
  await tick(250);
  assert.deepEqual(batches, [undefined, ['a', 'b'], undefined]);
  events.requestSearchIndex('restored');
  workspace.onModuleDestroy();
  await tick(65_000);
  assert.equal(batches.length, 3);
});
