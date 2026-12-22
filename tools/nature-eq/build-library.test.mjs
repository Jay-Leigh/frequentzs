import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from './analysis.mjs';

const ffmpeg = process.env.NATURE_EQ_FFMPEG || 'ffmpeg';
const hasFfmpeg = spawnSync(ffmpeg, ['-version'], { windowsHide: true }).status === 0;
const builder = fileURLToPath(new URL('./build-library.mjs', import.meta.url));

test('library rebuilds publish matching audio, recipe and measurements and repair missing outputs', {
  skip: !hasFfmpeg && 'FFmpeg is required for the library integration test'
}, () => {
  const parent = resolve(tmpdir());
  const dir = mkdtempSync(join(parent, 'frequentzs-library-test-'));
  const file = name => join(dir, name);
  const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
  const writeSources = hz => writeFileSync(file('sources.json'), JSON.stringify([
    { id: 'fixture', name: 'fixture.wav', hz: [hz], start: 0, duration: 2 }
  ]));
  function build() {
    const result = spawnSync(process.execPath, [builder, dir], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
  }
  function check(hz) {
    const [entry] = read('library.json');
    assert.equal(entry.recipe.bands[0].hz, hz);
    assert.equal(read('fixture-recipe.json').bands[0].hz, hz);
    assert.equal(entry.measuredBands[0].targetHz, hz);
    assert.ok(Math.abs(entry.measuredBands[0].measuredHz - hz) < 1);
    assert.ok(Math.abs(analyze(file('fixture-chord.wav'), { duration: 2, low: 360, high: 720 }).suggestions[0].hz - hz) < 1);
    const measurements = read('fixture-measurements.json');
    assert.equal(measurements.audition.path, file('fixture-chord.wav'));
    assert.deepEqual(measurements.matched.outputs.map(output => output.path),
      [file('fixture-matched.wav'), file('fixture-dry.wav')]);
    assert.ok(measurements.fingerprint);
    assert.ok(existsSync(file('fixture-dry.wav')));
    assert.ok(!readdirSync(dir).some(name => name.startsWith('.rebuild-')));
  }
  try {
    const fixture = spawnSync(ffmpeg, [
      '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
      'aevalsrc=0.2*sin(2*PI*440*t)+0.2*sin(2*PI*660*t):s=48000:d=2',
      '-c:a', 'pcm_s24le', file('fixture-source.wav')
    ], { encoding: 'utf8', windowsHide: true });
    assert.equal(fixture.status, 0, fixture.stderr);
    writeSources(440);
    build();
    check(440);
    const first = read('fixture-measurements.json').fingerprint;

    writeSources(660);
    build();
    check(660);
    assert.notEqual(read('fixture-measurements.json').fingerprint, first);

    rmSync(file('fixture-measurements.json'));
    build();
    check(660);

    rmSync(file('fixture-dry.wav'));
    build();
    check(660);
  } finally {
    assert.match(relative(parent, dir), /^frequentzs-library-test-[^\\/]+$/);
    rmSync(dir, { recursive: true, force: true });
  }
});
