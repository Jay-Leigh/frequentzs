export const CURVES = {
  monotone: 'Monotone cubic', linear: 'Linear', smooth: 'Smoothstep', smoother: 'Smootherstep',
  'ease-in': 'Ease in', 'ease-out': 'Ease out', exponential: 'Exponential',
};

export const MIX_TRACKS = {
  master: 'Master level', tone: 'Tone level', background: 'Background level', voice: 'Voice level', balance: 'Stereo balance',
};

export const MAX_POINTS = 96;
const SUBDIVISIONS = 32;

export function journeyTracks(mode, input) {
  if (mode === 'ambience') return {};
  if (mode === 'mono') return { centre: 'Frequency (Hz)' };
  return input === 'channels'
    ? { left: 'Left (Hz)', right: 'Right (Hz)' }
    : { centre: 'Centre (Hz)', beat: 'Beat offset (Hz)' };
}

function slope(points, index) {
  const previous = points[index - 1];
  const current = points[index];
  const next = points[index + 1];
  if (!previous || !next) return 0;
  const before = current.time - previous.time;
  const after = next.time - current.time;
  const a = (current.value - previous.value) / before;
  const b = (next.value - current.value) / after;
  if (!a || !b || Math.sign(a) !== Math.sign(b)) return 0;
  const w1 = 2 * after + before;
  const w2 = after + 2 * before;
  return (w1 + w2) / (w1 / a + w2 / b);
}

function interpolation(a, b, u, m0, m1, kind) {
  if (kind === 'monotone') {
    const d = b - a;
    const eased = u * u * (3 - 2 * u);
    return Math.min(Math.max(a, b), Math.max(Math.min(a, b),
      a + d * eased + m0 * u * (1 - u) ** 2 + m1 * u * u * (u - 1)));
  }
  if (kind === 'exponential' && a > 0 && b > 0) return a * (b / a) ** u;
  if (kind === 'smooth') u = u * u * (3 - 2 * u);
  if (kind === 'smoother') u = u ** 3 * (10 + u * (-15 + 6 * u));
  if (kind === 'ease-in') u *= u;
  if (kind === 'ease-out') u *= 2 - u;
  return a + (b - a) * u;
}

function sampleTrack(points) {
  const samples = [{ time: 0, value: points[0].value }];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const span = b.time - a.time;
    const m0 = slope(points, i - 1) * span;
    const m1 = slope(points, i) * span;
    const count = b.curve === 'linear' || a.value === b.value ? 1 : SUBDIVISIONS;
    for (let j = 1; j <= count; j++) {
      const u = j / count;
      samples.push(j === count ? { time: b.time, value: b.value } : {
        time: a.time + span * u,
        value: interpolation(a.value, b.value, u, m0, m1, b.curve),
      });
    }
  }
  return samples;
}

export function trackIndex(points, time) {
  let low = 1;
  let high = points.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (points[middle].time <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function trackValue(points, time, index = trackIndex(points, time)) {
  const previous = points[index - 1];
  const next = points[index];
  if (!next || time <= previous.time) return previous.value;
  return previous.value + (next.value - previous.value) * (time - previous.time) / (next.time - previous.time);
}

export function trajectoryPhase(points, time) {
  let phase = 0;
  let previous = points[0];
  for (const next of points.slice(1)) {
    if (time <= previous.time) break;
    const end = Math.min(time, next.time);
    const value = previous.value + (next.value - previous.value) * (end - previous.time) / (next.time - previous.time);
    phase += (end - previous.time) * (previous.value + value) / 2;
    previous = next;
  }
  return phase % 1;
}

export function compileJourney(journey, mode) {
  const tracks = Object.fromEntries(Object.entries(journey.tracks).map(([key, points]) => [key, sampleTrack(points)]));
  let left;
  let right;
  if (mode === 'ambience') left = right = [{ time: 0, value: 0 }, { time: journey.duration, value: 0 }];
  else if (mode === 'mono') left = right = tracks.centre;
  else if (journey.input === 'channels') ({ left, right } = tracks);
  else {
    const times = [...new Set([...tracks.centre, ...tracks.beat].map(point => point.time))].sort((a, b) => a - b);
    left = [];
    right = [];
    for (const time of times) {
      const centre = trackValue(tracks.centre, time);
      const halfBeat = trackValue(tracks.beat, time) / 2;
      left.push({ time, value: centre - halfBeat });
      right.push({ time, value: centre + halfBeat });
    }
  }
  return { duration: journey.duration, left, right, tracks,
    mix: Object.fromEntries(Object.keys(MIX_TRACKS).filter(key => tracks[key]).map(key => [key, tracks[key]])) };
}

export function validateJourney(raw, mode) {
  const { duration, input } = raw;
  if (!Number.isInteger(duration) || duration < 1 || duration > 86400) throw Error('Set a journey length from 1 second to 24 hours.');
  if (!['mono', 'binaural', 'monaural', 'ambience'].includes(mode) || !['centre', 'channels'].includes(input)) {
    throw Error('Choose a tone mode and frequency input for the journey.');
  }
  const required = journeyTracks(mode, input);
  const tracks = {};
  for (const [key, name] of Object.entries({ ...required, ...MIX_TRACKS })) {
    const points = raw.tracks?.[key];
    if (!Object.hasOwn(required, key) && points === undefined) continue;
    if (!Array.isArray(points) || points.length < 2 || points.length > MAX_POINTS) {
      throw Error(name + ' needs 2–' + MAX_POINTS + ' points.');
    }
    const min = key === 'beat' ? -20000 : key === 'balance' ? -100 : Object.hasOwn(MIX_TRACKS, key) ? 0 : 20;
    const max = Object.hasOwn(MIX_TRACKS, key) ? 100 : 20000;
    let previous = -1;
    tracks[key] = points.map((point, i) => {
      const { time, value } = point ?? {};
      const curve = point?.curve ?? 'monotone';
      if (!Number.isFinite(time) || time <= previous || time > duration ||
        (i === 0 && time !== 0) || (i === points.length - 1 && time !== duration)) {
        throw Error(name + ' points must run in order from 0 to ' + duration + ' seconds.');
      }
      if (!Number.isFinite(value) || value < min || value > max || !Object.hasOwn(CURVES, curve)) {
        throw Error(name + ' values must be from ' + min + ' to ' + max + ' with a valid curve.');
      }
      previous = time;
      return { time, value: Math.round(value * 100) / 100, curve };
    });
  }
  const journey = { duration, input, tracks };
  const { left, right } = compileJourney(journey, mode);
  if (mode !== 'ambience' && [...left, ...right].some(({ value }) => value < 20 || value > 20000)) {
    throw Error('Keep both audible frequencies within 20–20,000 Hz throughout the journey.');
  }
  return journey;
}

export function stagesToJourney(stages, mode, repeats = 1) {
  let time = 0;
  const checkpoints = [];
  const input = mode === 'mono' || mode === 'ambience' ? 'centre' : 'channels';
  const trackNames = Object.keys(journeyTracks(mode, input));
  for (let repeat = 0; repeat < repeats; repeat++) {
    for (const stage of stages) {
      const previous = checkpoints.at(-1);
      if (!previous || previous.left !== stage.left || (mode !== 'mono' && previous.right !== stage.right)) {
        checkpoints.push({ time, left: stage.left, right: stage.right });
      }
      time += stage.seconds;
    }
  }
  if (trackNames.length && checkpoints.length > MAX_POINTS) {
    throw Error('This session needs too many points to convert. Reduce its stages or repeats first.');
  }
  if (checkpoints.length === 1) checkpoints.push({ ...checkpoints[0], time });
  else checkpoints.at(-1).time = time;
  const tracks = Object.fromEntries(trackNames.map(key => [key, checkpoints.map(point => ({
    time: point.time, value: key === 'right' ? point.right : point.left, curve: 'monotone',
  }))]));
  return validateJourney({ duration: time, input, tracks }, mode);
}

export function journeyToStages(journey, mode) {
  const trajectory = compileJourney(journey, mode);
  const source = Object.keys(journeyTracks(mode, journey.input));
  const keys = source.flatMap(key => journey.tracks[key].map(point => Math.round(point.time)));
  const starts = [...new Set([0, ...keys.filter(time => time < journey.duration)])].sort((a, b) => a - b);
  const checkpoints = starts.map(time => ({ time, sample: time }));
  const last = checkpoints.at(-1);
  const remaining = journey.duration - last.time;
  if (remaining > 1 && ['left', 'right'].some(key =>
    trackValue(trajectory[key], last.sample) !== trackValue(trajectory[key], journey.duration))) {
    checkpoints.push({ time: last.time + Math.floor(remaining / 2), sample: journey.duration });
  }
  if (checkpoints.length > 64) throw Error('This journey needs more than 64 stages. Remove some points before converting.');
  return checkpoints.map(({ time, sample }, index) => ({
    seconds: (checkpoints[index + 1]?.time ?? journey.duration) - time,
    left: trackValue(trajectory.left, sample),
    right: trackValue(trajectory.right, sample),
  }));
}

function points(rows) {
  return rows.map(([time, value, curve = 'monotone']) => ({ time, value, curve }));
}

export const JOURNEY_PRESETS = [
  ['nap', ['sleep'], 'Power Nap Journey', 600, [[0, 104], [450, 95], [600, 110]],
    [[0, 14], [90, 6.7, 'ease-out'], [540, 7.4, 'linear'], [600, 14, 'smooth']], 'brown'],
  ['sleep', ['sleep'], 'Sleep Descent Journey', 1800, [[0, 180], [900, 140], [1800, 105]], [[0, 11], [420, 7], [1200, 3.5], [1800, 2]], 'rain'],
  ['morning', ['focus'], 'Morning Activation Journey', 900, [[0, 145], [900, 240]], [[0, 7], [300, 10], [900, 16]], 'breeze'],
  ['meditate', ['mind', 'spirit'], 'Deep Meditation Journey', 1500, [[0, 205], [700, 168], [1500, 214]], [[0, 10], [360, 6], [1200, 6.5], [1500, 10]], 'rain'],
  ['work', ['focus'], 'Deep Work Journey', 2700, [[0, 215], [2700, 245]], [[0, 10], [600, 15], [2100, 17], [2700, 10]], 'pink'],
  ['reset', ['body', 'mind'], 'Stress Reset Journey', 900, [[0, 200], [650, 144], [900, 180]], [[0, 14], [250, 8], [660, 6.5], [900, 9]], 'rain'],
  ['creative', ['mind', 'focus'], 'Creative Flow Journey', 1800, [[0, 200], [1800, 215]], [[0, 10], [450, 6], [900, 10], [1350, 6.5], [1800, 10]], 'breeze'],
  ['study', ['focus'], 'Memory & Learning Journey', 1800, [[0, 205], [900, 238], [1800, 210]], [[0, 10], [500, 15], [1200, 7], [1800, 10]], 'pink'],
  ['nature-6hz', ['sleep', 'mind'], 'Quiet Rain · 6 Hz Journey', 600, [[0, 403], [300, 399], [600, 403]],
    [[0, 6], [600, 6]], 'nature-rain'],
].map(([id, categories, name, duration, centre, beat, background]) => ({
  id: 'journey-' + id,
  session: {
    name, categories, mode: 'binaural', waveform: 'sine', background, cutoff: 2300, fadeSeconds: 5,
    journey: { duration, input: 'centre', tracks: { centre: points(centre), beat: points(beat),
      ...(id === 'nature-6hz' ? { tone: points([[0, 28], [300, 22], [600, 28]]) } : {}) } },
  },
}));
