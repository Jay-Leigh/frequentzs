import { NATURE_SOUNDS } from './nature-catalogue.mjs';

export const SOUND_TRANSITION = 0.8;
const PITCH_TRANSITION = 2;

export const NATURE_BACKGROUNDS = Object.fromEntries(Object.entries(NATURE_SOUNDS).flatMap(([id, item]) => [
  [id, item.name + ' · field recording'], [id + '-chord', item.name + ' · ' + item.chord]
]));

export function natureAsset(id, tone = false) {
  if (typeof id !== 'string') return null;
  const chord = tone || id.endsWith('-chord');
  const key = !tone && chord ? id.slice(0, -6) : id;
  const sound = Object.hasOwn(NATURE_SOUNDS, key) ? NATURE_SOUNDS[key] : null;
  return sound ? chord ? sound.tone : sound.field : null;
}

export function natureOptions() {
  return Object.fromEntries([['sine', 'Synthesized tone'], ...Object.entries(NATURE_SOUNDS)
    .map(([id, sound]) => [id, sound.name + ' · ' + sound.chord])]);
}

export function validatePitch(pitch) {
  if (!Number.isFinite(pitch) || Math.abs(pitch) > 24) throw Error('Use a pitch shift from −24 to +24 semitones.');
  return pitch;
}

export function validateSoundChanges(changes, duration, backgrounds) {
  if (changes === undefined) return [];
  if (!Array.isArray(changes) || changes.length > 64) throw Error('Use up to 64 sound changes.');
  let previous = 0;
  return changes.map(change => {
    const { time, tone, background, pitch } = change ?? {};
    if (!Number.isFinite(time) || time <= previous || time >= duration) {
      throw Error('Sound changes must be in time order, after 0 and before the end.');
    }
    if (tone !== undefined && tone !== 'sine' && !natureAsset(tone, true)) throw Error('Choose a valid tone sound.');
    if (background !== undefined && (background === 'file' || !Object.hasOwn(backgrounds, background))) {
      throw Error('Choose a built-in background sound for the change.');
    }
    if (tone === undefined && background === undefined && pitch === undefined) throw Error('Choose a sound or pitch for each change.');
    previous = time;
    return { time, ...(tone === undefined ? {} : { tone }), ...(background === undefined ? {} : { background }),
      ...(pitch === undefined ? {} : { pitch: validatePitch(pitch) }) };
  });
}

export function soundRoutes(plan, lane) {
  const tone = lane === 'tone';
  const initial = tone ? plan.natureTone ?? 'sine' : plan.background;
  const routes = [{ id: initial, start: 0, fadeIn: 0, rates: [{ time: 0, value: tone ? 2 ** ((plan.tonePitch ?? 0) / 12) : 1 }] }];
  let current = routes[0];
  for (const change of plan.soundChanges ?? []) {
    if (change.time >= plan.duration) break;
    const id = change[lane] ?? current.id;
    const pitch = tone && change.pitch !== undefined ? 2 ** (change.pitch / 12) : null;
    if (id !== current.id) {
      current.end = change.time;
      const rate = pitch ?? rateAt(current.rates, change.time);
      current = { id, start: change.time, fadeIn: 0, rates: [{ time: change.time, value: rate }] };
      routes.push(current);
    } else if (pitch !== null) {
      const rate = rateAt(current.rates, change.time);
      current.rates = current.rates.filter(point => point.time < change.time);
      current.rates.push({ time: change.time, value: rate }, { time: change.time + PITCH_TRANSITION, value: pitch });
    }
  }
  current.end = plan.duration;
  routes.forEach((route, index) => {
    const previous = routes[index - 1];
    if (previous) {
      route.fadeIn = Math.min(SOUND_TRANSITION, (route.end - route.start) / 2, (previous.end - previous.start) / 2);
      previous.fadeOut = route.fadeIn;
    }
  });
  return routes;
}

export function rateAt(points, time) {
  const index = Math.max(0, points.findLastIndex(point => point.time <= time));
  const a = points[index], b = points[index + 1];
  if (!b) return a.value;
  return a.value + (b.value - a.value) * (time - a.time) / (b.time - a.time);
}

export function routePhase(route, time) {
  let phase = 0;
  const checkpoints = route.rates.filter(point => point.time < time);
  for (let i = 0; i < checkpoints.length; i++) {
    const from = checkpoints[i].time;
    const to = checkpoints[i + 1]?.time ?? time;
    phase += (rateAt(route.rates, from) + rateAt(route.rates, to)) * (to - from) / 2;
  }
  return phase;
}

export function routeGain(route, time) {
  if (time < route.start) return 0;
  if (time >= route.end) return route.fadeOut ? Math.max(0, 1 - (time - route.end) / route.fadeOut) : 0;
  return route.fadeIn ? Math.min(1, (time - route.start) / route.fadeIn) : 1;
}

export function stitchNatureLoop(context, source) {
  const overlap = Math.min(3 * source.sampleRate, Math.floor(source.length / 4));
  if (overlap < 2) return source;
  const length = source.length - overlap;
  const loop = context.createBuffer(source.numberOfChannels, length, source.sampleRate);
  for (let channel = 0; channel < source.numberOfChannels; channel++) {
    const input = source.getChannelData(channel);
    const output = loop.getChannelData(channel);
    output.set(input.subarray(overlap, length), overlap);
    for (let frame = 0; frame < overlap; frame++) {
      const head = (1 - Math.cos(Math.PI * frame / (overlap - 1))) / 2;
      output[frame] = input[length + frame] * (1 - head) + input[frame] * head;
    }
  }
  return loop;
}
