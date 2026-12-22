import { spawnSync } from 'node:child_process';

export const sampleRate = 48000;
const fftSize = 16384;
const binHz = sampleRate / fftSize;
const maximumSeconds = 120;

export function runFfmpeg(args, { capture = false } = {}) {
  const result = spawnSync(process.env.NATURE_EQ_FFMPEG || 'ffmpeg', [
    '-nostdin', '-hide_banner', '-protocol_whitelist', 'file,pipe', ...args
  ], { encoding: capture ? 'buffer' : 'utf8', maxBuffer: 52 * 1024 * 1024, windowsHide: true });
  if (result.error) throw new Error('Could not run FFmpeg: ' + result.error.message);
  if (result.status !== 0) throw new Error(String(result.stderr).trim() || 'FFmpeg failed.');
  return capture ? result.stdout : result.stderr;
}

export function numberInRange(value, label, min, max) {
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(label + ' must be a number from ' + min + ' to ' + max + '.');
  }
  return value;
}

export function selection(input, start = 0, duration = 15) {
  numberInRange(start, 'Start seconds', 0, Number.MAX_SAFE_INTEGER);
  numberInRange(duration, 'Duration seconds', 0.5, maximumSeconds);
  return ['-ss', String(start), '-i', input, '-t', String(duration)];
}

function fft() {
  const real = new Float64Array(fftSize);
  const imag = new Float64Array(fftSize);
  const reverse = new Uint16Array(fftSize);
  const cosine = new Float64Array(fftSize / 2);
  const sine = new Float64Array(fftSize / 2);
  const window = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    if (i) reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) * fftSize / 2);
    const angle = 2 * Math.PI * i / fftSize;
    window[i] = 0.5 - 0.5 * Math.cos(angle);
    if (i < cosine.length) {
      cosine[i] = Math.cos(angle);
      sine[i] = -Math.sin(angle);
    }
  }
  return (pcm, first, channel) => {
    for (let i = 0; i < fftSize; i++) {
      real[reverse[i]] = pcm.readFloatLE((2 * (first + i) + channel) * 4) * window[i];
      imag[i] = 0;
    }
    for (let size = 2; size <= fftSize; size *= 2) {
      const half = size / 2;
      for (let j = 0; j < half; j++) {
        const twiddle = j * fftSize / size;
        const c = cosine[twiddle];
        const s = sine[twiddle];
        for (let i = j; i < fftSize; i += size) {
          const k = i + half;
          const x = real[k] * c - imag[k] * s;
          const y = real[k] * s + imag[k] * c;
          real[k] = real[i] - x;
          imag[k] = imag[i] - y;
          real[i] += x;
          imag[i] += y;
        }
      }
    }
    return Float64Array.from(cosine, (_, bin) => (real[bin] ** 2 + imag[bin] ** 2) * (4 / fftSize) ** 2);
  };
}

function prominence(power, bin) {
  let nearby = 0;
  for (let offset = 3; offset <= 10; offset++) nearby += power[bin - offset] + power[bin + offset];
  return 10 * Math.log10(Math.max(power[bin], 1e-16) / Math.max(nearby / 16, 1e-16));
}

function notes(hz) {
  const midi = 69 + 12 * Math.log2(hz / 440);
  const nearest = Math.round(midi);
  const pitch = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][nearest % 12];
  return {
    note: pitch + (Math.floor(nearest / 12) - 1),
    noteHz: round(440 * 2 ** ((nearest - 69) / 12), 2),
    cents: Math.round((midi - nearest) * 100)
  };
}

export function round(value, digits = 1) {
  return Number(value.toFixed(digits));
}

export function analyze(input, { start = 0, duration = 15, low = 80, high = 2000, limit = 8, includeSpectrum = false } = {}) {
  numberInRange(low, 'Low frequency', 40, 16000);
  numberInRange(high, 'High frequency', low + binHz, 20000);
  numberInRange(limit, 'Suggestion count', 1, 32);
  if (!Number.isInteger(limit)) throw new Error('Suggestion count must be an integer.');
  const pcm = runFfmpeg([
    '-loglevel', 'error', ...selection(input, start, duration), '-map', '0:a:0', '-vn',
    '-ac', '2', '-ar', String(sampleRate), '-f', 'f32le', 'pipe:1'
  ], { capture: true });
  const frames = pcm.length / 8;
  if (frames < fftSize) throw new Error('The selected audio contains less than 0.342 seconds of samples.');

  const spectrum = fft();
  const sumPower = new Float64Array(fftSize / 2);
  const recurrence = new Uint32Array(sumPower.length);
  const startBin = Math.ceil(low / binHz);
  const endBin = Math.floor(high / binHz);
  const last = frames - fftSize;
  const offsets = Math.min(240, Math.ceil(last / (fftSize / 2)) + 1);
  for (let i = 0; i < offsets; i++) {
    const first = Math.round(i * last / Math.max(1, offsets - 1));
    const left = spectrum(pcm, first, 0);
    const right = spectrum(pcm, first, 1);
    for (let bin = 0; bin < left.length; bin++) {
      left[bin] = (left[bin] + right[bin]) / 2;
      sumPower[bin] += left[bin];
    }
    for (let bin = startBin; bin <= endBin; bin++) {
      if (left[bin] > left[bin - 1] && left[bin] >= left[bin + 1] && prominence(left, bin) >= 5) {
        recurrence[bin - 1]++;
        recurrence[bin]++;
        recurrence[bin + 1]++;
      }
    }
  }

  const candidates = [];
  for (let bin = startBin; bin <= endBin; bin++) {
    const power = sumPower[bin];
    if (power <= sumPower[bin - 1] || power < sumPower[bin + 1]) continue;
    const level = 10 * Math.log10(power / offsets);
    const contrast = prominence(sumPower, bin);
    const persistence = Math.min(1, recurrence[bin] / offsets);
    if (level < -85 || contrast < 3 || persistence < 0.1) continue;
    const l = Math.log(sumPower[bin - 1]);
    const c = Math.log(power);
    const r = Math.log(sumPower[bin + 1]);
    const correction = 0.5 * (l - r) / (l - 2 * c + r) || 0;
    const frequency = (bin + (Number.isFinite(correction) ? correction : 0)) * binHz;
    candidates.push({
      hz: round(frequency, 2), ...notes(frequency), prominenceDb: round(contrast),
      windowShare: round(persistence, 2), analysisLevelDb: round(level),
      score: contrast + 18 * persistence + level * 0.2
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  const curve = [];
  if (includeSpectrum) {
    for (let first = Math.ceil(20 / binHz); first < sumPower.length;) {
      const end = Math.min(sumPower.length, Math.max(first + 1, Math.round(first * 2 ** (1 / 12))));
      const power = sumPower.subarray(first, end).reduce((sum, value) => sum + value, 0);
      const level = 10 * Math.log10(power / ((end - first) * offsets));
      curve.push({ hz: round(Math.sqrt(first * (end - 1)) * binHz, 2),
        analysisLevelDb: Number.isFinite(level) ? round(level) : null });
      first = end;
    }
  }
  return {
    startSeconds: start, durationSeconds: round(frames / sampleRate, 3), channelsAnalyzed: 2,
    sampleRate, fftBinHz: round(binHz, 3), windows: offsets,
    ...(includeSpectrum ? { spectrum: curve } : {}),
    suggestions: candidates.slice(0, limit).map(({ score, ...candidate }) => candidate)
  };
}
