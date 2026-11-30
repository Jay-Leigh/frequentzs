import { channelsFromCentre, DEFAULT_GLIDE_SECONDS } from './sessions.mjs';

// Stage timestamps and channel pitches are transcribed from the supplied tables.
export const FREQUENCY_FLOWS = [
  ['Morning Activation', ['focus'], 'breeze', 'Use after waking. Set a separate alarm if you need one.', [
    [3, 200, 208, 'Ease into wakefulness'],
    [3, 200, 210, 'Relaxed awareness'],
    [4, 200, 212, 'Alert relaxation'],
    [3, 200, 214, 'Task readiness'],
    [2, 200, 216, 'Finish alert'],
  ]],
  ['20-Minute Power Nap', ['sleep'], 'pink', 'Set a separate alarm for 20 minutes. Playback fades out as the session ends.', [
    [3, 200, 210, 'Relax'],
    [4, 200, 207, 'Drowsiness'],
    [7, 200, 206, 'Rest'],
    [3, 200, 208, 'Gentle transition'],
    [3, 200, 212, 'Quiet wake-up'],
  ]],
  ['Stress Reset', ['body', 'mind'], 'rain', 'Adjust the mix to a comfortable level. You can lower the tones for rain alone.', [
    [3, 200, 212, 'Arrive'],
    [3, 200, 210, 'Slow down'],
    [5, 200, 208, 'Rest'],
    [2, 200, 206, 'Quiet pause'],
    [2, 200, 210, 'Return'],
  ]],
].map(([name, categories, background, note, rows]) => ({
  name, categories, background, note, source: 'Frequency-flow reference',
  mode: 'binaural', waveform: 'sine',
  cutoff: background === 'breeze' ? 1100 : 2300, fadeSeconds: 10,
  stages: rows.map(([minutes, left, right, name], index) => ({
    seconds: minutes * 60, left, right, name, glide: index === 0 ? 0 : DEFAULT_GLIDE_SECONDS,
  })),
}));

export const REFERENCE_TONES = [
  ['Deep sleep', 174, 2], ['Falling asleep', 200, 4], ['Power nap', 285, 6],
  ['Deep meditation', 432, 6], ['Stress relief', 396, 8], ['Relaxation', 432, 10],
  ['Positive mood', 528, 10], ['Learning', 432, 14], ['Deep focus', 440, 16],
  ['Morning activation', 528, 18],
].map(([name, centre, beat], index) => {
  const [left, right] = channelsFromCentre(centre, beat);
  return { id: 'reference:' + index, name, centre, beat, left, right };
});

// Original programme names are retained as attribution for saved copies.
export const CATALOGUE = [
  [["focus"],"Morning","Morning activation",[[180,281,289],[180,391,401],[240,426,438],[180,433,447],[120,520,536]]],
  [["sleep"],"Sleep onset","Sleep onset",[[300,427,437],[300,392,400],[420,282,288],[420,198,202],[360,173,175]]],
  [["sleep"],"Nap","20-minute power nap",[[180,280,290],[240,281.5,288.5],[420,282,288],[180,281,289],[180,279,291]]],
  [["mind", "spirit"],"Quick meditation","Quick meditation",[[120,426,438],[120,427,437],[180,428,436],[120,429,435],[60,427,437]]],
  [["mind", "spirit"],"Deep meditation","Deep meditation",[[300,427,437],[600,428,436],[600,429,435],[300,427,437]]],
  [["mind", "body"],"Unwind","Stress relief",[[180,390,402],[180,391,401],[300,392,400],[120,393,399],[120,391,401]]],
  [["focus"],"Deep work","Deep work",[[300,435,445],[300,434,446],[900,433,447],[900,432,448],[300,435,445]]],
  [["focus"],"Study","Memory and learning",[[300,427,437],[900,425,439],[300,429,435],[300,427,437]]],
  [["mind", "focus"],"Creative session","Creativity",[[300,427,437],[600,428.5,435.5],[300,427,437]]],
  [["mind", "body"],"Quiet break","Mood",[[300,524,532],[600,523,533],[300,522,534]]],
  [["spirit"],"Church bell resonance","Church bell resonance",[[300,196,204],[300,197,203]]],
  [["spirit"],"Solfeggio exploration","Solfeggio exploration",[[180,174,174],[180,285,285],[180,396,396],[180,417,417],[180,528,528],[180,639,639],[180,741,741],[180,852,852],[180,963,963]]],
].map(([categories, name, source, rows]) => ({
  name, categories, source,
  mode: source === 'Solfeggio exploration' ? 'mono' : 'binaural',
  waveform: 'sine',
  background: source === 'Church bell resonance' ? 'bells' : 'pink',
  cutoff: source === 'Sleep onset' ? 1450 : source === 'Deep work' ? 3700 : 2300,
  fadeSeconds: 10,
  stages: rows.map(([seconds, left, right], index) => ({
    seconds, left, right, glide: index === 0 ? 0 : DEFAULT_GLIDE_SECONDS,
  })),
}));


const quietSession = {
  mode: 'ambience', waveform: 'sine', cutoff: 2300, fadeSeconds: 10,
};

export const THETA_STUDY = 'https://doi.org/10.3389/fnins.2017.00365';

export const LISTENING_PRESETS = [
  {
    id: 'rain-only',
    session: {
      ...quietSession, name: 'Rain Only', categories: ['sleep', 'body'], background: 'rain',
      stages: [{ seconds: 1200, left: 0, right: 0, glide: 0 }],
    },
  },
  {
    id: 'body-scan',
    session: {
      ...quietSession, name: 'Body Scan', categories: ['body', 'mind'], background: 'rain',
      note: 'Sit or lie down comfortably. Follow the written cue on the player as each stage begins.',
      stages: [
        [60, 'Notice how you’re supported'],
        [90, 'Notice your feet and legs'],
        [90, 'Notice your belly and chest'],
        [90, 'Notice your hands and shoulders'],
        [90, 'Soften your jaw and face'],
        [60, 'Notice your whole body'],
      ].map(([seconds, name]) => ({ seconds, name, left: 0, right: 0, glide: 0 })),
    },
  },
  {
    id: 'quiet-study',
    session: {
      ...quietSession, name: 'Quiet Study', categories: ['focus'], background: 'pink',
      stages: [{ seconds: 1500, left: 0, right: 0, glide: 0 }],
    },
  },
  {
    id: 'quiet-meditation-theta',
    session: {
      ...quietSession, name: '6 Hz Quiet Meditation', categories: ['mind', 'spirit'],
      mode: 'binaural', background: 'none', source: '6 Hz EEG study',
      note: 'A listening preset using the tones from a small EEG study. The study measured short-term responses during quiet listening.',
      stages: [{ seconds: 1800, left: 250, right: 256, glide: 0 }],
    },
  },
];

const chakras = [
  ['root', 'Root Chakra', 396, 'Grounding'],
  ['sacral', 'Sacral Chakra', 417, 'Creativity'],
  ['solar-plexus', 'Solar Plexus Chakra', 528, 'Confidence'],
  ['heart', 'Heart Chakra', 639, 'Compassion'],
  ['throat', 'Throat Chakra', 741, 'Expression'],
  ['third-eye', 'Third Eye Chakra', 852, 'Reflection'],
  ['crown', 'Crown Chakra', 963, 'Connection'],
];
const chakraSettings = {
  mode: 'mono', waveform: 'sine', cutoff: 2300, fadeSeconds: 10,
  background: 'none', categories: ['spirit'], source: 'Modern Solfeggio convention',
};
const chakraJourneyDuration = 720;

export const CHAKRA_PRESETS = [
  ...chakras.map(([id, name, hz, theme]) => ({
    id: 'chakra-' + id,
    session: {
      ...chakraSettings, name, note: theme + ' reflection · Modern Solfeggio association.',
      stages: [{ seconds: 300, left: hz, right: hz, glide: 0 }],
    },
  })),
  {
    id: 'chakra-journey',
    session: {
      ...chakraSettings, name: 'Seven Chakra Journey',
      note: 'A continuous sine tone that moves through the seven pitches in this modern Solfeggio convention.',
      journey: {
        duration: chakraJourneyDuration, input: 'centre',
        tracks: {
          centre: chakras.map(([, , value], index) => ({
            time: chakraJourneyDuration * index / (chakras.length - 1), value, curve: 'monotone',
          })),
        },
      },
    },
  },
];
