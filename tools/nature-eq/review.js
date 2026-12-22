const $ = id => document.getElementById(id);
const players = [$('dry'), $('chord'), $('matched'), $('edit'), $('fire-before'), $('fire-after'), $('loop-audio')];
const hzFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 2 });
let current;
let draft;
let previewUrl;
let revision = 0;
const drafts = new Map();

for (const player of players) {
  player.volume = 0.55;
  player.addEventListener('play', () => {
    for (const other of players) if (other !== player) other.pause();
  });
}

function button(label, onClick) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.addEventListener('click', onClick);
  return node;
}

function input(label, value, minimum, maximum, step, onInput) {
  const wrapper = document.createElement('label');
  wrapper.append(label);
  const control = document.createElement('input');
  Object.assign(control, { type: 'number', value, min: minimum, max: maximum, step, required: true });
  control.addEventListener('input', () => onInput(control.valueAsNumber));
  wrapper.append(control);
  return wrapper;
}

function bandFields() {
  $('bands').replaceChildren();
  draft.bands.forEach((band, index) => {
    const row = document.createElement('div');
    row.className = 'band';
    const fields = [
      ['Band ' + (index + 1) + ' · Hz', 'hz', 20, 20000, 'any'],
      ['Width (Q)', 'q', 0.25, 200, 'any'],
      ['Gain (dB)', 'gainDb', -48, 18, 'any']
    ];
    for (const [label, key, min, max, step] of fields) {
      row.append(input(label, band[key], min, max, step, value => {
        band[key] = value;
        invalidatePreview();
      }));
    }
    const solo = button('Solo', () => render(index + 1));
    solo.setAttribute('aria-label', 'Solo band ' + (index + 1));
    const remove = button('Remove', () => {
      draft.bands.splice(index, 1);
      invalidatePreview();
      bandFields();
    });
    remove.disabled = draft.bands.length < 2;
    remove.setAttribute('aria-label', 'Remove band ' + (index + 1));
    row.append(solo, remove);
    $('bands').append(row);
  });
  $('add').disabled = draft.bands.length >= 8;
}

function clearPreview() {
  $('edit').pause();
  $('edit').removeAttribute('src');
  $('edit').load();
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = undefined;
  $('edit-player').hidden = true;
  $('download').hidden = true;
}

function invalidatePreview() {
  revision++;
  if (previewUrl) $('status').textContent = 'Settings changed. Render again to hear this edit.';
  $('download').hidden = true;
}

function reset() {
  draft = structuredClone(current.recipe);
  $('gain').value = draft.outputGainDb;
  updateTexture();
  $('transpose').value = 0;
  invalidatePreview();
  bandFields();
}

function link(text, url) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.textContent = text;
  anchor.target = '_blank';
  anchor.rel = 'noopener';
  return anchor;
}

function updateTexture() {
  const hasTexture = draft.textureGainDb !== undefined;
  $('texture-field').hidden = !hasTexture;
  $('texture').disabled = !hasTexture;
  if (hasTexture) $('texture').value = draft.textureGainDb;
}

function setAuditions(item) {
  for (const id of ['fire-before', 'fire-after', 'loop-audio']) {
    const player = $(id);
    player.pause();
    player.removeAttribute('src');
    player.load();
  }
  $('fire-ab').hidden = !item.fireComparison;
  $('loops').hidden = !item.loop;
  if (item.fireComparison) {
    $('fire-before').src = '/audio/' + item.id + '/before';
    $('fire-after').src = '/audio/' + item.id + '/warm';
  }
  if (item.loop) {
    $('loop-audio').src = '/audio/' + item.id + '/loop';
    $('loop-full').href = '/audio/' + item.id + '/full';
    $('loop-full').download = item.loop.full;
    $('loop-note').textContent = 'The short audition plays two repeat crossfades, then fades out over the last five seconds.';
  }
}

function select(item, element) {
  if (current && $('form').checkValidity()) drafts.set(current.id, settings());
  clearPreview();
  current = item;
  setAuditions(item);
  $('title').textContent = item.label;
  $('summary').textContent = item.chord + ' · ' + item.notes.join(' / ') + ' · ' + item.duration + ' s';
  $('dry').src = '/audio/' + item.id + '/dry';
  $('chord').src = '/audio/' + item.id + '/chord';
  $('matched').src = '/audio/' + item.id + '/matched';
  $('status').textContent = '';
  $('credit').replaceChildren(link(item.title, item.source), ' by ' + item.creator + ' · ',
    item.licenseUrl ? link(item.license, item.licenseUrl) : item.license, ' · ' + item.changes);
  $('peaks').textContent = item.suggested.length
    ? 'Recurring input peaks · ' + item.suggested.map(peak => hzFormat.format(peak.hz) + ' Hz').join(', ')
    : 'The selected recording had no recurring peaks above the detection threshold.';
  for (const choice of $('library').querySelectorAll('button')) choice.removeAttribute('aria-current');
  element.setAttribute('aria-current', 'true');
  const saved = drafts.get(item.id);
  if (saved) {
    draft = structuredClone(saved);
    $('gain').value = draft.outputGainDb;
    updateTexture();
    $('transpose').value = 0;
    invalidatePreview();
    bandFields();
  } else {
    reset();
  }
  $('original-download').href = '/audio/' + item.id + '/chord';
  $('original-download').download = item.chordFile;
}

function settings() {
  return {
    ...draft,
    outputGainDb: $('gain').valueAsNumber,
    ...($('texture').disabled ? {} : { textureGainDb: $('texture').valueAsNumber }),
    provenance: {
      title: current.title, creator: current.creator, source: current.source, license: current.license,
      licenseUrl: current.licenseUrl, changes: current.changes
    }
  };
}

async function render(solo) {
  if (!$('form').reportValidity()) return;
  const item = current;
  const renderRevision = revision;
  $('render').disabled = true;
  $('status').textContent = 'Rendering…';
  try {
    const result = await fetch('/render/' + item.id, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipe: settings(), solo })
    });
    if (!result.ok) throw new Error((await result.json()).error);
    const wave = await result.blob();
    if (item !== current || renderRevision !== revision) return;
    clearPreview();
    previewUrl = URL.createObjectURL(wave);
    $('edit').src = previewUrl;
    $('edit-player').hidden = false;
    $('download').href = previewUrl;
    $('download').download = item.id + (solo ? '-band-' + solo : '-edited') + '.wav';
    $('download').hidden = false;
    const peak = result.headers.get('X-Peak-Dbfs');
    $('status').textContent = (solo ? 'Band ' + solo : 'Edited chord') + ' ready · Peak ' + peak + ' dBFS.';
  } catch (error) {
    if (item === current && renderRevision === revision) $('status').textContent = error.message;
  } finally {
    $('render').disabled = false;
    if (item === current && renderRevision !== revision && $('status').textContent === 'Rendering…') {
      $('status').textContent = 'Settings changed. Render again to hear this edit.';
    }
  }
}

$('form').addEventListener('submit', event => {
  event.preventDefault();
  render();
});
$('gain').addEventListener('input', invalidatePreview);
$('texture').addEventListener('input', invalidatePreview);
$('reset').addEventListener('click', () => {
  clearPreview();
  reset();
  $('status').textContent = 'Original recipe restored.';
});
$('apply').addEventListener('click', () => {
  if (!$('form').reportValidity()) return;
  const ratio = 2 ** ($('transpose').valueAsNumber / 12);
  const shifted = draft.bands.map(band => Math.round(band.hz * ratio * 100) / 100);
  if (shifted.some(hz => hz < 20 || hz > 20000)) {
    $('status').textContent = 'That shift would move a band outside 20–20,000 Hz.';
    return;
  }
  draft.bands.forEach((band, index) => { band.hz = shifted[index]; });
  $('transpose').value = 0;
  invalidatePreview();
  bandFields();
});
$('add').addEventListener('click', () => {
  if (!$('form').reportValidity() || draft.bands.length >= 8) return;
  draft.bands.push({ hz: 440, q: 46, gainDb: 0 });
  invalidatePreview();
  bandFields();
  $('bands').lastElementChild.querySelector('input').focus();
});
$('recipe').addEventListener('click', () => {
  if (!$('form').reportValidity()) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(settings(), null, 2) + '\n'], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = current.id + '-recipe.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2500);
});

try {
  const response = await fetch('/library.json');
  if (!response.ok) throw new Error('The local chord collection could not be loaded.');
  const library = await response.json();
  if (!library.length) throw new Error('The local chord collection is empty.');
  const choices = library.map(item => button(item.label + ' · ' + item.chord, event => select(item, event.currentTarget)));
  $('library').append(...choices);
  select(library[0], choices[0]);
  $('editor').hidden = false;
  $('startup').hidden = true;
} catch (error) {
  $('startup').textContent = error.message;
}
