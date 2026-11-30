const DISPLAY_STEP_MS = 1000 / 15;
const MAX_SAMPLES = 32768;

function windowSamples(sampleRate, milliseconds) {
  return Math.min(MAX_SAMPLES, Math.round(sampleRate * milliseconds / 1000));
}

function trigger(samples, windowLength, sampleRate) {
  const latest = samples.length - windowLength;
  const first = Math.max(1, latest - Math.round(sampleRate * 0.006));
  for (let i = latest; i >= first; i--) {
    if (samples[i - 1] < 0 && samples[i] >= 0) return i;
  }
  return latest;
}

function drawPanel(canvas, tracks, start, length, scale) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  const { width, height } = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.round(width * ratio));
  const h = Math.max(1, Math.round(height * ratio));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  context.clearRect(0, 0, w, h);
  const middle = h / 2;
  const y = value => middle - value / scale * (middle - 2 * ratio);
  context.lineWidth = ratio;
  context.strokeStyle = '#626262';
  context.beginPath();
  context.moveTo(0, middle);
  context.lineTo(w, middle);
  context.stroke();
  for (const [index, track] of tracks.entries()) {
    const { samples } = track;
    context.strokeStyle = index === 0 ? '#fff' : '#b5b5b5';
    context.setLineDash(index > 0 && length <= w ? [4 * ratio, 3 * ratio] : []);
    context.beginPath();

    if (length <= w) {
      for (let i = 0; i < length; i++) {
        const x = i * (w - 1) / (length - 1);
        if (i === 0) context.moveTo(x, y(samples[start + i]));
        else context.lineTo(x, y(samples[start + i]));
      }
    } else {
      for (let x = 0; x < w; x++) {
        const from = start + Math.floor(x * length / w);
        const to = start + Math.floor((x + 1) * length / w);
        let low = samples[from];
        let high = low;
        for (let i = from + 1; i < to; i++) {
          low = Math.min(low, samples[i]);
          high = Math.max(high, samples[i]);
        }
        context.moveTo(x + 0.5, y(high));
        context.lineTo(x + 0.5, y(low) + 1);
      }
    }
    context.stroke();
  }
  context.setLineDash([]);
}

export function setupScope() {
  const details = document.querySelector('#scope');
  if (matchMedia('(min-width: 46rem) and (max-height: 34rem)').matches) details.open = false;
  const timeWindow = document.querySelector('#scope-window');
  const container = document.querySelector('#scope-traces');
  const caption = document.querySelector('#scope-caption');
  let graph = null;
  let tracks = [];
  let panels = [];
  let frame = 0;
  let lastFrame = -Infinity;
  let sampleCount = 0;
  let previousCaption = '';

  function describe(text) {
    if (text === previousCaption) return;
    previousCaption = caption.textContent = text;
  }

  function stopDrawing() {
    cancelAnimationFrame(frame);
    frame = 0;
  }

  function queue() {
    if (!frame && graph && details.open && !document.hidden) frame = requestAnimationFrame(draw);
  }

  function configureWindow() {
    if (!graph) return;
    sampleCount = windowSamples(graph.sampleRate, Number(timeWindow.value));
    const margin = Math.round(graph.sampleRate * 0.006);
    const size = Math.min(MAX_SAMPLES, 2 ** Math.ceil(Math.log2(sampleCount + margin)));
    for (const track of tracks) {
      track.analyser.fftSize = size;
      track.samples = new Float32Array(size);
    }
    lastFrame = -Infinity;
    queue();
  }

  function draw(now) {
    frame = 0;
    if (!graph || !details.open || document.hidden) return;
    if (now - lastFrame < DISPLAY_STEP_MS) {
      queue();
      return;
    }
    lastFrame = now;
    for (const track of tracks) track.analyser.getFloatTimeDomainData(track.samples);
    const start = trigger(tracks[0].samples, sampleCount, graph.sampleRate);
    let peak = 0;
    for (const track of tracks) {
      for (let i = start; i < start + sampleCount; i++) peak = Math.max(peak, Math.abs(track.samples[i]));
    }
    const scale = Math.max(0.06, Math.ceil(peak * 20) / 20);
    for (const panel of panels) drawPanel(panel.canvas, panel.tracks, start, sampleCount, scale);
    const milliseconds = (sampleCount / graph.sampleRate * 1000).toFixed(1).replace(/\.0$/, '');
    describe(milliseconds + ' ms across · ±' + scale.toFixed(2) + ' digital amplitude · Before device volume');
    queue();
  }

  function update(next, state) {
    if (next === graph && next) return;
    stopDrawing();
    graph = next;
    if (!next) {
      for (const panel of panels) drawPanel(panel.canvas, [], 0, 0, 1);
      tracks = [];
      panels = [];
      if (!state) container.replaceChildren();
      describe(state === 'starting' ? 'Waiting for audio.' : state ? 'Audio is paused.' : '');
      return;
    }

    tracks = next.probes.map(probe => ({ ...probe }));
    const groups = next.mode === 'binaural' ? [tracks] : tracks.map(track => [track]);
    panels = groups.map(group => {
      const figure = document.createElement('figure');
      const caption = document.createElement('figcaption');
      if (group.length > 1) caption.className = 'waveform-legend';
      for (const track of group) {
        const label = document.createElement('span');
        label.textContent = track.label;
        caption.append(label);
      }
      const canvas = document.createElement('canvas');
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', group.map(track => track.label).join(' and ') + (group.length > 1 ? ' waveforms' : ' waveform'));
      figure.append(caption, canvas);
      return { tracks: group, figure, canvas };
    });
    container.replaceChildren(...panels.map(panel => panel.figure));
    configureWindow();
  }

  timeWindow.addEventListener('change', configureWindow);
  details.addEventListener('toggle', () => details.open ? queue() : stopDrawing());
  document.addEventListener('visibilitychange', () => document.hidden ? stopDrawing() : queue());
  return { update };
}
