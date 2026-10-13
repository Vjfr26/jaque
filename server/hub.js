// Coordinación en tiempo real: conexiones, cola de emparejamiento, desafíos,
// partidas activas, espectadores y estadísticas del lobby.
import { randomBytes } from 'node:crypto';
import { ABORT_REASONS, Game, GameError } from './game.js';
import { rateLimiter } from './auth.js';
import { ratePair, isProvisional } from './glicko.js';
import { LunaError } from './luna.js';
import { SocialError, avatarOf } from './social.js';
import { categoryOf, parseTc } from '../shared/tc.js';

const ID_CHARS = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newId(len = 8) {
  let s = '';
  for (const b of randomBytes(len)) s += ID_CHARS[b % ID_CHARS.length];
  return s;
}

const ENDED_TTL = 10 * 60_000; // tiempo que una partida terminada sigue en memoria (revancha, espectadores)
const CHALLENGE_GRACE = 30_000; // el desafío se borra si su creador sigue desconectado tras este tiempo
const CHALLENGE_TTL = 60 * 60_000;
const LOBBY_INTERVAL = 2000;
const EVENTS_PER_SECOND = 20;

/** Margen de rating aceptado en la cola: crece con la espera. */
export const seekRange = (waitMs) => Math.min(1000, 150 + 25 * (waitMs / 1000));

const room = (id) => `game:${id}`;
const userError = (fn) => {
  try {
    return fn();
  } catch (err) {
    throw new GameError(err.message);
  }
};

export function createHub(io, { db, luna = null, social = null, site = 'Jaque', log = console }) {
  const lunaReports = rateLimiter({ max: 40, windowMs: 3_600_000 });
  const chatLimit = rateLimiter({ max: 12, windowMs: 10_000 });
  const games = new Map(); // id -> Game
  const active = new Map(); // identityId -> gameId (partida en juego)
  const conns = new Map(); // identityId -> Set<socket>
  const seeks = new Map(); // identityId -> seek
  const challenges = new Map(); // id -> desafío

  const socketsOf = (identityId) => conns.get(identityId) ?? new Set();
  const sendTo = (identityId, event, payload) => {
    for (const s of socketsOf(identityId)) s.emit(event, payload);
  };
  const identityOf = (p) => ({ id: p.id, userId: p.userId, name: p.name, guest: p.guest });

  function playerInfo(identity, category) {
    const info = { ...identityOf(identity), rating: null, rd: null, provisional: false, avatar: null };
    if (identity.userId) info.avatar = avatarOf(db.userById(identity.userId));
    if (identity.userId && category !== 'unlimited') {
      const r = db.getRating(identity.userId, category);
      Object.assign(info, { rating: r.rating, rd: r.rd, provisional: isProvisional(r.rd) });
    }
    return info;
  }

  // ---- Partidas ----------------------------------------------------------------

  function createGame({ white, black, tc, rated }) {
    const category = categoryOf(tc);
    const id = newId();
    const game = new Game({
      id,
      white: playerInfo(white, category),
      black: playerInfo(black, category),
      tc,
      rated: rated && !!tc && !white.guest && !black.guest,
      category,
      hooks: {
        emit: (event, payload) => io.to(room(id)).emit(event, payload),
        onEnd: finishGame,
        onRematch: rematch,
      },
    });
    games.set(id, game);
    for (const p of [white, black]) {
      active.set(p.id, id);
      seeks.delete(p.id);
    }
    lobbySoon();
    notifyFriends(white.userId);
    notifyFriends(black.userId);
    return game;
  }

  function finishGame(g) {
    notifyFriends(g.players.white.userId);
    notifyFriends(g.players.black.userId);
    for (const c of ['white', 'black']) {
      if (active.get(g.players[c].id) === g.id) active.delete(g.players[c].id);
    }
    setTimeout(() => {
      if (games.get(g.id) === g) games.delete(g.id);
    }, ENDED_TTL).unref();
    lobbySoon();
    if (ABORT_REASONS.has(g.reason)) return {};

    const W = g.players.white;
    const B = g.players.black;
    let extra = {};
    try {
      db.transaction(() => {
        let diff = { white: null, black: null };
        let newRatings = null;
        if (g.rated && W.userId && B.userId) {
          const now = Date.now();
          const rw = db.getRating(W.userId, g.category, now);
          const rb = db.getRating(B.userId, g.category, now);
          const score = g.result === '1-0' ? 1 : g.result === '0-1' ? 0 : 0.5;
          const next = ratePair(rw, rb, score);
          const record = (old, nu, s) => ({
            ...nu,
            games: old.games + 1,
            wins: old.wins + Number(s === 1),
            losses: old.losses + Number(s === 0),
            draws: old.draws + Number(s === 0.5),
            peak: Math.max(old.peak, nu.rating),
          });
          db.saveRating(W.userId, g.category, record(rw, next.white, score), now);
          db.saveRating(B.userId, g.category, record(rb, next.black, 1 - score), now);
          diff = {
            white: Math.round(next.white.rating) - Math.round(rw.rating),
            black: Math.round(next.black.rating) - Math.round(rb.rating),
          };
          newRatings = {
            white: { rating: Math.round(next.white.rating), provisional: isProvisional(next.white.rd) },
            black: { rating: Math.round(next.black.rating), provisional: isProvisional(next.black.rd) },
          };
        }
        db.saveGame({
          id: g.id,
          white_id: W.userId,
          black_id: B.userId,
          white_name: W.name,
          black_name: B.name,
          white_rating: W.rating == null ? null : Math.round(W.rating),
          black_rating: B.rating == null ? null : Math.round(B.rating),
          white_diff: diff.white,
          black_diff: diff.black,
          rated: g.rated,
          category: g.category,
          tc: g.tc?.key ?? null,
          result: g.result,
          reason: g.reason,
          moves: g.moves.join(' '),
          pgn: g.pgn({ site }),
          started_at: g.startedAt,
          ended_at: g.endedAt,
        });
        extra = { ratingDiff: newRatings ? diff : null, newRatings };
      });
    } catch (err) {
      log.error('Error al guardar la partida', g.id, err);
    }
    // Luna aprende de todas las partidas online (resultado verificado por el servidor).
    try {
      luna?.learnFromOnline(g.moves, g.result);
    } catch (err) {
      log.error('Luna no pudo aprender de la partida', g.id, err);
    }
    return extra;
  }

  function rematch(g) {
    const w = g.players.white;
    const b = g.players.black;
    if (active.has(w.id) || active.has(b.id)) throw new GameError('Uno de los jugadores ya está en otra partida.');
    if (socketsOf(w.id).size === 0 || socketsOf(b.id).size === 0) throw new GameError('Tu rival se ha ido.');
    return createGame({ white: identityOf(b), black: identityOf(w), tc: g.tc, rated: g.rated }).id;
  }

  // ---- Cola de emparejamiento --------------------------------------------------

  function addSeek(socket, data) {
    const me = socket.data.identity;
    if (active.has(me.id)) throw new GameError('Ya estás jugando una partida.');
    const tc = userError(() => parseTc(data?.tc));
    if (!tc) throw new GameError('Las partidas de la cola necesitan reloj.');
    const rated = !!data?.rated;
    if (rated && me.guest) throw new GameError('Inicia sesión para jugar partidas clasificatorias.');
    const category = categoryOf(tc);
    const rating = me.userId ? db.getRating(me.userId, category).rating : 1500;
    seeks.set(me.id, { identity: me, socketId: socket.id, tc, rated, rating, createdAt: Date.now() });
    notifyFriends(me.userId);
    pair();
    lobbySoon();
  }

  function pair(now = Date.now()) {
    const list = [...seeks.values()].sort((a, b) => a.createdAt - b.createdAt);
    const used = new Set();
    for (const a of list) {
      if (used.has(a)) continue;
      let best = null;
      let bestDiff = Infinity;
      for (const b of list) {
        if (b === a || used.has(b) || b.tc.key !== a.tc.key || b.rated !== a.rated) continue;
        const diff = Math.abs(a.rating - b.rating);
        if (a.rated && diff > Math.max(seekRange(now - a.createdAt), seekRange(now - b.createdAt))) continue;
        if (diff < bestDiff) {
          best = b;
          bestDiff = diff;
        }
      }
      if (!best) continue;
      used.add(a);
      used.add(best);
      const aWhite = Math.random() < 0.5;
      const game = createGame({
        white: aWhite ? a.identity : best.identity,
        black: aWhite ? best.identity : a.identity,
        tc: a.tc,
        rated: a.rated,
      });
      sendTo(a.identity.id, 'seek:matched', { gameId: game.id });
      sendTo(best.identity.id, 'seek:matched', { gameId: game.id });
    }
  }

  // ---- Desafíos (jugar con un amigo) -------------------------------------------

  function challengeInfo(c) {
    const category = categoryOf(c.tc);
    let rating = null;
    if (c.creator.userId && category !== 'unlimited') rating = Math.round(db.getRating(c.creator.userId, category).rating);
    return {
      id: c.id,
      creator: { name: c.creator.name, guest: c.creator.guest, rating, avatar: c.creator.userId ? avatarOf(db.userById(c.creator.userId)) : null },
      tc: c.tc,
      rated: c.rated,
      color: c.color,
      category,
    };
  }

  function createChallenge(socket, data) {
    const me = socket.data.identity;
    if (active.has(me.id)) throw new GameError('Ya estás jugando una partida.');
    const tc = userError(() => parseTc(data?.tc));
    const rated = !!data?.rated && !!tc;
    if (rated && me.guest) throw new GameError('Inicia sesión para jugar partidas clasificatorias.');
    const color = ['white', 'black'].includes(data?.color) ? data.color : 'random';
    for (const [id, c] of challenges) if (c.creator.id === me.id) challenges.delete(id);
    const id = newId();
    challenges.set(id, { id, creator: me, tc, rated, color, createdAt: Date.now(), invitee: null });
    return { id };
  }

  function acceptChallenge(socket, id) {
    const me = socket.data.identity;
    const c = challenges.get(id);
    if (!c) throw new GameError('El desafío ya no existe.');
    if (c.creator.id === me.id) throw new GameError('No puedes aceptar tu propio desafío.');
    if (c.rated && me.guest) throw new GameError('Inicia sesión para aceptar un desafío clasificatorio.');
    if (active.has(me.id) || active.has(c.creator.id)) throw new GameError('Uno de los jugadores ya está en otra partida.');
    if (socketsOf(c.creator.id).size === 0) {
      challenges.delete(id);
      throw new GameError('El creador del desafío se ha desconectado.');
    }
    challenges.delete(id);
    const creatorWhite = c.color === 'white' || (c.color === 'random' && Math.random() < 0.5);
    const game = createGame({
      white: creatorWhite ? c.creator : me,
      black: creatorWhite ? me : c.creator,
      tc: c.tc,
      rated: c.rated,
    });
    sendTo(c.creator.id, 'challenge:accepted', { id, gameId: game.id });
    return { gameId: game.id };
  }

  function cancelChallenge(socket, id) {
    const c = challenges.get(id);
    if (c && c.creator.id === socket.data.identity.id) {
      challenges.delete(id);
      if (c.invitee) sendTo(c.invitee, 'challenge:cancelled', { id });
    }
  }

  // ---- Amigos: actividad en tiempo real ----------------------------------------------

  function activityOf(userId) {
    const key = `u:${userId}`;
    const g = games.get(active.get(key));
    if (g?.playing) {
      const color = g.colorOf(key);
      const opp = g.players[color === 'white' ? 'black' : 'white'];
      return { state: 'playing', gameId: g.id, tc: g.tc?.key ?? null, rated: g.rated, opponent: opp.name };
    }
    const s = seeks.get(key);
    if (s) return { state: 'seeking', tc: s.tc.key, rated: s.rated };
    if (conns.has(key)) return { state: 'online' };
    return { state: 'offline', lastSeen: db.userById(userId)?.last_seen ?? null };
  }

  const pendingNotify = new Map();
  /** Avisa a los amigos de un usuario de su actividad (agrupando cambios seguidos). */
  function notifyFriends(userId) {
    if (!social || !userId || pendingNotify.has(userId)) return;
    const t = setTimeout(() => {
      pendingNotify.delete(userId);
      const activity = activityOf(userId);
      for (const fid of social.friendIds(userId)) sendTo(`u:${fid}`, 'friends:activity', { userId, activity });
    }, 200);
    t.unref?.();
    pendingNotify.set(userId, t);
  }

  function publicUser(userId) {
    const u = db.userById(userId);
    return { userId, username: u.username, avatar: avatarOf(u) };
  }

  const socialCall = (fn) => {
    try {
      return fn();
    } catch (err) {
      if (err instanceof SocialError) throw new GameError(err.message);
      throw err;
    }
  };

  // ---- Lobby -------------------------------------------------------------------

  function lobbyStats() {
    const seekCounts = {};
    for (const s of seeks.values()) {
      const k = s.tc.key;
      seekCounts[k] = (seekCounts[k] ?? 0) + 1;
    }
    const live = [];
    for (const g of games.values()) {
      if (!g.playing || g.ply < 2) continue;
      const w = g.players.white.rating ?? 1400;
      const b = g.players.black.rating ?? 1400;
      live.push({
        id: g.id,
        white: g.publicPlayer('white'),
        black: g.publicPlayer('black'),
        tc: g.tc?.key ?? null,
        rated: g.rated,
        fen: g.chess.fen(),
        lastMove: g.moves.at(-1) ?? null,
        score: (w + b) / 2,
      });
    }
    live.sort((a, b) => b.score - a.score);
    let playing = 0;
    for (const g of games.values()) if (g.playing) playing++;
    return { online: conns.size, playing, seeks: seekCounts, live: live.slice(0, 6) };
  }

  let lobbyTimer = null;
  function lobbySoon() {
    if (lobbyTimer) return;
    lobbyTimer = setTimeout(() => {
      lobbyTimer = null;
      io.to('lobby').emit('lobby:stats', lobbyStats());
    }, 250);
    lobbyTimer.unref?.();
  }

  const intervals = [
    setInterval(() => pair(), 1000),
    setInterval(() => io.to('lobby').emit('lobby:stats', lobbyStats()), LOBBY_INTERVAL),
    setInterval(() => {
      const now = Date.now();
      for (const [id, c] of challenges) if (now - c.createdAt > CHALLENGE_TTL) challenges.delete(id);
    }, 60_000),
  ];
  for (const t of intervals) t.unref();

  // ---- Sockets -----------------------------------------------------------------

  function gameFor(socket, id) {
    const game = games.get(id);
    if (!game) throw new GameError('Partida no encontrada.');
    const color = game.colorOf(socket.data.identity.id);
    if (!color) throw new GameError('No juegas esta partida.');
    return { game, color };
  }

  function stateFor(game, socket) {
    return { ...game.toJSON(), you: game.colorOf(socket.data.identity.id) };
  }

  io.on('connection', (socket) => {
    const me = socket.data.identity;
    socket.data.games = new Set();
    const firstSocket = !conns.has(me.id);
    if (firstSocket) conns.set(me.id, new Set());
    conns.get(me.id).add(socket);
    lobbySoon();
    if (firstSocket) notifyFriends(me.userId);

    socket.emit('me', {
      identity: { name: me.name, guest: me.guest, userId: me.userId },
      activeGame: active.get(me.id) ?? null,
    });

    // Limitador de eventos por socket.
    let windowStart = Date.now();
    let count = 0;
    const allow = () => {
      const now = Date.now();
      if (now - windowStart > 1000) {
        windowStart = now;
        count = 0;
      }
      return ++count <= EVENTS_PER_SECOND;
    };

    const on = (event, handler) => {
      socket.on(event, (...args) => {
        const ack = typeof args.at(-1) === 'function' ? args.pop() : null;
        if (!allow()) return ack?.({ error: 'Demasiadas peticiones, espera un momento.' });
        try {
          const res = handler(...args);
          ack?.({ ok: true, ...(res ?? {}) });
        } catch (err) {
          if (!(err instanceof GameError)) log.error(`Error en ${event}:`, err);
          ack?.({ error: err instanceof GameError ? err.message : 'Error interno del servidor.' });
        }
      });
    };

    on('lobby:subscribe', () => {
      socket.join('lobby');
      return { stats: lobbyStats() };
    });
    on('lobby:unsubscribe', () => {
      socket.leave('lobby');
    });

    on('seek', (data) => addSeek(socket, data));
    on('seek:cancel', () => {
      if (seeks.delete(me.id)) notifyFriends(me.userId);
      lobbySoon();
    });

    on('challenge:create', (data) => createChallenge(socket, data));
    on('challenge:get', (id) => {
      const c = challenges.get(id);
      if (!c) throw new GameError('El desafío ya no existe o ha caducado.');
      return { challenge: challengeInfo(c), mine: c.creator.id === me.id };
    });
    on('challenge:accept', (id) => acceptChallenge(socket, id));
    on('challenge:cancel', (id) => cancelChallenge(socket, id));

    // ---- Amigos y chat ----
    const requireUser = () => {
      if (!me.userId || !social) throw new GameError('Crea una cuenta o inicia sesión para tener amigos.');
      return me.userId;
    };
    on('friends:list', () => {
      const uid = requireUser();
      const data = social.overview(uid);
      for (const f of data.friends) f.activity = activityOf(f.userId);
      return data;
    });
    on('friends:request', (username) => {
      const uid = requireUser();
      const res = socialCall(() => social.request(uid, username));
      const other = res.user.userId;
      if (res.accepted) {
        sendTo(`u:${other}`, 'friends:accepted', { user: publicUser(uid), activity: activityOf(uid) });
        res.activity = activityOf(other);
      } else {
        sendTo(`u:${other}`, 'friends:request', { user: publicUser(uid) });
      }
      return res;
    });
    on('friends:respond', (data) => {
      const uid = requireUser();
      const other = Number(data?.userId);
      const res = socialCall(() => social.respond(uid, other, !!data?.accept));
      if (res.accepted) {
        sendTo(`u:${other}`, 'friends:accepted', { user: publicUser(uid), activity: activityOf(uid) });
        res.user = { ...publicUser(other), activity: activityOf(other) };
      }
      return res;
    });
    on('friends:remove', (userId) => {
      const uid = requireUser();
      social.remove(uid, Number(userId));
      sendTo(`u:${Number(userId)}`, 'friends:removed', { userId: uid });
    });
    on('chat:history', (data) => {
      const uid = requireUser();
      return { messages: socialCall(() => social.history(uid, Number(data?.with), { before: Number(data?.before) || undefined })) };
    });
    on('chat:send', (data) => {
      const uid = requireUser();
      if (!chatLimit(me.id)) throw new GameError('Vas muy rápido: espera unos segundos.');
      const message = socialCall(() => social.send(uid, Number(data?.to), data?.body));
      const payload = { message, from: publicUser(uid) };
      sendTo(`u:${message.to}`, 'chat:message', payload);
      for (const s of socketsOf(me.id)) if (s !== socket) s.emit('chat:message', payload);
      return { message };
    });
    on('chat:read', (data) => {
      const uid = requireUser();
      social.markRead(uid, Number(data?.with));
    });
    on('friends:invite', (data) => {
      const uid = requireUser();
      const fid = Number(data?.userId);
      if (!social.areFriends(uid, fid)) throw new GameError('Solo puedes retar a tus amigos.');
      if (!conns.has(`u:${fid}`)) throw new GameError('Tu amigo no está conectado ahora mismo.');
      if (active.has(`u:${fid}`)) throw new GameError('Tu amigo está jugando otra partida.');
      const { id } = createChallenge(socket, data);
      const c = challenges.get(id);
      c.invitee = `u:${fid}`;
      sendTo(c.invitee, 'challenge:invite', { ...challengeInfo(c), from: publicUser(uid) });
      return { id };
    });
    on('challenge:decline', (id) => {
      const c = challenges.get(id);
      if (!c || c.invitee !== me.id) return;
      challenges.delete(id);
      sendTo(c.creator.id, 'challenge:declined', { id, by: me.name });
    });

    on('luna:advice', (fen) => {
      if (!luna) return { moves: [] };
      if (typeof fen !== 'string' || fen.length > 100) throw new GameError('Posición no válida.');
      return { moves: luna.advice(fen) };
    });
    on('luna:report', (data) => {
      if (!luna) throw new GameError('Luna no está disponible.');
      if (!lunaReports(me.id)) throw new GameError('Demasiadas partidas seguidas; Luna aprenderá de las siguientes más tarde.');
      try {
        return luna.report(me, data ?? {});
      } catch (err) {
        if (err instanceof LunaError) throw new GameError(err.message);
        throw err;
      }
    });

    on('game:watch', (id) => {
      const game = games.get(id);
      if (!game) return { notFound: true };
      const color = game.colorOf(me.id);
      socket.join(room(id));
      socket.data.games.add(id);
      game.attach(socket.id, color);
      return { state: stateFor(game, socket) };
    });
    on('game:unwatch', (id) => {
      const game = games.get(id);
      socket.leave(room(id));
      socket.data.games.delete(id);
      game?.detach(socket.id);
    });
    on('game:move', (data) => {
      const { game, color } = gameFor(socket, data?.id);
      try {
        game.move(color, data.uci, data.ply);
      } catch (err) {
        if (err instanceof GameError) return { rejected: err.message, state: stateFor(game, socket) };
        throw err;
      }
    });
    on('game:resign', (id) => {
      const { game, color } = gameFor(socket, id);
      game.resign(color);
    });
    on('game:abort', (id) => {
      const { game, color } = gameFor(socket, id);
      game.abort(color);
    });
    on('game:draw', (data) => {
      const { game, color } = gameFor(socket, data?.id);
      if (data.action === 'offer') game.offerDraw(color);
      else game.answerDraw(color, data.action === 'accept');
    });
    on('game:claim', (id) => {
      const { game, color } = gameFor(socket, id);
      game.claimVictory(color);
    });
    on('game:rematch', (data) => {
      const { game, color } = gameFor(socket, data?.id);
      if (data.action === 'decline') game.declineRematch(color);
      else game.offerRematch(color);
    });

    socket.on('disconnect', () => {
      for (const id of socket.data.games) games.get(id)?.detach(socket.id);
      const seek = seeks.get(me.id);
      if (seek?.socketId === socket.id) seeks.delete(me.id);
      const set = conns.get(me.id);
      set?.delete(socket);
      if (set && set.size === 0) {
        conns.delete(me.id);
        if (me.userId) db.touchUser(me.userId);
        setTimeout(() => {
          if (conns.has(me.id)) return;
          for (const [id, c] of challenges) if (c.creator.id === me.id) challenges.delete(id);
        }, CHALLENGE_GRACE).unref();
      }
      lobbySoon();
      notifyFriends(me.userId);
    });
  });

  return {
    games,
    lobbyStats,
    pair,
    /** Cancela las partidas en juego (apagado del servidor). */
    shutdown() {
      for (const t of intervals) clearInterval(t);
      clearTimeout(lobbyTimer);
      for (const g of games.values()) {
        if (g.playing) g.end(null, 'shutdown');
        g.dispose();
      }
    },
  };
}
