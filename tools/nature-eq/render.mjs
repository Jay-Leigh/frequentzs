import { constants, copyFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { numberInRange, round, runFfmpeg, sampleRate, selection } from './analysis.mjs';

export function validateRecipe(recipe) {
  if (!recipe || recipe.version !== 1 || !['eq', 'isolate', 'resonate'].includes(recipe.mode)) {
    throw new Error('Expected a version 1 recipe with mode eq, isolate, or resonate.');
  }
  if (!Array.isArray(recipe.bands) || recipe.bands.length < 1 || recipe.bands.length > 8) {
    throw new Error('A recipe needs 1–8 bands.');
  }
  const fadeSeconds = numberInRange(recipe.fadeSeconds ?? 0.12, 'Fade seconds', 0, 2);
  const ceilingDb = numberInRange(recipe.ceilingDb ?? -12, 'Sample peak ceiling in dBFS', -48, -1);
  const outputGainDb = numberInRange(recipe.outputGainDb ?? 0, 'Output gain in dB', -48, 30);
  const bands = recipe.bands.map((band, index) => {
    if (!band || typeof band !== 'object') throw new Error('Invalid band ' + (index + 1) + '.');
    return {
      hz: numberInRange(band.hz, 'Band frequency', 20, 20000),
      q: numberInRange(band.q ?? (recipe.mode === 'resonate' ? 90 : 24), 'Band Q', 0.25, 200),
      gainDb: numberInRange(band.gainDb ?? 0, 'Band gain in dB', -48, 18)
    };
  });
  const textureGainDb = recipe.textureGainDb === undefined ? undefined
    : numberInRange(recipe.textureGainDb, 'Texture gain in dB', -48, 12);
  if (textureGainDb !== undefined && recipe.mode !== 'resonate') {
    throw new Error('Original texture is available in resonate mode.');
  }
  return { version: 1, mode: recipe.mode, bands, fadeSeconds, ceilingDb, outputGainDb,
    ...(textureGainDb === undefined ? {} : { textureGainDb }) };
}

const asGain = db => 10 ** (db / 20);
const dryFilter = 'anull';
const stereoFormat = 'aresample=' + sampleRate + ',aformat=sample_fmts=dbl:channel_layouts=stereo';

function filters(recipe, solo) {
  const { mode, bands } = recipe;
  const chosen = solo === undefined ? bands : [bands[solo]];
  const signal = stereoFormat;
  if (mode === 'eq' && solo === undefined) {
    const eq = chosen.map(({ hz, q, gainDb }) => 'equalizer=f=' + hz + ':t=q:w=' + q
      + ':g=' + gainDb + ':a=tdii:r=f64');
    return '[0:a:0]' + [signal, ...eq].join(',') + '[out]';
  }
  const paths = chosen.map(({ hz, q, gainDb }) => {
    const bandpass = 'bandpass=f=' + hz + ':t=q:w=' + q + ':a=tdii:r=f64';
    const stages = mode === 'resonate' ? bandpass : bandpass + ',' + bandpass;
    return stages + ',volume=' + (asGain(mode === 'eq' ? 0 : gainDb) / chosen.length) + ':precision=double';
  });
  if (solo === undefined && recipe.textureGainDb !== undefined) {
    paths.push('highpass=f=65,asoftclip=type=tanh:threshold=0.017:oversample=4'
      + ',lowpass=f=4300,volume=' + asGain(recipe.textureGainDb) + ':precision=double');
  }
  if (paths.length === 1) return '[0:a:0]' + signal + ',' + paths[0] + '[out]';

  const inputs = paths.map((_, index) => '[band' + index + ']');
  const outputs = paths.map((_, index) => '[mix' + index + ']');
  return [
    '[0:a:0]' + signal + ',asplit=' + paths.length + inputs.join(''),
    ...paths.map((path, index) => inputs[index] + path + outputs[index]),
    outputs.join('') + 'amix=inputs=' + paths.length + ':normalize=0'
      + (solo === undefined && recipe.textureGainDb !== undefined
        ? ',asoftclip=type=tanh:threshold=0.0035:oversample=4,lowpass=f=4300' : '') + '[out]'
  ].join(';');
}

export function measure(filename) {
  const log = runFfmpeg([
    '-nostats', '-i', filename, '-map', '0:a:0',
    '-af', 'astats=measure_perchannel=none:measure_overall=Peak_level+RMS_level+Number_of_samples',
    '-f', 'null', '-'
  ]);
  function read(label) {
    const match = log.match(new RegExp(label + ':\\s+(-inf|-?\\d+(?:\\.\\d+)?)'));
    if (!match) throw new Error('FFmpeg did not report ' + label + '.');
    return match[1] === '-inf' ? -Infinity : Number(match[1]);
  }
  const rate = log.match(/Audio:.*?(\d+) Hz/);
  if (!rate) throw new Error('Could not determine sample rate.');
  return {
    sampleRate: Number(rate[1]),
    peakDbfs: read('Peak level dB'),
    rmsDbfs: read('RMS level dB'),
    durationSeconds: read('Number of samples') / Number(rate[1])
  };
}

function writeIntermediate(input, graph, output, start, duration) {
  runFfmpeg([
    '-loglevel', 'error', ...selection(input, start, duration), '-filter_complex', graph,
    '-map', '[out]', '-map_metadata', '-1', '-c:a', 'pcm_f64le', output
  ]);
}

function writePcm(input, output, gainDb) {
  runFfmpeg([
    '-loglevel', 'error', '-i', input, '-map', '0:a:0', '-map_metadata', '-1',
    '-af', 'volume=' + gainDb + 'dB:precision=double', '-c:a', 'pcm_s24le', output
  ]);
}

function fade(input, output, seconds, duration) {
  const length = Math.min(seconds, duration / 4);
  const filter = length
    ? 'afade=t=in:d=' + length + ',afade=t=out:st=' + (duration - length) + ':d=' + length
    : dryFilter;
  runFfmpeg([
    '-loglevel', 'error', '-i', input, '-map', '0:a:0', '-af', filter, '-c:a', 'pcm_f64le', output
  ]);
}

export function render(input, rawRecipe, { start = 0, duration = 15, output, dryOutput, solo } = {}) {
  const recipe = validateRecipe(rawRecipe);
  if (solo !== undefined && (!Number.isInteger(solo) || solo < 0 || solo >= recipe.bands.length)) {
    throw new Error('Solo band number is out of range.');
  }
  const targets = (dryOutput ? [output, dryOutput] : [output]).map(file => resolve(file));
  if (new Set(targets).size !== targets.length || targets.some(file => !/\.wav$/i.test(file))) {
    throw new Error('Output paths must be distinct .wav files.');
  }
  const folder = mkdtempSync(join(tmpdir(), 'frequentzs-eq-'));
  const scratch = [];
  const installed = [];
  const file = name => {
    const path = join(folder, name + '.wav');
    scratch.push(path);
    return path;
  };
  try {
    const variants = [{ name: 'processed', graph: filters(recipe, solo) }];
    if (dryOutput) {
      variants.push({ name: 'dry', graph: '[0:a:0]' + stereoFormat + '[out]' });
    }
    for (const variant of variants) {
      const raw = file(variant.name + '-raw');
      const faded = file(variant.name + '-faded');
      writeIntermediate(input, variant.graph, raw, start, duration);
      const initial = measure(raw);
      if (initial.durationSeconds < 0.05) throw new Error('The selection contains no usable audio.');
      fade(raw, faded, recipe.fadeSeconds, initial.durationSeconds);
      variant.faded = faded;
      variant.level = measure(faded);
      const requestedGain = variant.name === 'dry' ? 0 : recipe.outputGainDb;
      variant.gainDb = Math.min(requestedGain, recipe.ceilingDb - 0.01 - variant.level.peakDbfs);
    }
    const match = variants.length === 2 && variants.every(variant => Number.isFinite(variant.level.rmsDbfs));
    if (variants.length === 2 && !match) throw new Error('Cannot level-match a silent audition.');
    if (match) {
      const target = Math.min(...variants.map(({ level, gainDb }) => level.rmsDbfs + gainDb));
      for (const variant of variants) variant.gainDb = target - variant.level.rmsDbfs;
    }
    const versions = variants.map((variant, index) => {
      const final = file(variant.name + '-final');
      writePcm(variant.faded, final, variant.gainDb);
      const measured = measure(final);
      copyFileSync(final, targets[index], constants.COPYFILE_EXCL);
      installed.push(targets[index]);
      return {
        kind: variant.name, path: targets[index], ...measured,
        peakDbfs: Number.isFinite(measured.peakDbfs) ? round(measured.peakDbfs, 3) : null,
        rmsDbfs: Number.isFinite(measured.rmsDbfs) ? round(measured.rmsDbfs, 3) : null,
        appliedGainDb: round(variant.gainDb, 3)
      };
    });
    return { startSeconds: start, ceilingDbfs: recipe.ceilingDb, levelMatched: match, outputs: versions };
  } catch (error) {
    for (const target of installed) unlinkSync(target);
    throw error;
  } finally {
    for (const path of scratch) {
      try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    rmdirSync(folder);
  }
}
