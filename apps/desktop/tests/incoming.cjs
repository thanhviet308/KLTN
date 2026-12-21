// Run with Electron after building the desktop workspace.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow } = require('electron');
const { incomingCalls } = require('../dist/incoming.js');

async function until(predicate) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await delay(50);
  }
  throw new Error('Timed out waiting for the call window');
}

async function run() {
  const main = new BrowserWindow({ show: false });
  const responses = [];
  let opened = 0;
  main.webContents.send = (...args) => responses.push(args);
  main.flashFrame = () => {};
  // Use the actual sandboxed preload and HTML without affecting desktop focus.
  const showInactive = BrowserWindow.prototype.showInactive;
  BrowserWindow.prototype.showInactive = function () {
    if (process.env.PP_CALL_PREVIEW) {
      this.setOpacity(0);
      showInactive.call(this);
    }
  };
  const calls = incomingCalls(main, () => opened++);
  const popup = () => BrowserWindow.getAllWindows().find((w) => w !== main);
  const call = {
    id: randomUUID(),
    title: 'Minh Anh',
    video: true,
    avatar: 'https://example.invalid/untrusted',
    expiresAt: Date.now() + 30000,
  };
  calls.ring({ ...call, expiresAt: Date.now() - 1 });
  assert.equal(popup(), undefined);
  calls.ring(call);
  const first = popup();
  await until(() =>
    first.webContents.executeJavaScript(
      "document.querySelector('h1')?.textContent === 'Minh Anh'",
    ),
  );
  assert.equal(
    await first.webContents.executeJavaScript(
      "document.querySelector('img').hidden",
    ),
    true,
  );
  assert.equal(
    await first.webContents.executeJavaScript(
      "document.querySelector('#kind').textContent",
    ),
    'Cuộc gọi video đến',
  );
  if (process.env.PP_CALL_PREVIEW) {
    await delay(350);
    const frame = await first.webContents.capturePage();
    assert.equal(frame.isEmpty(), false);
    fs.writeFileSync(process.env.PP_CALL_PREVIEW, frame.toPNG());
  }
  calls.ring({ ...call, title: '<span>Ngọc</span>' });
  assert.equal(popup(), first);
  await until(() =>
    first.webContents.executeJavaScript(
      "document.querySelector('h1')?.textContent === '<span>Ngọc</span>'",
    ),
  );
  await first.webContents.executeJavaScript(
    "document.querySelector('#reject').click()",
  );
  await until(() => first.isDestroyed());
  assert.equal(opened, 0);
  assert.deepEqual(responses, [['pingpong:answer-call', call.id, 'reject']]);
  calls.ring(call);
  const pending = popup();
  const next = { ...call, id: randomUUID(), video: false };
  calls.ring(next);
  assert.equal(pending.isDestroyed(), true);
  const second = popup();
  await until(() =>
    second.webContents.executeJavaScript(
      "document.querySelector('#kind')?.textContent === 'Cuộc gọi thoại đến'",
    ),
  );
  await second.webContents.executeJavaScript(
    "document.querySelector('#accept').click()",
  );
  await until(() => second.isDestroyed());
  assert.equal(opened, 1);
  assert.deepEqual(responses[1], ['pingpong:answer-call', next.id, 'accept']);
  calls.ring(call);
  calls.clear();
  assert.equal(popup(), undefined);
  calls.ring({ ...call, expiresAt: Date.now() + 150 });
  await until(() => !popup());
  assert.equal(responses.length, 2);
  main.destroy();
}

app
  .whenReady()
  .then(run)
  .then(() => {
    console.log('Incoming call window tests passed');
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
