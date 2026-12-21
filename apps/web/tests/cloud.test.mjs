import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cloudMatches,
  cloudLinks,
  cloudUsageLabel,
  cloudFileLimit,
  cloudName,
  cloudPage,
  saveToCloud,
} from '../../../packages/contracts/src/cloud.ts';
import { visibleConversations } from '../src/features/conversations/types.ts';

const file = {
  conversationId: 'mine',
  id: 'f',
  type: 'file',
  content: { fileName: 'Bài Tập.pdf' },
};
test('Cloud is pinned only in the full list and does not bypass search', () => {
  const cloud = {
    id: 'mine',
    type: 'self',
    title: 'PingPong Cloud',
    createdAt: '2024-01-01',
  };
  const group = {
    id: 'work',
    type: 'group',
    title: 'Work',
    createdAt: '2026-01-01',
  };
  const items = [group, cloud];
  assert.deepEqual(visibleConversations(items, 'all', '', {}), [cloud, group]);
  assert.deepEqual(visibleConversations(items, 'group', '', {}), [group]);
  assert.deepEqual(visibleConversations(items, 'unread', '', {}), []);
  assert.deepEqual(visibleConversations(items, 'all', 'work', {}), [group]);
});
test('Cloud categorizes video files, text links and images, excluding recalled items', () => {
  assert.ok(cloudMatches(file, 'file', 'tập'));
  assert.ok(!cloudMatches({ ...file, deletedAt: 'now' }, 'file', ''));
  const movie = {
    ...file,
    content: { fileName: 'clip.MOV', mimeType: 'application/octet-stream' },
  };
  assert.ok(cloudMatches(movie, 'video', 'clip'));
  assert.ok(!cloudMatches(movie, 'file', ''));
  assert.ok(cloudMatches({ ...file, type: 'image' }, 'image', ''));
  const link = {
    type: 'text',
    body: 'Xem https://example.org/a. https://example.org/a javascript:alert(1)',
  };
  assert.deepEqual(cloudLinks(link.body), ['https://example.org/a']);
  assert.ok(cloudMatches(link, 'link', 'example'));
  assert.equal(
    cloudUsageLabel({ usedBytes: 524288000, limitBytes: 524288000 }),
    '500 / 500 MB',
  );
});
test('paid Cloud tiers use GB for quotas and preserve small usage labels', () => {
  assert.equal(cloudName('plus'), 'Cloud+');
  assert.equal(cloudName('max'), 'Cloud+ Max');
  assert.equal(cloudFileLimit(200), '200 MB');
  assert.equal(cloudFileLimit(1024), '1 GB');
  assert.equal(
    cloudUsageLabel({ id: 'mine', usedBytes: 1, limitBytes: 20 * 1024 ** 3 }),
    '<0,1 MB / 20 GB',
  );
  assert.equal(
    cloudUsageLabel({
      id: 'mine',
      usedBytes: 1.5 * 1024 ** 3,
      limitBytes: 100 * 1024 ** 3,
    }),
    '1,5 GB / 100 GB',
  );
});
test('document search follows older history cursors and cannot mix conversations', async () => {
  const requests = [];
  const page = await cloudPage(
    async (path) => {
      requests.push(path);
      if (requests.length === 1)
        return {
          items: [{ ...file, conversationId: 'other' }],
          nextCursor: '42',
        };
      return { items: [file], nextCursor: null };
    },
    'mine',
    'file',
    'pdf',
  );
  assert.match(requests[1], /mediaType=file.*cursor=42/);
  assert.deepEqual(page.items, [file]);
});
test('Save to Cloud uses the authenticated destination and forwards without reuploading', async () => {
  const calls = [];
  await saveToCloud(
    async (path, body) => {
      calls.push([path, body]);
      return { id: 'owner' };
    },
    file,
    'key',
  );
  assert.deepEqual(calls, [
    ['/conversations/cloud', undefined],
    [
      '/conversations/mine/messages/f/forward',
      { conversationId: 'owner', clientMessageId: 'key' },
    ],
  ]);
});
