const scope = self.registration.scope;
const cachePrefix = 'e61-aanipoyta:' + new URL(scope).pathname + ':';
const cacheName = cachePrefix + 'v3';
const indexUrl = new URL('index.html', scope).href;
const audioUrl = new URL('yolinja.mp3', scope).href;
const javascript = /^(application|text)\/(x-)?(java|ecma)script$/i;
const files = [
  ['index.html', /^text\/html$/i],
  ['style.css', /^text\/css$/i],
  ['engine.js', javascript],
  ['preview.js', javascript],
  ['spectrum.js', javascript],
  ['app.js', javascript],
  ['spotify-config.js', javascript],
  ['spotify-api.js', javascript],
  ['spotify-ui.js', javascript],
  ['spotify-logo.png', /^image\/png$/i],
  ['app.webmanifest', /^application\/(manifest\+json|json|octet-stream)$/i],
  ['icon-180.png', /^image\/png$/i],
  ['icon-192.png', /^image\/png$/i],
  ['icon-512.png', /^image\/png$/i],
  ['yolinja.jpg', /^image\/jpeg$/i],
  ['yolinja.mp3', /^audio\/(mpeg|mp3|x-mpeg)$/i]
];
const assets = new Map(files.map(([path, type]) => [new URL(path, scope).href, type]));

async function installShell() {
  // Validate the entire shell first. An expired session must never cache a login page.
  const entries = await Promise.all([...assets].map(async ([url, type]) => {
    const fetchUrl = url === indexUrl ? scope : url;
    const response = await fetch(fetchUrl, {
      cache: 'reload', credentials: 'same-origin', redirect: 'error'
    });
    const mime = (response.headers.get('Content-Type') || '').split(';')[0].trim();
    if (response.status !== 200 || response.url !== fetchUrl || !type.test(mime)) {
      throw new Error('Offline-tiedoston lataus epäonnistui: ' + new URL(url).pathname);
    }
    if (url === indexUrl && !(await response.clone().text()).includes('content="E61 Audio"')) {
      throw new Error('Äänipöydän aloitussivua ei tunnistettu.');
    }
    if (url.endsWith('.webmanifest')) {
      const manifest = await response.clone().json();
      if (manifest.short_name !== 'E61 Audio') throw new Error('Väärä sovelluskuvaus.');
    }
    return [url, response];
  }));
  const cache = await caches.open(cacheName);
  await Promise.all(entries.map(([url, response]) => cache.put(url, response)));
  await self.skipWaiting();
}

self.addEventListener('install', event => event.waitUntil(installShell()));
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name)));
    // Let the next navigation pick up the worker. Taking control midway
    // through an existing media stream can break the player's next range read.
  })());
});

async function navigate(request) {
  // Honor the host's authentication response on a live connection. Only an
  // actual network failure uses the saved app, with its original CSP headers.
  try {
    return await fetch(request);
  } catch (error) {
    const cache = await caches.open(cacheName);
    const index = await cache.match(indexUrl, { ignoreVary: true });
    if (index) return index;
    throw error;
  }
}

async function audioRange(response, range) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  if (!match || (!match[1] && !match[2])) return response;
  const blob = await response.blob();
  const size = blob.size;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  const headers = new Headers(response.headers);
  // blob() returns decoded bytes.
  headers.delete('Content-Encoding');
  headers.set('Accept-Ranges', 'bytes');
  if (start >= size || start > end) {
    headers.set('Content-Range', 'bytes */' + size);
    headers.set('Content-Length', '0');
    return new Response(null, { status: 416, headers });
  }
  headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  headers.set('Content-Length', String(end - start + 1));
  return new Response(blob.slice(start, end + 1), { status: 206, headers });
}

async function getAsset(request) {
  const cache = await caches.open(cacheName);
  const response = await cache.match(request.url, { ignoreVary: true });
  if (!response) return fetch(request);
  const range = request.headers.get('Range');
  const ifRange = request.headers.get('If-Range');
  if (request.url === audioUrl && range &&
      (!ifRange || ifRange === response.headers.get('ETag') || ifRange === response.headers.get('Last-Modified'))) {
    return audioRange(response, range);
  }
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    const url = new URL(request.url);
    const oauthReturn = url.origin + url.pathname === scope && (url.searchParams.has('code') || url.searchParams.has('error'));
    if (request.url === scope || request.url === indexUrl || oauthReturn) event.respondWith(navigate(request));
    return;
  }
  if (assets.has(request.url)) event.respondWith(getAsset(request));
});
