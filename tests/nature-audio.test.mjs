import { AudioDeck } from '../dist/studio-v2/audio-deck.mjs';
import { prepareClips } from '../dist/studio-v2/audio-assets.mjs';
import { setupNatureEditor } from '../dist/studio-v2/nature-editor.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { automateRoute } from '../dist/studio-v2/audio-scheduling.mjs';
import { natureAsset, routeGain, routePhase, soundRoutes, stitchNatureLoop } from '../dist/studio-v2/nature.mjs';
import { compilePlayback, hasTones, normalisePlayback } from '../dist/studio-v2/presets.mjs';
import { parseSession, serialiseSession, validateSession } from '../dist/studio-v2/sessions.mjs';

const sampleSession = {
  name: 'Rain test', mode: 'binaural', waveform: 'sine', background: 'nature-fire',
  natureTone: 'nature-rain', tonePitch: -2, cutoff: 2300, fadeSeconds: 5,
  stages: [{ seconds: 12, left: 400, right: 406, glide: 0 }],
  soundChanges: [{ time: 4, pitch: 3 }, { time: 8, tone: 'nature-fire', background: 'nature-brook' }]
};

test('nature sounds survive Session and Journey serialization and background bypass keeps the tone', () => {
  for (const candidate of [sampleSession, {
    ...sampleSession, stages: undefined, journey: {
      duration: 12, input: 'centre', tracks: {
        centre: [{ time: 0, value: 403 }, { time: 12, value: 403 }],
        beat: [{ time: 0, value: 6 }, { time: 12, value: 6 }]
      }
    }
  }]) {
    const session = parseSession(serialiseSession({ ...candidate, backgroundEnabled: false }));
    assert.equal(session.background, 'nature-fire');
    assert.deepEqual(session.soundChanges, sampleSession.soundChanges);
    const config = normalisePlayback({ session, output: 'speakers' });
    const plan = compilePlayback(config);
    assert.ok(hasTones(config));
    assert.equal(plan.background, 'none');
    assert.equal(soundRoutes(plan, 'background').length, 1);
    assert.deepEqual(soundRoutes(plan, 'tone').map(route => route.id), ['nature-rain','nature-fire']);
    assert.throws(() => validateSession({ ...candidate, soundChanges: [{ time: 12, tone: 'nature-rain' }] }), /time order/);
  }
});

test('overlap gains are complementary, same-source pitch changes retain phase, and preview truncates cues', () => {
  const [rain, fire] = soundRoutes({
    ...sampleSession, duration: 12, tonePitch: 0, soundChanges: [
      { time: 3, pitch: 12 }, { time: 7, tone: 'nature-fire', pitch: 0 }
    ]
  }, 'tone');
  assert.equal(routePhase(rain, 4), 4.25);
  assert.equal(routePhase(rain, 5), 6);
  assert.ok(Math.abs(routeGain(rain, 7.4) + routeGain(fire, 7.4) - 1) < 1e-10);
  assert.equal(routePhase(fire, 7.4), 7.4 - 7);
  assert.equal(soundRoutes({ ...sampleSession, duration: 6 }, 'tone').length, 1);
});

test('sample loops use a complementary overlap with continuous cycle endpoints', () => {
  const input = Float32Array.from({ length: 32 }, (_, index) => index / 32);
  const source = { sampleRate: 8, length: 32, numberOfChannels: 1, getChannelData: () => input };
  const context = { createBuffer: (_, length) => {
    const output = new Float32Array(length);
    return { getChannelData: () => output };
  } };
  const output = stitchNatureLoop(context, source).getChannelData(0);
  assert.equal(output.length, 24);
  assert.equal(output[0], input[24]);
  assert.equal(output[7], input[7]);
  assert.equal(output[8], input[8]);
  assert.equal(output[23], input[23]);
});

test('shared output ceiling bounds either channel while retaining their stereo ratio', () => {
  let Ceiling;
  runInNewContext(readFileSync(new URL('../dist/studio-v2/ceiling-worklet.js', import.meta.url), 'utf8'), {
    sampleRate: 48000, AudioWorkletProcessor: class {},
    registerProcessor: (_name, ctor) => { Ceiling = ctor; }
  });
  const limiter = new Ceiling();
  const input = [[Float32Array.of(0.1, 0.5, -0.2, 0), Float32Array.of(-0.2, -1, 0.4, 0)]];
  const output = [[new Float32Array(4), new Float32Array(4)]];
  assert.equal(limiter.process(input, output), true);
  assert.ok(Math.max(...[...output[0][0], ...output[0][1]].map(Math.abs)) <= 0.251189);
  assert.equal(output[0][0][1] / output[0][1][1], -0.5);
  assert.equal(output[0][0][3], 0);
});



test('a WAV block ending exactly at a crossfade endpoint includes the incoming ramp', () => {
  const [, incoming] = soundRoutes({
    natureTone: 'nature-rain', duration: 30, soundChanges: [{ time: 14.2, tone: 'nature-fire' }]
  }, 'tone');
  const automation = [];
  automateRoute({
    setValueAtTime: (value, time) => automation.push(['set', value, time]),
    linearRampToValueAtTime: (value, time) => automation.push(['ramp', value, time]),
  }, incoming, 0, 15, 0);
  assert.deepEqual(automation, [['set', 0, 14.2], ['ramp', 1, 15]]);
});

test('muted imported ambience is retained in the session and skipped when preparing playback', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
  let reads = 0;
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: { open() {
    reads++;
    throw Error('No stored recording');
  } } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original);
    else delete globalThis.indexedDB;
  });
  const session = validateSession({
    name: 'Muted imported ambience', mode: 'mono', waveform: 'sine', cutoff: 2400, fadeSeconds: 1,
    background: 'file', backgroundEnabled: false, ambience: { id: 'gone', name: 'Gone.wav', duration: 2 },
    stages: [{ seconds: 8, left: 440, right: 440, glide: 0 }]
  });
  const plan = compilePlayback({ session });
  const layers = await prepareClips({}, plan);
  assert.equal(plan.background, 'none');
  assert.equal(layers.ambience, null);
  assert.equal(reads, 0);
  assert.equal(plan.ambience.id, 'gone');
  await assert.rejects(prepareClips({}, { ...plan, background: 'file' }), /No stored recording/);
  assert.equal(reads, 1);
});

test('the background switch preserves a silent lead-in before a scheduled cue', t => {
  class Element extends EventTarget {
    constructor() {
      super();
      this.children = [];
      this.dataset = {};
      this.value = '';
    }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    querySelector(selector) { return this.children.flatMap(child => child.children ?? []).find(child =>
      Object.hasOwn(child.dataset ?? {}, selector.slice(6, -1))); }
    get valueAsNumber() { return Number(this.value); }
  }
  const descriptor = key => Object.getOwnPropertyDescriptor(globalThis, key);
  const originals = { document: descriptor('document'), Option: descriptor('Option') };
  globalThis.document = { createElement: () => new Element() };
  globalThis.Option = class { constructor(label, value) { Object.assign(this, { label, value }); } };
  t.after(() => {
    for (const [key, original] of Object.entries(originals)) {
      if (original) Object.defineProperty(globalThis, key, original);
      else delete globalThis[key];
    }
  });
  const elements = Object.fromEntries(['natureTone', 'tonePitch', 'background', 'backgroundEnabled']
    .map(name => [name, new Element()]));
  elements.background.value = 'none';
  const containers = new Map(['#nature-cues', '#add-nature-cue', '#nature-options']
    .map(name => [name, new Element()]));
  const editor = setupNatureEditor({ elements, querySelector: id => containers.get(id) });
  editor.open({ background: 'none', soundChanges: [{ time: 5, background: 'nature-rain' }] });
  for (const checked of [false, true]) {
    elements.backgroundEnabled.checked = checked;
    elements.backgroundEnabled.dispatchEvent(new Event('change'));
  }
  assert.equal(elements.background.value, 'none');
  assert.equal(editor.value().backgroundEnabled, true);
  for (const value of ['nature-fire', 'none']) {
    elements.background.value = value;
    elements.background.dispatchEvent(new Event('change'));
    assert.equal(editor.value().backgroundEnabled, true);
  }
  assert.deepEqual(editor.value().soundChanges, [{ time: 5, background: 'nature-rain' }]);
});

test('a sampled stereo chord uses both sides of the Journey balance track', () => {
  const stacks = [];
  const param = () => ({ events: [], setValueAtTime(value, time) { this.events.push([value, time]); },
    linearRampToValueAtTime(value, time) { this.events.push([value, time]); } });
  const node = () => ({ edges: [], connect(target, out = 0, into = 0) { this.edges.push({ target, out, into }); return target; } });
  const deck = new AudioDeck();
  deck.context = {
    currentTime: 0, sampleRate: 48000, destination: node(),
    createGain: () => ({ ...node(), gain: param() }),
    createConstantSource: () => ({ ...node(), offset: param(), start() {}, stop() {} }),
    createBiquadFilter: () => ({ ...node(), frequency: {} }),
    createDynamicsCompressor: () => ({ ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {} }),
    createWaveShaper: node, createAnalyser: node, createChannelMerger: node,
    createChannelSplitter() { const splitter = node(); stacks.push(splitter); return splitter; },
    createBufferSource: () => ({ ...node(), playbackRate: param(), start() {}, stop() {} }),
  };
  const plan = {
    duration: 4, fadeStart: 3, background: 'none', cutoff: 2400, natureTone: 'nature-rain',
    trajectory: { mix: { balance: [{ time: 0, value: -100 }, { time: 4, value: 100 }] } }
  };
  deck.play({ session: { mode: 'ambience' }, output: 'headphones', level: 100 }, plan, 0,
    { nature: new Map([[natureAsset('nature-rain', true), { duration: 2 }]]) }, 0);
  assert.equal(stacks.length, 1);
  assert.deepEqual(stacks[0].edges.map(({ target, out }) => ({
    channel: out, gain: target.gain.events, mergerChannel: target.edges[0].into
  })), [
    { channel: 0, gain: [[1, 0], [0, 4]], mergerChannel: 0 },
    { channel: 1, gain: [[0, 0], [1, 4]], mergerChannel: 1 }
  ]);
  assert.equal(stacks[0].edges[0].target.edges[0].target, stacks[0].edges[1].target.edges[0].target);
});
