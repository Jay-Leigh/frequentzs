import { constants, copyFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runFfmpeg } from './analysis.mjs';
import { measure, render } from './render.mjs';
import { renderLoop } from './loop.mjs';

const library = resolve(process.argv[2] || '../nature-eq-local/chord-library');
const file = name => join(library, name);
const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
const write = (name, value) => writeFileSync(file(name), JSON.stringify(value, null, 2) + '\n');
const backup = 'library-before-warm-fire.json';
if (!existsSync(file(backup))) copyFileSync(file('library.json'), file(backup), constants.COPYFILE_EXCL);
const original = read(backup);
const items = original.filter(item => item.id !== 'frogs');
const fire = items.find(item => item.id === 'fire');
const rain = items.find(item => item.id === 'rain');

const previousRecipe = fire.recipe;
fire.label = 'Warm campfire';
fire.start = 12;
fire.recipe = {
  ...fire.recipe,
  textureGainDb: 0,
  bands: fire.recipe.bands.map((band, index) => ({ ...band, gainDb: [6, 8, 10, 10][index] }))
};
const oldFire = 'fire-ab-prior-mix.wav';
if (!existsSync(file(oldFire))) {
  render(file(fire.sourceFile), previousRecipe, { start: fire.start, duration: fire.duration, output: file(oldFire) });
}
fire.chordFile = 'fire-warm-chord.wav';
fire.dryFile = 'fire-warm-dry.wav';
fire.matchFile = 'fire-warm-matched.wav';
fire.recipeFile = 'fire-warm-recipe.json';
fire.changes = 'Original crackle blended through a warm filter and softened transient peaks, with C add9 underneath. The review excerpts are faded and level-adjusted.';
write(fire.recipeFile, { ...fire.recipe, provenance: {
  title: fire.title, creator: fire.creator, source: fire.source, license: fire.license, licenseUrl: fire.licenseUrl,
  changes: fire.changes
}});
if (!existsSync(file(fire.chordFile))) {
  render(file(fire.sourceFile), fire.recipe, { start: fire.start, duration: fire.duration, output: file(fire.chordFile) });
}
if (!existsSync(file(fire.matchFile)) && !existsSync(file(fire.dryFile))) {
  render(file(fire.sourceFile), fire.recipe, {
    start: fire.start, duration: fire.duration, output: file(fire.matchFile), dryOutput: file(fire.dryFile)
  });
}
const before = measure(file(oldFire));
const after = measure(file(fire.chordFile));
const matchedRms = Math.min(before.rmsDbfs, after.rmsDbfs);
fire.fireComparison = { before: 'fire-ab-before.wav', after: 'fire-ab-warm.wav' };
for (const [source, version, level] of [
  [oldFire, fire.fireComparison.before, before.rmsDbfs],
  [fire.chordFile, fire.fireComparison.after, after.rmsDbfs]
]) {
  if (!existsSync(file(version))) runFfmpeg([
    '-loglevel', 'error', '-n', '-i', file(source), '-map_metadata', '-1',
    '-af', 'volume=' + (matchedRms - level) + 'dB:precision=double', '-c:a', 'pcm_s24le', file(version)
  ]);
}
fire.rmsDbfs = after.rmsDbfs;
fire.peakDbfs = after.peakDbfs;
fire.matchedRmsDbfs = measure(file(fire.matchFile)).rmsDbfs;
write('fire-warm-audit.json', {
  before, after, matchedBefore: measure(file(fire.fireComparison.before)),
  matchedAfter: measure(file(fire.fireComparison.after))
});

for (const [item, longSourceDuration] of [[rain, 40], [fire, 36]]) {
  const preview = item.id + '-loop-review.wav';
  const full = item.id + '-loop-20min.flac';
  const auditFile = item.id + '-loop-audit.json';
  if (!existsSync(file(auditFile))) {
    const shortSource = item.id + '-loop-input-short.wav';
    const longSource = item.id + '-loop-input-full.wav';
    const load = (name, duration) => {
      if (!existsSync(file(name))) render(file(item.sourceFile), { ...item.recipe, fadeSeconds: 0 }, {
        start: item.start, duration, output: file(name)
      });
    };
    load(shortSource, 9);
    load(longSource, longSourceDuration);
    const short = renderLoop(file(shortSource), file(preview), { duration: 22, overlap: 1.5, fade: 5 });
    const long = renderLoop(file(longSource), file(full), { duration: 1200, overlap: 3, fade: 5 });
    write(auditFile, { shortSource, longSource, short, long });
  }
  const details = read(auditFile);
  item.loop = { preview, full, auditFile, periodSeconds: details.long.periodSeconds, fadeStartsAt: details.long.fadeStartsAt };
  process.stdout.write(JSON.stringify({ id: item.id, ...details }) + '\n');
}
write('library-warm-next.json', items);
renameSync(file('library-warm-next.json'), file('library.json'));
