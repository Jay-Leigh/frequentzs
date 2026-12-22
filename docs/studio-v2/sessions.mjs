import { NATURE_BACKGROUNDS, natureAsset, validatePitch, validateSoundChanges } from './nature.mjs';
import { validateJourney } from './journey.mjs';

export const MAX_STAGES = 64;
export const MAX_SAVED = 100;
export const MAX_FILE_BYTES = 128 * 1024;
export const DEFAULT_GLIDE_SECONDS = 5;
export const DEFAULT_DIFFERENCE_HZ = 6;
export const MODES = { mono: 'Single tone', binaural: 'Binaural · one tone per ear', monaural: 'Mixed tones · both tones in each ear', ambience: 'Background only' };
export const BACKGROUNDS = { pink: 'Pink noise', white: 'White noise', brown: 'Brown noise', rain: 'Soft rain', breeze: 'Gentle breeze', bells: 'Soft bells', ...NATURE_BACKGROUNDS, file: 'Audio file', none: 'None' };
export const MAX_CLIP_SECONDS = 180;
export const LISTENING_CATEGORIES = {
  sleep: 'Sleep', body: 'Body', mind: 'Mind', spirit: 'Spirit', focus: 'Focus & Study',
};
const legacyWaveforms = ['sine', 'triangle', 'square', 'sawtooth'];

const MIN_HZ = 20;
const MAX_HZ = 20000;
const MAX_SECONDS = 86400;
const FORMAT = 'frequent-zs-session';
const storagePrefix = 'frequent-zs:session:v1:';
const tonePrefix = 'frequent-zs:tone:v1:';

export function durationFromParts(minutes, seconds) {
  if (!Number.isInteger(minutes) || minutes < 0 || !Number.isInteger(seconds) || seconds < 0 || seconds > 59) return NaN;
  return minutes * 60 + seconds;
}

export function defaultGlide(seconds) {
  return seconds <= DEFAULT_GLIDE_SECONDS ? seconds * 0.75 : DEFAULT_GLIDE_SECONDS;
}

export function eegBand(difference) {
  const hz = Math.abs(difference);
  if (!Number.isFinite(hz) || hz < 0.5 || hz > 100) return null;
  if (hz < 4) return 'Delta';
  if (hz < 8) return 'Theta';
  if (hz < 13) return 'Alpha';
  if (hz < 30) return 'Beta';
  return 'Gamma';
}

const roundHz = hz => Math.round(hz * 1e6) / 1e6;

export function channelsFromCentre(centre, difference) {
  return [roundHz(centre - difference / 2), roundHz(centre + difference / 2)];
}

export function centreFromChannels(left, right) {
  return [roundHz((left + right) / 2), roundHz(right - left)];
}

export function maxDifferenceAt(centre) {
  return roundHz(2 * Math.min(centre - MIN_HZ, MAX_HZ - centre));
}

export function validToneFrequency(hz) {
  return Number.isFinite(hz) && hz >= MIN_HZ && hz <= MAX_HZ;
}

export function sessionDuration(session) {
  if (session.journey) return session.journey.duration;
  return session.stages.reduce((total, stage) => total + stage.seconds, 0) * (session.repeats ?? 1);
}

function validateAsset(asset) {
  if (!asset || typeof asset.id !== 'string' || !/^[\w-]{1,80}$/.test(asset.id)
    || typeof asset.name !== 'string' || !asset.name.trim() || asset.name.length > 100
    || !Number.isFinite(asset.duration) || asset.duration <= 0 || asset.duration > MAX_CLIP_SECONDS) {
    throw Error('Choose a valid local audio clip.');
  }
  return { id: asset.id, name: asset.name, duration: asset.duration };
}

function validateVoice(voice, duration) {
  const { start, trimStart, trimEnd, repeats, gap, duck } = voice;
  const asset = validateAsset(voice.asset);
  if (![start, trimStart, trimEnd, gap].every(Number.isFinite)
    || start < 0 || start >= duration || trimStart < 0 || trimEnd <= trimStart || trimEnd > asset.duration
    || gap < 0 || gap > 600 || !Number.isInteger(repeats) || repeats < 1 || repeats > 20) {
    throw Error('Check the voice clip’s start, trim and repeat settings.');
  }
  return { asset, start, trimStart, trimEnd, repeats, gap, duck: !!duck };
}

export function validateSession(candidate) {
  const name = typeof candidate?.name === 'string' ? candidate.name.trim() : '';
  if (!name || name.length > 60) throw Error('Enter a session name of 1 to 60 characters.');
  const { mode, waveform, background, cutoff, fadeSeconds } = candidate;
  if (!Object.hasOwn(MODES, mode)) throw Error('Choose a tone mode.');
  if (!legacyWaveforms.includes(waveform)) throw Error('This session has an unknown waveform.');
  if (!Object.hasOwn(BACKGROUNDS, background)) throw Error('Choose a background sound.');
  const natureTone = candidate.natureTone ?? 'sine';
  if (natureTone !== 'sine' && !natureAsset(natureTone, true)) throw Error('Choose a valid tone sound.');
  const tonePitch = validatePitch(candidate.tonePitch ?? 0);
  if (!Number.isFinite(cutoff) || cutoff < 100 || cutoff > 12000) throw Error('The background filter must be between 100 and 12,000 Hz.');
  const journey = candidate.journey ? validateJourney(candidate.journey, mode) : null;
  let stages;
  if (!journey) {
    if (!Array.isArray(candidate.stages) || !candidate.stages.length || candidate.stages.length > MAX_STAGES) {
      throw Error('Use 1 to ' + MAX_STAGES + ' stages.');
    }

    stages = Array.from(candidate.stages, (raw, index) => {
      const { seconds, left, right, glide } = raw ?? {};
      const label = 'Stage ' + (index + 1) + ' ';
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_SECONDS) {
        throw Error(label + 'needs a duration in whole seconds or min:sec.');
      }
      // Leave a little room between automation curves for the browser's audio clock.
      if (!Number.isFinite(glide) || glide < 0 || glide >= seconds || (index === 0 && glide !== 0)) {
        throw Error(label + 'needs a glide shorter than its duration. Stage 1 starts with a fade.');
      }

      if (mode !== 'ambience' && ![left, right].every(validToneFrequency)) {
        throw Error(label + 'needs frequencies between 20 and 20,000 Hz.');
      }
      const first = mode === 'ambience' ? 0 : left;
      const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 40) : '';
      return { seconds, left: first, right: mode === 'mono' || mode === 'ambience' ? first : right, glide, ...(name ? { name } : {}) };
    });

  }
  const repeats = candidate.repeats ?? 1;
  if (!Number.isInteger(repeats) || repeats < 1 || repeats > 20) throw Error('Choose between 1 and 20 session repeats.');
  if (journey && repeats !== 1) throw Error('Queue another copy to repeat a journey.');
  const total = sessionDuration({ stages, repeats, journey });
  if (total > MAX_SECONDS) throw Error('A session can be up to 24 hours.');
  const soundChanges = validateSoundChanges(candidate.soundChanges, total, BACKGROUNDS);
  const canPlayBackground = candidate.backgroundEnabled !== false
    && (background !== 'none' || soundChanges.some(change => change.background && change.background !== 'none'));
  const hasNature = natureTone !== 'sine' || soundChanges.some(change => change.tone && change.tone !== 'sine');
  if (mode === 'ambience' && !hasNature && !canPlayBackground && !candidate.voice) {
    throw Error('Choose a sound or voice for a background-only session.');
  }
  if (!Number.isFinite(fadeSeconds) || fadeSeconds < 0 || fadeSeconds > Math.min(total, 120)) {
    throw Error('Set the final fade to 0–120 seconds, within the session duration.');
  }

  const validated = { name, mode, waveform: 'sine', background, cutoff, fadeSeconds, ...(journey ? { journey } : { stages }) };
  if (Array.isArray(candidate.categories)) {
    const categories = Object.keys(LISTENING_CATEGORIES).filter(key => candidate.categories.includes(key));
    if (categories.length) validated.categories = categories;
  }
  if (repeats > 1) validated.repeats = repeats;
  if (natureTone !== 'sine') validated.natureTone = natureTone;
  if (tonePitch) validated.tonePitch = tonePitch;
  if (soundChanges.length) validated.soundChanges = soundChanges;
  if (candidate.backgroundEnabled === false) validated.backgroundEnabled = false;
  if (background === 'file') validated.ambience = validateAsset(candidate.ambience);
  if (candidate.voice) validated.voice = validateVoice(candidate.voice, total);
  if (typeof candidate.script === 'string' && candidate.script.trim()) validated.script = candidate.script.slice(0, 4000);
  if (typeof candidate.source === 'string' && candidate.source.length <= 100) validated.source = candidate.source;
  if (typeof candidate.note === 'string' && candidate.note.trim()) validated.note = candidate.note.trim().slice(0, 240);
  return validated;
}

export function serialiseSession(session) {
  return JSON.stringify({ format: FORMAT, version: 1, session: validateSession(session) }, null, 2) + '\n';
}

export function parseSession(text) {
  let document;
  try { document = JSON.parse(text); } catch { throw Error('Choose a valid FrequentZs session JSON file.'); }
  if (document?.format !== FORMAT || document.version !== 1) {
    throw Error('This file is not a supported FrequentZs session.');
  }
  return validateSession(document.session);
}

export function loadSessions(storage) {
  const sessions = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(storagePrefix)) continue;
    try {
      const { session, savedAt } = JSON.parse(storage.getItem(key));
      sessions.push({ id: key.slice(storagePrefix.length), session: validateSession(session), savedAt });
    } catch {
      // Each session has its own record, so a damaged record cannot hide the others.
    }
  }
  return sessions.sort((left, right) => (right.savedAt ?? 0) - (left.savedAt ?? 0));
}

export function saveSession(storage, id, session) {
  storage.setItem(storagePrefix + id, JSON.stringify({ session, savedAt: Date.now() }));
}

export function deleteSession(storage, id) {
  storage.removeItem(storagePrefix + id);
}

function validateTone(tone) {
  const name = typeof tone?.name === 'string' ? tone.name.trim() : '';
  if (!name || name.length > 60) throw Error('Enter a tone name of 1 to 60 characters.');
  if (![tone.left, tone.right].every(validToneFrequency)) {
    throw Error('Enter frequencies between 20 and 20,000 Hz to save this tone.');
  }
  return { name, left: tone.left, right: tone.right };
}

export function loadTones(storage) {
  const tones = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(tonePrefix)) continue;
    try {
      tones.push({ ...validateTone(JSON.parse(storage.getItem(key))), id: key.slice(tonePrefix.length) });
    } catch {
      // Skip damaged records independently.
    }
  }
  return tones.sort((left, right) => left.name.localeCompare(right.name));
}

export function saveTone(storage, candidate) {
  const tone = validateTone(candidate);
  const id = tone.name.toLowerCase();
  const key = tonePrefix + id;
  if (storage.getItem(key) !== null) throw Error('That tone name is already saved.');
  storage.setItem(key, JSON.stringify(tone));
  return id;
}

export function deleteTone(storage, id) {
  storage.removeItem(tonePrefix + id);
}
