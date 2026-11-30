const ns = 'http://www.w3.org/2000/svg';

const paths = {
  play: 'M8 5.5v13l11-6.5z', pause: 'M9 5v14m6-14v14', stop: 'M6 6h12v12H6z',
  edit: 'm14 6 4 4M4 20l4.5-1 11-11a2.8 2.8 0 0 0-4-4l-11 11z',
  save: 'M5 4h12l3 3v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm3 0v5h7V4M8 20v-7h8v7',
  headphones: 'M3 14v-2a9 9 0 1 1 18 0v2M3 14a2 2 0 0 1 2-2h2v7H5a2 2 0 0 1-2-2zm18 0a2 2 0 0 0-2-2h-2v7h2a2 2 0 0 0 2-2z',
  speakers: 'M3 9h4l5-4v14l-5-4H3zm12 .5a3.5 3.5 0 0 1 0 5m2.5-7a6.5 6.5 0 0 1 0 9',
  replay: 'M3.5 11a8.5 8.5 0 1 1 1.8 6.2M3.5 5v6h6',
  sound: 'M3 12h3l2-4 3 9 3-10 3 5h4',
  apply: 'm5 12 4 4L19 6',
  previous: 'M6 6v12m12-12-9 6 9 6z', next: 'M18 6v12M6 6l9 6-9 6z',
  back: 'm11 5-7 7 7 7m-7-7h16', collapse: 'm6 9 6 6 6-6', expand: 'm6 15 6-6 6 6',
  create: 'M12 5v14M5 12h14',
  tone: 'M3 13h2l2-5 3 9 3-9 2 5h1m3-10v6m-3-3h6',
  browse: 'M4 5h5v14H4zm7 0h3v14h-3zm5.5 1 3.2-.8 3.1 13-3.2.8z',
  download: 'M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4',
  upload: 'M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4',
  remove: 'm6 6 12 12M18 6 6 18', trash: 'M4 6h16M9 6V4h6v2m3 0-1 14H7L6 6m4 4v6m4-6v6',
  up: 'm5 14 7-7 7 7', down: 'm5 10 7 7 7-7',
  copy: 'M9 9h11v11H9zm6-3V4H4v11h2',
  preview: 'M3 13h3l2-5 3 9 3-9 2 5h5',
  record: 'M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0zm-3 5a6 6 0 0 0 12 0m-6 6v4m-3 0h6',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm-2.5-11a2.5 2.5 0 1 1 4 2c-1 .6-1.5 1-1.5 2m0 3h.01',
};

export const modeNames = { mono: 'Single tone', binaural: 'Binaural', monaural: 'Mixed tones', ambience: 'Background only' };

export function icon(name) {
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  path.setAttribute('fill', ['play', 'stop', 'previous', 'next'].includes(name) ? 'currentColor' : 'none');
  svg.append(path);
  return svg;
}

export function iconControl(element, name, label) {
  if (element.dataset.renderedIcon === name && element.getAttribute('aria-label') === label) return element;
  element.dataset.renderedIcon = name;
  element.setAttribute('aria-label', label);
  element.title = label;
  element.classList.add('icon-button');
  element.replaceChildren(icon(name));
  return element;
}

export function attachIcons() {
  for (const element of document.querySelectorAll('[data-icon]')) {
    const name = element.dataset.icon;
    if (element.matches('button, a')) iconControl(element, name, element.textContent.trim());
    else element.prepend(icon(name));
  }
}
