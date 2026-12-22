import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { analyze } from './analysis.mjs';
import { render, validateRecipe } from './render.mjs';

const ffmpeg = process.env.NATURE_EQ_FFMPEG || 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-version'], { windowsHide: true }).status === 0;

test('recipes validate the mode, passbands, and output ceiling', () => {
  const recipe = { version: 1, mode: 'isolate', bands: [{ hz: 400 }] };
  assert.equal(validateRecipe(recipe).bands[0].q, 24);
  assert.throws(() => validateRecipe({ ...recipe, bands: [{ hz: 400, q: 201 }] }), /Band Q/);
  assert.throws(() => validateRecipe({ ...recipe, ceilingDb: 1 }), /ceiling/);
});

test('finds an out-of-phase stereo tone and renders a matched solo within the ceiling', {
  skip: !hasFfmpeg && 'FFmpeg is required for the offline integration test'
}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'frequentzs-nature-eq-test-'));
  try {
    const input = join(dir, 'source.wav');
    const output = join(dir, 'solo.wav');
    const dryOutput = join(dir, 'dry.wav');
    // Build a stereo fixture whose 400 Hz component would disappear in a mono sum.
    const generated = spawnSync(ffmpeg, [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
      'aevalsrc=0.6*sin(2*PI*400*t)+0.2*sin(2*PI*900*t)|-0.6*sin(2*PI*400*t)+0.2*sin(2*PI*900*t):s=48000:d=2',
      '-c:a', 'pcm_f32le', input
    ], { encoding: 'utf8', windowsHide: true });
    assert.equal(generated.status, 0, generated.stderr);
    const source = analyze(input, { duration: 2, includeSpectrum: true });
    assert.ok(source.spectrum.length > 80);
    assert.ok(source.suggestions.some(({ hz }) => Math.abs(hz - 400) < 1));
    assert.ok(source.suggestions.some(({ hz }) => Math.abs(hz - 900) < 1));

    const recipe = {
      version: 1, mode: 'isolate', ceilingDb: -18, outputGainDb: 24,
      bands: [{ hz: 400 }, { hz: 900 }]
    };
    const result = render(input, recipe, { duration: 2, solo: 0, output, dryOutput });
    assert.ok(result.levelMatched);
    assert.ok(Math.abs(result.outputs[0].rmsDbfs - result.outputs[1].rmsDbfs) < 0.02);
    assert.ok(result.outputs.every(({ peakDbfs, durationSeconds }) => peakDbfs <= -18 && durationSeconds === 2));
    const solo = analyze(output, { duration: 2 });
    assert.ok(Math.abs(solo.suggestions[0].hz - 400) < 1);
    const muted = solo.suggestions.find(({ hz }) => Math.abs(hz - 900) < 1);
    assert.ok(!muted || muted.analysisLevelDb < solo.suggestions[0].analysisLevelDb - 35);
    assert.throws(() => render(input, recipe, { duration: 2, output }), /EEXIST/);
  } finally {
    for (const name of ['source.wav', 'solo.wav', 'dry.wav']) rmSync(join(dir, name), { force: true });
    rmdirSync(dir);
  }
});
