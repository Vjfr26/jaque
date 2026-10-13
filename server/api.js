// API REST: cuentas, clasificación, perfiles y partidas guardadas.
import express from 'express';
import { randomBytes } from 'node:crypto';
import {
  GUEST_COOKIE,
  SESSION_COOKIE,
  SESSION_TTL,
  cookieString,
  hashPassword,
  hashToken,
  identityFromCookies,
  newToken,
  parseCookies,
  rateLimiter,
  validateCredentials,
  verifyPassword,
} from './auth.js';
import { CATEGORIES } from '../shared/tc.js';
import { isProvisional } from './glicko.js';
import { AVATARS, AVATAR_COLORS, SocialError, avatarOf } from './social.js';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Asigna una identidad a cada petición y crea la cookie de invitado si falta. */
export function identityMiddleware(db) {
  return (req, res, next) => {
    req.cookies = parseCookies(req.headers.cookie);
    let identity = identityFromCookies(db, req.cookies);
    if (!identity) {
      const gid = randomBytes(18).toString('base64url');
      res.append('Set-Cookie', cookieString(GUEST_COOKIE, gid, { maxAge: 365 * 86_400_000, secure: req.secure }));
      req.cookies[GUEST_COOKIE] = gid;
      identity = identityFromCookies(db, req.cookies);
    }
    req.identity = identity;
    next();
  };
}

const publicMe = (identity) => ({ name: identity.name, guest: identity.guest, userId: identity.userId });

function publicRatings(ratings) {
  const out = {};
  for (const [cat, r] of Object.entries(ratings)) {
    out[cat] = {
      rating: Math.round(r.rating),
      rd: Math.round(r.rd),
      provisional: isProvisional(r.rd),
      games: r.games,
      wins: r.wins,
      losses: r.losses,
      draws: r.draws,
      peak: Math.round(r.peak),
    };
  }
  return out;
}

export function createApi({ db, luna = null, social = null, limits = {} }) {
  const api = express.Router();
  const authLimit = rateLimiter({ max: limits.login ?? 10, windowMs: 10 * 60_000 });
  const registerLimit = rateLimiter({ max: limits.register ?? 10, windowMs: 60 * 60_000 });

  api.use(express.json({ limit: '8kb' }));

  // Protección CSRF básica: las peticiones que modifican estado deben venir del mismo origen.
  api.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const origin = req.headers.origin;
    if (origin) {
      try {
        if (new URL(origin).host !== req.headers.host) throw new Error();
      } catch {
        return next(new HttpError(403, 'Origen no permitido.'));
      }
    }
    next();
  });

  function startSession(req, res, user) {
    const token = newToken();
    db.createSession(hashToken(token), user.id, Date.now() + SESSION_TTL);
    res.append('Set-Cookie', cookieString(SESSION_COOKIE, token, { maxAge: SESSION_TTL, secure: req.secure }));
    return { name: user.username, guest: false, userId: user.id };
  }

  const wrap = (fn) => async (req, res, next) => {
    try {
      const out = await fn(req, res);
      if (out !== undefined) res.json(out);
    } catch (err) {
      next(err);
    }
  };

  api.post(
    '/register',
    wrap(async (req, res) => {
      if (!registerLimit(req.ip)) throw new HttpError(429, 'Demasiados registros desde esta conexión. Inténtalo más tarde.');
      const { username, password } = req.body ?? {};
      const problem = validateCredentials(username, password);
      if (problem) throw new HttpError(400, problem);
      if (db.userByName(username)) throw new HttpError(409, 'Ese nombre de usuario ya existe.');
      const user = db.createUser(username, await hashPassword(password));
      return { me: startSession(req, res, user) };
    }),
  );

  api.post(
    '/login',
    wrap(async (req, res) => {
      if (!authLimit(req.ip)) throw new HttpError(429, 'Demasiados intentos. Espera unos minutos.');
      const { username, password } = req.body ?? {};
      const user = typeof username === 'string' ? db.userByName(username) : null;
      const ok = user ? await verifyPassword(password ?? '', user.pass_hash) : false;
      if (!ok) throw new HttpError(401, 'Usuario o contraseña incorrectos.');
      db.touchUser(user.id);
      return { me: startSession(req, res, user) };
    }),
  );

  api.post(
    '/logout',
    wrap(async (req, res) => {
      const sid = req.cookies[SESSION_COOKIE];
      if (sid) db.deleteSession(hashToken(sid));
      res.append('Set-Cookie', cookieString(SESSION_COOKIE, '', { maxAge: 0, secure: req.secure }));
      const gidIdentity = identityFromCookies(db, { [GUEST_COOKIE]: req.cookies[GUEST_COOKIE] });
      return { me: gidIdentity ? publicMe(gidIdentity) : null };
    }),
  );

  api.get(
    '/me',
    wrap(async (req) => {
      const me = publicMe(req.identity);
      if (!me.guest) {
        me.ratings = publicRatings(db.ratingsOf(me.userId));
        me.avatar = avatarOf(db.userById(me.userId));
      }
      return { me };
    }),
  );

  api.get('/avatars', (req, res) => res.json({ icons: AVATARS, colors: AVATAR_COLORS }));

  api.post(
    '/me/avatar',
    wrap(async (req) => {
      if (req.identity.guest) throw new HttpError(401, 'Inicia sesión para cambiar tu avatar.');
      try {
        return { avatar: social.setAvatar(req.identity.userId, req.body?.icon, req.body?.color) };
      } catch (err) {
        if (err instanceof SocialError) throw new HttpError(400, err.message);
        throw err;
      }
    }),
  );

  api.get(
    '/luna',
    wrap(async (req) => {
      if (!luna) throw new HttpError(404, 'Luna no está disponible.');
      return { luna: luna.summary(req.identity) };
    }),
  );

  api.get(
    '/leaderboard',
    wrap(async (req) => {
      const cat = CATEGORIES.includes(req.query.cat) ? req.query.cat : 'blitz';
      const rows = db.leaderboard(cat, 100).map((r, i) => ({
        rank: i + 1,
        username: r.username,
        rating: Math.round(r.rating),
        games: r.games,
        wins: r.wins,
        losses: r.losses,
        draws: r.draws,
      }));
      return { category: cat, players: rows };
    }),
  );

  function gameRow(g, uid) {
    const color = g.white_id === uid ? 'white' : 'black';
    return {
      id: g.id,
      color,
      white: { name: g.white_name, rating: g.white_rating, diff: g.white_diff },
      black: { name: g.black_name, rating: g.black_rating, diff: g.black_diff },
      rated: !!g.rated,
      category: g.category,
      tc: g.tc,
      result: g.result,
      reason: g.reason,
      plies: g.plies,
      endedAt: g.ended_at,
    };
  }

  api.get(
    '/users/:name',
    wrap(async (req) => {
      const user = db.userByName(req.params.name);
      if (!user) throw new HttpError(404, 'Jugador no encontrado.');
      return {
        user: {
          username: user.username,
          userId: user.id,
          avatar: avatarOf(user),
          relation: social ? social.relation(req.identity.userId, user.id) : 'none',
          createdAt: user.created_at,
          lastSeen: user.last_seen,
          ratings: publicRatings(db.ratingsOf(user.id)),
          stats: db.statsOf(user.id),
        },
        games: db.gamesOf(user.id, { limit: 20 }).map((g) => gameRow(g, user.id)),
      };
    }),
  );

  api.get(
    '/users/:name/games',
    wrap(async (req) => {
      const user = db.userByName(req.params.name);
      if (!user) throw new HttpError(404, 'Jugador no encontrado.');
      const before = Number(req.query.before) || Number.MAX_SAFE_INTEGER;
      return { games: db.gamesOf(user.id, { before, limit: 20 }).map((g) => gameRow(g, user.id)) };
    }),
  );

  api.get(
    '/games/:id',
    wrap(async (req) => {
      const g = db.getGame(req.params.id);
      if (!g) throw new HttpError(404, 'Partida no encontrada.');
      return {
        game: {
          id: g.id,
          white: { name: g.white_name, rating: g.white_rating, diff: g.white_diff, registered: g.white_id != null },
          black: { name: g.black_name, rating: g.black_rating, diff: g.black_diff, registered: g.black_id != null },
          rated: !!g.rated,
          category: g.category,
          tc: g.tc,
          result: g.result,
          reason: g.reason,
          moves: g.moves ? g.moves.split(' ') : [],
          pgn: g.pgn,
          startedAt: g.started_at,
          endedAt: g.ended_at,
        },
      };
    }),
  );

  api.get('/games/:id/pgn', (req, res, next) => {
    const g = db.getGame(req.params.id);
    if (!g) return next(new HttpError(404, 'Partida no encontrada.'));
    res.type('application/x-chess-pgn');
    res.attachment(`jaque-${g.id}.pgn`);
    res.send(g.pgn + '\n');
  });

  api.use((req, res, next) => next(new HttpError(404, 'Ruta no encontrada.')));

  // eslint-disable-next-line no-unused-vars
  api.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') err = new HttpError(400, 'JSON inválido.');
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Error interno del servidor.' : err.message });
  });

  return api;
}
