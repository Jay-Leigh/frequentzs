import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { analyze } from './analysis.mjs';
import { render } from './render.mjs';

const library = resolve(process.argv[2] || '../nature-eq-local/chord-library');
const inputs = JSON.parse(readFileSync(join(library, 'sources.json'), 'utf8'));
const staging = mkdtempSync(join(library, '.rebuild-'));
const backups = join(staging, 'backups');
const files = [];
const records = [];
const results = [];
const json = value => JSON.stringify(value, null, 2) + '\n';

function publish() {
  const changed = [...files, ...records, 'library.json'];
  mkdirSync(backups);
  for (const name of changed) {
    const current = join(library, name);
    if (existsSync(current)) copyFileSync(current, join(backups, name));
  }
  const installed = new Set();
  try {
    // Invalidate the completion marker before installing any of its outputs.
    for (const name of records) {
      rmSync(join(library, name), { force: true });
      installed.add(name);
    }
    for (const name of changed) {
      renameSync(join(staging, name), join(library, name));
      installed.add(name);
    }
  } catch (error) {
    for (const name of installed) {
      const backup = join(backups, name);
      const current = join(library, name);
      if (existsSync(backup)) renameSync(backup, current);
      else rmSync(current, { force: true });
    }
    throw error;
  }
}

try {
  const ids = new Set();
  for (const { id, name, hz, start, duration, controls, ...metadata } of inputs) {
    if (typeof id !== 'string' || !/^[a-z0-9-]+$/.test(id) || ids.has(id)) {
      throw new Error('Library sources must have unique filename-safe IDs.');
    }
    ids.add(id);
    const sourceFile = id + '-source' + extname(name);
    const source = join(library, sourceFile);
    const recipe = {
      version: 1, mode: 'resonate', ceilingDb: -18, outputGainDb: 30, fadeSeconds: 0.25,
      bands: hz.map((frequency, index) => ({
        hz: frequency, q: id === 'drops' || id === 'fire' ? 32 : 46,
        gainDb: Math.min(18, 11 + index * 2), ...controls?.[index]
      }))
    };
    const chordFile = id + '-chord.wav';
    const dryFile = id + '-dry.wav';
    const matchFile = id + '-matched.wav';
    const recipeFile = id + '-recipe.json';
    const recordFile = id + '-measurements.json';
    const recipeText = json(recipe);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify({ version: 1, sourceFile, start, duration, recipe }))
      .update(readFileSync(source)).digest('hex');
    let readings;
    const generated = [chordFile, dryFile, matchFile, recipeFile];
    if ([...generated, recordFile].every(file => existsSync(join(library, file)))) {
      try {
        const cached = JSON.parse(readFileSync(join(library, recordFile), 'utf8'));
        if (cached.fingerprint === fingerprint && cached.audition && cached.matched?.outputs?.length === 2
          && readFileSync(join(library, recipeFile), 'utf8') === recipeText) readings = cached;
      } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
      }
    }
    let outputRoot = library;
    if (!readings) {
      outputRoot = staging;
      const matched = render(source, recipe, {
        start, duration, output: join(staging, matchFile), dryOutput: join(staging, dryFile)
      });
      const audition = render(source, recipe, { start, duration, output: join(staging, chordFile) });
      readings = {
        fingerprint,
        audition: { ...audition.outputs[0], path: join(library, chordFile) },
        matched: { ...matched, outputs: matched.outputs.map((entry, index) => ({
          ...entry, path: join(library, index === 0 ? matchFile : dryFile)
        })) }
      };
      writeFileSync(join(staging, recipeFile), recipeText);
      writeFileSync(join(staging, recordFile), json(readings));
      files.push(...generated);
      records.push(recordFile);
    }
    const inputSpectrum = analyze(source, { start, duration, low: 80, high: 2600, limit: 5 });
    const chordSpectrum = analyze(join(outputRoot, chordFile), { duration, low: 75, high: Math.max(900, Math.max(...hz) + 30), limit: 16 });
    const measuredBands = hz.map(targetHz => {
      const peak = chordSpectrum.suggestions.find(({ hz }) => Math.abs(hz - targetHz) < 8);
      return { targetHz, measuredHz: peak?.hz ?? null };
    });
    results.push({
      id, start, duration, ...metadata, sourceFile, chordFile, dryFile, matchFile, recipeFile, recipe,
      suggested: inputSpectrum.suggestions, measuredBands,
      changes: 'Trimmed, faded, and level adjusted for review. The chord version also uses tuned resonators.',
      rmsDbfs: readings.audition.rmsDbfs, peakDbfs: readings.audition.peakDbfs,
      matchedRmsDbfs: readings.matched.outputs[0].rmsDbfs
    });
  }
  writeFileSync(join(staging, 'library.json'), json(results));
  publish();
  for (const { id, chord, rmsDbfs, measuredBands } of results) {
    process.stdout.write(JSON.stringify({ id, chord, rmsDbfs, measuredBands }) + '\n');
  }
} finally {
  rmSync(staging, { recursive: true, force: true });
}
