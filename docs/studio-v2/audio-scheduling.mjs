import { trackIndex, trackValue, trajectoryPhase } from './journey.mjs';
import { rateAt, routeGain, routePhase } from './nature.mjs';
import { frequencyAt, glideValue } from './presets.mjs';

const START_FADE = 0.22;
const MASTER_GAIN = 0.22;
const CURVE_POINTS = 128;

function automateFrequency(param, stages, channel, offset, start) {
  param.setValueAtTime(frequencyAt(stages, offset, channel), start);

  for (let index = 1; index < stages.length; index++) {
    const stage = stages[index];
    const end = stage.start + stage.glide;
    if (end <= offset) continue;
    if (stages[index - 1][channel] === stage[channel]) continue;
    if (stage.glide === 0) {
      param.setValueAtTime(stage[channel], start + (stage.start - offset));
      continue;
    }
    const begin = Math.max(stage.start, offset);
    const values = Float32Array.from({ length: CURVE_POINTS }, (_, frame) => {
      const position = begin + (end - begin) * frame / (CURVE_POINTS - 1);
      return glideValue(stages[index - 1][channel], stage[channel], (position - stage.start) / stage.glide);
    });
    param.setValueCurveAtTime(values, start + (begin - offset), end - begin);
  }
}

export function phaseCycles(stages, channel, position) {
  let cycles = 0;
  for (const [index, stage] of stages.entries()) {
    const elapsed = Math.min(position, stages[index + 1]?.start ?? position) - stage.start;
    if (elapsed <= 0) break;
    const target = Math.fround(stage[channel]);
    if (index === 0 || stage.glide === 0) {
      cycles += elapsed * target;
      continue;
    }
    const initial = stages[index - 1][channel];
    const glide = Math.min(elapsed, stage.glide);
    const interval = stage.glide / (CURVE_POINTS - 1);
    for (let sample = 0; sample < CURVE_POINTS - 1 && sample * interval < glide; sample++) {
      const fraction = sample / (CURVE_POINTS - 1);
      const left = Math.fround(glideValue(initial, stage[channel], fraction));
      const right = Math.fround(glideValue(initial, stage[channel], fraction + 1 / (CURVE_POINTS - 1)));
      const used = Math.min(interval, glide - sample * interval);
      cycles += used * (left + (right - left) * used / (2 * interval));
    }
    cycles += (elapsed - glide) * target;
  }
  return (cycles % 1 + 1) % 1;
}

export function startEnvelope(param, start, offset, plan) {
  const end = start + (plan.duration - offset);
  const fade = start + Math.max(0, plan.fadeStart - offset);
  const fadeInDone = Math.min(start + START_FADE, end);
  const scale = time => Math.min(1, (end - time) / (plan.duration - plan.fadeStart));

  param.setValueAtTime(0, start);
  if (fade > start && fade < fadeInDone) {
    param.linearRampToValueAtTime(MASTER_GAIN * (fade - start) / START_FADE, fade);
  }
  param.linearRampToValueAtTime(MASTER_GAIN * scale(fadeInDone), fadeInDone);
  if (fade > fadeInDone) param.setValueAtTime(MASTER_GAIN, fade);
  param.linearRampToValueAtTime(0, end);
}

export function connectSource(context, source, gain, destination) {
  const control = context.createGain();
  control.gain.value = gain;
  source.connect(control);
  control.connect(destination);
  return control;
}

export function voiceSegments(clip, bufferDuration, position, end) {
  if (!clip) return [];
  const length = Math.min(clip.trimEnd, bufferDuration) - clip.trimStart;
  if (length <= 0) return [];
  const segments = [];
  for (let index = 0; index < clip.repeats; index++) {
    const start = clip.start + index * (length + clip.gap);
    const begin = Math.max(start, position);
    const finish = Math.min(start + length, end);
    if (finish > begin) segments.push({ begin, finish, from: clip.trimStart + begin - start });
  }
  return segments;
}

export function scheduleTrack(param, points, offset, until, start, scale = value => value) {
  let index = trackIndex(points, offset);
  param.setValueAtTime(scale(trackValue(points, offset, index)), start);
  for (; index < points.length && points[index].time < until; index++) {
    const point = points[index];
    param.linearRampToValueAtTime(scale(point.value), start + (point.time - offset));
  }
  if (until > offset) param.linearRampToValueAtTime(scale(trackValue(points, until, index)), start + (until - offset));
}

export function scheduleOscillator(context, tone, plan, channel, { offset, start, renderUntil, alignPhase, seekFrequency, seekGlide, shift }) {
  const track = plan.trajectory?.[channel];
  if ((alignPhase || track) && offset > 0) {
    const phase = 2 * Math.PI * (track ? trajectoryPhase(track, offset) : phaseCycles(plan.stages, channel, offset));
    tone.setPeriodicWave(context.createPeriodicWave(
      new Float32Array([0, Math.sin(phase)]), new Float32Array([0, Math.cos(phase)]),
      { disableNormalization: true },
    ));
  }
  const from = seekFrequency;
  const glide = from === undefined ? 0 : seekGlide;
  const resumeAt = offset + glide;
  const target = track ? trackValue(track, resumeAt) : frequencyAt(plan.stages, resumeAt, channel);
  tone.frequency.value = from === undefined ? target : from - shift;
  if (glide > 0) {
    const values = Float32Array.from({ length: CURVE_POINTS }, (_, frame) =>
      glideValue(from - shift, target, frame / (CURVE_POINTS - 1)));
    tone.frequency.setValueCurveAtTime(values, start, glide);
  }
  if (track) scheduleTrack(tone.frequency, track, resumeAt, renderUntil, start + glide);
  else automateFrequency(tone.frequency, plan.stages, channel, resumeAt, start + glide);
}

function rampGain(param, gainAt, times, from, end, offset, start) {
  const interior = [...new Set(times)].filter(time => time > from && time < end).sort((a, b) => a - b);
  for (const time of interior) param.linearRampToValueAtTime(gainAt(time), start + time - offset);
}

export function automateRoute(param, route, offset, end, start) {
  const from = Math.max(offset, route.start);
  if (from >= end) return;
  const gainAt = time => routeGain(route, time);
  const fadeInEnd = route.start + route.fadeIn;
  const fadeOutEnd = route.end + (route.fadeOut ?? 0);
  param.setValueAtTime(gainAt(from), start + from - offset);
  rampGain(param, gainAt, [fadeInEnd, route.end, fadeOutEnd], from, end, offset, start);
  // The outer session envelope owns the final fade for a route without a fade-out.
  const endsInFadeOut = route.fadeOut && end <= fadeOutEnd && end > route.end;
  const endsInFadeIn = route.fadeIn && end <= fadeInEnd;
  if (endsInFadeOut || endsInFadeIn) param.linearRampToValueAtTime(gainAt(end), start + end - offset);
}

function automateRate(param, route, offset, end, start) {
  const from = Math.max(offset, route.start);
  param.setValueAtTime(rateAt(route.rates, from), start + from - offset);
  for (const point of route.rates) {
    if (point.time > from && point.time < end) param.linearRampToValueAtTime(point.value, start + point.time - offset);
  }
  param.linearRampToValueAtTime(rateAt(route.rates, end), start + end - offset);
}

export function scheduleSampleRoutes(context, routes, bufferFor, target, { offset, start, until, sources, nodes }) {
  for (const route of routes) {
    const from = Math.max(route.start, offset);
    const to = Math.min(route.end + (route.fadeOut ?? 0), until);
    if (to <= from) continue;
    const buffer = bufferFor(route.id);
    if (!buffer) continue;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    const level = connectSource(context, source, 0, target);
    automateRoute(level.gain, route, offset, to, start);
    automateRate(source.playbackRate, route, offset, to, start);
    source.start(start + from - offset, routePhase(route, from) % buffer.duration);
    source.stop(start + to - offset);
    sources.push(source);
    nodes.push(level);
  }
}

export function controlSine(param, routes, offset, end, start) {
  const synth = routes.filter(route => route.id === 'sine');
  const gainAt = time => synth.reduce((sum, route) => sum + routeGain(route, time), 0);
  const times = routes.flatMap(route => [route.start, route.start + route.fadeIn]);
  param.setValueAtTime(gainAt(offset), start);
  rampGain(param, gainAt, times, offset, end, offset, start);
  if (end < routes.at(-1).end) param.linearRampToValueAtTime(gainAt(end), start + end - offset);
}

export function scheduleVoiceDuck(duck, segments, start, offset) {
  for (const { begin, finish } of segments) {
    const inAt = start + begin - offset;
    const outAt = start + finish - offset;
    const ramp = Math.min(0.06, (outAt - inAt) / 3);
    duck.gain.setValueAtTime(1, inAt);
    duck.gain.linearRampToValueAtTime(0.5, inAt + ramp);
    duck.gain.setValueAtTime(0.5, outAt - ramp);
    duck.gain.linearRampToValueAtTime(1, outAt);
  }
}

export function scheduleVoice(context, buffer, segments, target, { start, offset, sources, nodes }) {
  for (const { begin, finish, from } of segments) {
    const at = start + begin - offset;
    const length = finish - begin;
    const ramp = Math.min(0.02, length / 3);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const edge = connectSource(context, source, 0, target);
    edge.gain.setValueAtTime(0, at);
    edge.gain.linearRampToValueAtTime(1, at + ramp);
    edge.gain.setValueAtTime(1, at + length - ramp);
    edge.gain.linearRampToValueAtTime(0, at + length);
    source.start(at, from, length);
    sources.push(source);
    nodes.push(edge);
  }
}

export function setPercent(param, level, time) {
  if (!param) return;
  param.cancelScheduledValues(time);
  param.setTargetAtTime(level / 100, time, 0.03);
}
