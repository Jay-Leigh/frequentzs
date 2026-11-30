import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOGUE, CHAKRA_PRESETS, FREQUENCY_FLOWS, LISTENING_PRESETS } from '../dist/studio-v2/catalogue.mjs';
import { JOURNEY_PRESETS, trackValue } from '../dist/studio-v2/journey.mjs';
import { compilePlayback, normalisePlayback, playbackMode, PRESETS } from '../dist/studio-v2/presets.mjs';
import { LISTENING_CATEGORIES, parseSession, serialiseSession } from '../dist/studio-v2/sessions.mjs';

test('all shipped entries have valid listening categories and new presets keep them on export', () => {
  const stock = [...CATALOGUE, ...FREQUENCY_FLOWS, ...PRESETS.values(),
    ...[...JOURNEY_PRESETS, ...LISTENING_PRESETS, ...CHAKRA_PRESETS].map(item => item.session)];
  for (const { categories } of stock) {
    assert.ok(categories.length > 0);
    assert.ok(categories.every(category => Object.hasOwn(LISTENING_CATEGORIES, category)));
  }
  for (const { session } of [...LISTENING_PRESETS, ...CHAKRA_PRESETS]) {
    assert.deepEqual(parseSession(serialiseSession(session)), session);
  }
});

test('the chakra journey glides through all seven playable single pitches', () => {
  const pitches = [396, 417, 528, 639, 741, 852, 963];
  const [journey] = CHAKRA_PRESETS.filter(item => item.session.journey);
  const singles = CHAKRA_PRESETS.filter(item => !item.session.journey);
  assert.deepEqual(singles.map(item => item.session.stages[0].left), pitches);
  const config = normalisePlayback({ session: journey.session, output: 'speakers' });
  const { trajectory, duration } = compilePlayback(config);
  assert.equal(duration, 720);
  assert.equal(playbackMode(config), 'mono');
  assert.deepEqual(trajectory.left, trajectory.right);
  assert.deepEqual(pitches.map((_, i) => trackValue(trajectory.left, i * 120)), pitches);
  assert.ok(trackValue(trajectory.left, 60) > 396 && trackValue(trajectory.left, 60) < 417);
});

test('body scan keeps its written cues and quiet meditation uses the published tone pair', () => {
  const scan = LISTENING_PRESETS.find(item => item.id === 'body-scan').session;
  const { stages, duration, background } = compilePlayback(normalisePlayback({ session: scan }));
  assert.equal(duration, 480);
  assert.equal(background, 'rain');
  assert.equal(stages.length, 6);
  assert.ok(stages.every(stage => stage.name));
  const theta = LISTENING_PRESETS.find(item => item.id === 'quiet-meditation-theta').session;
  const thetaPlan = compilePlayback(normalisePlayback({ session: theta, output: 'headphones' }));
  assert.equal(thetaPlan.duration, 1800);
  assert.deepEqual([thetaPlan.stages[0].left, thetaPlan.stages[0].right], [250, 256]);
});
