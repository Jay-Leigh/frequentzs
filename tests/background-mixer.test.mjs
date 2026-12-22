import test from 'node:test';
import assert from 'node:assert/strict';
import { AudioDeck } from '../dist/studio-v2/audio-deck.mjs';

test('replacing a background keeps the playback clock and shared volume', () => {
  const deck = new AudioDeck();
  const background = { duration: 8 };
  const graph = { kind: 'session', backgroundSound: 'none', start: 10, end: 40, offset: 4, duration: 34,
    volume: {}, sources: [], nodes: [] };
  deck.graph = graph;
  const ramps = [];
  deck.context = {
    currentTime: 16,
    createBufferSource() {
      return {
        stoppedAt: [], connect() {}, disconnect() {},
        start(at, offset) { this.started = [at, offset]; },
        stop(at) { this.stoppedAt.push(at); },
      };
    },
    createGain() {
      return { gain: { setTargetAtTime: (...parameters) => ramps.push(parameters), cancelScheduledValues() {} },
        connect(target) { assert.equal(target, graph.volume); }, disconnect() {} };
    },
  };
  deck.buffers.set('rain', background);

  assert.equal(deck.setBackground('rain'), true);
  const rain = graph.background.source;
  assert.deepEqual(rain.started, [16, 2]);
  assert.equal(deck.setBackground('file'), false);
  assert.equal(deck.setBackground('file', true, background), true);
  assert.equal(graph.ambience, background);
  assert.ok(rain.stoppedAt.at(-1) > 16 && rain.stoppedAt.at(-1) < 17);
  assert.deepEqual(ramps.map(parameters => parameters[0]), [1, 1, 0]);
  rain.onended();
  assert.equal(graph.sources.includes(rain), false);
  assert.equal(deck.setBackground('none'), true);
  assert.equal(graph.background, null);
  assert.equal(deck.graph, graph);
  assert.equal(deck.position(), 10);
  assert.equal(deck.timeUntilEnd(), 24);
});
