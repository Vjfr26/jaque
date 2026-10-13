// Luna: la IA de Jaque. Piensa con Stockfish (en el navegador) y guarda aquí, en el
// servidor, su memoria: qué jugadas se hicieron en cada posición y con qué resultado.
// Aprende de sus propias partidas y de todas las partidas online del sitio.
import { Chess } from 'chess.js';
import { CATEGORIES } from '../shared/tc.js';
import { PROVISIONAL_RD, isProvisional, rate } from './glicko.js';

export const LUNA_LEVELS = 8;
/** Rating inicial de cada nivel (estimación; se corrige con las partidas). */
export const LEVEL_ESTIMATES = [null, 600, 900, 1200, 1500, 1800, 2100, 2400, 2700];
/** Solo se memorizan las primeras jugadas: es donde las posiciones se repiten. */
export const LEARN_PLIES = 30;
/** Peso de las partidas propias de Luna frente a las partidas online entre personas. */
export const OWN_GAME_WEIGHT = 1.5;

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const RESULTS = new Set(['1-0', '0-1', '1/2-1/2']);
const RULE_DRAWS = new Set(['stalemate', 'insufficient', 'repetition', 'fifty']);

export const posKey = (fen) => String(fen).split(' ').slice(0, 4).join(' ');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS luna_memory (
  pos         TEXT NOT NULL,
  move        TEXT NOT NULL,
  n           REAL NOT NULL,   -- partidas (ponderadas) en las que se jugó
  pts         REAL NOT NULL,   -- puntos que obtuvo el bando que hizo la jugada
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (pos, move)
);
CREATE TABLE IF NOT EXISTS luna_levels (
  level   INTEGER PRIMARY KEY,
  rating  REAL NOT NULL,
  rd      REAL NOT NULL,
  vol     REAL NOT NULL,
  games   INTEGER NOT NULL DEFAULT 0,
  wins    INTEGER NOT NULL DEFAULT 0,
  draws   INTEGER NOT NULL DEFAULT 0,
  losses  INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS luna_stats (
  key    TEXT PRIMARY KEY,
  value  INTEGER NOT NULL
);
`;

export class LunaError extends Error {}

function replay(moves) {
  const c = new Chess();
  for (const uci of moves) {
    if (typeof uci !== 'string' || !UCI_RE.test(uci)) throw new LunaError('Jugada no válida en el informe.');
    try {
      c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      throw new LunaError('El informe contiene una jugada ilegal.');
    }
  }
  return c;
}

export function createLuna(db, { now = () => Date.now() } = {}) {
  const raw = db.raw;
  raw.exec(SCHEMA);
  const seed = raw.prepare('INSERT OR IGNORE INTO luna_levels (level, rating, rd, vol) VALUES (?, ?, 200, 0.06)');
  for (let l = 1; l <= LUNA_LEVELS; l++) seed.run(l, LEVEL_ESTIMATES[l]);

  const q = {
    upsert: raw.prepare(`
      INSERT INTO luna_memory (pos, move, n, pts, updated_at) VALUES ($pos, $move, $n, $pts, $t)
      ON CONFLICT (pos, move) DO UPDATE SET n = n + excluded.n, pts = pts + excluded.pts, updated_at = excluded.updated_at`),
    advice: raw.prepare('SELECT move, n, pts FROM luna_memory WHERE pos = ? ORDER BY n DESC LIMIT 12'),
    countMoves: raw.prepare('SELECT count(*) AS n FROM luna_memory'),
    countPositions: raw.prepare('SELECT count(DISTINCT pos) AS n FROM luna_memory'),
    level: raw.prepare('SELECT * FROM luna_levels WHERE level = ?'),
    levels: raw.prepare('SELECT * FROM luna_levels ORDER BY level'),
    saveLevel: raw.prepare(
      'UPDATE luna_levels SET rating = $rating, rd = $rd, vol = $vol, games = $games, wins = $wins, draws = $draws, losses = $losses WHERE level = $level',
    ),
    bump: raw.prepare('INSERT INTO luna_stats (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = value + excluded.value'),
    stats: raw.prepare('SELECT key, value FROM luna_stats'),
  };

  const bump = (key, by = 1) => q.bump.run(key, by);

  /**
   * Memoriza las primeras jugadas de una partida terminada.
   * Devuelve cuántas combinaciones (posición, jugada) nuevas ha aprendido.
   */
  function learnFromGame({ moves, result, weight = 1 }) {
    if (!RESULTS.has(result) || !Array.isArray(moves) || moves.length < 2) return 0;
    const whitePts = result === '1-0' ? 1 : result === '0-1' ? 0 : 0.5;
    const before = q.countMoves.get().n;
    const t = now();
    const c = new Chess();
    db.transaction(() => {
      for (const uci of moves.slice(0, LEARN_PLIES)) {
        const pos = posKey(c.fen());
        const mover = c.turn();
        const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
        const pts = mover === 'w' ? whitePts : 1 - whitePts;
        q.upsert.run({ $pos: pos, $move: m.lan, $n: weight, $pts: pts * weight, $t: t });
      }
    });
    return q.countMoves.get().n - before;
  }

  /** Lo que Luna recuerda de una posición: [{ move, n, score }] (score = puntos medios del que mueve). */
  function advice(fen) {
    return q.advice.all(posKey(fen)).map((r) => ({
      move: r.move,
      n: Math.round(r.n * 10) / 10,
      score: r.n > 0 ? Math.round((r.pts / r.n) * 1000) / 1000 : 0.5,
    }));
  }

  /** Rating establecido del jugador (la categoría con más partidas), para medir los niveles de Luna. */
  function anchorRating(userId) {
    if (!userId) return null;
    let best = null;
    for (const cat of CATEGORIES) {
      const r = db.getRating(userId, cat);
      if (r.games > 0 && r.rd <= PROVISIONAL_RD && (!best || r.games > best.games)) best = r;
    }
    return best;
  }

  /** Comprueba que el informe de una partida contra Luna es coherente. */
  function validate({ moves, result, reason, lunaColor, level }) {
    if (!Array.isArray(moves) || moves.length < 4 || moves.length > 600) throw new LunaError('Partida demasiado corta para aprender.');
    if (!RESULTS.has(result)) throw new LunaError('Resultado no válido.');
    if (lunaColor !== 'white' && lunaColor !== 'black') throw new LunaError('Color de Luna no válido.');
    if (!Number.isInteger(level) || level < 1 || level > LUNA_LEVELS) throw new LunaError('Nivel no válido.');
    const c = replay(moves);
    const lunaWins = (lunaColor === 'white' && result === '1-0') || (lunaColor === 'black' && result === '0-1');
    if (c.isCheckmate()) {
      const winner = c.turn() === 'w' ? '0-1' : '1-0';
      if (result !== winner || reason !== 'mate') throw new LunaError('El resultado no coincide con el mate.');
    } else if (c.isGameOver()) {
      if (result !== '1/2-1/2' || !RULE_DRAWS.has(reason)) throw new LunaError('La posición final es de tablas.');
    } else if (reason !== 'resign' || !lunaWins) {
      // Contra Luna solo se puede abandonar (Luna nunca abandona).
      throw new LunaError('La partida no había terminado.');
    }
    return c;
  }

  /** Informe de una partida contra Luna: aprende de ella y actualiza el rating del nivel. */
  function report(identity, data) {
    validate(data);
    const { moves, result, lunaColor, level } = data;
    const learned = learnFromGame({ moves, result, weight: OWN_GAME_WEIGHT });
    const lunaScore = result === '1/2-1/2' ? 0.5 : (lunaColor === 'white') === (result === '1-0') ? 1 : 0;
    bump('games');
    bump(lunaScore === 1 ? 'wins' : lunaScore === 0 ? 'losses' : 'draws');

    let levelInfo = null;
    const anchor = anchorRating(identity?.userId);
    const row = q.level.get(level);
    if (anchor) {
      const next = rate(row, [{ opponent: anchor, score: lunaScore }]);
      const saved = {
        $level: level,
        $rating: next.rating,
        $rd: next.rd,
        $vol: next.vol,
        $games: row.games + 1,
        $wins: row.wins + Number(lunaScore === 1),
        $draws: row.draws + Number(lunaScore === 0.5),
        $losses: row.losses + Number(lunaScore === 0),
      };
      q.saveLevel.run(saved);
      levelInfo = { level, rating: Math.round(next.rating), games: saved.$games, measured: true };
    } else {
      levelInfo = { level, rating: Math.round(row.rating), games: row.games, measured: false };
    }
    return { learned, positions: q.countPositions.get().n, level: levelInfo };
  }

  /** Resumen público de Luna: memoria, récord y rating de cada nivel. */
  function summary(identity) {
    const s = Object.fromEntries(q.stats.all().map((r) => [r.key, r.value]));
    const anchor = anchorRating(identity?.userId);
    return {
      games: s.games ?? 0,
      wins: s.wins ?? 0,
      draws: s.draws ?? 0,
      losses: s.losses ?? 0,
      onlineGames: s.online_games ?? 0,
      positions: q.countPositions.get().n,
      moves: q.countMoves.get().n,
      levels: q.levels.all().map((r) => ({
        level: r.level,
        rating: Math.round(r.rating),
        rd: Math.round(r.rd),
        games: r.games,
        provisional: isProvisional(r.rd),
      })),
      you: anchor ? { rating: Math.round(anchor.rating) } : null,
    };
  }

  /** Aprende de una partida online terminada (resultado verificado por el servidor). */
  function learnFromOnline(moves, result) {
    const learned = learnFromGame({ moves, result, weight: 1 });
    bump('online_games');
    return learned;
  }

  return { learnFromGame, learnFromOnline, advice, report, summary, validate };
}
