import assert from 'node:assert/strict';
import test from 'node:test';
import { nextVersion } from './release-version.mjs';

test('Android release numbers continue from the last published version', () => {
  assert.equal(nextVersion(), '1.0.0');
  assert.equal(nextVersion('1.0.10'), '1.0.11');
  assert.equal(nextVersion('1.0.10', 'minor'), '1.1.0');
  assert.equal(nextVersion('1.1.7', 'major'), '2.0.0');
  assert.equal(nextVersion('2.0.0'), '2.0.1');
  assert.throws(() => nextVersion('2.0.0', 'unknown'));
});
