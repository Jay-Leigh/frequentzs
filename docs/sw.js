const CACHE_PREFIX = 'frequent-zs-shell-';
const CACHE_NAME = CACHE_PREFIX + '38';
const SHELL = [
  './', './index.html', './studio-v2/player.mjs', './studio-v2/presets.mjs', './studio-v2/audio-deck.mjs', './studio-v2/scope.mjs',
  './studio-v2/session-editor.mjs', './studio-v2/dialogs.mjs', './studio-v2/icons.mjs', './studio-v2/sessions.mjs', './studio-v2/catalogue.mjs', './studio-v2/audio-assets.mjs',
  './studio-v2/voice-panel.mjs', './studio-v2/wav.mjs', './studio-v2/backup.mjs', './studio-v2/stage-table.mjs', './styles.css', './studio-v2.css',
  './interface.css', './panels.css', './journeys.css', './studio-v2/journey.mjs', './studio-v2/journey-ui.mjs', './app.webmanifest', './frequent-zs-icon.svg', './frequent-zs-192.png', './frequent-zs-512.png',
  './frequent-zs-apple-180.png', './frequent-zs-maskable-512.png', './workspace.css', './studio-v2/choices.mjs',
  './studio-v2/listening-check.mjs', './listening.css',
];
const base = self.registration.scope;
const shellURLs = new Set(SHELL.map(path => new URL(path, base).href));

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Refuse a redirected sign-in page or partial installation.
    const responses = await Promise.all(SHELL.map(async path => {
      const request = new Request(new URL(path, base), { credentials: 'same-origin', cache: 'reload', redirect: 'error' });
      const response = await fetch(request);
      if (!response.ok) throw Error('Unable to cache ' + path);
      return [request, response];
    }));
    await Promise.all(responses.map(([request, response]) => cache.put(request, response)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  url.search = '';
  const isHome = url.href === base || url.href === new URL('./index.html', base).href;
  if (!shellURLs.has(url.href) || (request.mode === 'navigate' && !isHome)) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE_NAME);
      return await cache.match(url.href) ?? Response.error();
    }));
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return await cache.match(url.href) ?? fetch(request);
  })());
});
