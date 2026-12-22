import { setChoice } from './choices.mjs';
import { natureOptions } from './nature.mjs';
import { BACKGROUNDS } from './sessions.mjs';

function options(select, entries, selected) {
  select.replaceChildren(...Object.entries(entries).map(([value, label]) => new Option(label, value)));
  setChoice(select, selected);
}

function field(label, input) {
  const wrapper = document.createElement('label');
  wrapper.className = 'field';
  wrapper.append(label, input);
  return wrapper;
}

export function setupNatureEditor(form) {
  const controls = form.elements;
  const rows = form.querySelector('#nature-cues');
  const add = form.querySelector('#add-nature-cue');
  const baseTone = controls.natureTone;
  const pitch = controls.tonePitch;
  const background = controls.background;
  const enabled = controls.backgroundEnabled;
  const tones = natureOptions();
  options(baseTone, tones, 'sine');
  const availableBackgrounds = { '': 'Keep background', ...Object.fromEntries(Object.entries(BACKGROUNDS).filter(([id]) => id !== 'file')) };

  function sync() {
    setChoice(baseTone, baseTone.value);
    pitch.disabled = baseTone.value === 'sine';
    background.disabled = !enabled.checked;
    setChoice(background, background.value);
    for (const row of rows.children) {
      const select = row.querySelector('[data-background]');
      select.disabled = !enabled.checked;
      setChoice(select, select.value);
    }
    add.disabled = rows.children.length >= 64;
  }

  function addRow({ time, tone = '', background: backdrop = '', pitch: semitones } = {}) {
    const row = document.createElement('div');
    row.className = 'editor-grid nature-cue';
    const at = document.createElement('input');
    Object.assign(at, { type: 'number', min: '0.01', step: 'any', placeholder: 'Seconds', value: time ?? '' });
    at.dataset.time = '';
    const toneSelect = document.createElement('select');
    toneSelect.dataset.tone = '';
    options(toneSelect, { '': 'Keep tone', ...tones }, tone);
    const backgroundSelect = document.createElement('select');
    backgroundSelect.dataset.background = '';
    options(backgroundSelect, availableBackgrounds, backdrop);
    const shift = document.createElement('input');
    Object.assign(shift, { type: 'number', min: '-24', max: '24', step: 'any', placeholder: 'Keep pitch', value: semitones ?? '' });
    shift.dataset.pitch = '';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = 'Remove change';
    remove.addEventListener('click', () => {
      row.remove();
      sync();
      add.focus();
    });
    row.append(field('Time (s)', at), field('New tone', toneSelect), field('Chord pitch (semitones)', shift),
      field('New background', backgroundSelect), remove);
    rows.append(row);
    sync();
    return at;
  }

  add.addEventListener('click', () => addRow().focus());
  baseTone.addEventListener('change', sync);
  enabled.addEventListener('change', sync);

  return {
    open(session) {
      setChoice(baseTone, session?.natureTone ?? 'sine');
      pitch.value = session?.tonePitch ?? 0;
      enabled.checked = session?.backgroundEnabled !== false;
      rows.replaceChildren();
      for (const change of session?.soundChanges ?? []) addRow(change);
      form.querySelector('#nature-options').open = !!session?.soundChanges?.length;
      sync();
    },
    value() {
      const soundChanges = Array.from(rows.children, row => {
        const time = row.querySelector('[data-time]').valueAsNumber;
        const tone = row.querySelector('[data-tone]').value;
        const background = row.querySelector('[data-background]').value;
        const pitch = row.querySelector('[data-pitch]');
        return { time, ...(tone ? { tone } : {}), ...(background ? { background } : {}),
          ...(pitch.value === '' ? {} : { pitch: pitch.valueAsNumber }) };
      });
      return {
        natureTone: baseTone.value, tonePitch: pitch.disabled ? 0 : pitch.valueAsNumber,
        backgroundEnabled: enabled.checked, soundChanges
      };
    },
  };
}
