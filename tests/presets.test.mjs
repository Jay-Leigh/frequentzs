import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compilePlayback, glideValue, hasTones, normalisePlayback, PRESETS, remainingText, savedBackgroundLevel } from '../dist/studio-v2/presets.mjs';

test('all offered durations preserve stage boundaries, stereo pairs and a ten-second ending', () => {
  for (const preset of PRESETS.values()) {
    for (const minutes of preset.durations) {
      const config = normalisePlayback({ id: preset.id, minutes, output: 'headphones' });
      const { duration, stages, fadeStart } = compilePlayback(config);
      assert.equal(duration, minutes * 60);
      assert.equal(fadeStart, duration - 10);
      stages.forEach((stage, index) => {
        const [, left, right] = preset.tones[index];
        assert.deepEqual([stage.left, stage.right], [left, right]);
        const next = stages[index + 1]?.start ?? fadeStart;
        assert.ok(stage.start + stage.glide < next);
        assert.equal(stage.glide, index === 0 ? 0 : 5);
      });
    }
  }
});

test('headphone tones are enabled only for the two stereo presets', () => {
  assert.equal(hasTones(normalisePlayback({ id: 'wind-down', output: 'headphones' })), true);
  assert.equal(hasTones(normalisePlayback({ id: 'wind-down', output: 'speakers' })), false);
  assert.equal(hasTones(normalisePlayback({ id: 'sound-only', output: 'headphones' })), false);
});

test('missing or invalid settings recover without creating an unknown session', () => {
  assert.equal(normalisePlayback({ id: 'unknown' }), null);
  assert.equal(normalisePlayback(null), null);
  assert.deepEqual(normalisePlayback({ id: 'focus', minutes: 0, output: 'auto', level: Infinity }), {
    id: 'focus', minutes: 25, output: 'speakers', level: 15,
  });
  assert.equal(normalisePlayback({ id: 'focus', level: 150 }).level, 100);
});

test('background preferences migrate the old default and preserve other saved levels', () => {
  assert.equal(savedBackgroundLevel({}), 15);
  assert.equal(savedBackgroundLevel({ level: 60 }), 15);
  assert.equal(savedBackgroundLevel({ level: 34 }), 34);
  assert.equal(savedBackgroundLevel({ level: 0 }), 0);
  assert.equal(savedBackgroundLevel({ version: 2, level: 60 }), 60);
});

test('smoothstep endpoints and remaining-time rounding', () => {
  assert.equal(glideValue(427, 392, -1), 427);
  assert.equal(glideValue(427, 392, 0.5), 409.5);
  assert.equal(glideValue(427, 392, 2), 392);
  assert.equal(remainingText(60.01), '01:01');
  assert.equal(remainingText(0.01), '00:01');
  assert.equal(remainingText(-1), '00:00');
});
