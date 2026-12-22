import { natureAsset, soundRoutes } from './nature.mjs';
import { connectSource, controlSine, scheduleOscillator, scheduleSampleRoutes, scheduleTrack,
  scheduleVoice, scheduleVoiceDuck, setPercent, startEnvelope, voiceSegments } from './audio-scheduling.mjs';
import { connectOutputCeiling } from './output-ceiling.mjs';
import { playbackMode } from './presets.mjs';
import { BACKGROUNDS, channelsFromCentre, DEFAULT_GLIDE_SECONDS } from './sessions.mjs';

export { phaseCycles, voiceSegments } from './audio-scheduling.mjs';

const STOP_FADE = 0.035;
const TONE_GAIN = 0.14;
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
    const balance = trajectory?.mix.balance;
    const applyBalance = (gain, index) => {
      const side = index === 0 ? 1 : -1;
      scheduleTrack(gain.gain, balance, offset, renderUntil, start, value => 1 - Math.max(0, side * value) / 100);
    };
    const backgroundRoutes = soundRoutes(plan, 'background');
    const toneRoutes = soundRoutes(plan, 'tone');
    const sampledTone = toneRoutes.some(route => route.id !== 'sine');
    const routeOptions = { offset, start, until: renderUntil, sources, nodes };
    const nature = layers.nature ?? new Map();

    filter.type = 'lowpass';
    filter.frequency.value = plan.cutoff;
    highpass.type = 'highpass';
    highpass.frequency.value = 45;
    volume.gain.value = config.level / 100;
    volume.connect(highpass).connect(filter).connect(duck).connect(automation(mixBus, trajectory?.mix.background));
    if (plan.voice?.duck) scheduleVoiceDuck(duck, segments, start, offset);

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
      const gain = context.createGain();
      const level = context.createGain();
      level.gain.value = (config.toneLevel ?? 100) / 100;
      gain.gain.value = mode === 'monaural' ? TONE_GAIN / 2 : TONE_GAIN;
      scheduleOscillator(context, tone, plan, channel, {
        offset, start, renderUntil, alignPhase, seekFrequency: seekFrom[index], seekGlide, shift: shift[index],
      });
      frequencies.push(tone.frequency);
      const tuning = context.createConstantSource();
      tuning.offset.value = shift[index];
      tuning.connect(tone.frequency);
      shifts.push(tuning.offset);
      toneLevels.push(level.gain);
      const speaker = context.createGain();
      if (stereo && balance) applyBalance(speaker, index);
      const toneBus = automation(speaker, trajectory?.mix.tone);
      if (sampledTone) {
        const sine = context.createGain();
        controlSine(sine.gain, toneRoutes, offset, renderUntil, start);
        tone.connect(gain).connect(level).connect(sine).connect(toneBus);
        nodes.push(sine);
      } else tone.connect(gain).connect(level).connect(toneBus);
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
    const output = connectOutputCeiling(context, master, nodes, layers.ceilingReady);
    const combinedProbe = mode !== 'binaural' || sampledTone
      ? tap(output, mode === 'ambience' && !voiceLevel && !sampledTone ? 'Background output' : 'Combined output') : null;
    const alwaysCombined = mode !== 'mono' || !!voiceLevel || sampledTone || backgroundRoutes.length > 1;
    if (combinedProbe && alwaysCombined) probes.push(combinedProbe);

    startEnvelope(envelope.offset, start, offset, plan);
    const graph = {
      start, end, offset, duration: plan.duration, master, volume, sources, nodes, probes, mode,
      stopGain: envelope.offset, sampleRate: context.sampleRate, kind: 'session',
      toneLevels, frequencies, shifts, voiceLevel, plan, tuningRamp: { from: shift, to: shift, start, end: start },
      ambience: layers.ambience, backgroundSound: 'none', background: null, nature,
      monoBackgroundProbe: alwaysCombined ? null : combinedProbe,
      waveform: { mode, sampleRate: context.sampleRate, probes,
        sampleOnly: sampledTone && (mode === 'ambience' || toneRoutes.every(route => route.id !== 'sine')) },
    };
    this.graph = graph;
    envelope.onended = () => this.finish(graph);
    sources.push(envelope);
    for (const source of sources) {
      source.start(start);
      source.stop(end);
    }
    if (backgroundRoutes.length > 1) {
      scheduleSampleRoutes(context, backgroundRoutes, id => this.backgroundBuffer(id, graph), volume, routeOptions);
    } else this.setBackground(plan.background, false);
    if (sampledTone) {
      const sampleLevel = context.createGain();
      const sampleGain = context.createGain();
      sampleLevel.gain.value = (config.toneLevel ?? 100) / 100;
      sampleGain.gain.value = 0.24;
      sampleGain.connect(sampleLevel);
      const sampleBus = automation(mixBus, trajectory?.mix.tone);
      if (balance) {
        sampleLevel.channelCount = 2;
        sampleLevel.channelCountMode = 'explicit';
        const splitter = context.createChannelSplitter(2);
        const merger = context.createChannelMerger(2);
        sampleLevel.connect(splitter);
        for (let index = 0; index < 2; index++) {
          const speaker = context.createGain();
          applyBalance(speaker, index);
          splitter.connect(speaker, index);
          speaker.connect(merger, 0, index);
          nodes.push(speaker);
        }
        merger.connect(sampleBus);
        nodes.push(splitter, merger);
      } else sampleLevel.connect(sampleBus);
      toneLevels.push(sampleLevel.gain);
      nodes.push(sampleLevel, sampleGain);
      scheduleSampleRoutes(context, toneRoutes, id => nature.get(natureAsset(id, true)), sampleGain, routeOptions);
    }
    scheduleVoice(context, layers.voice, segments, voiceLevel, routeOptions);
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

  backgroundBuffer(sound, graph) {
    if (sound === 'none') return null;
    if (sound === 'file') return graph.ambience;
    const asset = natureAsset(sound);
    if (asset) return graph.nature.get(asset);
    if (!this.buffers.has(sound)) {
      const context = this.context;
      this.buffers.set(sound, sound === 'bells' ? softBells(context) : noiseBuffer(context, sound));
    }
    return this.buffers.get(sound);
  }

  setBackground(sound, fade = true, ambience) {
    const graph = this.graph;
    if (graph?.kind !== 'session' || !Object.hasOwn(BACKGROUNDS, sound)) return false;
    if (sound === graph.backgroundSound) return true;
    const context = this.context;
    const buffer = sound === 'file' && ambience ? ambience : this.backgroundBuffer(sound, graph);
    if (sound !== 'none' && !buffer) return false;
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
    if (ambience) graph.ambience = ambience;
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
