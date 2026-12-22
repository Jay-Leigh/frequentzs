const CACHE_PREFIX = 'frequent-zs-shell-';
const RELEASE = '47';
const CACHE_NAME = CACHE_PREFIX + RELEASE;
const SHELL = [
  './', './index.html', './studio-v2/boot.mjs', './studio-v2/player.mjs', './studio-v2/presets.mjs', './studio-v2/audio-deck.mjs', './studio-v2/audio-scheduling.mjs', './studio-v2/scope.mjs',
  './studio-v2/session-editor.mjs', './studio-v2/dialogs.mjs', './studio-v2/icons.mjs', './studio-v2/sessions.mjs', './studio-v2/catalogue.mjs', './studio-v2/audio-assets.mjs',
  './studio-v2/voice-panel.mjs', './studio-v2/wav.mjs', './studio-v2/backup.mjs', './studio-v2/stage-table.mjs', './styles.css', './studio-v2.css',
  './interface.css', './panels.css', './journeys.css', './studio-v2/journey.mjs', './studio-v2/journey-ui.mjs', './app.webmanifest', './frequent-zs-icon.svg', './frequent-zs-192.png', './frequent-zs-512.png',
  './frequent-zs-apple-180.png', './frequent-zs-maskable-512.png', './workspace.css', './studio-v2/choices.mjs',
  './studio-v2/listening-check.mjs', './listening.css',
  './studio-v2/nature.mjs', './studio-v2/nature-catalogue.mjs', './studio-v2/nature-editor.mjs', './studio-v2/output-ceiling.mjs',
  './studio-v2/ceiling-worklet.js', './nature/birds-chord.mp3', './nature/birds-field.mp3', './nature/brook-chord.mp3',
  './nature/brook-field.mp3', './nature/credits.txt', './nature/drops-chord.mp3', './nature/drops-field.mp3',
  './nature/fire-chord.mp3', './nature/fire-field.mp3', './nature/rain-chord.mp3', './nature/rain-field.mp3',
  './nature/thunder-chord.mp3', './nature/thunder-field.mp3', './nature/waterfall-chord.mp3', './nature/waterfall-field.mp3',
  './nature/waves-chord.mp3', './nature/waves-field.mp3', './nature/wind-chord.mp3', './nature/wind-field.mp3',
];
const base = self.registration.scope;
const shellURLs = new Set(SHELL.map(path => new URL(path, base).href));
const indexURL = new URL('./index.html', base).href;

async function pageRelease(response) {
  if (!response.ok) return 0;
  const html = await response.clone().text();
  return Number(html.match(/<meta name="app-release" content="(\d+)">/)?.[1] ?? 0);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // Refuse a redirected sign-in page or partial installation.
    const cacheFile = async path => {
      const url = new URL(path, base);
      const download = new URL(url);
      download.searchParams.set('release', RELEASE);
      const request = new Request(download, { credentials: 'same-origin', cache: 'reload', redirect: 'error' });
      const response = await fetch(request);
      if (!response.ok) throw Error('Unable to cache ' + path);
      if (path === './' || path === './index.html') {
        if (await pageRelease(response) !== Number(RELEASE)) {
          throw Error('The page for this release is not available yet.');
        }
      }
      await cache.put(url.href, response);
    };
    for (let index = 0; index < SHELL.length; index += 4) {
      await Promise.all(SHELL.slice(index, index + 4).map(cacheFile));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const legacyUpdate = !self.location.search && keys.some(key =>
      key.startsWith(CACHE_PREFIX) && Number(key.slice(CACHE_PREFIX.length)) <= 40);
    for (const key of keys) {
      if (key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME) await caches.delete(key);
    }
    await self.clients.claim();
    if (legacyUpdate) {
      // Old pages cannot respond to an update message. Refresh only the foreground
      // app window when the browser updates its legacy, unversioned registration.
      const windows = await self.clients.matchAll({ type: 'window' });
      const current = windows.find(client => client.focused && client.visibilityState === 'visible'
        && [base, indexURL].includes(client.url.split(/[?#]/)[0]));
      if (current) void current.navigate(current.url).catch(() => {});
    }
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'app-release') event.ports[0]?.postMessage(RELEASE);
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  url.search = '';
  const isHome = url.href === base || url.href === indexURL;
  if (!shellURLs.has(url.href) || (request.mode === 'navigate' && !isHome)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: 'no-cache' });
        if (await pageRelease(response) >= Number(RELEASE)) return response;
      } catch { /* The matching shell is available offline. */ }
      const cache = await caches.open(CACHE_NAME);
      return await cache.match(url.href) ?? Response.error();
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    return await cache.match(url.href) ?? fetch(request);
  })());
});
