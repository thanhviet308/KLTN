const assert = require('node:assert/strict');
const { test } = require('node:test');
const { Readable } = require('node:stream');
const { Module } = require('@nestjs/common');
const { NestFactory } = require('@nestjs/core');
const { plainToInstance } = require('class-transformer');
const { validate } = require('class-validator');
const {
  MessagesController,
} = require('../dist/modules/messages/messages.controller');
const {
  MessagesService,
} = require('../dist/modules/messages/messages.service');
const {
  ChatFilesService,
} = require('../dist/modules/messages/chat-files.service');
const { SendMessageDto } = require('../dist/modules/messages/messages.dto');
const {
  WebRtcSignalSocketDto,
} = require('../dist/modules/realtime/realtime.dto');
const { PageDto } = require('../dist/common/page.dto');
const { DATABASE_ID } = require('../dist/common/database-id');

const sequential = 'ABCDEF12-3456-FABC-1234-ABCDEF123456';
const v4 = 'abcdef12-3456-4abc-9234-abcdef123456';
const lower = sequential.toLowerCase();

test('image download accepts SQL Server and legacy IDs, rejects malformed paths before storage', async () => {
  const reads = [];
  const bytes = Buffer.from('image fixture');
  class Fixture {}
  Module({
    controllers: [MessagesController],
    providers: [
      {
        provide: MessagesService,
        useValue: {
          attachment: async (...args) => {
            reads.push(args);
            return {
              id: v4,
              objectKey: v4,
              mimeType: 'image/webp',
              fileName: 'test.webp',
              size: bytes.length,
            };
          },
        },
      },
      {
        provide: ChatFilesService,
        useValue: { stream: async () => Readable.from([bytes]) },
      },
    ],
  })(Fixture);
  const app = await NestFactory.create(Fixture, { logger: false });
  try {
    app.use((request, response, next) => {
      request.principal = { user: { id: v4 } };
      next();
    });
    await app.listen(0, '127.0.0.1');
    const base = await app.getUrl();
    for (const [id, status] of [
      [sequential, 200],
      [v4, 200],
      [sequential + '0', 400],
      ['bad', 400],
    ]) {
      const response = await fetch(
        base + '/conversations/' + sequential + '/messages/' + id + '/file',
      );
      assert.equal(response.status, status);
      if (status === 200)
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
    }
    assert.deepEqual(reads, [
      [v4, lower, lower],
      [v4, lower, v4],
    ]);
  } finally {
    await app.close();
  }
});

test('DTOs accept database IDs in cursors, mentions, replies and WebRTC; client keys retain their UUID v4 contract', async () => {
  const message = plainToInstance(SendMessageDto, {
    clientMessageId: v4,
    type: 'text',
    body: 'hello',
    mentions: [sequential],
    replyToMessageId: sequential,
  });
  assert.deepEqual(await validate(message), []);
  assert.deepEqual(message.mentions, [lower]);
  assert.equal(message.replyToMessageId, lower);
  for (const [dto, fields] of [
    [PageDto, { cursor: sequential }],
    [
      WebRtcSignalSocketDto,
      {
        callId: sequential,
        targetUserId: sequential,
        type: 'offer',
        payload: {},
      },
    ],
  ]) {
    assert.deepEqual(await validate(plainToInstance(dto, fields)), []);
  }
  assert.ok(DATABASE_ID.test(sequential));
  for (const cursor of ['bad', sequential + '0', null, {}, 123])
    assert.ok((await validate(plainToInstance(PageDto, { cursor }))).length);
  message.clientMessageId = sequential;
  assert.ok(
    (await validate(message)).some((e) => e.property === 'clientMessageId'),
  );
});
