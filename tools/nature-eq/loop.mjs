import { constants, copyFileSync, mkdtempSync, rmdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { numberInRange, runFfmpeg, sampleRate } from './analysis.mjs';
import { measure } from './render.mjs';

const frames = seconds => Math.round(seconds * sampleRate);

export function renderLoop(input, output, {
  duration, overlap = 1.5, fade = 5, start = 0, length, ceilingDb = -18
}) {
  numberInRange(duration, 'Loop duration', 0.05, 86400);
  numberInRange(overlap, 'Overlap seconds', 0.01, 10);
  numberInRange(fade, 'Ending fade seconds', 0.01, duration);
  numberInRange(start, 'Seek seconds', 0, duration - 1 / sampleRate);
  numberInRange(length ?? duration - start, 'Excerpt seconds', 1 / sampleRate, duration - start + 1e-9);
  numberInRange(ceilingDb, 'Sample peak ceiling', -48, -1);
  const extension = extname(output).toLowerCase();
  if (!['.wav', '.flac'].includes(extension)) throw new Error('Choose a WAV or FLAC destination.');

  const source = measure(input);
  if (source.sampleRate !== sampleRate) throw new Error('The loop source must use 48 kHz.');
  if (!Number.isFinite(source.peakDbfs)) throw new Error('The loop source is silent.');
  const sourceFrames = frames(source.durationSeconds);
  const overlapFrames = frames(overlap);
  const periodFrames = sourceFrames - overlapFrames;
  if (periodFrames <= overlapFrames) throw new Error('Source length must exceed twice the overlap.');

  // Each cycle begins with tail -> head, then continues through the untouched middle.
  // Complementary raised sine gains avoid a gain jump for correlated tone layers.
  const stitch = [
    '[0:a:0]aformat=sample_fmts=dbl:channel_layouts=stereo,asplit=3[tail][head][middle]',
    '[tail]atrim=start_sample=' + periodFrames + ',asetpts=PTS-STARTPTS[t]',
    '[head]atrim=end_sample=' + overlapFrames + ',asetpts=PTS-STARTPTS[h]',
    '[middle]atrim=start_sample=' + overlapFrames + ':end_sample=' + periodFrames + ',asetpts=PTS-STARTPTS[m]',
    '[t][h]acrossfade=ns=' + overlapFrames + ':c1=hsin:c2=hsin[x]',
    '[x][m]concat=n=2:v=0:a=1[cycle]'
  ].join(';');
  const durationFrames = frames(duration);
  const fadeFrames = frames(fade);
  const fadeStart = durationFrames - fadeFrames;
  const first = frames(start);
  const end = length === undefined ? durationFrames : Math.min(durationFrames, first + frames(length));
  const folder = mkdtempSync(join(tmpdir(), 'frequentzs-loop-'));
  const cycle = join(folder, 'cycle.wav');
  const temporary = join(folder, 'render' + extension);

  try {
    runFfmpeg(['-loglevel', 'error', '-i', input, '-filter_complex', stitch,
      '-map', '[cycle]', '-map_metadata', '-1', '-c:a', 'pcm_f64le', cycle]);
    const cycleInfo = measure(cycle);
    if (frames(cycleInfo.durationSeconds) !== periodFrames) {
      throw new Error('The stitched loop has an unexpected sample count.');
    }
    const gainDb = Math.min(0, ceilingDb - 0.01 - cycleInfo.peakDbfs);
    const beginningFade = Math.min(frames(0.18), Math.floor(durationFrames / 4));
    const process = [
      'aloop=loop=-1:size=' + periodFrames,
      'atrim=end_sample=' + end,
      'afade=t=in:ss=0:ns=' + beginningFade,
      'afade=t=out:ss=' + fadeStart + ':ns=' + Math.max(1, fadeFrames - 1),
      'atrim=start_sample=' + first,
      'asetpts=N/SR/TB',
      'volume=' + gainDb + 'dB:precision=double'
    ].join(',');
    const codec = extension === '.flac'
      ? ['-c:a', 'flac', '-sample_fmt', 's32', '-bits_per_raw_sample', '24']
      : ['-c:a', 'pcm_s24le'];
    runFfmpeg(['-loglevel', 'error', '-i', cycle, '-af', process, '-map_metadata', '-1', ...codec, temporary]);
    const summary = measure(temporary);
    if (frames(summary.durationSeconds) !== end - first) throw new Error('Loop export ended at the wrong sample.');
    if (summary.peakDbfs > ceilingDb + 0.001) throw new Error('Loop exceeds the configured digital ceiling.');
    copyFileSync(temporary, output, constants.COPYFILE_EXCL);
    return {
      ...summary, fadeStartsAt: fadeStart / sampleRate, fadeSeconds: fadeFrames / sampleRate,
      periodSeconds: periodFrames / sampleRate, overlapSeconds: overlapFrames / sampleRate,
      excerptStartsAt: first / sampleRate, durationFrames: end - first
    };
  } finally {
    rmSync(cycle, { force: true });
    rmSync(temporary, { force: true });
    rmdirSync(folder);
  }
}
