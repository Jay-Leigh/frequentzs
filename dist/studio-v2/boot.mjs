const main = document.querySelector('main');
const startup = document.querySelector('#app-startup');
const offline = document.querySelector('#offline-status');
const release = document.querySelector('meta[name="app-release"]').content;
const workerURL = new URL('./sw.js', document.baseURI);
workerURL.searchParams.set('release', release);

const stylesheets = [
  'styles.css', 'studio-v2.css', 'interface.css', 'panels.css',
  'journeys.css', 'workspace.css', 'listening.css',
];

function loadStylesheet(path) {
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = new URL(path, document.baseURI);
    link.onload = resolve;
    link.onerror = reject;
    document.head.append(link);
  });
}

async function registerOfflineBuild(workers) {
  if (!workers) return;
  let currentWorker;
  const hasCurrentBuild = () => workers.controller &&
    (workers.controller === currentWorker || workers.controller.scriptURL === workerURL.href);
  const showOfflineReady = () => { offline.hidden = !hasCurrentBuild(); };
  workers.addEventListener('controllerchange', showOfflineReady);
  const initial = workers.controller;
  if (initial && initial.scriptURL !== workerURL.href) {
    const actual = await new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = value => { clearTimeout(timer); channel.port1.close(); resolve(value); };
      const timer = setTimeout(() => finish(null), 400);
      channel.port1.onmessage = event => finish(event.data);
      initial.postMessage('app-release', [channel.port2]);
    });
    if (actual === release) currentWorker = initial;
  }
  showOfflineReady();
  if (hasCurrentBuild()) return;

  // A first visit can load over the network while offline copies are prepared.
  const registration = workers.register(workerURL, { updateViaCache: 'none' });
  if (!workers.controller) {
    registration.catch(() => {});
    return;
  }

  // A previous worker serves its cached CSS and modules until the new one claims this page.
  startup.textContent = 'Updating FrequentZs…';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(reject), 15000);
    function finish(callback) {
      clearTimeout(timer);
      workers.removeEventListener('controllerchange', check);
      callback();
    }
    function check() {
      if (hasCurrentBuild()) finish(resolve);
    }
    workers.addEventListener('controllerchange', check);
    registration.catch(() => finish(reject));
    check();
  });
}

try {
  await registerOfflineBuild(navigator.serviceWorker);
  await Promise.all(stylesheets.map(loadStylesheet));
  main.hidden = false;
  await import('./player.mjs');
  startup.hidden = true;
} catch {
  main.hidden = true;
  startup.textContent = 'FrequentZs could not finish loading. ';
  const retry = document.createElement('a');
  retry.href = location.href;
  retry.textContent = 'Reload';
  startup.append(retry);
}
