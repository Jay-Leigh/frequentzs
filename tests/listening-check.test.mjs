import test from 'node:test';
import assert from 'node:assert/strict';
import { confirmationIsCurrent } from '../dist/studio-v2/listening-check.mjs';

test('listening confirmation expires at 24 hours without extending on playback', () => {
  const time = Date.UTC(2026, 10, 30, 10);
  const day = 24 * 60 * 60 * 1000;
  assert.equal(confirmationIsCurrent(time, time), true);
  assert.equal(confirmationIsCurrent(time, time + day - 1), true);
  assert.equal(confirmationIsCurrent(time, time + day), false);
  assert.equal(confirmationIsCurrent(time, time + day * 2), false);
});

test('missing, invalid and future listening confirmations require a new check', () => {
  const now = Date.UTC(2026, 10, 30, 10);
  for (const value of [0, null, undefined, NaN, Infinity, String(now), now + 1]) {
    assert.equal(confirmationIsCurrent(value, now), false);
  }
});
