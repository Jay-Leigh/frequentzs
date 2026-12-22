import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runFfmpeg, sampleRate } from './analysis.mjs';
import { renderLoop } from './loop.mjs';

const ffmpeg = process.env.NATURE_EQ_FFMPEG || 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-version'], { windowsHide: true }).status === 0;

function decode(input) {
  return runFfmpeg(['-loglevel', 'error', '-i', input, '-f', 's32le', 'pipe:1'], { capture: true });
}

test('loop crossfades without silence, holds phase on seek and ends at zero exactly on time', {
  skip: !hasFfmpeg && 'FFmpeg is needed for loop verification'
}, () => {
  const folder = mkdtempSync(join(tmpdir(), 'frequentzs-loop-test-'));
  const input = join(folder, 'source.wav');
  const full = join(folder, 'full.flac');
  const seam = join(folder, 'seam.flac');
  const ending = join(folder, 'ending.flac');
  try {
    const fixture = spawnSync(ffmpeg, ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
      'aevalsrc=0.1*sin(2*PI*143.2*t)|0.08*cos(2*PI*213.4*t):s=48000:d=3.25', '-c:a', 'pcm_s24le', input],
    { encoding: 'utf8', windowsHide: true });
    assert.equal(fixture.status, 0, fixture.stderr);
    const settings = { duration: 14, overlap: 0.5, fade: 5, ceilingDb: -22 };
    const info = renderLoop(input, full, settings);
    assert.equal(info.periodSeconds, 2.75);
    assert.equal(info.durationFrames, 14 * sampleRate);
    assert.equal(info.fadeStartsAt, 9);
    assert.ok(info.peakDbfs <= -22);

    const audio = decode(full);
    const sample = index => audio.readInt32LE(index * 8) / 2 ** 31;
    const nearBoundary = Math.round(2.75 * sampleRate);
    assert.ok(Math.abs(sample(nearBoundary) - sample(nearBoundary - 1)) < 0.003);
    let boundaryPower = 0;
    for (let i = nearBoundary - 2400; i < nearBoundary + 2400; i++) boundaryPower += sample(i) ** 2;
    assert.ok(Math.sqrt(boundaryPower / 4800) > 0.015);

    for (const [file, start, length] of [[seam, 2.5, 1], [ending, 8.75, 5.25]]) {
      renderLoop(input, file, { ...settings, start, length });
      assert.deepEqual(decode(file), audio.subarray(start * sampleRate * 8, (start + length) * sampleRate * 8));
    }
    for (const seconds of [9, 10, 12, 13.5]) {
      const frame = Math.round(seconds * sampleRate) + 50;
      const expected = 1 - (frame - 9 * sampleRate) / (5 * sampleRate - 1);
      assert.ok(Math.abs(sample(frame) - expected * sample(frame - 2 * nearBoundary)) < 3 / 2 ** 23);
    }
    assert.equal(audio.readInt32LE(audio.length - 8), 0);
    assert.equal(audio.readInt32LE(audio.length - 4), 0);
  } finally {
    for (const path of [input, full, seam, ending]) rmSync(path, { force: true });
    rmdirSync(folder);
  }
});
