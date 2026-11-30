import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AudioDeck } from '../dist/studio-v2/audio-deck.mjs';
import { compileJourney, JOURNEY_PRESETS, journeyToStages, stagesToJourney, trackValue, trajectoryPhase, validateJourney } from '../dist/studio-v2/journey.mjs';
import { parseSession, serialiseSession, sessionDuration } from '../dist/studio-v2/sessions.mjs';
import { compilePlayback, normalisePlayback } from '../dist/studio-v2/presets.mjs';

test('journeys round-trip as sessions and retain their independent checkpoint times', () => {
  for (const { session } of JOURNEY_PRESETS) {
    const recovered = parseSession(serialiseSession(session));
    assert.deepEqual(recovered, session);
    const plan = compilePlayback(normalisePlayback({ session: recovered, output: 'headphones' }));
    assert.equal(plan.duration, sessionDuration(session));
    assert.deepEqual(plan.stages, []);
  }
  const nap = JOURNEY_PRESETS[0].session;
  const { left, right } = compileJourney(nap.journey, 'binaural');
  for (const [time, beat] of [[0, 14], [90, 6.7], [540, 7.4], [600, 14]]) {
    assert.ok(Math.abs(trackValue(right, time) - trackValue(left, time) - beat) < 1e-10);
  }
  assert.ok(trackValue(right, 45) - trackValue(left, 45) < 14);
  assert.ok(trackValue(right, 45) - trackValue(left, 45) > 6.7);
});

test('stage conversion spans the full timeline and collapses duplicate checkpoints', () => {
  const session = [
    { seconds: 30, left: 428, right: 436, glide: 0 },
    { seconds: 60, left: 428, right: 436, glide: 5 },
    { seconds: 30, left: 430, right: 434, glide: 5 },
    { seconds: 60, left: 432, right: 438, glide: 5 },
  ];
  const journey = stagesToJourney(session, 'binaural');
  assert.equal(journey.duration, 180);
  assert.deepEqual(journey.tracks.left.map(({ time, value }) => [time, value]), [[0, 428], [90, 430], [180, 432]]);
  const { left } = compileJourney(journey, 'binaural');
  assert.ok(trackValue(left, 1) > 428 && trackValue(left, 179) < 432);
  assert.equal(journeyToStages(journey, 'binaural').reduce((sum, stage) => sum + stage.seconds, 0), 180);
  assert.equal(session[1].glide, 5);
});

test('direct channel direction, independent gain tracks and frequency limits are preserved', () => {
  const points = (a, b) => [{ time: 0, value: a }, { time: 60, value: b }];
  const journey = validateJourney({
    duration: 60, input: 'centre',
    tracks: { centre: points(200, 225), beat: points(-4, -8), background: points(100, 0) },
  }, 'binaural');
  const { left, right, mix } = compileJourney(journey, 'binaural');
  assert.equal(trackValue(left, 60), 229);
  assert.equal(trackValue(right, 60), 221);
  assert.equal(trackValue(mix.background, 30), 50);
  assert.throws(() => validateJourney({ ...journey, tracks: { ...journey.tracks, centre: points(20, 20) } }, 'binaural'), /both audible/);
  assert.throws(() => validateJourney({ ...journey, tracks: { ...journey.tracks, beat: [{ time: 0, value: 1 }, { time: 0, value: 2 }] } }, 'binaural'), /in order/);
});

test('phase integration tracks the same frequency as playback for a WAV starting mid-curve', () => {
  const track = [{ time: 0, value: 100 }, { time: 2, value: 109 }];
  assert.equal(trackValue(track, 1), 104.5);
  assert.equal(trajectoryPhase(track, 1), .25);

  const deck = new AudioDeck();
  deck.context = { currentTime: 10, sampleRate: 48000 };
  deck.graph = { shifts: [], tuningRamp: { start: 0, end: 0, from: [0, 0], to: [0, 0] } };
  const config = normalisePlayback({ session: JOURNEY_PRESETS[0].session, output: 'headphones' });
  deck.setTuning({ ...config, shiftCentre: 5 }, compilePlayback(config));
  deck.context.currentTime += 2.5;
  assert.deepEqual(deck.tuningOffsets(), [2.5, 2.5]);
});
