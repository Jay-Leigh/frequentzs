import { compileJourney, CURVES, journeyTracks, MAX_POINTS, MIX_TRACKS, trackValue, validateJourney } from './journey.mjs';
import { remainingText } from './presets.mjs';
import { eegBand } from './sessions.mjs';
import { setChoice } from './choices.mjs';

const BANDS = [[0, 4, 'Delta'], [4, 8, 'Theta'], [8, 13, 'Alpha'], [13, 30, 'Beta'], [30, 100, 'Gamma']];
const round = value => Math.round(value * 100) / 100;

export function beatSeries({ left, right }) {
  const times = [...new Set([...left, ...right].map(point => point.time))].sort((a, b) => a - b);
  const points = times.map(time => ({ time, value: trackValue(right, time) - trackValue(left, time) }));
  const result = [];
  for (const point of points) {
    const previous = result.at(-1);
    if (previous && previous.signed * point.value < 0) {
      const time = previous.time + (point.time - previous.time) * Math.abs(previous.signed)
        / (Math.abs(previous.signed) + Math.abs(point.value));
      result.push({ time, value: 0, signed: 0 });
    }
    result.push({ time: point.time, value: Math.abs(point.value), signed: point.value });
  }
  return result;
}

export function frequencyReadout(root, trajectory, time, offsets = [0, 0], frequencies = []) {
  const [left = trackValue(trajectory.left, time) + offsets[0],
    right = trackValue(trajectory.right, time) + offsets[1]] = frequencies;
  const pitch = root.querySelector('#journey-pitch-metric:not([hidden]) [data-hz=pitch]');
  if (pitch) {
    pitch.textContent = left.toFixed(2);
    return;
  }
  const beat = Math.abs(right - left);
  const values = { left, right, centre: (left + right) / 2, beat };
  for (const [key, value] of Object.entries(values)) root.querySelector('[data-hz=' + key + ']').textContent = value.toFixed(2);
  root.querySelector('[data-band]').textContent = eegBand(beat) ?? '—';
}

export function journeyPlot(canvas, { playhead = false } = {}) {
  const context = canvas.getContext('2d');
  let data;
  let position = 0;
  let selectedPoint;
  let bounds;

  function redraw() {
    if (!data || !context) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const pixel = Math.min(devicePixelRatio || 1, 2);
    if (canvas.width !== Math.round(width * pixel) || canvas.height !== Math.round(height * pixel)) {
      canvas.width = Math.round(width * pixel);
      canvas.height = Math.round(height * pixel);
    }
    context.setTransform(pixel, 0, 0, pixel, 0, 0);
    context.clearRect(0, 0, width, height);
    const { samples, points, duration, banded, unit } = data;
    const values = samples.map(point => point.value);
    const low = banded ? 0 : Math.min(...values);
    const high = banded ? Math.max(16, Math.ceil(Math.max(...values) + 1)) : Math.max(low + 1, ...values);
    const start = 40;
    const endInset = banded ? 52 : 18;
    const end = width - endInset;
    const top = 22;
    const base = height - 30;
    const x = time => start + (end - start) * time / duration;
    const y = value => base - (base - top) * (value - low) / (high - low);
    bounds = { x, y, start, end, top, base, low, high, duration, points };
    context.font = '11px system-ui, sans-serif';
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillStyle = '#aaa';
    context.strokeStyle = '#353535';
    context.lineWidth = 1;
    context.beginPath();
    if (banded) {
      for (const [from, to, label] of BANDS) {
        if (from >= high) break;
        const lower = y(from);
        const upper = y(Math.min(to, high));
        if (to < high) {
          context.moveTo(start, upper);
          context.lineTo(end, upper);
        }
        if (lower - upper >= 14) context.fillText(label, end + 10, (upper + lower) / 2);
      }
    }
    context.moveTo(start, base);
    context.lineTo(end, base);
    context.stroke();
    context.textAlign = 'right';
    context.fillText(unit, start - 9, 10);
    context.fillText(String(round(high)), start - 9, top + 2, start - 14);
    context.fillText(String(round(low)), start - 9, base, start - 14);
    context.fillText(remainingText(duration), end, height - 13);
    context.textAlign = 'left';
    context.fillText('0:00', start, height - 13);

    context.strokeStyle = '#f5f5f5';
    context.lineWidth = 1.75;
    context.lineJoin = 'round';
    context.lineCap = 'round';
    context.beginPath();
    for (const [i, point] of samples.entries()) {
      if (i) context.lineTo(x(point.time), y(point.value));
      else context.moveTo(x(point.time), y(point.value));
    }
    context.stroke();
    const marker = x(position);
    const markerY = y(trackValue(samples, position));
    context.fillStyle = '#f5f5f5';
    if (playhead) {
      context.fillRect(marker - .5, top, 1, base - top);
      context.beginPath();
      context.arc(marker, markerY, 4, 0, 2 * Math.PI);
      context.fill();
    } else if (points.length) {
      context.fillRect(marker - .5, base + 1, 1, 5);
      context.beginPath();
      context.arc(marker, markerY, 2.25, 0, 2 * Math.PI);
      context.fill();
    } else {
      context.beginPath();
      context.arc(marker, markerY, 4.5, 0, 2 * Math.PI);
      context.fill();
    }

    for (const point of points) {
      const selected = point === selectedPoint;
      context.beginPath();
      context.arc(x(point.time), y(point.value), selected ? 5 : 3.75, 0, 2 * Math.PI);
      context.fillStyle = selected ? '#f5f5f5' : '#101010';
      context.fill();
      context.strokeStyle = '#f5f5f5';
      context.lineWidth = 1.25;
      context.stroke();
    }
  }

  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(redraw).observe(canvas);
  return {
    set(samples, duration, { points = [], banded = true, unit = 'Hz' } = {}) {
      data = { samples, points, duration, banded, unit };
      if (playhead) {
        canvas.parentElement.style.setProperty('--plot-start', '40px');
        canvas.parentElement.style.setProperty('--plot-end', banded ? '52px' : '18px');
      }
      position = 0;
      redraw();
    },
    update(time) { position = time; redraw(); },
    select(point) { selectedPoint = point; redraw(); },
    clear() {
      data = bounds = null;
      context?.clearRect(0, 0, canvas.width, canvas.height);
    },
    coordinates(event) {
      if (!bounds) return null;
      const { left, top: canvasTop } = canvas.getBoundingClientRect();
      const px = event.clientX - left;
      const py = event.clientY - canvasTop;
      const { x, y, duration, start, end, top, base, low, high, points } = bounds;
      const point = points.findIndex(point => Math.hypot(px - x(point.time), py - y(point.value)) < 18);
      return {
        point,
        time: Math.max(0, Math.min(duration, duration * (px - start) / (end - start))),
        value: low + (high - low) * (base - py) / (base - top),
      };
    },
  };
}

function defaultPoints(value, duration) {
  return [{ time: 0, value, curve: 'monotone' }, { time: duration, value, curve: 'monotone' }];
}

export function setupJourneyEditor(root) {
  const $ = selector => root.querySelector(selector);
  const input = $('#journey-input');
  const trackSelect = $('#journey-track');
  const minute = $('#journey-minutes');
  const second = $('#journey-seconds');
  const rows = $('#journey-points');
  const scrub = $('#journey-preview-time');
  const canvas = $('#journey-editor-plot');
  const plot = journeyPlot(canvas);
  const pointTemplate = document.querySelector('#journey-point-template');
  let draft;
  let mode = 'binaural';
  let drag = -1;

  function list() { return draft.tracks[trackSelect.value]; }

  function renderGraph() {
    if (root.hidden || !draft) return;
    try {
      const valid = validateJourney(draft, mode);
      const trajectory = compileJourney(valid, mode);
      const key = trackSelect.value;
      const samples = trajectory[key] ?? trajectory.tracks[key];
      if (samples) plot.set(samples, draft.duration, {
        points: list(), banded: key === 'beat' && list().every(point => point.value >= 0), unit: Object.hasOwn(MIX_TRACKS, key) ? '%' : 'Hz',
      });
      else plot.clear();
      const time = Number(scrub.value);
      plot.update(time);
      if (mode !== 'ambience') frequencyReadout(root, trajectory, time);
      $('.journey-metrics').hidden = mode === 'ambience';
      $('#journey-preview-label').textContent = remainingText(time);
      $('#journey-validation').textContent = '';
    } catch (problem) {
      plot.clear();
      $('#journey-validation').textContent = problem.message;
    }
  }

  function renderRows() {
    rows.replaceChildren();
    const points = list();
    $('#journey-enable-track').hidden = !!points;
    $('#journey-remove-track').hidden = !points || !Object.hasOwn(MIX_TRACKS, trackSelect.value);
    $('#journey-add-point').disabled = !points || points.length >= MAX_POINTS;
    if (points) for (const [index, point] of points.entries()) {
      const fragment = pointTemplate.content.cloneNode(true);
      const [time, value, curve, remove] = fragment.querySelectorAll('input, select, button');
      time.value = point.time;
      value.value = point.value;
      time.readOnly = index === 0 || index === points.length - 1;
      curve.disabled = index === 0;
      for (const [curveKey, name] of Object.entries(CURVES)) curve.add(new Option(name, curveKey));
      curve.value = point.curve;
      remove.disabled = time.readOnly;
      for (const [field, label] of [[time, 'Time'], [value, 'Value'], [curve, 'Curve'], [remove, 'Remove']]) {
        field.setAttribute('aria-label', label + ' for point ' + (index + 1));
      }
      time.addEventListener('input', () => { point.time = time.valueAsNumber; renderGraph(); });
      value.addEventListener('input', () => { point.value = value.valueAsNumber; renderGraph(); });
      curve.addEventListener('change', () => { point.curve = curve.value; renderGraph(); });
      fragment.firstElementChild.addEventListener('focusin', () => plot.select(point));
      remove.addEventListener('click', () => { points.splice(index, 1); renderRows(); });
      rows.append(fragment);
    }
    renderGraph();
  }

  function setTrackChoices() {
    const previous = trackSelect.value;
    const required = journeyTracks(mode, draft.input);
    for (const key of Object.keys(required)) {
      draft.tracks[key] ??= defaultPoints(key === 'beat' ? 8 : key === 'left' ? 196 : key === 'right' ? 204 : 200, draft.duration);
    }
    trackSelect.replaceChildren(...Object.entries({ ...required, ...MIX_TRACKS }).map(([key, name]) => new Option(name, key)));
    trackSelect.value = Object.hasOwn({ ...required, ...MIX_TRACKS }, previous) ? previous : Object.keys(required).at(-1) ?? 'master';
    input.disabled = mode === 'mono' || mode === 'ambience';
    renderRows();
  }

  function rescale() {
    const seconds = minute.valueAsNumber * 60 + second.valueAsNumber;
    if (!Number.isInteger(seconds) || seconds <= 0 || seconds > 86400 ||
      second.valueAsNumber < 0 || second.valueAsNumber > 59) return;
    for (const points of Object.values(draft.tracks)) {
      points.forEach((point, index) => {
        point.time = index === points.length - 1 ? seconds : point.time * (seconds / draft.duration);
      });
    }
    draft.duration = seconds;
    scrub.max = seconds;
    renderRows();
  }

  input.addEventListener('change', () => {
    try {
      const current = compileJourney(validateJourney(draft, mode), mode);
      const source = input.value === 'channels' ? ['left', 'right'] : ['centre', 'beat'];
      const original = Object.keys(journeyTracks(mode, draft.input)).flatMap(key => draft.tracks[key]);
      let times = [...new Set(original.map(point => point.time))].sort((a, b) => a - b);
      if (times.length > MAX_POINTS) times = Array.from({ length: MAX_POINTS }, (_, i) => draft.duration * i / (MAX_POINTS - 1));
      for (const key of source) draft.tracks[key] = times.map(time => {
        const l = trackValue(current.left, time);
        const r = trackValue(current.right, time);
        return { time, value: round(key === 'left' ? l : key === 'right' ? r : key === 'centre' ? (l + r) / 2 : r - l), curve: 'linear' };
      });
    } catch {
      setChoice(input, draft.input);
      $('#journey-validation').textContent = 'Fix the current track before changing frequency input.';
      return;
    }
    draft.input = input.value;
    setTrackChoices();
  });
  trackSelect.addEventListener('change', renderRows);
  minute.addEventListener('change', rescale);
  second.addEventListener('change', rescale);
  scrub.addEventListener('input', renderGraph);
  $('#journey-enable-track').addEventListener('click', () => {
    draft.tracks[trackSelect.value] = defaultPoints(trackSelect.value === 'balance' ? 0 : 100, draft.duration);
    renderRows();
  });
  $('#journey-remove-track').addEventListener('click', () => {
    delete draft.tracks[trackSelect.value];
    renderRows();
  });
  $('#journey-add-point').addEventListener('click', () => {
    const points = list();
    if (!points || points.length >= MAX_POINTS) return;
    let largest = 1;
    for (let i = 2; i < points.length; i++) {
      if (points[i].time - points[i - 1].time > points[largest].time - points[largest - 1].time) largest = i;
    }
    const time = round((points[largest].time + points[largest - 1].time) / 2);
    if (time <= points[largest - 1].time || time >= points[largest].time) return;
    points.splice(largest, 0, { time, value: round((points[largest].value + points[largest - 1].value) / 2), curve: 'monotone' });
    renderRows();
  });
  $('#journey-reverse').addEventListener('click', () => {
    for (const [key, points] of Object.entries(draft.tracks)) {
      draft.tracks[key] = points.map((point, i) => {
        const curve = points[i + 1]?.curve ?? 'monotone';
        return { ...point, time: draft.duration - point.time,
          curve: curve === 'ease-in' ? 'ease-out' : curve === 'ease-out' ? 'ease-in' : curve };
      }).reverse();
    }
    renderRows();
  });

  canvas.addEventListener('pointerdown', event => {
    const coordinates = plot.coordinates(event);
    if (!coordinates) return;
    drag = coordinates.point;
    plot.select(list()?.[drag]);
    if (drag < 0) {
      scrub.value = coordinates.time;
      renderGraph();
    } else canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (drag < 0) return;
    const coordinates = plot.coordinates(event);
    if (!coordinates) return;
    const points = list();
    const point = points[drag];
    if (drag > 0 && drag < points.length - 1) {
      point.time = Math.max(points[drag - 1].time + .01, Math.min(points[drag + 1].time - .01, round(coordinates.time)));
    }
    const key = trackSelect.value;
    const mix = Object.hasOwn(MIX_TRACKS, key);
    const min = key === 'beat' ? -20000 : key === 'balance' ? -100 : mix ? 0 : 20;
    point.value = Math.max(min, Math.min(mix ? 100 : 20000, round(coordinates.value)));
    renderRows();
  });
  for (const kind of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(kind, () => { drag = -1; });

  return {
    open(journey, toneMode) {
      root.hidden = !journey;
      if (!journey) return;
      draft = structuredClone(journey);
      setChoice(input, draft.input);
      minute.value = Math.floor(draft.duration / 60);
      second.value = draft.duration % 60;
      scrub.max = draft.duration;
      scrub.value = 0;
      mode = toneMode;
      setTrackChoices();
    },
    setMode(toneMode) { mode = toneMode; setTrackChoices(); },
    value() {
      if (minute.valueAsNumber * 60 + second.valueAsNumber !== draft.duration
        || second.valueAsNumber < 0 || second.valueAsNumber > 59) throw Error('Enter a valid journey duration.');
      return draft;
    },
  };
}
