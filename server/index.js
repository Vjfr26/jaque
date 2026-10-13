// Punto de entrada: servidor HTTP + Socket.IO.
import compression from 'compression';
import express from 'express';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { createApi, identityMiddleware } from './api.js';
import { identityFromCookies, newToken, parseCookies } from './auth.js';
import { openDb } from './db.js';
import { createHub } from './hub.js';
import { createLuna } from './luna.js';
import { createSocial } from './social.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

export function createAppServer({
  dbPath = process.env.DB_PATH ?? join(root, 'data', 'jaque.db'),
  trustProxy = process.env.TRUST_PROXY,
  site = process.env.PUBLIC_URL ?? 'Jaque',
  limits,
  log = console,
} = {}) {
  const db = openDb(dbPath);
  const luna = createLuna(db);
  const social = createSocial(db);
  const app = express();
  app.disable('x-powered-by');
  if (trustProxy) app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);

  app.use((req, res, next) => {
    const host = req.headers.host ?? '';
    res.set({
      'Content-Security-Policy': [
        "default-src 'self'",
        "script-src 'self' 'wasm-unsafe-eval'",
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data:",
        `connect-src 'self' ws://${host} wss://${host}`,
        "worker-src 'self'",
        "object-src 'none'",
        "base-uri 'self'",
        "frame-ancestors 'none'",
        "form-action 'self'",
      ].join('; '),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    });
    next();
  });

  app.use(compression());
  app.get('/healthz', (req, res) => res.type('text').send('ok'));
  // La identidad (y la cookie de invitado) solo hace falta en la API y al cargar la página.
  const identity = identityMiddleware(db);
  app.use('/api', identity, createApi({ db, luna, social, limits }));
  app.get(['/', '/index.html'], identity);
  app.use('/shared', express.static(join(root, 'shared')));
  app.use(
    express.static(join(root, 'public'), {
      setHeaders(res, path) {
        if (path.endsWith('sw.js')) res.set('Cache-Control', 'no-cache');
      },
    }),
  );

  const server = createServer(app);
  const io = new Server(server, {
    serveClient: false,
    pingInterval: 10_000,
    pingTimeout: 8_000,
    maxHttpBufferSize: 16_384,
    allowRequest: (req, cb) => cb(null, sameOrigin(req)),
  });

  io.use((socket, next) => {
    const cookies = parseCookies(socket.request.headers.cookie);
    const identity = identityFromCookies(db, cookies);
    if (identity) {
      if (identity.userId) db.touchUser(identity.userId);
      socket.data.identity = identity;
    } else {
      // Sin cookies (bloqueadas): identidad efímera para esta conexión.
      const gid = newToken();
      socket.data.identity = { id: `g:${gid}`, userId: null, name: 'Invitado', guest: true };
    }
    next();
  });

  const hub = createHub(io, { db, luna, social, site, log });
  const purge = setInterval(() => db.purgeSessions(), 3_600_000);
  purge.unref();

  async function close() {
    clearInterval(purge);
    hub.shutdown();
    await new Promise((resolve) => io.close(() => resolve()));
    db.close();
  }

  return { app, server, io, hub, db, luna, social, close };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 3000);
  const host = process.env.HOST ?? '0.0.0.0';
  const { server, close } = createAppServer();
  server.listen(port, host, () => {
    console.log(`♞ Jaque escuchando en http://localhost:${port}`);
  });
  let closing = false;
  const shutdown = async (signal) => {
    if (closing) return;
    closing = true;
    console.log(`${signal} recibido, cerrando…`);
    const force = setTimeout(() => process.exit(1), 5000);
    force.unref();
    await close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
