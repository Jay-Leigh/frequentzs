import { trackIndex, trackValue, trajectoryPhase } from './journey.mjs';
import { frequencyAt, glideValue, playbackMode } from './presets.mjs';
import { BACKGROUNDS, channelsFromCentre, DEFAULT_GLIDE_SECONDS } from './sessions.mjs';

const START_FADE = 0.22;
const STOP_FADE = 0.035;
const MASTER_GAIN = 0.22;
const TONE_GAIN = 0.14;
const CURVE_POINTS = 128;
const BACKGROUND_FADE = 0.18;

function noiseBuffer(context, colour) {
  const rate = context.sampleRate;
  const overlap = Math.round(rate * 0.16);
  const frames = rate * 8;
  const buffer = context.createBuffer(1, frames, rate);
  const samples = buffer.getChannelData(0);
  const head = new Float32Array(overlap);
  let seed = 0x191af35c;
  let brown = 0;
  let a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0;
  for (let i = 0; i < frames + overlap; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const white = seed / 0x80000000 - 1;
    a = 0.99886 * a + white * 0.0555179;
    b = 0.99332 * b + white * 0.0750759;
    c = 0.969 * c + white * 0.153852;
    d = 0.8665 * d + white * 0.3104856;
    e = 0.55 * e + white * 0.5329522;
    f = -0.7616 * f - white * 0.016898;
    brown = 0.982 * brown + 0.033 * white;
    const pink = (a + b + c + d + e + f + g + white * 0.5362) * 0.23;
    const time = i / rate;
    let signal = pink;
    if (colour === 'white') signal = white * 0.25;
    else if (colour === 'brown') signal = brown;
    else if (colour === 'rain') signal = pink * (0.65 + 0.1 * Math.sin(time * 1.7)) + white * 0.06;
    else if (colour === 'breeze') signal = (pink * 0.7 + brown * 0.45) * (0.62 + 0.22 * Math.sin(time * 0.83));
    const value = Math.max(-0.85, Math.min(0.85, signal));
    g = white * 0.115926;
    if (i < overlap) {
      head[i] = value;
    } else {
      const frame = i - overlap;
      const blendIndex = frame - (frames - overlap);
      const blend = Math.max(0, blendIndex / (overlap - 1));
      samples[frame] = value * (1 - blend) + (head[blendIndex] ?? 0) * blend;
    }
  }
  return buffer;
}

function softBells(context) {
  const rate = context.sampleRate;
  const buffer = context.createBuffer(1, 75 * rate, rate);
  const data = buffer.getChannelData(0);
  const modes = [[110, .35, 5], [220, .50, 3], [264, .20, 2], [330, .15, 1.5], [440, .25, 1]];
  for (let frame = 0; frame < rate * 14; frame++) {
    const time = frame / rate;
    const edge = Math.min(1, time / 0.06, (14 - time) / 2);
    let sample = 0;
    for (const [hz, level, decay] of modes) {
      sample += level * Math.exp(-time / decay) * Math.sin(2 * Math.PI * hz * time);
    }
    data[frame] = 0.12 * edge * sample;
  }
  return buffer;
}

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

function startEnvelope(param, start, offset, plan) {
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

function connectSource(context, source, gain, destination) {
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

function scheduleTrack(param, points, offset, until, start, scale = value => value) {
  let index = trackIndex(points, offset);
  param.setValueAtTime(scale(trackValue(points, offset, index)), start);
  for (; index < points.length && points[index].time < until; index++) {
    const point = points[index];
    param.linearRampToValueAtTime(scale(point.value), start + (point.time - offset));
  }
  if (until > offset) param.linearRampToValueAtTime(scale(trackValue(points, until, index)), start + (until - offset));
}

function getShift(config, plan, mode, rate) {
  if (mode === 'ambience') return [0, 0];
  const centre = config.shiftCentre ?? 0;
  const difference = mode === 'mono' ? 0 : config.shiftDifference ?? 0;
  const shifts = channelsFromCentre(centre, difference);
  const limit = Math.min(20000, Math.floor(rate * 0.45));
  const valid = hz => hz >= 20 && hz <= limit;
  const outsideLimits = plan.trajectory
    ? ['left', 'right'].some((channel, index) => plan.trajectory[channel].some(({ value }) => !valid(value + shifts[index])))
    : plan.stages.some(stage => !valid(stage.left + shifts[0]) || !valid(stage.right + shifts[1]));
  if (!shifts.every(Number.isFinite) || outsideLimits) {
    throw Error('Audio shifts must keep every tone between 20 and ' + limit + ' Hz.');
  }
  return shifts;
}

function setPercent(param, level, time) {
  if (!param) return;
  param.cancelScheduledValues(time);
  param.setTargetAtTime(level / 100, time, 0.03);
}

function createMobileMedia(context) {
  // A regular media element lets Android Chromium request media audio focus.
  // The silent track is long enough for full focus. The live mix remains stereo.
  const sampleRate = 8000;
  const samples = sampleRate * 8;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  view.setUint32(0, 0x52494646); // RIFF
  view.setUint32(4, samples + 36, true);
  view.setUint32(8, 0x57415645); // WAVE
  view.setUint32(12, 0x666d7420); // fmt
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  view.setUint32(36, 0x64617461); // data
  view.setUint32(40, samples, true);
  const silence = new Uint8Array(samples).fill(128);
  const element = new Audio();
  element.loop = true;
  context.createMediaElementSource(element).connect(context.destination);
  const url = URL.createObjectURL(new Blob([header, silence], { type: 'audio/wav' }));
  return { element, url };
}

export class AudioDeck {
  constructor(onEnded, onInterrupted) {
    this.onEnded = onEnded;
    this.onInterrupted = onInterrupted;
    this.context = null;
    this.graph = null;
    this.buffers = new Map();
    this.suspendTimer = 0;
    this.mobileMedia = null;
  }

  async unlock(backgroundPlayback = false) {
    clearTimeout(this.suspendTimer);
    const Constructor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Constructor) throw Error('This browser does not support this audio player.');

    if (!this.context || this.context.state === 'closed') {
      this.buffers.clear();
      if (this.mobileMedia) {
        this.pauseMobileMedia(true);
        URL.revokeObjectURL(this.mobileMedia.url);
        this.mobileMedia = null;
      }
      this.context = new Constructor();
      this.context.addEventListener('statechange', () => {
        if (this.graph && this.context.state !== 'running') this.onInterrupted();
      });
    }
    if (navigator.audioSession) {
      try { navigator.audioSession.type = 'playback'; } catch { /* Varies by browser. */ }
    }
    if (backgroundPlayback && navigator.mediaSession && /\bAndroid\b.*\b(?:Chrome|Chromium)\//.test(navigator.userAgent)) {
      this.startMobileMedia();
    }
    if (this.context.state !== 'running') await this.context.resume();
    if (this.context.state !== 'running') throw Error('Audio is unavailable. Check your output and try again.');
  }

  startMobileMedia() {
    try {
      if (!this.mobileMedia) {
        this.mobileMedia = createMobileMedia(this.context);
        const { element } = this.mobileMedia;
        element.addEventListener('pause', () => {
          if (element === this.mobileMedia?.element && element.paused && this.graph?.kind === 'session') this.onInterrupted();
        });
      }
      const { element, url } = this.mobileMedia;
      if (!element.hasAttribute('src')) element.src = url;
      // Request playback within the user's tap, before awaiting any audio setup.
      if (element.paused) void element.play().catch(() => {});
    } catch { /* Keep live playback available if the browser rejects the media element. */ }
  }

  pauseMobileMedia(release) {
    if (!this.mobileMedia) return;
    const { element } = this.mobileMedia;
    element.pause();
    if (release && element.hasAttribute('src')) {
      element.removeAttribute('src');
      element.load();
    }
  }

  play(config, plan, offset, layers = {}, lead = 0.03, alignPhase = false, renderUntil = plan.duration, seekFrom = []) {
    const context = this.context;
    const mode = playbackMode(config);
    const shift = getShift(config, plan, mode, context.sampleRate);
    const start = context.currentTime + lead;
    const end = start + plan.duration - offset;
    const master = context.createGain();
    master.gain.value = 0;
    const envelope = context.createConstantSource();
    envelope.offset.value = 0;
    envelope.connect(master.gain);
    const sources = [];
    const nodes = [master];
    const probes = [];
    const toneLevels = [];
    const frequencies = [];
    const seekGlide = Math.min(DEFAULT_GLIDE_SECONDS, (plan.duration - offset) / 2);
    const shifts = [];
    const segments = voiceSegments(plan.voice, layers.voice?.duration ?? 0, offset, plan.duration);
    const volume = context.createGain();
    const filter = context.createBiquadFilter();
    const highpass = context.createBiquadFilter();
    const duck = context.createGain();
    nodes.push(volume, filter, highpass, duck);
    let voiceLevel;
    const trajectory = plan.trajectory;
    const automation = (target, track, scale = value => value / 100) => {
      if (!track) return target;
      const gain = context.createGain();
      scheduleTrack(gain.gain, track, offset, renderUntil, start, scale);
      gain.connect(target);
      nodes.push(gain);
      return gain;
    };
    const mixBus = automation(master, trajectory?.mix.master);

    filter.type = 'lowpass';
    filter.frequency.value = plan.cutoff;
    highpass.type = 'highpass';
    highpass.frequency.value = 45;
    volume.gain.value = config.level / 100;
    volume.connect(highpass).connect(filter).connect(duck).connect(automation(mixBus, trajectory?.mix.background));
    if (plan.voice?.duck) {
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

    const stereo = mode === 'binaural' ? context.createChannelMerger(2) : null;
    if (stereo) {
      nodes.push(stereo);
      stereo.connect(mixBus);
    }
    const channels = mode === 'ambience' ? [] : mode === 'mono' ? ['left'] : ['left', 'right'];
    const labels = mode === 'binaural' ? ['Left tone', 'Right tone'] : mode === 'mono' ? ['Tone'] : ['Tone 1', 'Tone 2'];
    function tap(signal, label) {
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      signal.connect(analyser);
      nodes.push(analyser);
      return { label, analyser };
    }

    for (const [index, channel] of channels.entries()) {
      const tone = context.createOscillator();
      const track = trajectory?.[channel];
      if ((alignPhase || track) && offset > 0) {
        const phase = 2 * Math.PI * (track ? trajectoryPhase(track, offset) : phaseCycles(plan.stages, channel, offset));
        tone.setPeriodicWave(context.createPeriodicWave(
          new Float32Array([0, Math.sin(phase)]), new Float32Array([0, Math.cos(phase)]),
          { disableNormalization: true },
        ));
      }
      const gain = context.createGain();
      const level = context.createGain();
      level.gain.value = (config.toneLevel ?? 100) / 100;
      gain.gain.value = mode === 'monaural' ? TONE_GAIN / 2 : TONE_GAIN;
      const from = seekFrom[index];
      const glide = from === undefined ? 0 : seekGlide;
      const resumeAt = offset + glide;
      const target = track ? trackValue(track, resumeAt) : frequencyAt(plan.stages, resumeAt, channel);
      tone.frequency.value = from === undefined ? target : from - shift[index];
      if (glide > 0) {
        const values = Float32Array.from({ length: CURVE_POINTS }, (_, frame) =>
          glideValue(from - shift[index], target, frame / (CURVE_POINTS - 1)));
        tone.frequency.setValueCurveAtTime(values, start, glide);
      }
      if (track) scheduleTrack(tone.frequency, track, resumeAt, renderUntil, start + glide);
      else automateFrequency(tone.frequency, plan.stages, channel, resumeAt, start + glide);
      frequencies.push(tone.frequency);
      const tuning = context.createConstantSource();
      tuning.offset.value = shift[index];
      tuning.connect(tone.frequency);
      shifts.push(tuning.offset);
      toneLevels.push(level.gain);
      const speaker = context.createGain();
      if (stereo && trajectory?.mix.balance) {
        const side = index === 0 ? 1 : -1;
        scheduleTrack(speaker.gain, trajectory.mix.balance, offset, renderUntil, start,
          value => 1 - Math.max(0, side * value) / 100);
      }
      const toneBus = automation(speaker, trajectory?.mix.tone);
      tone.connect(gain).connect(level).connect(toneBus);
      if (stereo) speaker.connect(stereo, 0, index);
      else speaker.connect(mixBus);
      const audibleTone = context.createGain();
      audibleTone.gain.value = 0;
      envelope.connect(audibleTone.gain);
      speaker.connect(automation(audibleTone, trajectory?.mix.master));
      probes.push(tap(audibleTone, labels[index]));
      sources.push(tone, tuning);
      nodes.push(gain, audibleTone, level, speaker);
    }

    if (segments.length) {
      voiceLevel = context.createGain();
      voiceLevel.gain.value = (config.voiceLevel ?? 70) / 100;
      voiceLevel.channelCount = 1;
      voiceLevel.channelCountMode = 'explicit';
      voiceLevel.connect(automation(mixBus, trajectory?.mix.voice));
      nodes.push(voiceLevel);
    }
    const combinedProbe = mode !== 'binaural'
      ? tap(master, mode === 'ambience' && !voiceLevel ? 'Background output' : 'Combined output') : null;
    const alwaysCombined = mode !== 'mono' || !!voiceLevel;
    if (combinedProbe && alwaysCombined) probes.push(combinedProbe);

    startEnvelope(envelope.offset, start, offset, plan);
    master.connect(context.destination);
    const graph = {
      start, end, offset, duration: plan.duration, master, volume, sources, nodes, probes, mode,
      stopGain: envelope.offset, sampleRate: context.sampleRate, kind: 'session',
      toneLevels, frequencies, shifts, voiceLevel, plan, tuningRamp: { from: shift, to: shift, start, end: start },
      ambience: layers.ambience, backgroundSound: 'none', background: null,
      monoBackgroundProbe: alwaysCombined ? null : combinedProbe,
      waveform: { mode, sampleRate: context.sampleRate, probes },
    };
    this.graph = graph;
    envelope.onended = () => this.finish(graph);
    sources.push(envelope);
    for (const source of sources) {
      source.start(start);
      source.stop(end);
    }
    this.setBackground(plan.background, false);
    for (const { begin, finish, from } of segments) {
      const at = start + begin - offset;
      const length = finish - begin;
      const ramp = Math.min(0.02, length / 3);
      const source = context.createBufferSource();
      source.buffer = layers.voice;
      const edge = connectSource(context, source, 0, voiceLevel);
      edge.gain.setValueAtTime(0, at);
      edge.gain.linearRampToValueAtTime(1, at + ramp);
      edge.gain.setValueAtTime(1, at + length - ramp);
      edge.gain.linearRampToValueAtTime(0, at + length);
      source.start(at, from, length);
      sources.push(source);
      nodes.push(edge);
    }
  }

  checkStereo() {
    const context = this.context;
    const start = context.currentTime + 0.03;
    const end = start + 1.6;
    const stereo = context.createChannelMerger(2);
    const master = context.createGain();
    const graph = { start, end, master, sources: [], nodes: [stereo, master], kind: 'check' };
    stereo.connect(master).connect(context.destination);
    this.graph = graph;

    for (const index of [0, 1]) {
      const tone = context.createOscillator();
      const gain = context.createGain();
      const at = start + index * 0.85;
      tone.frequency.value = 420;
      gain.gain.value = 0;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.033, at + 0.07);
      gain.gain.setValueAtTime(0.033, at + 0.49);
      gain.gain.linearRampToValueAtTime(0, at + 0.58);
      tone.connect(gain).connect(stereo, 0, index);
      graph.sources.push(tone);
      graph.nodes.push(gain);
      tone.start(at);
      tone.stop(index === 0 ? at + 0.6 : end);
      if (index === 1) tone.onended = () => this.finish(graph);
    }
  }

  position() {
    const graph = this.graph;
    if (!graph || graph.kind !== 'session') return 0;
    return graph.offset + Math.max(0, Math.min(graph.end, this.context.currentTime) - graph.start);
  }

  currentFrequencies() {
    const graph = this.graph;
    if (graph?.kind !== 'session') return [];
    const shifts = this.tuningOffsets();
    return graph.frequencies.map((param, index) => param.value + shifts[index]);
  }

  timeUntilEnd() {
    if (!this.graph || this.context.currentTime >= this.graph.end) return 0;
    return Math.max(0, this.graph.duration - this.position());
  }

  waveform() {
    return this.graph?.waveform ?? null;
  }

  setBackground(sound, fade = true) {
    const graph = this.graph;
    if (graph?.kind !== 'session' || !Object.hasOwn(BACKGROUNDS, sound)) return false;
    if (sound === graph.backgroundSound) return true;
    const context = this.context;
    let buffer = sound === 'file' ? graph.ambience : this.buffers.get(sound);
    if (sound === 'file' && !buffer) return false;
    if (sound !== 'none' && sound !== 'file' && !buffer) {
      buffer = sound === 'bells' ? softBells(context) : noiseBuffer(context, sound);
      this.buffers.set(sound, buffer);
    }
    const at = fade ? Math.max(context.currentTime, graph.start) : graph.start;
    if (at >= graph.end) return false;

    const previous = graph.background;
    if (buffer) {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const edge = connectSource(context, source, fade ? 0 : 1, graph.volume);
      if (fade) edge.gain.setTargetAtTime(1, at, 0.03);
      source.start(at, (graph.offset + (at - graph.start)) % buffer.duration);
      source.stop(graph.end);
      graph.sources.push(source);
      graph.nodes.push(edge);
      source.onended = () => {
        source.disconnect();
        edge.disconnect();
        graph.sources = graph.sources.filter(node => node !== source);
        graph.nodes = graph.nodes.filter(node => node !== edge);
      };
      graph.background = { source, edge };
    } else graph.background = null;

    if (previous) {
      setPercent(previous.edge.gain, 0, at);
      previous.source.stop(Math.min(graph.end, at + BACKGROUND_FADE));
    }
    if (graph.monoBackgroundProbe && (sound === 'none' || graph.backgroundSound === 'none')) {
      graph.waveform = { ...graph.waveform, probes: buffer ? [...graph.probes, graph.monoBackgroundProbe] : graph.probes };
    }
    graph.backgroundSound = sound;
    return true;
  }

  setLevel(level) {
    if (this.graph) setPercent(this.graph.volume?.gain, level, this.context.currentTime);
  }

  setMixer(toneLevel, voiceLevel) {
    if (!this.graph) return;
    const time = this.context.currentTime;
    for (const parameter of this.graph.toneLevels) setPercent(parameter, toneLevel, time);
    setPercent(this.graph.voiceLevel?.gain, voiceLevel, time);
  }

  tuningOffsets() {
    const ramp = this.graph?.tuningRamp;
    if (!ramp) return [0, 0];
    const time = this.context.currentTime;
    if (time >= ramp.end) return ramp.to;
    const fraction = Math.max(0, (time - ramp.start) / (ramp.end - ramp.start));
    return ramp.from.map((value, index) => value + (ramp.to[index] - value) * fraction);
  }

  setTuning(config, plan) {
    const values = getShift(config, plan, playbackMode(config), this.context.sampleRate);
    const time = this.context.currentTime;
    if (this.graph) this.graph.tuningRamp = {
      from: this.tuningOffsets(), to: values, start: time, end: time + DEFAULT_GLIDE_SECONDS,
    };
    for (const [index, parameter] of (this.graph?.shifts ?? []).entries()) {
      if (parameter.cancelAndHoldAtTime) parameter.cancelAndHoldAtTime(time);
      else {
        const now = parameter.value;
        parameter.cancelScheduledValues(time);
        parameter.setValueAtTime(now, time);
      }
      parameter.linearRampToValueAtTime(values[index], time + DEFAULT_GLIDE_SECONDS);
    }
  }

  finish(graph) {
    this.disconnect(graph);
    if (this.graph !== graph) return;
    this.graph = null;
    this.idle();
    this.onEnded(graph.kind);
  }

  disconnect(graph) {
    for (const node of [...graph.sources, ...graph.nodes]) node.disconnect();
  }

  stop(immediate = false, releaseMedia = false) {
    const graph = this.graph;
    this.graph = null;
    if (immediate) this.pauseMobileMedia(releaseMedia);
    if (!graph) {
      this.idle(releaseMedia);
      return;
    }
    if (immediate || this.context.state !== 'running') {
      this.disconnect(graph);
      for (const source of graph.sources) source.stop();
    } else {
      const time = this.context.currentTime;
      const end = Math.min(graph.end, time + STOP_FADE);
      const gain = graph.stopGain ?? graph.master.gain;
      if (end <= time) {
        this.disconnect(graph);
      } else {
        if (typeof gain.cancelAndHoldAtTime === 'function') {
          gain.cancelAndHoldAtTime(time);
        } else {
          const value = gain.value;
          gain.cancelScheduledValues(time);
          gain.setValueAtTime(value, time);
        }
        gain.linearRampToValueAtTime(0, end);
        for (const source of graph.sources) source.stop(end);
      }
    }
    this.idle(releaseMedia);
  }

  idle(releaseMedia = false) {
    clearTimeout(this.suspendTimer);
    this.suspendTimer = setTimeout(() => {
      if (this.graph) return;
      this.pauseMobileMedia(releaseMedia);
      if (this.context?.state === 'running') this.context.suspend().catch(() => {});
    }, 350);
  }
}
