// Service worker: permite instalar la aplicación y jugar sin conexión
// (contra Luna y dos jugadores). Estrategia: red primero, caché como respaldo.
const CACHE = 'jaque-v7';

const PRECACHE = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/css/app.css',
  '/icons/favicon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/js/theme-init.js',
  '/js/main.js',
  '/js/board.js',
  '/js/board-view.js',
  '/js/board3d.js',
  '/js/pieces3d.js',
  '/js/textures3d.js',
  '/js/luna.js',
  '/js/social.js',
  '/js/fx.js',
  '/js/i18n.js',
  '/js/review.js',
  '/js/scenery3d.js',
  '/js/desafios-datos.js',
  '/js/dom.js',
  '/js/engine.js',
  '/js/game-screen.js',
  '/js/icons.js',
  '/js/net.js',
  '/js/settings.js',
  '/js/sound.js',
  '/js/store.js',
  '/js/text.js',
  '/js/views/auth.js',
  '/js/views/challenge.js',
  '/js/views/customize.js',
  '/js/views/desafios.js',
  '/js/views/friends.js',
  '/js/views/leaderboard.js',
  '/js/views/lobby.js',
  '/js/views/local.js',
  '/js/views/online.js',
  '/js/views/prefs.js',
  '/js/views/profile.js',
  '/js/views/replay.js',
  '/js/views/setup.js',
  '/shared/clock.js',
  '/shared/tc.js',
  '/vendor/chess.js',
  '/vendor/three.js',
  '/vendor/chessground.min.js',
  '/vendor/chessground.base.css',
  '/vendor/chessground.cburnett.css',
  '/vendor/socket.io.esm.min.js',
  '/vendor/stockfish/stockfish.js',
  '/vendor/stockfish/stockfish.wasm',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/')) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req, { ignoreSearch: true });
        if (cached) return cached;
        if (req.mode === 'navigate') return caches.match('/');
        return Response.error();
      }),
  );
});
