import { setupNatureEditor } from './nature-editor.mjs';
import { JOURNEY_PRESETS, journeyToStages, stagesToJourney } from './journey.mjs';
import { setupJourneyEditor } from './journey-ui.mjs';
import { CATALOGUE, CHAKRA_PRESETS, FREQUENCY_FLOWS, LISTENING_PRESETS, REFERENCE_TONES, THETA_STUDY } from './catalogue.mjs';
import {
  BACKGROUNDS, channelsFromCentre, centreFromChannels, DEFAULT_DIFFERENCE_HZ, DEFAULT_GLIDE_SECONDS,
  defaultGlide, deleteSession, deleteTone, durationFromParts, eegBand, loadSessions, loadTones,
  maxDifferenceAt, MAX_FILE_BYTES, MAX_SAVED, MAX_STAGES, parseSession, saveSession, saveTone,
  serialiseSession, sessionDuration, validToneFrequency, validateSession,
} from './sessions.mjs';
import { remainingText } from './presets.mjs';
import { setupVoice } from './voice-panel.mjs';
import { downloadFile, exportFullWav, exportName, exportWav } from './wav.mjs';
import { setupBackup } from './backup.mjs';
import { parseStageTable, stageTableCsv } from './stage-table.mjs';
import { icon, iconControl, modeNames } from './icons.mjs';
import { confirmDelete, openDialog } from './dialogs.mjs';
import { setChoice } from './choices.mjs';

function button(label, action, accessibleName = label, glyph) {
  const element = document.createElement('button');
  element.type = 'button';
  if (glyph) iconControl(element, glyph, accessibleName);
  else element.textContent = label;
  element.addEventListener('click', () => action(element));
  return element;
}

function inputField(labelText, value, kind) {
  const label = document.createElement('label');
  label.className = 'field';
  label.textContent = labelText;
  const input = document.createElement('input');
  input.name = kind;
  input.type = kind === 'stageName' ? 'text' : 'number';
  const clock = kind === 'minutes' || kind === 'seconds';
  input.step = clock ? '1' : 'any';
  input.inputMode = clock ? 'numeric' : 'decimal';
  if (clock) input.min = '0';
  if (kind === 'seconds') input.max = '59';
  input.value = typeof value === 'number' && !Number.isFinite(value) ? '' : value;
  label.append(input);
  return label;
}

function numeric(input) {
  return input && input.value !== '' ? Number(input.value) : NaN;
}

function rowDuration(row) {
  return durationFromParts(numeric(row.querySelector('[name=minutes]')), numeric(row.querySelector('[name=seconds]')));
}

function readPair(row, frequencyView) {
  const first = numeric(row.querySelector('[name=frequency]'));
  const second = numeric(row.querySelector('[name=secondary]'));
  if (frequencyView === 'centre') return channelsFromCentre(first, second);
  return frequencyView === 'anchor'
    ? [first, Math.round((first + second) * 1e6) / 1e6] : [first, second];
}

function displayPair(left, right, frequencyView) {
  const [centre, difference] = centreFromChannels(left, right);
  if (frequencyView === 'centre') return [centre, difference];
  return frequencyView === 'anchor' ? [left, difference] : [left, right];
}

function stageDraft(stage) {
  return {
    ...stage, minutes: Math.floor(stage.seconds / 60), seconds: stage.seconds % 60,
    enabled: stage.glide > 0, autoGlide: stage.glide === DEFAULT_GLIDE_SECONDS,
  };
}

function channelDifference(left, right) {
  const field = inputField('Difference (Hz)', 0, 'channelDifference');
  const difference = field.querySelector('input');
  difference.min = '0';
  difference.required = true;
  let centre;
  let direction = 1;

  function sync() {
    const channels = [numeric(left), numeric(right)];
    const [midpoint, signed] = centreFromChannels(...channels);
    centre = midpoint;
    if (signed) direction = Math.sign(signed);
    difference.disabled = !channels.every(validToneFrequency);
    difference.max = difference.disabled ? '' : maxDifferenceAt(centre);
    difference.value = difference.disabled ? '' : Math.abs(signed);
    difference.setCustomValidity('');
  }

  for (const input of [left, right]) input.addEventListener('input', sync);
  difference.addEventListener('input', () => {
    const hz = numeric(difference);
    const limit = maxDifferenceAt(centre);
    if (!Number.isFinite(hz) || hz < 0 || hz > limit) {
      difference.setCustomValidity('Enter a difference from 0 to ' + limit + ' Hz at this centre.');
      return;
    }
    difference.setCustomValidity('');
    [left.value, right.value] = channelsFromCentre(centre, hz * direction);
  });
  sync();
  return { field, sync };
}

function pairLabel(mode, left, right) {
  if (![left, right].every(validToneFrequency)) {
    return 'The two tones must be between 20 and 20,000 Hz.';
  }
  const [, difference] = centreFromChannels(left, right);
  const band = eegBand(difference);
  const frequencies = (mode === 'binaural' ? 'L ' + left + ' / R ' + right : left + ' / ' + right) + ' Hz';
  const beat = difference === 0 ? 'No beat' : Math.abs(difference) + ' Hz beat';
  return frequencies + ' · ' + beat + (band ? ' · ' + band + ' EEG range' : '');
}

function download(session) {
  downloadFile(new Blob([serialiseSession(session)], { type: 'application/json' }), session.name, 'json');
}

export function setupEditor({ go, play, announce, pinButton, onSaved }) {
  const $ = selector => document.querySelector(selector);
  const form = $('#session-form');
  const fields = form.elements;
  const voiceEditor = setupVoice(form);
  const exportButton = $('#export-wav');
  const fullWav = $('#export-full-wav');
  const cancelExport = $('#cancel-wav');
  const wavStatus = $('#wav-status');
  const wavLink = $('#wav-download');
  let rendering = null;
  const stagesTarget = $('#stages');
  const error = $('#draft-error');
  const savedTarget = $('#saved-sessions');
  const toneLibrary = $('#tone-library');
  const modeHint = $('#mode-hint');
  const addStage = $('#add-stage');
  let saved = [];
  let tones = [];
  try {
    saved = loadSessions(window.localStorage);
    tones = loadTones(window.localStorage);
  } catch { /* Playback remains available when storage is blocked. */ }

  let trajectory = false;
  let originalTrajectory = false;
  let originalId = null;
  let stageVariant = null;
  let journeyVariant = null;
  const journeyEditor = setupJourneyEditor($('#journey-editor'));

  let stages = [];
  let mode = 'mono';
  let frequencyView = 'centre';
  let returnView = 'home';
  let draftId = null;
  let source;
  let categories;
  let note;
  let cutoff;

  for (const [select, options] of [[fields.mode, modeNames], [fields.background, BACKGROUNDS]]) {
    for (const [value, label] of Object.entries(options)) select.add(new Option(label, value));
  }

  const natureEditor = setupNatureEditor(form);

  function readStages() {
    if (!stagesTarget.children.length) return stages;
    return Array.from(stagesTarget.children, (row, index) => {
      const stage = {
        ...stages[index],
        open: row.querySelector('.stage-panel').open,
        name: row.querySelector('[name=stageName]').value,
        minutes: numeric(row.querySelector('[name=minutes]')),
        seconds: numeric(row.querySelector('[name=seconds]')),
      };
      const glide = row.querySelector('[name=glide]');
      if (glide) {
        stage.glide = numeric(glide);
        stage.autoGlide = glide.dataset.automatic === 'true';
        stage.enabled = row.querySelector('[name=glideEnabled]').checked;
      }
      if (mode === 'mono') {
        stage.left = stage.right = numeric(row.querySelector('[name=frequency]'));
      } else if (mode !== 'ambience') {
        [stage.left, stage.right] = readPair(row, frequencyView);
      }
      return stage;
    });
  }

  function refreshHint() {
    modeHint.textContent = mode === 'binaural' ? 'Use stereo headphones.' : '';
    $('#frequency-choice').hidden = trajectory || mode === 'ambience' || mode === 'mono';
  }

  function refreshDuration() {
    const durations = Array.from(stagesTarget.children, rowDuration);
    const valid = durations.length && durations.every(seconds => Number.isInteger(seconds) && seconds > 0);
    const repeats = Math.max(1, fields.repeats.valueAsNumber || 1);
    $('#draft-duration').textContent = valid
      ? remainingText(durations.reduce((total, seconds) => total + seconds, 0) * repeats) + ' total'
      : 'Check stage durations';
  }

  function updateStage(row) {
    const seconds = rowDuration(row);
    const name = row.querySelector('[name=stageName]').value.trim();
    row.querySelector('.stage-summary-meta').textContent = [name, seconds > 0 ? remainingText(seconds) : 'Set duration']
      .filter(Boolean).join(' · ');
    const glide = row.querySelector('[name=glide]');
    if (glide?.dataset.automatic === 'true' && seconds > 0) glide.value = defaultGlide(seconds);
    const result = row.querySelector('output');
    const difference = row.querySelector('[name=channelDifference]');
    if (result) result.textContent = difference?.validationMessage || pairLabel(mode, ...readPair(row, frequencyView));
  }

  function fillToneOptions(select) {
    const selected = select.value;
    const choices = tones.filter(tone => mode !== 'mono' || tone.left === tone.right);
    const reference = document.createElement('optgroup');
    reference.label = 'Reference tone pairs';
    if (mode !== 'mono') {
      reference.append(...REFERENCE_TONES.map(tone => new Option(tone.name + ' · ' + tone.centre + ' Hz / ' + tone.beat + ' Hz', tone.id)));
    }
    select.replaceChildren(new Option('Choose a tone', ''),
      ...choices.map(tone => new Option(tone.name, tone.id)), ...(reference.children.length ? [reference] : []));
    if (choices.some(tone => tone.id === selected)) select.value = selected;
    else if (mode !== 'mono' && REFERENCE_TONES.some(tone => tone.id === selected)) select.value = selected;
    select.disabled = choices.length === 0 && reference.children.length === 0;
    select.dispatchEvent(new Event('change'));
  }

  function currentTone(row) {
    const difference = row.querySelector('[name=channelDifference]:invalid');
    if (difference) throw Error(difference.validationMessage);
    if (mode !== 'mono') return readPair(row, frequencyView);
    const hz = numeric(row.querySelector('[name=frequency]'));
    return [hz, hz];
  }

  function toneControls(row, apply) {
    const container = document.createElement('div');
    container.className = 'stage-tones';
    const dialog = document.createElement('dialog');
    dialog.className = 'overlay';
    const header = document.createElement('div');
    header.className = 'overlay-header';
    const title = document.createElement('h3');
    const stageName = row.querySelector('legend').textContent;
    title.textContent = stageName + ' tones';
    dialog.setAttribute('aria-label', title.textContent);
    const close = button('Close stage tones', () => dialog.close(), 'Close stage tones', 'remove');
    header.append(title, close);
    const body = document.createElement('div');
    body.className = 'overlay-body';
    const trigger = button('Tones', () => openDialog(dialog), 'Choose or save a tone for ' + stageName, 'browse');
    trigger.setAttribute('aria-haspopup', 'dialog');
    const select = document.createElement('select');
    select.dataset.savedTone = '';
    select.setAttribute('aria-label', 'Choose saved tone');
    const name = document.createElement('input');
    name.type = 'text';
    name.maxLength = 60;
    name.placeholder = 'Tone name';
    name.setAttribute('aria-label', 'Tone name');
    const message = document.createElement('p');
    message.className = 'hint';
    message.setAttribute('role', 'status');
    const use = button('Use tone', () => {
      const tone = REFERENCE_TONES.find(item => item.id === select.value) ?? tones.find(item => item.id === select.value);
      if (!tone) return;
      apply(tone);
      updateStage(row);
      error.textContent = '';
      dialog.close();
      announce('Applied “' + tone.name + '”.');
    }, 'Apply saved tone', 'apply');
    const save = button('Save tone', () => {
      try {
        const [left, right] = currentTone(row);
        const id = saveTone(window.localStorage, { name: name.value, left, right });
        message.textContent = 'Saved “' + name.value.trim() + '” on this device.';
        name.value = '';
        refreshTones();
        setChoice(select, id);
        use.disabled = false;
      } catch (problem) {
        message.textContent = problem.name === 'QuotaExceededError' || problem.name === 'SecurityError'
          ? 'Could not save this tone on this device.' : problem.message;
      }
    }, 'Save stage tone', 'save');
    name.addEventListener('keydown', event => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      save.click();
    });
    select.addEventListener('change', () => { use.disabled = !select.value; });
    fillToneOptions(select);
    for (const controls of [[select, use], [name, save]]) {
      const line = document.createElement('div');
      line.className = 'tone-controls';
      line.append(...controls);
      body.append(line);
    }
    body.append(message);
    dialog.append(header, body);
    container.append(trigger, dialog);
    return container;
  }

  function refreshTones() {
    try { tones = loadTones(window.localStorage); } catch { /* Keep the visible list. */ }
    for (const select of stagesTarget.querySelectorAll('select[data-saved-tone]')) fillToneOptions(select);
    $('#tone-library-empty').hidden = tones.length > 0;
    toneLibrary.replaceChildren(...tones.map(tone => {
      const row = document.createElement('div');
      row.className = 'tone-controls';
      const label = document.createElement('span');
      label.textContent = tone.name + ' · ' + tone.left + (tone.left === tone.right ? '' : ' / ' + tone.right) + ' Hz';
      row.append(label, button('Delete tone', async () => {
        if (!await confirmDelete('Delete saved tone?', '“' + tone.name + '” will be removed from this device.')) return;
        try {
          deleteTone(window.localStorage, tone.id);
          refreshTones();
          $('#tone-maker input').focus();
        } catch {
          announce('Could not delete this saved tone.');
        }
      }, 'Delete tone ' + tone.name, 'trash'));
      return row;
    }));
  }

  function standaloneTone() {
    const root = $('#tone-maker');
    const fields = root.elements;
    const status = $('#tone-status');
    const picker = $('#tone-picker');
    const search = $('#tone-search');
    let from = 'home';
    const mode = () => fields.mode.value;
    const pair = () => {
      const frequency = fields.frequency.valueAsNumber;
      return mode() === 'mono' ? [frequency, frequency] : channelsFromCentre(frequency, fields.difference.valueAsNumber);
    };
    function refresh() {
      const single = mode() === 'mono';
      $('#tone-frequency-label').textContent = single ? 'Frequency (Hz)' : 'Centre (Hz)';
      $('#tone-difference-field').hidden = single;
      $('#tone-readout').textContent = single ? '' : pairLabel(mode(), ...pair());
    }

    function listen(source, preview) {
      try {
        const [left, right] = pair();
        const minutes = fields.minutes.valueAsNumber;
        if (!Number.isInteger(minutes) || minutes < 1 || minutes > 240) throw Error('Choose between 1 and 240 minutes.');
        const session = validateSession({
          name: fields.name.value.trim() || 'Custom tone', mode: mode(), waveform: 'sine', background: 'none',
          cutoff: 2300, fadeSeconds: 2,
          stages: [{ left, right, seconds: minutes * 60, glide: 0 }],
        });
        play(session, source, preview);
      } catch (error) {
        status.textContent = error.message;
      }
    }

    root.addEventListener('input', refresh);
    function useTone(tone) {
      const [centre, difference] = centreFromChannels(tone.left, tone.right);
      setChoice(fields.mode, difference === 0 ? 'mono' : mode() === 'monaural' ? 'monaural' : 'binaural');
      fields.name.value = tone.name;
      fields.frequency.value = centre;
      fields.difference.value = difference;
      refresh();
      status.textContent = 'Loaded “' + tone.name + '”.';
      picker.close();
    }
    function renderTonePicker() {
      const target = $('#tone-choices');
      const query = search.value.trim().toLocaleLowerCase();
      target.replaceChildren();
      for (const [label, collection] of [['Saved tones', tones], ['Reference pairs', REFERENCE_TONES]]) {
        const matches = collection.filter(tone => [tone.name, tone.left, tone.right, tone.centre, tone.beat]
          .filter(value => value !== undefined).join(' ').toLocaleLowerCase().includes(query));
        if (!matches.length) continue;
        const group = document.createElement('section');
        const heading = document.createElement('h3');
        heading.textContent = label;
        group.append(heading);
        for (const tone of matches) {
          const choice = button('', () => useTone(tone));
          choice.className = 'picker-row';
          const title = document.createElement('span');
          title.className = 'row-name';
          title.textContent = tone.name;
          const info = document.createElement('small');
          info.className = 'row-meta';
          info.textContent = tone.left + (tone.left === tone.right ? '' : ' / ' + tone.right) + ' Hz';
          const mark = document.createElement('span');
          mark.className = 'picker-mark';
          mark.append(icon('apply'));
          choice.append(title, info, mark);
          group.append(choice);
        }
        target.append(group);
      }
      if (!target.children.length) {
        const empty = document.createElement('p');
        empty.className = 'hint';
        empty.textContent = 'No matching tones.';
        target.append(empty);
      }
    }
    $('#pick-tone').addEventListener('click', () => {
      search.value = '';
      renderTonePicker();
      openDialog(picker);
    });
    search.addEventListener('input', renderTonePicker);
    root.addEventListener('submit', event => {
      event.preventDefault();
      try {
        const [left, right] = pair();
        saveTone(localStorage, { name: fields.name.value, left, right });
        status.textContent = 'Saved “' + fields.name.value.trim() + '” on this device.';
        refreshTones();
      } catch (error) {
        status.textContent = error.message;
      }
    });
    $('#audition-tone').addEventListener('click', event => listen(event.currentTarget, true));
    $('#play-tone').addEventListener('click', event => listen(event.currentTarget, false));
    function showTones(view) {
      from = view;
      go('tones');
    }
    $('#create-tone').addEventListener('click', () => showTones('home'));
    $('#library-tones').addEventListener('click', () => showTones('library'));
    $('#tones-back').addEventListener('click', () => go(from));
    refresh();
  }

  function replaceStages(action, focusIndex) {
    stages = readStages();
    action(stages);
    renderStages(focusIndex);
    stagesTarget.children[focusIndex]?.querySelector('input').focus();
  }

  function renderStages(focusIndex) {
    stagesTarget.replaceChildren();
    for (const [index, stage] of stages.entries()) {
      const box = document.createElement('fieldset');
      box.className = 'stage';
      const title = document.createElement('legend');
      title.className = 'sr-only';
      title.textContent = 'Stage ' + (index + 1);
      box.append(title);
      const panel = document.createElement('details');
      panel.className = 'stage-panel';
      panel.open = index === focusIndex || (stage.open ?? index === 0);
      const summary = document.createElement('summary');
      const meta = document.createElement('span');
      meta.className = 'stage-summary-meta';
      summary.append(title.textContent + ' ', meta);
      const grid = document.createElement('div');
      grid.className = 'stage-grid';
      const name = inputField('Stage name (optional)', stage.name ?? '', 'stageName');
      const nameInput = name.querySelector('input');
      nameInput.removeAttribute('inputmode');
      nameInput.maxLength = 40;
      grid.append(name);
      const time = document.createElement('div');
      time.className = 'stage-time';
      const clock = document.createElement('div');
      clock.className = 'clock-fields';
      clock.append(inputField('Minutes', stage.minutes, 'minutes'), inputField('Seconds', stage.seconds, 'seconds'));
      const quick = document.createElement('div');
      quick.className = 'quick-choices';
      for (const minutes of [1, 5, 10, 20]) {
        quick.append(button(minutes + ' min', () => {
          clock.querySelector('[name=minutes]').value = minutes;
          clock.querySelector('[name=seconds]').value = 0;
          updateStage(box);
          refreshDuration();
          error.textContent = '';
        }));
      }
      time.append(clock, quick);
      grid.append(time);
      let savedTones;
      if (mode === 'mono') {
        const field = inputField('Frequency (Hz)', stage.left, 'frequency');
        grid.append(field);
        savedTones = toneControls(box, tone => { field.querySelector('input').value = tone.left; });
      } else if (mode !== 'ambience') {
        const [first, second] = displayPair(stage.left, stage.right, frequencyView);
        const [firstLabel, secondLabel] = frequencyView === 'centre'
          ? ['Centre (Hz)', 'Difference (Hz)']
          : frequencyView === 'anchor' ? ['Fixed left (Hz)', 'Difference (Hz)']
          : mode === 'monaural' ? ['First tone (Hz)', 'Second tone (Hz)'] : ['Left (Hz)', 'Right (Hz)'];
        const pair = document.createElement('div');
        pair.className = 'stage-pair';
        const pairFields = document.createElement('div');
        pairFields.className = 'clock-fields';
        pairFields.append(inputField(firstLabel, first, 'frequency'), inputField(secondLabel, second, 'secondary'));
        const frequency = pairFields.querySelector('[name=frequency]');
        const secondary = pairFields.querySelector('[name=secondary]');
        const difference = mode === 'binaural' && frequencyView === 'channels'
          ? channelDifference(frequency, secondary) : null;
        if (difference) pairFields.append(difference.field);
        pair.append(pairFields);
        if (frequencyView !== 'channels') {
          const choices = document.createElement('div');
          choices.className = 'quick-choices';
          for (const difference of [2, 6, 10]) {
            choices.append(button(eegBand(difference) + ' ' + difference + ' Hz', () => {
              pairFields.querySelector('[name=secondary]').value = difference;
              updateStage(box);
              error.textContent = '';
            }));
          }
          pair.append(choices);
        }
        const result = document.createElement('output');
        result.className = 'hint pair-result';
        result.setAttribute('aria-live', 'off');
        pair.append(result);
        grid.append(pair);
        savedTones = toneControls(box, tone => {
          const values = displayPair(tone.left, tone.right, frequencyView);
          [frequency.value, secondary.value] = values;
          if (!nameInput.value) nameInput.value = tone.name.slice(0, 40);
          difference?.sync();
        });
      }

      if (index > 0 && mode !== 'ambience') {
        const transition = document.createElement('div');
        const toggle = document.createElement('label');
        toggle.className = 'glide-toggle';
        const enabled = document.createElement('input');
        enabled.type = 'checkbox';
        enabled.name = 'glideEnabled';
        enabled.checked = stage.enabled;
        transition.className = 'stage-transition';
        toggle.append(enabled, ' Glide');
        const glideField = inputField('Glide (s)', stage.glide, 'glide');
        const glide = glideField.querySelector('input');
        glide.disabled = !enabled.checked;
        glide.min = '0.01';
        glide.dataset.automatic = stage.autoGlide;
        glide.addEventListener('input', () => { glide.dataset.automatic = 'false'; });
        enabled.addEventListener('change', () => {
          glide.disabled = !enabled.checked;
          if (enabled.checked && !(numeric(glide) > 0)) glide.dataset.automatic = 'true';
          updateStage(box);
        });
        transition.append(toggle, glideField);
        grid.append(transition);
      }

      const actions = document.createElement('div');
      actions.className = 'tool-row stage-actions';
      function move(next) {
        replaceStages(list => { [list[index], list[next]] = [list[next], list[index]]; }, next);
      }
      const stageLabel = 'stage ' + (index + 1);
      const up = button('Move up', () => move(index - 1), 'Move ' + stageLabel + ' up', 'up');
      const down = button('Move down', () => move(index + 1), 'Move ' + stageLabel + ' down', 'down');
      const duplicate = button('Duplicate', () => replaceStages(
        list => list.splice(index + 1, 0, { ...list[index] }), index + 1,
      ), 'Duplicate ' + stageLabel, 'copy');
      const remove = button('Remove', () => replaceStages(list => list.splice(index, 1), Math.max(0, index - 1)), 'Remove ' + stageLabel, 'trash');
      up.disabled = index === 0;
      down.disabled = index === stages.length - 1;
      remove.disabled = stages.length === 1;
      duplicate.disabled = stages.length >= MAX_STAGES;
      actions.append(up, down, duplicate, remove);
      panel.append(summary, grid);
      if (savedTones) actions.prepend(savedTones);
      panel.append(actions);
      box.append(panel);
      stagesTarget.append(box);
      updateStage(box);
    }
    addStage.disabled = stages.length >= MAX_STAGES;
    refreshHint();
    refreshDuration();
  }

  function showEditor(journey) {
    trajectory = !!journey;
    $('#stage-editor-header').hidden = stagesTarget.hidden = $('#session-repeats').hidden = trajectory;
    $('#edit-as-journey').setAttribute('aria-pressed', String(trajectory));
    $('#edit-as-session').setAttribute('aria-pressed', String(!trajectory));
    const label = trajectory ? 'journey' : 'session';
    $('#editor-title').textContent = (draftId ? 'Edit ' : 'Create ') + label;
    const submit = $('#editor-save');
    iconControl(submit, 'save', 'Save ' + label);
    iconControl($('#preview-session'), 'preview', 'Preview ' + label);
    $('#play-draft-journey').hidden = !trajectory;
    journeyEditor.open(journey, mode);
    if (trajectory) {
      fields.repeats.value = 1;
      refreshHint();
    } else renderStages();
  }

  function convert(toJourney) {
    if (trajectory === toJourney) return;
    try {
      const session = sessionFromForm(true);
      if (toJourney) {
        const converted = journeyVariant ?? stagesToJourney(session.stages, mode, session.repeats);
        stageVariant = { stages: readStages(), repeats: fields.repeats.value };
        draftId = originalTrajectory === toJourney ? originalId : null;
        showEditor(converted);
      } else {
        const converted = stageVariant ?? {
          repeats: '1',
          stages: journeyToStages(session.journey, mode).map((stage, index) => stageDraft({
            ...stage, glide: index ? defaultGlide(stage.seconds) : 0,
          })),
        };
        journeyVariant = structuredClone(session.journey);
        draftId = originalTrajectory === toJourney ? originalId : null;
        stages = converted.stages;
        fields.repeats.value = converted.repeats;
        showEditor(null);
      }
      $('#conversion-status').textContent = draftId ? '' : toJourney
        ? 'Track glides now span stage markers. Save to create a journey copy.'
        : 'Stage values follow the journey markers. Save to create a session copy.';
      error.textContent = '';
    } catch (problem) {
      $('#conversion-status').textContent = problem.message;
    }
  }

  function open(from, session, id = null) {
    returnView = from;
    draftId = originalId = id;
    originalTrajectory = !!session?.journey;
    stageVariant = journeyVariant = null;
    $('#conversion-status').textContent = '';
    source = session?.source;
    categories = session?.categories;
    note = session?.note;
    for (const dialog of form.querySelectorAll('dialog[open]')) dialog.close();
    cutoff = session?.cutoff ?? 2300;
    mode = session?.mode ?? 'mono';
    frequencyView = session?.source === 'Frequency-flow reference' ? 'anchor' : 'centre';
    fields.title.value = session?.name ?? '';
    setChoice(fields.background, session?.background ?? 'pink');
    natureEditor.open(session);
    setChoice(fields.mode, mode);
    setChoice(fields.frequencyView, frequencyView);
    fields.fadeSeconds.value = session?.fadeSeconds ?? 5;
    fields.repeats.value = session?.repeats ?? 1;
    fields.wavStart.value = 0;
    fields.wavLength.value = '';
    wavStatus.textContent = '';
    clearWavLink();
    voiceEditor.open(session);
    stages = session?.stages?.map((stage, index) => stageDraft(index === 0
      ? { ...stage, glide: defaultGlide(stage.seconds) } : stage))
      ?? [{ minutes: 1, seconds: 0, left: 432, right: 432, glide: DEFAULT_GLIDE_SECONDS, enabled: true, autoGlide: true }];
    error.textContent = '';
    $('#stage-csv-text').value = '';
    $('#stage-csv-status').textContent = '';
    showEditor(session?.journey);
    go('editor');
  }

  function sessionFromForm(allowUnnamed) {
    const invalidDifference = !trajectory && stagesTarget.querySelector('[name=channelDifference]:invalid');
    if (invalidDifference) {
      invalidDifference.closest('.stage-panel').open = true;
      invalidDifference.focus();
      throw Error(invalidDifference.validationMessage);
    }
    if (!trajectory) stages = readStages();
    const candidate = {
      name: fields.title.value.trim() || (allowUnnamed ? trajectory ? 'Untitled journey' : 'Untitled session' : ''),
      mode, waveform: 'sine', background: fields.background.value,
      cutoff, fadeSeconds: numeric(fields.fadeSeconds), source, note, categories,
      repeats: fields.repeats.valueAsNumber,
      ...voiceEditor.values(),
      ...natureEditor.value(),
      ...(trajectory ? { journey: journeyEditor.value() } : { stages: stages.map(({ minutes, seconds, left, right, glide, enabled, name }, index) => ({
        seconds: durationFromParts(minutes, seconds), left, right,
        name,
        glide: index === 0 || !enabled || mode === 'ambience' ? 0 : glide,
      })) }),
    };
    return validateSession(candidate);
  }

  function withSession(action, allowUnnamed = false) {
    error.textContent = '';
    try {
      action(sessionFromForm(allowUnnamed));
    } catch (problem) {
      if ($('#editor-export').open) {
        wavStatus.textContent = problem.message;
        return;
      }
      error.textContent = problem.message;
      const stageNumber = /^Stage (\d+)\b/.exec(problem.message);
      const panel = stageNumber && stagesTarget.children[Number(stageNumber[1]) - 1]?.querySelector('.stage-panel');
      if (panel) {
        panel.open = true;
        panel.querySelector('summary').focus();
      }
    }
  }

  function updateSaved(write) {
    try {
      write(window.localStorage);
      saved = loadSessions(window.localStorage);
      displaySaved();
      return true;
    } catch {
      return false;
    }
  }

  function showSessionDetails(session, id) {
    const dialog = $('#session-details');
    const content = $('#session-details-body');
    $('#session-details-title').textContent = session.name;
    content.replaceChildren();
    if (session.note) {
      const note = document.createElement('p');
      note.className = 'hint';
      note.textContent = session.note;
      content.append(note);
    }
    const list = document.createElement('ol');
    list.className = 'detail-stages';
    let time = 0;
    for (const stage of session.stages ?? []) {
      const row = document.createElement('li');
      const range = document.createElement('strong');
      range.textContent = remainingText(time) + '–' + remainingText(time + stage.seconds);
      const description = document.createElement('span');
      const frequencies = session.mode === 'ambience' ? 'Background only'
        : session.mode === 'mono' ? stage.left + ' Hz' : pairLabel(session.mode, stage.left, stage.right);
      description.textContent = [stage.name, frequencies].filter(Boolean).join(' · ');
      time += stage.seconds;
      row.append(range, description);
      list.append(row);
    }
    if (session.journey) {
      const description = document.createElement('p');
      description.textContent = 'Continuous trajectory · ' + remainingText(sessionDuration(session));
      content.append(description);
      if (session.mode === 'mono') {
        for (const point of session.journey.tracks.centre) {
          const row = document.createElement('li');
          const time = document.createElement('strong');
          time.textContent = remainingText(point.time);
          const frequency = document.createElement('span');
          frequency.textContent = point.value + ' Hz';
          row.append(time, frequency);
          list.append(row);
        }
        content.append(list);
      }
    } else content.append(list);
    if (session.source === '6 Hz EEG study') {
      const study = document.createElement('a');
      study.href = THETA_STUDY;
      study.target = '_blank';
      study.rel = 'noopener noreferrer';
      study.textContent = 'Read the EEG study';
      content.append(study);
    }
    const manage = document.createElement('div');
    manage.className = 'action-strip';
    if (session.stages?.length > 1 && session.mode !== 'ambience') {
      const csv = button('Stage CSV', () => {
        downloadFile(new Blob([stageTableCsv(session.stages)], { type: 'text/csv' }), session.name, 'csv');
      });
      csv.prepend(icon('download'));
      csv.className = 'icon-text';
      manage.append(csv);
    }
    if (id || session.journey) {
      const json = button(session.journey ? 'Journey JSON' : 'Session JSON', () => download(session));
      json.prepend(icon('download'));
      json.className = 'icon-text';
      const remove = button('Delete', async () => {
        if (!await confirmDelete('Delete saved session?', '“' + session.name + '” will be removed from this device.')) return;
        const removed = updateSaved(storage => deleteSession(storage, id));
        if (removed) {
          dialog.close();
          $('#library-title').focus();
          announce('Session deleted.');
        } else $('#session-detail-status').textContent = 'Could not delete this session.';
      }, 'Delete ' + session.name, 'trash');
      manage.append(json);
      if (id) manage.append(remove);
    }
    if (manage.children.length) content.append(manage);
    const message = document.createElement('p');
    message.id = 'session-detail-status';
    message.className = 'hint';
    message.setAttribute('role', 'status');
    content.append(message);
    openDialog(dialog);
  }

  function card(session, key, id = null) {
    const entry = document.createElement('article');
    entry.className = 'library-item';
    entry.dataset.sessionName = session.name;
    entry.dataset.kind = session.journey ? 'journey' : 'session';
    entry.dataset.categories = (session.categories ?? []).join(' ');
    const head = document.createElement('div');
    head.className = 'library-row';
    const name = button('', () => showSessionDetails(session, id));
    name.className = 'library-name library-detail-link';
    name.setAttribute('aria-label', 'View details for ' + session.name);
    name.setAttribute('aria-haspopup', 'dialog');
    name.title = 'View session details';
    const title = document.createElement('span');
    title.className = 'row-name';
    title.textContent = session.name;
    const info = document.createElement('small');
    info.className = 'row-meta';
    info.textContent = remainingText(sessionDuration(session)) + ' · ' + (session.journey ? 'Journey · ' : '') + (session.mode === 'ambience' ? 'Sound only' : modeNames[session.mode]);
    const actions = document.createElement('div');
    actions.className = 'tool-row';
    const playButton = button('Play', element => play(session, element), 'Play ' + session.name, 'play');
    playButton.classList.add('row-play');
    actions.append(
      playButton,
      button('Edit', () => open('library', session, id), 'Edit ' + (id ? '' : 'a copy of ') + session.name, 'edit'),
      pinButton(key, session.name),
    );
    name.append(title, info);
    head.append(name, actions);
    entry.append(head);
    return entry;
  }

  function displaySaved() {
    $('#saved-empty').hidden = saved.length > 0;
    savedTarget.replaceChildren(...saved.map(item => card(item.session, item.id, item.id)));
    onSaved();
  }

  fields.mode.addEventListener('change', () => {
    if (trajectory) {
      mode = fields.mode.value;
      if (mode === 'ambience' && fields.background.value === 'none') setChoice(fields.background, 'pink');
      journeyEditor.setMode(mode);
      voiceEditor.refresh();
      refreshHint();
      return;
    }
    stages = readStages();
    const next = fields.mode.value;
    if (mode === 'ambience' && next !== 'ambience') {
      stages = stages.map(stage => stage.left === 0 ? { ...stage, left: 432, right: 432 } : stage);
    }
    if ((next === 'binaural' || next === 'monaural') && (mode === 'mono' || mode === 'ambience')) {
      stages = stages.map(stage => {
        if (stage.left !== stage.right) return stage;
        const [left, right] = channelsFromCentre(stage.left, DEFAULT_DIFFERENCE_HZ);
        return { ...stage, left, right };
      });
    }
    mode = next;
    if (mode === 'ambience' && fields.background.value === 'none') setChoice(fields.background, 'pink');
    voiceEditor.refresh();
    renderStages();
  });

  fields.frequencyView.addEventListener('change', () => {
    stages = readStages();
    frequencyView = fields.frequencyView.value;
    renderStages();
  });

  function useTable(append) {
    const status = $('#stage-csv-status');
    try {
      const input = $('#stage-csv-text').value;
      if (input.length > 32 * 1024) throw Error('Paste a table smaller than 32 KB.');
      const rows = parseStageTable(input);
      const previous = append ? readStages() : [];
      if (previous.length + rows.length > MAX_STAGES) throw Error('A session can have up to ' + MAX_STAGES + ' stages.');
      const paired = rows.some(stage => stage.left !== stage.right);
      if (mode === 'ambience' || (mode === 'mono' && paired)) {
        mode = paired ? 'binaural' : 'mono';
        setChoice(fields.mode, mode);
      }
      if (paired && frequencyView !== 'channels') setChoice(fields.frequencyView, frequencyView = 'anchor');
      stages = [...previous.map(stage => stage.left === 0 ? { ...stage, left: 432, right: 432 } : stage),
        ...rows.map((stage, index) => stageDraft(index === 0 && append
          ? { ...stage, glide: defaultGlide(stage.seconds) } : stage))];
      renderStages();
      error.textContent = '';
      status.textContent = 'Applied ' + rows.length + ' stages. Review them before saving.';
    } catch (problem) {
      status.textContent = problem.message;
    }
  }

  $('#stage-csv-append').addEventListener('click', () => useTable(true));
  $('#stage-csv-replace').addEventListener('click', () => useTable(false));

  form.addEventListener('input', event => {
    const row = event.target.closest('.stage');
    if (row) updateStage(row);
    if (['minutes', 'seconds', 'repeats'].includes(event.target.name)) refreshDuration();
    if (error.textContent) error.textContent = '';
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (form.querySelector('dialog[open]')) return;
    withSession(session => {
      if (!draftId && saved.length >= MAX_SAVED) throw Error('Download or delete a saved session before adding another.');
      const id = draftId ?? crypto.randomUUID();
      if (!updateSaved(storage => saveSession(storage, id, session))) {
        throw Error('Could not save on this device. Download the session JSON to keep it.');
      }
      $('#library-search').value = '';
      setChoice($('#library-filter'), 'saved');
      go('library', { resetCategory: true });
      announce('“' + session.name + '” saved on this device.');
    });
  });

  addStage.addEventListener('click', () => replaceStages(list => {
    const previous = list.at(-1);
    list.push({ ...previous, glide: DEFAULT_GLIDE_SECONDS, enabled: true, autoGlide: true });
  }, stages.length));

  $('#preview-session').addEventListener('click', event => withSession(session => play(session, event.currentTarget, true), true));
  $('#play-draft-journey').addEventListener('click', event => withSession(session => play(session, event.currentTarget), true));
  $('#download-draft').addEventListener('click', () => withSession(download));
  function clearWavLink() {
    if (!wavLink.hasAttribute('href')) return;
    URL.revokeObjectURL(wavLink.href);
    wavLink.removeAttribute('href');
    wavLink.hidden = true;
  }
  function startExport(full) {
    withSession(async session => {
      if (rendering) return;
      const controller = new AbortController();
      rendering = controller;
      clearWavLink();
      exportButton.disabled = fullWav.disabled = true;
      cancelExport.hidden = false;
      try {
        const options = { signal: controller.signal, status: value => { wavStatus.textContent = value; } };
        if (full) {
          const file = await exportFullWav(session, options);
          if (file) {
            wavLink.href = URL.createObjectURL(file);
            wavLink.download = exportName(session.name, 'wav');
            wavLink.hidden = false;
            options.status('Full WAV is ready to download.');
          }
        } else {
          await exportWav(session, fields.wavStart.valueAsNumber,
            fields.wavLength.value === '' ? undefined : fields.wavLength.valueAsNumber, options);
        }
      } catch (problem) {
        wavStatus.textContent = controller.signal.aborted || problem.name === 'AbortError'
          ? 'Export cancelled.' : problem.message;
      } finally {
        rendering = null;
        exportButton.disabled = fullWav.disabled = false;
        cancelExport.hidden = true;
      }
    });
  }
  exportButton.addEventListener('click', () => startExport(false));
  fullWav.addEventListener('click', () => startExport(true));
  cancelExport.addEventListener('click', () => rendering?.abort());
  $('#editor-back').addEventListener('click', () => {
    rendering?.abort();
    clearWavLink();
    voiceEditor.cancel();
    go(returnView);
  });
  $('#edit-as-session').addEventListener('click', () => convert(false));
  $('#edit-as-journey').addEventListener('click', () => convert(true));
  function create(from, asJourney) {
    open(from, asJourney ? { ...JOURNEY_PRESETS[0].session, name: '' } : undefined);
  }
  $('#create').addEventListener('click', () => create('home', $('#mode-journeys').getAttribute('aria-pressed') === 'true'));
  $('#library-create').addEventListener('click', () => create('library', $('#library-filter').value === 'journey'));

  $('#import-file').addEventListener('change', async event => {
    const [file] = event.currentTarget.files;
    event.currentTarget.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_FILE_BYTES) throw Error('Choose a session JSON file under 128 KB.');
      const imported = parseSession(await file.text());
      open('library', imported);
      announce('Imported a copy. Save it to add it to My sessions.');
    } catch (problem) {
      announce(problem.message);
    }
  });

  $('#journey-catalogue').replaceChildren(...JOURNEY_PRESETS.map(({ id, session }) => card(session, id)));
  $('#catalogue').replaceChildren(...CATALOGUE.map((session, index) => card(session, 'builtin-' + index)));
  $('#listening-presets').replaceChildren(...LISTENING_PRESETS.map(({ id, session }) => card(session, id)));
  $('#chakra-presets').replaceChildren(...CHAKRA_PRESETS.map(({ id, session }) => card(session, id)));
  $('#frequency-flows').replaceChildren(...FREQUENCY_FLOWS.map((session, index) => card(session, 'flow-' + index)));
  displaySaved();
  refreshTones();
  standaloneTone();
  setupBackup(() => {
    saved = loadSessions(window.localStorage);
    displaySaved();
    refreshTones();
  });
  window.addEventListener('storage', () => {
    try { saved = loadSessions(window.localStorage); } catch { return; }
    displaySaved();
    refreshTones();
  });
}
