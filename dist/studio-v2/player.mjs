import { natureAsset, soundRoutes } from './nature.mjs';
import { prepareOutputCeiling } from './output-ceiling.mjs';
import { JOURNEY_PRESETS } from './journey.mjs';
import { beatSeries, frequencyReadout, journeyPlot } from './journey-ui.mjs';
import { AudioDeck } from './audio-deck.mjs';
import { prepareAmbience, prepareClips, prepareNatureClip } from './audio-assets.mjs';
import { CATALOGUE, CHAKRA_PRESETS, FREQUENCY_FLOWS, LISTENING_PRESETS } from './catalogue.mjs';
import { setupEditor } from './session-editor.mjs';
import { setupScope } from './scope.mjs';
import { attachIcons, icon, iconControl, modeNames } from './icons.mjs';
import { openDialog, setupDialogs } from './dialogs.mjs';
import { setChoice, setupChoices } from './choices.mjs';
import { setupListeningCheck } from './listening-check.mjs';
import {
  compilePlayback, hasTones, isHeadphones, normalisePlayback,
  playbackMode, playbackName, PRESETS, remainingText, savedBackgroundLevel, stageProgress,
} from './presets.mjs';
import { BACKGROUNDS, DEFAULT_GLIDE_SECONDS, LISTENING_CATEGORIES, loadSessions, sessionDuration } from './sessions.mjs';

const $ = selector => document.querySelector(selector);
const home = $('#home');
const views = { home, library: $('#library'), editor: $('#editor'), tones: $('#tones') };
const viewTitles = { home: '#home-title', library: '#library-title', editor: '#editor-title', tones: '#tone-title' };
const player = $('#player');
const mini = $('#mini-player');
const journeyPanel = $('#journey-playback');
const journeySeek = $('#journey-seek');
const journeyTime = $('#journey-current-time');
const journeyGraph = journeyPlot($('#journey-player-plot'), { playhead: true });
const sessionTimeline = $('#player-timeline');
const sessionSeek = $('#session-seek');
const sessionTime = $('#session-current-time');
const sessionMarkers = $('#session-markers');
let timelineDrag = null;
let markedPlan = null;
const miniToggle = $('#mini-toggle');
const replay = $('#replay');
const toggle = $('#toggle');
const stop = $('#stop');
const nextStage = $('#next-stage');
const previousStage = $('#previous-stage');
const stageLabel = $('#stage-progress');
const stereo = $('#stereo');
const fallback = $('#sound-fallback');
const status = $('#status');
const backgroundSound = $('#background-sound');
const backgroundFile = new Option(BACKGROUNDS.file, 'file');
const volume = $('#volume');
const toneLevel = $('#tone-level');
const voiceLevel = $('#voice-level');
const seekButton = $('#seek');
const queueSelect = $('#queue-session');
const queueStatus = $('#queue-status');
const queueClear = $('#queue-clear');
const sleep = $('#sleep-timer');
const tuningStatus = $('#tune-status');
const homePicker = $('#home-picker');
const homeSearch = $('#home-search');
const librarySearch = $('#library-search');
const libraryFilter = $('#library-filter');
const categoryControls = $('#listening-categories');
const chakraCollection = $('#chakra-collection');
const settingKey = 'frequent-zs:v1';
const historyKey = 'frequent-zs:history:v1';
const durationInputs = new Map();
const pinKey = 'frequent-zs:home:v1';

const settings = readSettings();
let output = settings.output === 'speakers' ? 'speakers' : 'headphones';
let preferredLevel = savedBackgroundLevel(settings);
let last = normalisePlayback(settings.last);
let active = null;
let check = 'idle';
let request = 0;
let timer = 0;
let origin = null;
let view = 'home';
let libraryCategory = 'all';
let homeMode = settings.homeMode === 'journey' ? 'journey' : 'session';
let expanded = false;
let pins = readPins();
let queue = [];
const deck = new AudioDeck(onEnded, onInterrupted);
const scope = setupScope(() => deck.currentFrequencies());
const requireListeningCheck = setupListeningCheck($('#listening-check'));

function readSettings() {
  try {
    return JSON.parse(localStorage.getItem(settingKey)) ?? {};
  } catch {
    return {};
  }
}

function saveSettings() {
  const durations = Object.fromEntries(Array.from(durationInputs, ([id, input]) => [id, Number(input.value)]));
  try {
    localStorage.setItem(settingKey, JSON.stringify({ version: 2, output, level: preferredLevel, last, durations, homeMode }));
  } catch {
    // The player is still usable when device storage is unavailable.
  }
}

function announce(message) {
  status.textContent = message;
}

function readPins() {
  const journeys = JOURNEY_PRESETS.slice(0, 3).map(item => item.id);
  try {
    const saved = JSON.parse(localStorage.getItem(pinKey));
    const list = Array.isArray(saved) ? [...saved, ...journeys] : saved?.items;
    if (Array.isArray(list)) return [...new Set(list.filter(id => typeof id === 'string'))];
  } catch { /* Use the built-in selection. */ }
  return [...FREQUENCY_FLOWS.map((_, index) => 'flow-' + index), ...journeys];
}

function pinButton(id, title, description) {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.pin = id;
  button.dataset.pinTitle = title;
  if (description) {
    button.className = 'picker-row';
    const name = document.createElement('span');
    const meta = document.createElement('small');
    const mark = document.createElement('span');
    name.className = 'row-name';
    meta.className = 'row-meta';
    mark.className = 'picker-mark';
    name.textContent = title;
    meta.textContent = description;
    button.append(name, meta, mark);
  }
  button.addEventListener('click', () => {
    const pinned = pins.includes(id);
    pins = pinned ? pins.filter(key => key !== id) : [...pins, id];
    try { localStorage.setItem(pinKey, JSON.stringify({ items: pins })); } catch { /* Keep this visit's choice. */ }
    renderHome();
    if (!button.isConnected) $('#add-home').focus();
    const message = title + (pinned ? ' removed from Home.' : ' added to Home.');
    if (homePicker.open) $('#home-picker-status').textContent = message;
    else announce(message);
  });
  paintPin(button);
  return button;
}

function paintPin(button) {
  const selected = pins.includes(button.dataset.pin);
  const title = button.dataset.pinTitle;
  button.setAttribute('aria-pressed', String(selected));
  const glyph = selected ? button.closest('#sessions') ? 'remove' : 'apply' : 'create';
  const label = (selected ? 'Remove ' : 'Add ') + title + (selected ? ' from Home' : ' to Home');
  const mark = button.querySelector('.picker-mark');
  if (mark) {
    button.setAttribute('aria-label', label);
    mark.replaceChildren(icon(glyph));
  } else iconControl(button, glyph, label);
}

function readHistory() {
  try {
    const entries = JSON.parse(localStorage.getItem(historyKey));
    return Array.isArray(entries) ? entries.filter(item => typeof item?.name === 'string'
      && Number.isFinite(item.played) && Number.isFinite(item.time)).slice(0, 20) : [];
  } catch {
    return [];
  }
}

function renderHistory() {
  const entries = readHistory();
  const format = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  $('#history-empty').hidden = entries.length > 0;
  $('#listening-history').replaceChildren(...entries.map(item => {
    const row = document.createElement('li');
    row.textContent = item.name + ' · ' + remainingText(item.played) + ' · ' + format.format(item.time);
    return row;
  }));
}

function recordHistory(name, played) {
  try {
    localStorage.setItem(historyKey, JSON.stringify([{ name, played, time: Date.now() }, ...readHistory()].slice(0, 20)));
  } catch { /* Local history is unavailable. */ }
  renderHistory();
}

function activePosition() {
  return active.state === 'playing' ? deck.position() : active.offset;
}

function countPlayback(position = deck.position()) {
  if (active.runFrom === null) return;
  active.heard += Math.max(0, position - active.runFrom);
  active.runFrom = null;
}

function jumpTo(position, glide = true) {
  if (!active || active.state === 'starting' || !Number.isFinite(position) || position < 0 || position >= active.end) return false;
  active.offset = position;
  if (active.state === 'playing') {
    const seekFrom = glide ? deck.currentFrequencies() : [];
    countPlayback();
    stopClock();
    deck.stop();
    void begin(seekFrom);
  } else {
    updateClock();
    updateMediaPosition();
    announce('Moved to ' + remainingText(position) + '.');
  }
  return true;
}

function jumpStage(direction) {
  if (!active) return;
  const stage = stageProgress(active.plan, activePosition());
  const target = stage && active.plan.stages[stage.index + direction];
  if (target) jumpTo(target.start);
}

function savedSessions() {
  let local = [];
  try { local = loadSessions(localStorage); } catch { /* Built-in sessions are still available. */ }
  return local;
}

function sessionGroups() {
  return [
    ['My sessions', savedSessions()],
    ['Frequency-flow plans', FREQUENCY_FLOWS.map((session, index) => ({ id: 'flow-' + index, session }))],
    ['Built-in presets', CATALOGUE.map((session, index) => ({ id: 'builtin-' + index, session }))],
    ['Listening presets', LISTENING_PRESETS],
    ['Built-in journeys', JOURNEY_PRESETS],
    ['Chakra Tones', CHAKRA_PRESETS],
  ];
}

function queueCandidates() {
  return sessionGroups().flatMap(([, items]) => items);
}

function selectLibraryCategory(category) {
  libraryCategory = category;
  for (const button of categoryControls.children) {
    button.setAttribute('aria-pressed', String(button.value === category));
  }
  filterLibrary();
}

function filterLibrary() {
  const query = librarySearch.value.trim().toLocaleLowerCase();
  const selected = libraryFilter.value;
  let hasResults = false;
  for (const section of document.querySelectorAll('[data-library-group]')) {
    const group = section.dataset.libraryGroup;
    const included = selected === 'all' || selected === group
      || selected === 'built-in' && group === 'chakra'
      || selected === 'journey' && (group === 'saved' || group === 'chakra');
    const items = [...section.querySelectorAll('[data-session-name]')];
    for (const item of items) {
      const categoryMatches = libraryCategory === 'all' || item.dataset.categories?.split(' ').includes(libraryCategory);
      const kindMatches = selected === 'journey' ? item.dataset.kind === 'journey'
        : selected !== 'built-in' || item.dataset.kind === 'session';
      item.hidden = !categoryMatches || !kindMatches || !item.dataset.sessionName.toLocaleLowerCase().includes(query);
    }
    const showSavedEmpty = group === 'saved' && ['all', 'saved'].includes(selected) && !query && libraryCategory === 'all' && !items.length;
    section.hidden = !included || (!showSavedEmpty && items.every(item => item.hidden));
    hasResults ||= !section.hidden;
  }
  if (!chakraCollection.parentElement.hidden && (query || libraryCategory === 'spirit' || selected === 'journey')) {
    chakraCollection.open = true;
  }
  $('#library-no-results').hidden = hasResults;
}

function renderHomePicker() {
  const query = homeSearch.value.trim().toLocaleLowerCase();
  const groups = sessionGroups().map(([title, items]) => [title, items.filter(({ session }) => !!session.journey === (homeMode === 'journey')).map(({ id, session }) => ({
    id, name: session.name, detail: remainingText(sessionDuration(session)) + ' · ' + modeNames[session.mode],
  }))]);
  if (homeMode === 'session') groups.push(['Starter sessions', Array.from(PRESETS.values(), preset => ({
    id: 'starter-' + preset.id, name: preset.name, detail: preset.durations.join(' / ') + ' min',
  }))]);
  const choices = $('#home-choices');
  choices.replaceChildren();
  for (const [title, items] of groups) {
    const matching = items.filter(item => item.name.toLocaleLowerCase().includes(query));
    if (!matching.length) continue;
    const group = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    group.append(heading, ...matching.map(item => pinButton(item.id, item.name, item.detail)));
    choices.append(group);
  }
  if (!choices.children.length) {
    const empty = document.createElement('p');
    empty.className = 'hint';
    empty.textContent = 'No matching sessions.';
    choices.append(empty);
  }
}

function renderQueue() {
  queueStatus.textContent = queue.length ? 'Up next · ' + queue.map(item => item.session.name).join(' · ') : '';
  queueClear.hidden = queue.length === 0;
  $('#queue-add').disabled = !active || active.preview || !queueSelect.value || queue.length >= 10;
}

function fillQueue() {
  queueSelect.replaceChildren(new Option('Choose a session', ''),
    ...queueCandidates().map(item => new Option(item.session.name, item.id)));
  renderQueue();
}

function displayOutput() {
  for (const input of document.querySelectorAll('input[name="output"]')) {
    input.checked = input.value === output;
  }
  for (const input of document.querySelectorAll('.session-output')) setChoice(input, output);
  stereo.hidden = !isHeadphones(output);
  stereo.disabled = !!active;
  replay.hidden = !last;
  if (last) {
    const length = last.session ? remainingText(sessionDuration(last.session)) : last.minutes + ' min';
    iconControl(replay, 'replay', 'Replay ' + playbackName(last) + ' · ' + length);
  }
}

function renderView() {
  const fullPlayer = !!active && expanded;
  for (const [id, element] of Object.entries(views)) element.hidden = fullPlayer || id !== view;
  player.hidden = !fullPlayer;
  mini.hidden = !active || fullPlayer;
  document.body.classList.toggle('has-mini-player', !mini.hidden);
  displayOutput();
}

function go(next, { resetCategory = false } = {}) {
  stopCheck();
  expanded = false;
  view = next;
  if (active) renderPlayer();
  else renderView();
  if (view === 'library') {
    renderHistory();
    if (resetCategory) selectLibraryCategory('all');
    else filterLibrary();
  }
  announce('');
  $(viewTitles[view]).focus();
}

function quickRow(id, session, preset, inLibrary = false) {
  const row = document.createElement('article');
  row.className = 'quick-session';
  const name = session?.name ?? preset.name;
  row.dataset.sessionName = name;
  row.dataset.kind = session?.journey ? 'journey' : 'session';
  row.dataset.categories = (session?.categories ?? preset?.categories ?? []).join(' ');
  const title = document.createElement('span');
  title.className = 'row-name';
  title.textContent = name;
  const type = document.createElement('small');
  type.className = 'row-meta';
  const mode = modeNames[session?.mode ?? (preset?.tones.length ? 'binaural' : 'ambience')];
  type.textContent = session ? remainingText(sessionDuration(session)) + ' · ' + mode : mode;
  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'quick-play';
  play.append(icon('play'), title, type);
  play.setAttribute('aria-label', 'Play ' + name);
  row.append(play);
  let duration;
  if (preset) {
    duration = document.createElement('select');
    duration.dataset.starter = preset.id;
    duration.setAttribute('aria-label', name + ' duration');
    for (const minutes of preset.durations) duration.add(new Option(minutes + ' min', minutes));
    const saved = Number(durationInputs.get(preset.id)?.value ?? settings.durations?.[preset.id]);
    duration.value = preset.durations.includes(saved) ? saved : preset.defaultMinutes;
    if (inLibrary) durationInputs.set(preset.id, duration);
    duration.addEventListener('change', () => {
      for (const input of document.querySelectorAll('[data-starter]')) {
        if (input.dataset.starter === preset.id) setChoice(input, duration.value);
      }
      saveSettings();
    });
    row.append(duration);
  }
  play.addEventListener('click', () => start({
    ...(session ? { session } : { id: preset.id, minutes: Number(duration.value) }), output, level: preferredLevel,
  }, play));
  row.append(pinButton(id, name));
  return row;
}

function renderHome() {
  const choices = new Map(queueCandidates().map(item => [item.id, item.session]));
  const rows = [];
  for (const id of pins) {
    const session = choices.get(id);
    const preset = PRESETS.get(id.replace(/^starter-/, ''));
    if ((session || preset) && !!session?.journey === (homeMode === 'journey')) rows.push(quickRow(id, session, preset));
  }
  $('#sessions').replaceChildren(...rows);
  const journeys = homeMode === 'journey';
  $('#mode-sessions').setAttribute('aria-pressed', String(!journeys));
  $('#mode-journeys').setAttribute('aria-pressed', String(journeys));
  iconControl($('#add-home'), 'create', journeys ? 'Add journeys to Home' : 'Add sessions to Home');
  $('#home-empty').textContent = journeys ? 'Use + to add a journey.' : 'Use + to add a session.';
  $('#home-empty').hidden = rows.length > 0;
  for (const button of document.querySelectorAll('[data-pin]')) paintPin(button);
}

function showTimeline(position, preview = false) {
  const elapsed = remainingText(Math.floor(position));
  const duration = remainingText(active.end);
  const label = elapsed + ' / ' + duration;
  const time = journeyPanel.hidden ? sessionTime : journeyTime;
  const slider = journeyPanel.hidden ? sessionSeek : journeySeek;
  if (time.value !== label) time.value = label;

  const stage = stageProgress(active.plan, position);
  const name = stage && active.plan.stages[stage.index].name;
  const stageText = stage?.count > 1 ? ', ' + (name || 'stage ' + (stage.index + 1)) : '';
  const valueText = elapsed + ' of ' + duration + stageText;
  if (slider.getAttribute('aria-valuetext') !== valueText) {
    slider.setAttribute('aria-valuetext', valueText);
  }
  if (journeyPanel.hidden) return;
  journeyGraph.update(position);
  const frequencies = preview ? [] : deck.currentFrequencies();
  frequencyReadout(journeyPanel, active.plan.trajectory, position, deck.tuningOffsets(), frequencies);
}

function updateTimeline(position) {
  const slider = journeyPanel.hidden ? sessionSeek : journeySeek;
  // Seeking must stay within the playable part of the session.
  const maximum = Math.max(0, Math.ceil(active.end) - 1);
  if (markedPlan !== active.plan || Number(slider.max) !== maximum) {
    markedPlan = active.plan;
    slider.max = maximum;
    slider.disabled = maximum === 0;
    if (slider === journeySeek) {
      slider.style.setProperty('--seek-width', (maximum / active.plan.duration * 100) + '%');
    } else {
      const stages = active.plan.stages.filter(stage => stage.start > 0 && stage.start <= maximum);
      sessionMarkers.replaceChildren(...stages.map(stage => {
        const marker = document.createElement('span');
        marker.style.setProperty('--stage-position', (stage.start / maximum * 100) + '%');
        return marker;
      }));
    }
  }
  const unavailable = String(active.state === 'starting' || maximum === 0);
  if (slider.getAttribute('aria-disabled') !== unavailable) {
    slider.setAttribute('aria-disabled', unavailable);
  }
  if (!expanded || timelineDrag) return;
  slider.valueAsNumber = Math.min(Math.floor(position), maximum);
  showTimeline(position);
}

function updateClock() {
  if (!active) return;
  const position = active.state === 'playing' ? deck.position() : active.offset;
  const label = remainingText(active.end - position);
  if ($('#countdown').textContent !== label) $('#countdown').textContent = label;
  if ($('#mini-time').textContent !== label) $('#mini-time').textContent = label;
  updateTimeline(position);
  scope.refreshFrequencies();
  const stage = stageProgress(active.plan, position);
  const hasStages = !!stage && stage.count > 1;
  stageLabel.hidden = nextStage.hidden = previousStage.hidden = !hasStages;
  seekButton.disabled = active.state === 'starting';
  $('#sleep-status').textContent = active.end < active.plan.duration
    ? 'Sleep timer · ' + label + ' left' : '';
  if (!hasStages) return;
  const name = active.plan.stages[stage.index].name;
  const line = 'Stage ' + (stage.index + 1) + '/' + stage.count + (name ? ' · ' + name : '')
    + ' · ' + remainingText(Math.min(stage.remaining, active.end - position));
  if (stageLabel.textContent !== line) stageLabel.textContent = line;
  nextStage.disabled = stage.nextStart === null || stage.nextStart >= active.end || active.state === 'starting';
  previousStage.disabled = stage.index === 0 || active.state === 'starting';
}

function stopClock() {
  clearInterval(timer);
  timer = 0;
}

function renderPlayer() {
  const { state, config, plan, preview } = active;
  renderView();
  const title = (preview ? 'Preview · ' : '') + playbackName(config);
  $('#session-title').textContent = $('#mini-title').textContent = title;
  $('#open-player').setAttribute('aria-label', 'Open player for ' + playbackName(config));
  const mode = playbackMode(config);
  const showSessionTimeline = !plan.trajectory || mode === 'ambience';
  if (journeyPanel.hidden !== showSessionTimeline) markedPlan = null;
  journeyPanel.hidden = showSessionTimeline;
  sessionTimeline.hidden = !showSessionTimeline;
  if (!journeyPanel.hidden) {
    const singleTone = mode === 'mono';
    $('#journey-pitch-metric').hidden = !singleTone;
    $('#journey-beat-metrics').hidden = singleTone;
    $('#journey-play-title').textContent = singleTone ? 'Pitch trajectory' : 'Beat trajectory';
    $('#journey-player-plot').setAttribute('aria-label', singleTone
      ? 'Programmed pitch over time' : 'Programmed audio beat over time');
    journeyGraph.set(singleTone ? plan.trajectory.left : beatSeries(plan.trajectory), plan.duration, { banded: !singleTone });
  }
  const backgroundProgrammed = !!plan.soundChanges?.some(change => change.background);
  const background = backgroundProgrammed ? 'Programmed background' : plan.background === 'none' ? '' : BACKGROUNDS[plan.background];
  const requiresStereo = config.session?.mode === 'binaural' || !config.session && config.id !== 'sound-only';
  $('#mix-label').textContent = [plan.natureTone || plan.soundChanges?.some(change => change.tone && change.tone !== 'sine') ? 'Nature chord' : mode === 'ambience' ? '' : modeNames[mode], background, plan.voice && 'Voice',
    requiresStereo && mode === 'ambience' && 'Headphones for binaural'].filter(Boolean).join(' · ') || 'Background off';
  const note = $('#playback-note');
  note.textContent = config.session?.note ?? '';
  note.hidden = !note.textContent;
  toggle.disabled = state === 'starting';
  miniToggle.disabled = toggle.disabled;
  const showOutputChoices = state === 'interrupted' && mode === 'binaural';
  const playing = state === 'playing';
  const action = playing ? 'Pause' : showOutputChoices ? 'Resume with headphones' : 'Resume';
  iconControl(toggle, playing ? 'pause' : 'play', action);
  iconControl(miniToggle, playing ? 'pause' : 'play', showOutputChoices ? action : action + ' playback');
  fallback.hidden = !showOutputChoices || (!background && !plan.voice);
  backgroundFile.hidden = backgroundFile.disabled = !plan.ambience;
  backgroundSound.disabled = state === 'starting' || backgroundProgrammed;
  setChoice(backgroundSound, plan.background);
  volume.disabled = state === 'starting' || !background;
  $('#tone-level-field').hidden = !hasTones(config);
  $('#tuning-fields').hidden = mode === 'ambience' || soundRoutes(plan, 'tone').every(route => route.id !== 'sine');
  $('#voice-level-field').hidden = !plan.voice;
  $('#tune-difference-field').hidden = mode === 'mono';
  $('#apply-tuning').disabled = state !== 'playing';
  toneLevel.value = config.toneLevel;
  voiceLevel.value = config.voiceLevel;
  volume.value = config.level;
  $('#level-value').textContent = config.level + '%';
  scope.update(playing && expanded ? deck.waveform() : null, state, journeyPanel.hidden);
  updateClock();
  if (navigator.mediaSession) {
    navigator.mediaSession.playbackState = state === 'playing' ? 'playing' : 'paused';
    updateMediaPosition();
  }
}

function updateMediaPosition() {
  if (!active) return;
  navigator.mediaSession?.setPositionState?.({
    duration: active.end,
    position: Math.min(active.end, activePosition()),
    playbackRate: 1,
  });
}

function stopCheck() {
  if (check === 'idle') return;
  request++;
  check = 'idle';
  deck.stop(true);
  iconControl(stereo, 'sound', 'Check left and right');
}

function finishSession(message, focus = true, immediately = false, playQueued = false) {
  const wasExpanded = expanded;
  const usedMini = mini.contains(document.activeElement);
  request++;
  stopClock();
  if (active) {
    countPlayback();
    if (!active.preview && active.heard >= 1) recordHistory(playbackName(active.config), active.heard);
  }
  deck.stop(immediately, true);
  active = null;
  timelineDrag = null;
  expanded = false;
  for (const dialog of player.querySelectorAll('dialog[open]')) dialog.close();
  scope.update(null);
  renderView();
  if (navigator.mediaSession) {
    navigator.mediaSession.playbackState = 'none';
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.setPositionState?.();
  }
  announce(message);
  const previous = origin;
  if (focus && (wasExpanded || usedMini)) {
    if (wasExpanded && previous?.isConnected && previous.getClientRects().length) previous.focus();
    else $(viewTitles[view]).focus();
  }
  origin = null;
  if (playQueued && queue.length && requireListeningCheck()) {
    start(queue.shift(), previous, false, true, wasExpanded);
  } else {
    queue = [];
    renderQueue();
  }
}

function onEnded(kind) {
  if (kind === 'check') {
    check = 'idle';
    iconControl(stereo, 'sound', 'Check left and right');
    announce('Check finished.');
  } else if (active?.state === 'playing') {
    countPlayback(active.end);
    const sleepStopped = active.end < active.plan.duration;
    finishSession(active.preview ? 'Preview finished.' : sleepStopped ? 'Sleep timer finished.' : 'Session finished.',
      true, false, !active.preview && !sleepStopped);
  }
}

function onInterrupted(message = 'Audio was interrupted. Resume when you’re ready.') {
  if (check !== 'idle') {
    stopCheck();
    announce('The stereo check was interrupted.');
  }
  if (active?.state === 'playing') {
    pause(message, true);
  } else if (active) {
    request++;
    active.state = 'interrupted';
    deck.stop(true);
    renderPlayer();
    announce(message);
  }
}

function pause(message = 'Paused.', interrupted = false) {
  if (active?.state !== 'playing') return;
  if (deck.timeUntilEnd() <= 0) {
    finishSession('Session finished.');
    return;
  }
  active.offset = deck.position();
  countPlayback();
  active.state = interrupted ? 'interrupted' : 'paused';
  deck.stop(interrupted);
  stopClock();
  renderPlayer();
  announce(message);
}

async function unlockAudio(backgroundPlayback = false) {
  let timeout;
  try {
    await Promise.race([
      deck.unlock(backgroundPlayback),
      new Promise((_, reject) => {
        timeout = setTimeout(() => reject(Error('Audio did not start. Check your output and try again.')), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

async function begin(seekFrom) {
  const currentRequest = ++request;
  active.state = 'starting';
  renderPlayer();
  announce('Starting audio…');
  try {
    await unlockAudio(!active.preview);
    if (currentRequest !== request) {
      if (active?.state !== 'starting' && check === 'idle') deck.idle(!active);
      return;
    }
    const session = active;
    session.clips ??= await prepareClips(deck.context, session.plan);
    session.clips.ceilingReady = await prepareOutputCeiling(deck.context);
    if (currentRequest !== request) return;
    const plan = session.end === session.plan.duration ? session.plan : {
      ...session.plan, duration: session.end, fadeStart: Math.min(session.plan.fadeStart, session.end - 2),
    };
    deck.play(session.config, plan, session.offset, session.clips, undefined, false, plan.duration, seekFrom);
    active.runFrom = active.offset;
    active.state = 'playing';
    const name = playbackName(active.config);
    if (!active.preview) {
      last = { ...active.config };
      preferredLevel = last.level;
      saveSettings();
    }
    if (navigator.mediaSession && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: name,
        artist: 'FrequentZs',
        artwork: [{ src: new URL('./frequent-zs-512.png', document.baseURI).href, sizes: '512x512', type: 'image/png' }],
      });
    }
    renderPlayer();
    announce((active.preview ? 'Previewing ' : 'Playing ') + name + '.');
    timer = setInterval(updateClock, 250);
  } catch (error) {
    if (currentRequest !== request) return;
    if (active.offset > 0) {
      active.state = 'interrupted';
      deck.stop(true);
      renderPlayer();
      announce(error.message?.startsWith('Audio ') ? error.message : 'Audio could not resume. Check your output and try again.');
    } else {
      const message = error.message?.startsWith('Audio ') || error.message?.startsWith('This browser')
        ? error.message : 'Audio could not start. Try again.';
      finishSession(message);
    }
  }
}

function start(candidate, source, preview = false, fromQueue = false, showPlayer = true) {
  if (!fromQueue && !requireListeningCheck()) return;
  const config = normalisePlayback(candidate);
  if (!config) return;
  let plan = compilePlayback(config);
  if (!hasTones(config) && plan.background === 'none' && !plan.voice && !plan.soundChanges?.some(change => change.background && change.background !== 'none')) {
    if (preview) throw Error('Choose Headphones to preview a binaural session with no background sound.');
    announce('Choose Headphones to play this session.');
    return;
  }
  if (preview) {
    const duration = Math.min(12, plan.duration);
    plan = { ...plan, duration, fadeStart: duration - 0.7, stages: plan.stages.filter(stage => stage.start < duration) };
  }
  if (active) finishSession('', false, true);
  stopCheck();
  if (!fromQueue) queue = [];
  origin = source;
  expanded = showPlayer;
  config.toneLevel = 100;
  config.voiceLevel = 70;
  active = { config, offset: 0, end: plan.duration, plan, preview, state: 'starting', heard: 0, runFrom: null };
  setChoice(sleep, '0');
  $('#seek-time').value = '';
  $('#tune-centre').value = $('#tune-difference').value = '0';
  tuningStatus.textContent = '';
  fillQueue();
  void begin();
  if (expanded) $('#player-back').focus();
}

async function toggleCheck() {
  if (check !== 'idle') {
    stopCheck();
    announce('Stereo check stopped.');
    return;
  }
  if (!requireListeningCheck()) return;

  const currentRequest = ++request;
  check = 'starting';
  iconControl(stereo, 'stop', 'Stop stereo check');
  announce('Starting stereo check…');
  try {
    await unlockAudio();
    if (currentRequest !== request) {
      if (active?.state !== 'starting' && check === 'idle') deck.idle(!active);
      return;
    }
    deck.checkStereo();
    check = 'playing';
    announce('Listen for a tone on the left, then on the right.');
  } catch {
    if (currentRequest !== request) return;
    stopCheck();
    announce('The stereo check could not start.');
  }
}

attachIcons();
setupDialogs();
for (const [key, label] of Object.entries({ all: 'All', ...LISTENING_CATEGORIES })) {
  const button = document.createElement('button');
  button.type = 'button';
  button.value = key;
  button.textContent = label;
  button.setAttribute('aria-pressed', String(key === libraryCategory));
  button.addEventListener('click', () => {
    chakraCollection.open = false;
    selectLibraryCategory(key);
    $('.library-results').scrollTop = 0;
  });
  categoryControls.append(button);
}
$('#open-player').prepend(icon('expand'));
$('#starter-list').replaceChildren(...Array.from(PRESETS.values(), preset => quickRow('starter-' + preset.id, null, preset, true)));
renderHome();
displayOutput();
setupEditor({
  go, announce, pinButton, onSaved: () => {
    renderHome();
    filterLibrary();
    if (homePicker.open) renderHomePicker();
  },
  play: (session, source, preview) => start({ session, output, level: preferredLevel }, source, preview),
});
backgroundSound.replaceChildren(new Option(BACKGROUNDS.none, 'none'), ...Object.entries(BACKGROUNDS)
  .filter(([key]) => key !== 'none' && key !== 'file')
  .map(([key, label]) => new Option(label, key)), backgroundFile);
setupChoices();
for (const [id, next] of [['#mode-sessions', 'session'], ['#mode-journeys', 'journey']]) {
  $(id).addEventListener('click', () => {
    homeMode = next;
    saveSettings();
    renderHome();
  });
}
$('#browse').addEventListener('click', () => {
  setChoice(libraryFilter, homeMode === 'journey' ? 'journey' : 'all');
  go('library');
});
function seekTimeline(slider) {
  if (!jumpTo(slider.valueAsNumber)) updateClock();
}

function finishTimelineDrag(drag, commit) {
  // Range controls can emit change before release. Commit after the gesture.
  requestAnimationFrame(() => {
    if (timelineDrag !== drag) return;
    timelineDrag = null;
    if (commit && drag.slider.valueAsNumber !== drag.start) seekTimeline(drag.slider);
    else updateClock();
  });
}

for (const slider of [sessionSeek, journeySeek]) {
  slider.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || active?.state === 'starting') return;
    timelineDrag = { slider, pointerId: event.pointerId, start: slider.valueAsNumber };
    if (slider === journeySeek) {
      event.preventDefault();
      slider.focus({ preventScroll: true });
      slider.setPointerCapture(event.pointerId);
      previewJourneyPointer(event);
    }
  });
  slider.addEventListener('input', () => {
    if (!active) return;
    if (active.state === 'starting') updateClock();
    else showTimeline(slider.valueAsNumber, true);
  });
  slider.addEventListener('change', () => {
    if (!timelineDrag) seekTimeline(slider);
  });
}
function previewJourneyPointer(event) {
  if (timelineDrag?.slider !== journeySeek || timelineDrag.pointerId !== event.pointerId) return;
  const point = journeyGraph.coordinates(event);
  if (!point) return;
  journeySeek.valueAsNumber = Math.round(point.time);
  showTimeline(journeySeek.valueAsNumber, true);
}

journeySeek.addEventListener('pointermove', previewJourneyPointer);
window.addEventListener('pointerup', event => {
  if (timelineDrag?.pointerId === event.pointerId) finishTimelineDrag(timelineDrag, true);
});
window.addEventListener('pointercancel', event => {
  if (timelineDrag?.pointerId === event.pointerId) finishTimelineDrag(timelineDrag, false);
});
window.addEventListener('blur', () => {
  if (timelineDrag) finishTimelineDrag(timelineDrag, false);
});

$('#add-home').addEventListener('click', () => {
  homeSearch.value = '';
  $('#home-picker-status').textContent = '';
  renderHomePicker();
  openDialog(homePicker);
});
$('#add-home').setAttribute('aria-haspopup', 'dialog');
homeSearch.addEventListener('input', renderHomePicker);
librarySearch.addEventListener('input', filterLibrary);
libraryFilter.addEventListener('change', filterLibrary);
$('#library-back').addEventListener('click', () => go('home'));
$('#player-back').addEventListener('click', () => {
  expanded = false;
  renderPlayer();
  $('#open-player').focus();
});
$('#open-player').addEventListener('click', () => {
  if (!active) return;
  expanded = true;
  renderPlayer();
  $('#player-back').focus();
});
window.addEventListener('storage', event => {
  if (event.key !== pinKey) return;
  pins = readPins();
  renderHome();
});
for (const input of document.querySelectorAll('input[name="output"], .session-output')) {
  input.addEventListener('change', () => {
    stopCheck();
    output = input.value;
    announce('');
    displayOutput();
    saveSettings();
  });
}
replay.addEventListener('click', () => start({ ...last, output, level: preferredLevel }, replay));
stereo.addEventListener('click', () => void toggleCheck());
for (const button of [toggle, miniToggle]) {
  button.addEventListener('click', () => {
    if (active?.state === 'playing') pause();
    else if (active && active.state !== 'starting' && requireListeningCheck()) void begin();
  });
}
for (const button of [stop, $('#mini-stop')]) {
  button.addEventListener('click', () => finishSession(active?.preview ? 'Preview stopped.' : 'Session stopped.'));
}
nextStage.addEventListener('click', () => jumpStage(1));
previousStage.addEventListener('click', () => jumpStage(-1));
seekButton.addEventListener('click', () => {
  const text = $('#seek-time').value.trim();
  const clock = /^(\d+):([0-5]\d)$/.exec(text);
  const position = clock ? Number(clock[1]) * 60 + Number(clock[2]) : /^\d+$/.test(text) ? Number(text) : NaN;
  if (!jumpTo(position)) announce('Enter a time within playback, such as 5:30.');
});
sleep.addEventListener('change', () => {
  if (!active || active.state === 'starting') return;
  const position = activePosition();
  active.end = sleep.value === '0' ? active.plan.duration : Math.min(active.plan.duration, position + Number(sleep.value) * 60);
  jumpTo(position, false);
});
$('#queue-add').addEventListener('click', () => {
  const selected = queueCandidates().find(item => item.id === queueSelect.value);
  if (!selected || queue.length >= 10) return;
  queue.push({ session: selected.session, output, level: preferredLevel });
  renderQueue();
});
queueSelect.addEventListener('change', renderQueue);
queueClear.addEventListener('click', () => {
  queue = [];
  renderQueue();
});
for (const control of [toneLevel, voiceLevel]) {
  control.addEventListener('input', () => {
    if (!active) return;
    active.config.toneLevel = Number(toneLevel.value);
    active.config.voiceLevel = Number(voiceLevel.value);
    deck.setMixer(active.config.toneLevel, active.config.voiceLevel);
  });
}
$('#apply-tuning').addEventListener('click', () => {
  if (active?.state !== 'playing') return;
  const shiftCentre = $('#tune-centre').valueAsNumber;
  const shiftDifference = $('#tune-difference').valueAsNumber;
  try {
    deck.setTuning({ ...active.config, shiftCentre, shiftDifference }, active.plan);
    Object.assign(active.config, { shiftCentre, shiftDifference });
    tuningStatus.textContent = 'Applied · ' + DEFAULT_GLIDE_SECONDS + ' s glide';
  } catch (error) {
    tuningStatus.textContent = error.message;
  }
});
fallback.addEventListener('click', () => {
  if (!active || !requireListeningCheck()) return;
  active.config.output = 'speakers';
  void begin();
  stop.focus();
});
let backgroundRequest = 0;
backgroundSound.addEventListener('change', async () => {
  if (!active || active.state === 'starting') return;
  const session = active;
  const choice = ++backgroundRequest;
  const sound = backgroundSound.value;
  try {
    const ambience = sound === 'file' && session.plan.ambience
      ? session.clips?.ambience ?? await prepareAmbience(deck.context, session.plan.ambience)
      : undefined;
    const asset = natureAsset(sound);
    if (asset && session.clips) await prepareNatureClip(deck.context, asset, session.clips.nature);
    if (active !== session || choice !== backgroundRequest) return;
    if (session.state === 'playing' && !deck.setBackground(sound, true, ambience)) {
      setChoice(backgroundSound, session.plan.background);
      return;
    }
    if (ambience && session.clips) session.clips.ambience = ambience;
    session.plan.background = sound;
    renderPlayer();
  } catch {
    if (active !== session || choice !== backgroundRequest) return;
    setChoice(backgroundSound, session.plan.background);
    announce(sound === 'file' ? 'That background file could not be loaded. Reattach it in the editor.' : 'That nature background could not be loaded.');
  }
});
volume.addEventListener('input', () => {
  if (!active) return;
  active.config.level = Number(volume.value);
  $('#level-value').textContent = active.config.level + '%';
  deck.setLevel(active.config.level);
  if (!active.preview && last) {
    preferredLevel = active.config.level;
    last.level = preferredLevel;
    saveSettings();
  }
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]') || (!expanded && event.target.matches?.('input, textarea, select'))) return;
  if (active) finishSession('Session stopped.');
  else if (check !== 'idle') {
    stopCheck();
    announce('Stereo check stopped.');
  }
});
document.addEventListener('visibilitychange', updateClock);
window.addEventListener('pagehide', () => {
  if (active) finishSession('Session stopped.', false, true);
  stopCheck();
});
window.addEventListener('pageshow', event => {
  if (event.persisted) requireListeningCheck();
});
navigator.mediaDevices?.addEventListener('devicechange', () => {
  if (check !== 'idle' || (active && isHeadphones(active.config.output))) {
    onInterrupted('Audio device changed. Check your output before resuming.');
  }
});
navigator.audioSession?.addEventListener('statechange', () => {
  if (navigator.audioSession.state === 'interrupted') onInterrupted();
});

if (navigator.mediaSession) {
  const handlers = {
    pause: () => pause(),
    seekto: ({ seekTime }) => jumpTo(seekTime),
    play: () => {
      if (active && ['paused', 'interrupted'].includes(active.state) && requireListeningCheck()) void begin();
    },
    stop: () => {
      if (active) finishSession('Session stopped.');
    },
  };
  for (const [action, handler] of Object.entries(handlers)) {
    try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* Optional OS controls. */ }
  }
}

requireListeningCheck();
