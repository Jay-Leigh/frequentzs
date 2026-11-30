import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATALOGUE } from '../dist/studio-v2/catalogue.mjs';
import { AudioDeck, voiceSegments } from '../dist/studio-v2/audio-deck.mjs';
import { pcm24, wavHeader } from '../dist/studio-v2/wav.mjs';
import { compilePlayback, normalisePlayback, playbackMode, stageProgress } from '../dist/studio-v2/presets.mjs';
import {
  centreFromChannels, channelsFromCentre, defaultGlide, deleteSession, durationFromParts, eegBand, loadSessions, maxDifferenceAt, parseSession,
  saveSession, serialiseSession, sessionDuration, validateSession,
} from '../dist/studio-v2/sessions.mjs';

const example = {
  name: 'My tones', mode: 'binaural', waveform: 'sine', background: 'none', cutoff: 2300,
  fadeSeconds: 4,
  stages: [
    { left: 435, right: 429, seconds: 12, glide: 0 },
    { left: 325, right: 315, seconds: 20, glide: 10 },
  ],
};

test('exact left/right values and signed differences round-trip', () => {
  assert.deepEqual(channelsFromCentre(432, -6), [435, 429]);
  assert.deepEqual(channelsFromCentre(432, 6), [429, 435]);
  assert.equal(maxDifferenceAt(20.5), 1);
  assert.deepEqual(centreFromChannels(435, 429), [432, -6]);
  assert.deepEqual(channelsFromCentre(...centreFromChannels(281.5, 288.5)), [281.5, 288.5]);
});

test('stage progress switches at the boundary and stops offering a next stage at the end', () => {
  const plan = compilePlayback(normalisePlayback({ session: example, output: 'headphones' }));
  assert.deepEqual(stageProgress(plan, 10), { index: 0, count: 2, nextStart: 12, remaining: 2 });
  assert.deepEqual(stageProgress(plan, 12), { index: 1, count: 2, nextStart: null, remaining: 20 });
});

test('repeat boundaries keep stage ordering and the final fade', () => {
  const plan = compilePlayback(normalisePlayback({ session: { ...example, repeats: 2 }, output: 'headphones' }));
  assert.deepEqual(plan.stages.map(stage => stage.start), [0, 12, 32, 44]);
  assert.deepEqual(plan.stages.map(stage => stage.glide), [0, 10, 5, 10]);
  assert.equal(plan.fadeStart, 60);
});

test('voice trim, spacing, seek offset and playback end share one timeline', () => {
  const clip = { start: 5, trimStart: 0.5, trimEnd: 2.5, repeats: 3, gap: 1 };
  assert.deepEqual(voiceSegments(clip, 3, 6, 9), [
    { begin: 6, finish: 7, from: 1.5 },
    { begin: 8, finish: 9, from: 0.5 },
  ]);
});

test('WAV uses 24-bit stereo PCM with correct interleaving and frame count', () => {
  const header = new DataView(wavHeader(1));
  assert.equal(header.getUint16(22, true), 2);
  assert.equal(header.getUint32(24, true), 48000);
  assert.equal(header.getUint16(34, true), 24);
  assert.equal(header.getUint32(40, true), 6);
  assert.deepEqual(Array.from(pcm24([1], [-1], 0, 1)), [255, 255, 127, 0, 0, 128]);
});

test('loads versioned JSON without replacing the original session', () => {
  const file = serialiseSession(example);
  assert.deepEqual(parseSession(file), example);
  assert.throws(() => parseSession(file.replace('"version": 1', '"version": 2')), /not a supported/);
  assert.throws(() => parseSession('{oops'), /valid FrequentZs/);
});

test('every catalogue preset validates, compiles and retains its exact duration', () => {
  assert.equal(CATALOGUE.length, 12);
  assert.equal(CATALOGUE.reduce((n, session) => n + session.stages.length, 0), 55);
  for (const session of CATALOGUE) {
    const config = normalisePlayback({ session, output: 'headphones' });
    assert.ok(config, session.name);
    const plan = compilePlayback(config);
    assert.equal(plan.duration, sessionDuration(session), session.name);
    assert.equal(plan.fadeStart, plan.duration - 10);
    assert.equal(plan.stages[0].start, 0);
    assert.deepEqual(plan.stages.map(stage => stage.glide), [0, ...Array(plan.stages.length - 1).fill(5)]);
    assert.deepEqual(plan.stages.map(stage => [stage.left, stage.right]), session.stages.map(stage => [stage.left, stage.right]));
  }
});

test('speaker routing preserves pure and mixed tones and excludes binaural tones', () => {
  const forMode = mode => normalisePlayback({ session: { ...example, mode }, output: 'speakers' });
  assert.equal(playbackMode(forMode('binaural')), 'ambience');
  assert.equal(playbackMode(forMode('monaural')), 'monaural');
  assert.equal(playbackMode(forMode('mono')), 'mono');
  assert.equal(forMode('mono').session.stages[0].right, 435);
  const plan = compilePlayback(forMode('mono'));
  assert.equal(plan.stages[1].start, 12);
  assert.equal(plan.stages[1].glide, 10);
  assert.equal(plan.fadeStart, 28);
});

test('validation catches an out-of-range frequency and a glide longer than the stage', () => {
  const first = example.stages[0];
  assert.throws(() => validateSession({ ...example, stages: [{ ...first, left: 9 }] }), /20 and 20,000 Hz/);
  assert.throws(() => validateSession({ ...example, stages: [first, { ...first, glide: 12 }] }), /glide shorter/);
  assert.throws(() => validateSession({ ...example, fadeSeconds: 40 }), /within the session duration/);
  assert.throws(() => validateSession({ ...example, mode: 'ambience' }), /background-only/);
  assert.equal(durationFromParts(1, 30), 90);
  assert.equal(durationFromParts(0, 3), 3);
  assert.ok(Number.isNaN(durationFromParts(1, 90)));
});

test('EEG labels use the absolute difference and shared boundaries', () => {
  assert.equal(eegBand(0), null);
  assert.equal(eegBand(2), 'Delta');
  assert.equal(eegBand(-6), 'Theta');
  assert.equal(eegBand(8), 'Alpha');
  assert.equal(eegBand(13), 'Beta');
  assert.equal(eegBand(30), 'Gamma');
});

test('five-second defaults fit short stages and legacy sessions play as sine', () => {
  assert.equal(defaultGlide(60), 5);
  assert.equal(defaultGlide(5), 3.75);
  assert.equal(defaultGlide(4), 3);
  assert.equal(defaultGlide(1), 0.75);
  assert.equal(validateSession({ ...example, waveform: 'triangle' }).waveform, 'sine');
});

test('live tuning glides for five seconds', () => {
  const deck = new AudioDeck();
  deck.context = { currentTime: 13, sampleRate: 48000 };
  const ramps = [];
  const parameter = {
    cancelAndHoldAtTime() {},
    linearRampToValueAtTime: (value, time) => ramps.push([value, time]),
  };
  deck.graph = { shifts: [parameter, parameter] };
  const config = normalisePlayback({ session: example, output: 'headphones' });
  deck.setTuning({ ...config, shiftCentre: 5 }, compilePlayback(config));
  assert.deepEqual(ramps, [[5, 18], [5, 18]]);
});

test('storage keeps valid sessions with stable IDs when another record is damaged', () => {
  const map = new Map();
  const storage = {
    get length() { return map.size; },
    key: index => [...map.keys()][index],
    getItem: key => map.get(key), setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key),
  };
  saveSession(storage, 'valid', example);
  saveSession(storage, 'other', { ...example, name: 'Another session' });
  saveSession(storage, 'invalid', { name: 'Invalid' });
  deleteSession(storage, 'other');
  const [entry, extra] = loadSessions(storage);
  assert.equal(entry.id, 'valid');
  assert.deepEqual(entry.session, example);
  assert.equal(extra, undefined);
});
