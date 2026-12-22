import { compileJourney } from './journey.mjs';
import { DEFAULT_GLIDE_SECONDS, defaultGlide, sessionDuration, validateSession } from './sessions.mjs';

export const DEFAULT_LEVEL = 15;
export const FADE_SECONDS = 10;

const presets = [
  {
    id: 'wind-down', name: 'Wind down', categories: ['sleep', 'mind'], durations: [10, 20, 30], defaultMinutes: 30, cutoff: 1450,
    tones: [[5, 427, 437], [5, 392, 400], [7, 282, 288], [7, 198, 202], [6, 173, 175]],
  },
  {
    id: 'focus', name: 'Focus', categories: ['focus'], durations: [15, 25, 45], defaultMinutes: 25, cutoff: 3700,
    tones: [[5, 435, 445], [5, 434, 446], [15, 433, 447], [15, 432, 448], [5, 435, 445]],
  },
  {
    id: 'sound-only', name: 'Sound only', categories: ['sleep', 'body', 'mind', 'focus'], durations: [10, 20, 30], defaultMinutes: 20,
    cutoff: 2300, tones: [],
  },
];

export const PRESETS = new Map(presets.map(preset => [preset.id, preset]));

function backgroundLevel(level) {
  return Number.isFinite(level) ? Math.min(100, Math.max(0, level)) : DEFAULT_LEVEL;
}

export function savedBackgroundLevel(settings) {
  // Earlier versions saved their 60% default as soon as playback started.
  if (settings.version === undefined && settings.level === 60) return DEFAULT_LEVEL;
  return backgroundLevel(settings.level);
}

export function isHeadphones(output) {
  return output === 'headphones';
}

export function hasTones(config) {
  return playbackMode(config) !== 'ambience' || !!config.session?.natureTone
    || !!config.session?.soundChanges?.some(change => change.tone && change.tone !== 'sine');
}

export function playbackMode(config) {
  const mode = config.session?.mode ?? (PRESETS.get(config.id).tones.length ? 'binaural' : 'ambience');
  return mode === 'binaural' && !isHeadphones(config.output) ? 'ambience' : mode;
}

export function playbackName(config) {
  return config.session?.name ?? PRESETS.get(config.id).name;
}

export function normalisePlayback(candidate) {
  const preset = PRESETS.get(candidate?.id);
  const options = {
    output: isHeadphones(candidate?.output) ? 'headphones' : 'speakers',
    level: backgroundLevel(candidate?.level),
  };
  if (candidate?.session) {
    try { return { session: validateSession(candidate.session), ...options }; } catch { return null; }
  }
  if (!preset) return null;

  return {
    id: preset.id,
    minutes: preset.durations.includes(candidate.minutes) ? candidate.minutes : preset.defaultMinutes,
    ...options,
  };
}

// Duration changes scale stage boundaries. Glides and the final fade keep their length.
export function compilePlayback(config) {
  if (config.session) {
    const { session } = config;
    const duration = sessionDuration(session);
    const background = session.backgroundEnabled === false ? 'none' : session.background;
    const soundChanges = session.backgroundEnabled === false
      ? session.soundChanges?.map(({ background, ...change }) => change)
      : session.soundChanges;
    const sounds = { background, soundChanges, natureTone: session.natureTone, tonePitch: session.tonePitch };
    if (session.journey) {
      return {
        duration, stages: [], trajectory: compileJourney(session.journey, session.mode),
        fadeStart: duration - Math.max(0.035, session.fadeSeconds),
        ...sounds, cutoff: session.cutoff, voice: session.voice, ambience: session.ambience,
      };
    }
    let seconds = 0;
    const stages = [];
    for (let pass = 0; pass < (session.repeats ?? 1); pass++) {
      for (const [index, stage] of session.stages.entries()) {
        const glide = pass && index === 0 && session.mode !== 'ambience' ? defaultGlide(stage.seconds) : stage.glide;
        stages.push({ start: seconds, left: stage.left, right: stage.right, glide, name: stage.name });
        seconds += stage.seconds;
      }
    }
    return {
      duration, stages,
      fadeStart: duration - Math.max(0.035, session.fadeSeconds),
      ...sounds,
      cutoff: session.cutoff,
      voice: session.voice,
      ambience: session.ambience,
    };
  }

  const preset = PRESETS.get(config.id);
  const duration = config.minutes * 60;
  const totalMinutes = preset.tones.reduce((total, [minutes]) => total + minutes, 0);
  const scale = totalMinutes ? config.minutes / totalMinutes : 1;
  let minute = 0;
  const stages = preset.tones.map(([minutes, left, right], index) => {
    const start = minute * 60 * scale;
    minute += minutes;
    return { start, left, right, glide: index === 0 ? 0 : DEFAULT_GLIDE_SECONDS };
  });

  return { duration, stages, fadeStart: duration - FADE_SECONDS, cutoff: preset.cutoff, background: 'pink' };
}

export function glideValue(from, to, fraction) {
  const progress = Math.min(1, Math.max(0, fraction));
  return from + (to - from) * progress ** 2 * (3 - 2 * progress);
}

export function remainingText(seconds) {
  const total = Math.max(0, Math.ceil(seconds));
  const minutes = Math.floor(total / 60);
  return String(minutes).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0');
}

export function stageProgress(plan, position) {
  const index = plan.stages.findLastIndex(stage => stage.start <= position);
  if (index < 0) return null;
  const nextStart = plan.stages[index + 1]?.start ?? null;
  return {
    index,
    count: plan.stages.length,
    nextStart,
    remaining: Math.max(0, (nextStart ?? plan.duration) - position),
  };
}

export function frequencyAt(stages, position, channel) {
  const index = stages.findLastIndex(stage => stage.start <= position);
  const current = stages[index];
  if (!current) return 0;
  if (index > 0 && position < current.start + current.glide) {
    return glideValue(stages[index - 1][channel], current[channel], (position - current.start) / current.glide);
  }
  return current[channel];
}
