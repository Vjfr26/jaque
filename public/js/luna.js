// Luna, la IA de Jaque: piensa con Stockfish y elige entre las mejores jugadas
// usando su memoria (guardada en el servidor), que crece con cada partida.
import { Chess } from '/vendor/chess.js';
import { getEngine } from './engine.js';
import { api, request } from './net.js';
import { on, store } from './store.js';
import { t } from './i18n.js';

/**
 * Niveles de Luna: profundidad y tiempo de cálculo, número de candidatas,
 * "ruido" en centipeones (cuanto más, más se equivoca) y probabilidad de jugada al azar.
 * `elo` es la estimación inicial; el servidor la corrige con partidas reales.
 */
export const LUNA_LEVELS = [
  null,
  { depth: 1, movetime: 80, multipv: 8, noise: 380, random: 0.3, elo: 600 },
  { depth: 2, movetime: 120, multipv: 8, noise: 260, random: 0.12, elo: 900 },
  { depth: 3, movetime: 180, multipv: 6, noise: 170, random: 0.04, elo: 1200 },
  { depth: 5, movetime: 280, multipv: 6, noise: 110, random: 0, elo: 1500 },
  { depth: 8, movetime: 420, multipv: 5, noise: 65, random: 0, elo: 1800 },
  { depth: 11, movetime: 650, multipv: 4, noise: 35, random: 0, elo: 2100 },
  { depth: 14, movetime: 1000, multipv: 3, noise: 12, random: 0, elo: 2400 },
  { depth: 20, movetime: 1500, multipv: 3, noise: 0, random: 0, elo: 2700 },
];

/** Máxima ventaja (en centipeones) que la memoria puede dar a una jugada. */
const MEMORY_CP = 90;

// ---- Memoria (servidor) ------------------------------------------------------------------

async function memoryFor(fen) {
  if (!store.connected) return [];
  try {
    const { moves } = await request('luna:advice', fen, 900);
    return moves ?? [];
  } catch {
    return [];
  }
}

const scoreOf = (c) => (c.mate != null ? (c.mate > 0 ? 100000 - c.mate * 100 : -100000 - c.mate * 100) : c.cp);

/**
 * Elige la jugada de Luna.
 * Devuelve { uci, source: 'memory' | 'engine' | 'random', memory, eval } (eval desde el punto de vista de Luna).
 */
export async function lunaThink(fen, level) {
  const cfg = LUNA_LEVELS[level] ?? LUNA_LEVELS[4];
  const legal = new Chess(fen).moves({ verbose: true });
  if (cfg.random && Math.random() < cfg.random) {
    const captures = legal.filter((m) => m.captured);
    const pool = captures.length && Math.random() < 0.5 ? captures : legal;
    return { uci: pool[Math.floor(Math.random() * pool.length)].lan, source: 'random', memory: null, eval: null };
  }
  const [memory, cands] = await Promise.all([memoryFor(fen), getEngine().candidates(fen, cfg)]);
  const mem = new Map(memory.map((m) => [m.move, m]));
  let best = null;
  for (const c of cands) {
    const m = mem.get(c.move);
    let bonus = 0;
    if (m) {
      // Probabilidad de éxito suavizada y confianza según cuántas veces se ha visto.
      const success = (m.score * m.n + 1) / (m.n + 2);
      const confidence = m.n / (m.n + 3);
      bonus = (success - 0.5) * 2 * confidence * MEMORY_CP;
    }
    const total = scoreOf(c) + bonus + (Math.random() * 2 - 1) * cfg.noise;
    if (!best || total > best.total) best = { ...c, total, bonus, memory: m ?? null };
  }
  if (!best) {
    const m = legal[Math.floor(Math.random() * legal.length)];
    return { uci: m.lan, source: 'random', memory: null, eval: null };
  }
  const top = cands[0];
  return {
    uci: best.move,
    source: best.memory && best.memory.n >= 2 ? 'memory' : 'engine',
    memory: best.memory,
    eval: top ? { cp: top.cp, mate: top.mate } : null,
  };
}

// ---- Resumen, niveles y modo adaptativo -----------------------------------------------------

let summary = null;

/** Memoria y ratings medidos de Luna (del servidor; null sin conexión). */
export async function lunaSummary({ fresh = false } = {}) {
  if (summary && !fresh) return summary;
  try {
    summary = (await api('/luna')).luna;
  } catch {
    // sin conexión: se usan las estimaciones
  }
  return summary;
}

/** Rating de un nivel: el medido si hay partidas suficientes, si no la estimación. */
export function levelRating(level) {
  const measured = summary?.levels?.find((l) => l.level === level);
  if (measured && measured.games >= 5) return { rating: measured.rating, games: measured.games, measured: true };
  return { rating: LUNA_LEVELS[level].elo, games: measured?.games ?? 0, measured: false };
}

const PLAYER_KEY = 'jaque.luna.player';

/** Nivel estimado del jugador contra Luna (se guarda en este navegador). */
export function playerEstimate() {
  let est = null;
  try {
    est = JSON.parse(localStorage.getItem(PLAYER_KEY));
  } catch {
    // ignorar
  }
  if (!est) est = { rating: summary?.you?.rating ?? 1200, games: 0 };
  // Un rating establecido en el sitio es mejor punto de partida que la estimación local.
  if (est.games < 3 && summary?.you?.rating) est.rating = summary.you.rating;
  return est;
}

/** Nivel de Luna más parecido al del jugador. */
export function adaptiveLevel() {
  const { rating } = playerEstimate();
  let best = 1;
  for (let l = 1; l <= 8; l++) {
    if (Math.abs(levelRating(l).rating - rating) < Math.abs(levelRating(best).rating - rating)) best = l;
  }
  return best;
}

/** Actualiza la estimación del jugador tras una partida (Elo sencillo). */
export function updatePlayerEstimate(level, playerScore) {
  const est = playerEstimate();
  const opp = levelRating(level).rating;
  const expected = 1 / (1 + 10 ** ((opp - est.rating) / 400));
  const k = est.games < 10 ? 60 : 32;
  est.rating = Math.round(Math.max(100, est.rating + k * (playerScore - expected)));
  est.games += 1;
  try {
    localStorage.setItem(PLAYER_KEY, JSON.stringify(est));
  } catch {
    // ignorar
  }
  return est;
}

// ---- Aprendizaje: informes de partidas ------------------------------------------------------

const QUEUE_KEY = 'jaque.luna.pending';

function pending() {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY)) ?? [];
  } catch {
    return [];
  }
}

function savePending(list) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(list.slice(-20)));
  } catch {
    // ignorar
  }
}

/**
 * Envía la partida a Luna para que aprenda. Sin conexión, la guarda y la envía más tarde.
 * Devuelve el resultado del servidor ({ learned, positions, level }) o null si quedó pendiente.
 */
export async function teachLuna(game) {
  if (store.connected) {
    try {
      const res = await request('luna:report', game, 8000);
      summary = null;
      return res;
    } catch (err) {
      if (!/servidor no responde/.test(err.message)) throw err;
    }
  }
  savePending([...pending(), game]);
  return null;
}

async function flushPending() {
  const list = pending();
  if (!list.length || !store.connected) return;
  savePending([]);
  for (const game of list) {
    try {
      await request('luna:report', game, 8000);
    } catch {
      // descartar informes rechazados
    }
  }
  summary = null;
}

on('connected', (c) => c && flushPending());

// ---- Voz de Luna ---------------------------------------------------------------------------

const PHRASES = {
  start: ['¡Hola! Soy Luna. Aprendo de cada partida que juego.', '¿Empezamos? Que gane la mejor jugada.', 'He estado practicando… veamos qué tal.'],
  memory: ['Esta posición me suena: la he visto en {n} partidas.', 'Recuerdo esta línea de otras partidas.', 'Aquí ya sé lo que suele funcionar.'],
  winning: ['Creo que la partida se inclina a mi favor.', 'Mmm, esto me gusta.', 'Cuidado, que voy mejor.'],
  losing: ['Uf, me lo estás poniendo difícil.', 'Buena jugada. Tengo que pensar más.', 'Me estás apretando…'],
  check: ['¡Jaque!', 'Jaque. ¿Cómo sales de esta?'],
  checked: ['Vaya, jaque…', 'Uy, jaque.'],
  win: ['¡Gané! Gracias por la partida.', 'Buena partida. Esta vez fue mía.'],
  loss: ['¡Me has ganado! Aprenderé de esto.', 'Bien jugado. La próxima vez no me pillarás igual.'],
  draw: ['Tablas. Partida muy igualada.', 'Tablas: ninguna pudo con la otra.'],
  learned: ['He aprendido {k} jugadas nuevas de esta partida. Ya recuerdo {p} posiciones.', 'Guardado en mi memoria: {k} jugadas nuevas.'],
  repeat: ['Esta partida ya la tenía bien aprendida. ¡Juega algo distinto!'],
  offline: ['Sin conexión: aprenderé de esta partida en cuanto vuelva a estar en línea.'],
};

export function lunaSays(kind, vars = {}) {
  const list = PHRASES[kind] ?? [''];
  const text = t(list[Math.floor(Math.random() * list.length)]);
  return text.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
}
