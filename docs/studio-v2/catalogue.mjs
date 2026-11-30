import { channelsFromCentre, DEFAULT_GLIDE_SECONDS } from './sessions.mjs';

// Stage timestamps and channel pitches are transcribed from the supplied tables.
export const FREQUENCY_FLOWS = [
  ['Morning Activation', 'breeze', 'Use after waking. Set a separate alarm if you need one.', [
    [3, 200, 208, 'Ease into wakefulness'],
    [3, 200, 210, 'Relaxed awareness'],
    [4, 200, 212, 'Alert relaxation'],
    [3, 200, 214, 'Task readiness'],
    [2, 200, 216, 'Finish alert'],
  ]],
  ['20-Minute Power Nap', 'pink', 'Set a separate alarm for 20 minutes. Playback fades out as the session ends.', [
    [3, 200, 210, 'Relax'],
    [4, 200, 207, 'Drowsiness'],
    [7, 200, 206, 'Rest'],
    [3, 200, 208, 'Gentle transition'],
    [3, 200, 212, 'Quiet wake-up'],
  ]],
  ['Stress Reset', 'rain', 'Adjust the mix to a comfortable level. You can lower the tones for rain alone.', [
    [3, 200, 212, 'Arrive'],
    [3, 200, 210, 'Slow down'],
    [5, 200, 208, 'Rest'],
    [2, 200, 206, 'Quiet pause'],
    [2, 200, 210, 'Return'],
  ]],
].map(([name, background, note, rows]) => ({
  name, background, note, source: 'Frequency-flow reference',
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
  ["Morning","Morning activation",[[180,281,289],[180,391,401],[240,426,438],[180,433,447],[120,520,536]]],
  ["Sleep onset","Sleep onset",[[300,427,437],[300,392,400],[420,282,288],[420,198,202],[360,173,175]]],
  ["Nap","20-minute power nap",[[180,280,290],[240,281.5,288.5],[420,282,288],[180,281,289],[180,279,291]]],
  ["Quick meditation","Quick meditation",[[120,426,438],[120,427,437],[180,428,436],[120,429,435],[60,427,437]]],
  ["Deep meditation","Deep meditation",[[300,427,437],[600,428,436],[600,429,435],[300,427,437]]],
  ["Unwind","Stress relief",[[180,390,402],[180,391,401],[300,392,400],[120,393,399],[120,391,401]]],
  ["Deep work","Deep work",[[300,435,445],[300,434,446],[900,433,447],[900,432,448],[300,435,445]]],
  ["Study","Memory and learning",[[300,427,437],[900,425,439],[300,429,435],[300,427,437]]],
  ["Creative session","Creativity",[[300,427,437],[600,428.5,435.5],[300,427,437]]],
  ["Quiet break","Mood",[[300,524,532],[600,523,533],[300,522,534]]],
  ["Church bell resonance","Church bell resonance",[[300,196,204],[300,197,203]]],
  ["Solfeggio exploration","Solfeggio exploration",[[180,174,174],[180,285,285],[180,396,396],[180,417,417],[180,528,528],[180,639,639],[180,741,741],[180,852,852],[180,963,963]]],
].map(([name, source, rows]) => ({
  name,
  source,
  mode: source === 'Solfeggio exploration' ? 'mono' : 'binaural',
  waveform: 'sine',
  background: source === 'Church bell resonance' ? 'bells' : 'pink',
  cutoff: source === 'Sleep onset' ? 1450 : source === 'Deep work' ? 3700 : 2300,
  fadeSeconds: 10,
  stages: rows.map(([seconds, left, right], index) => ({
    seconds, left, right, glide: index === 0 ? 0 : DEFAULT_GLIDE_SECONDS,
  })),
}));
