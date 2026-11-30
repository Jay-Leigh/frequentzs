import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FREQUENCY_FLOWS, REFERENCE_TONES } from '../dist/studio-v2/catalogue.mjs';
import { phaseCycles } from '../dist/studio-v2/audio-deck.mjs';
import { parseStageTable, stageTableCsv } from '../dist/studio-v2/stage-table.mjs';
import { sessionDuration, validateSession } from '../dist/studio-v2/sessions.mjs';
import { wavHeader } from '../dist/studio-v2/wav.mjs';

test('the three frequency flows use the supplied durations and left/right channels', () => {
  assert.deepEqual(FREQUENCY_FLOWS.map(flow => [flow.name, sessionDuration(flow)]), [
    ['Morning Activation', 900], ['20-Minute Power Nap', 1200], ['Stress Reset', 900],
  ]);
  assert.deepEqual(FREQUENCY_FLOWS.map(flow => flow.stages.map(stage => [stage.seconds, stage.left, stage.right])), [
    [[180, 200, 208], [180, 200, 210], [240, 200, 212], [180, 200, 214], [120, 200, 216]],
    [[180, 200, 210], [240, 200, 207], [420, 200, 206], [180, 200, 208], [180, 200, 212]],
    [[180, 200, 212], [180, 200, 210], [300, 200, 208], [120, 200, 206], [120, 200, 210]],
  ]);
  for (const flow of FREQUENCY_FLOWS) {
    assert.deepEqual(validateSession(flow).stages, flow.stages);
    assert.deepEqual(parseStageTable(stageTableCsv(flow.stages)), flow.stages);
  }
});

test('paste original time ranges, anchored beats, decimal centred tones and quoted purposes', () => {
  assert.deepEqual(parseStageTable('Time,Beat,Left,Right,Purpose\n0–3 min,8 Hz,200,208,Arrive')[0],
    { seconds: 180, left: 200, right: 208, name: 'Arrive', glide: 0 });
  assert.deepEqual(parseStageTable('Duration,Left,Beat\n2:15,200,-6')[0],
    { seconds: 135, left: 200, right: 194, name: '', glide: 0 });
  const [row] = parseStageTable('Duration (min)\tCentre\tBeat\tPurpose\n1.5\t285\t7\t"Slow down, softly"');
  assert.deepEqual(row, { seconds: 90, left: 281.5, right: 288.5, name: 'Slow down, softly', glide: 0 });
});

test('invalid beat arithmetic and ranges are rejected before replacing any stage', () => {
  assert.throws(() => parseStageTable('Time,Left,Right,Beat\n0–3 min,200,208,10'), /disagrees/);
  assert.throws(() => parseStageTable('Time,Left,Right\n1–3 min,200,208'), /previous stage/);
});

test('all ten reference pairs preserve the midpoint and beat', () => {
  assert.equal(REFERENCE_TONES.length, 10);
  for (const tone of REFERENCE_TONES) {
    assert.equal((tone.left + tone.right) / 2, tone.centre);
    assert.equal(tone.right - tone.left, tone.beat);
  }
});

test('chunk phase aligns after constant tones and a complete transition', () => {
  const stages = [{ start: 0, left: 429.125, glide: 0 }, { start: 10, left: 439.125, glide: 4 }];
  assert.equal(phaseCycles(stages, 'left', 10), .25);
  assert.ok(Math.abs(phaseCycles(stages, 'left', 14) - .75) < .0001);
});

test('multi-gigabyte WAV uses RF64 with a correct 64-bit frame count', () => {
  const frames = 48000 * 21600;
  const header = wavHeader(frames);
  assert.equal(new TextDecoder().decode(header.slice(0, 4)), 'RF64');
  const data = new DataView(header);
  assert.equal(data.getBigUint64(28, true), BigInt(frames) * 6n);
  assert.equal(data.getBigUint64(36, true), BigInt(frames));
});
