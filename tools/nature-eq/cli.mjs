import { readFileSync, realpathSync, statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { analyze } from './analysis.mjs';
import { measure, render, validateRecipe } from './render.mjs';

const string = { type: 'string' };
const commands = {
  analyze: { input: string, start: string, duration: string, low: string, high: string, limit: string, spectrum: { type: 'boolean' } },
  render: { input: string, recipe: string, start: string, duration: string, output: string, solo: string },
  compare: {
    input: string, recipe: string, start: string, duration: string,
    output: string, 'dry-output': string, solo: string
  },
  measure: { input: string },
  validate: { recipe: string }
};

function required(options, name) {
  const value = options[name];
  if (!value) throw new Error('Missing --' + name + '.');
  return value;
}

function localFile(path) {
  const filename = realpathSync(path);
  if (!statSync(filename).isFile()) throw new Error('Expected a local file: ' + path);
  return filename;
}

function numeric(options, key) {
  if (options[key] === undefined) return undefined;
  if (!options[key].trim()) throw new Error('--' + key + ' requires a number.');
  const value = Number(options[key]);
  if (!Number.isFinite(value)) throw new Error('--' + key + ' requires a number.');
  return value;
}

function main([command = 'help', ...args]) {
  if (command === 'help' || command === '--help') {
    return {
      name: 'FrequentZs Nature EQ',
      commands: Object.fromEntries(Object.entries(commands).map(([key, options]) => [key, Object.keys(options)])),
      required: {
        analyze: ['input'], render: ['input', 'recipe', 'output'],
        compare: ['input', 'recipe', 'output', 'dry-output'], measure: ['input'], validate: ['recipe']
      },
      defaults: { start: 0, duration: 15, low: 80, high: 2000, limit: 8 },
      solo: 'One-based index. Omit to render all enabled bands.'
    };
  }
  if (!Object.hasOwn(commands, command)) throw new Error('Unknown command. Run help for available commands.');
  const { values } = parseArgs({ args, options: commands[command], strict: true });
  const recipe = () => JSON.parse(readFileSync(localFile(required(values, 'recipe')), 'utf8').replace(/^\uFEFF/, ''));
  if (command === 'validate') return validateRecipe(recipe());
  const input = localFile(required(values, 'input'));
  if (command === 'measure') {
    const result = measure(input);
    return { ...result, peakDbfs: Number.isFinite(result.peakDbfs) ? result.peakDbfs : null,
      rmsDbfs: Number.isFinite(result.rmsDbfs) ? result.rmsDbfs : null };
  }
  const start = numeric(values, 'start');
  const duration = numeric(values, 'duration');
  if (command === 'analyze') {
    return analyze(input, {
      start, duration, low: numeric(values, 'low'), high: numeric(values, 'high'), limit: numeric(values, 'limit'), includeSpectrum: values.spectrum
    });
  }
  const solo = numeric(values, 'solo');
  return render(input, recipe(), {
    start, duration, output: required(values, 'output'),
    dryOutput: command === 'compare' ? required(values, 'dry-output') : undefined,
    solo: solo === undefined ? undefined : solo - 1
  });
}

try {
  process.stdout.write(JSON.stringify(main(process.argv.slice(2)), null, 2) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({ error: error.message }) + '\n');
  process.exitCode = 1;
}
