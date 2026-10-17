// Revisión de partidas con Stockfish: evaluación de cada posición, mejor jugada,
// calidad de cada jugada (mejor, imprecisión, error, error grave) y precisión de cada jugador.
import { Chess } from '/vendor/chess.js';
import { getEngine } from './engine.js';
import { t } from './i18n.js';

const MATE = 10000;

/** Probabilidad de ganar (0–100) a partir de la evaluación en centipeones (fórmula de Lichess). */
export const winPct = (cp) => 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);

const toCp = ({ cp, mate }) => (mate != null ? (mate > 0 ? MATE - mate * 10 : -MATE - mate * 10) : cp ?? 0);

export const MARKS = {
  best: { label: t('Mejor jugada'), symbol: '' },
  good: { label: t('Buena jugada'), symbol: '' },
  ok: { label: t('Jugada correcta'), symbol: '' },
  inaccuracy: { label: t('Imprecisión'), symbol: '?!' },
  mistake: { label: t('Error'), symbol: '?' },
  blunder: { label: t('Error grave'), symbol: '??' },
};

/**
 * Revisa una partida que empieza en la posición inicial.
 * fens: posiciones (n + 1), moves: jugadas UCI (n).
 * Devuelve { evals, bests, marks, accuracy: { w, b }, counts: { w, b } } o null si se cancela.
 */
export async function reviewGame(fens, moves, { depth = 11, movetime = 220, onProgress, cancelled = () => false } = {}) {
  const engine = getEngine();
  const evals = [];
  const bests = [];
  for (let i = 0; i < fens.length; i++) {
    if (cancelled()) return null;
    const c = new Chess(fens[i]);
    let ev = 0;
    let best = null;
    if (c.isCheckmate()) ev = c.turn() === 'w' ? -MATE : MATE;
    else if (!c.isGameOver()) {
      const [top] = await engine.candidates(fens[i], { depth, movetime, multipv: 1 });
      const s = top ? toCp(top) : 0;
      ev = c.turn() === 'w' ? s : -s;
      best = top?.move ?? null;
    }
    evals.push(ev);
    bests.push(best);
    onProgress?.((i + 1) / fens.length);
  }

  const marks = [];
  const acc = { w: [], b: [] };
  const counts = { w: {}, b: {} };
  for (const side of ['w', 'b']) for (const k of Object.keys(MARKS)) counts[side][k] = 0;
  for (let i = 0; i < moves.length; i++) {
    const side = i % 2 === 0 ? 'w' : 'b';
    const sign = side === 'w' ? 1 : -1;
    const drop = Math.max(0, winPct(sign * evals[i]) - winPct(sign * evals[i + 1]));
    let kind;
    if (bests[i] && moves[i] === bests[i]) kind = 'best';
    else if (drop < 4) kind = 'good';
    else if (drop < 10) kind = 'ok';
    else if (drop < 20) kind = 'inaccuracy';
    else if (drop < 30) kind = 'mistake';
    else kind = 'blunder';
    marks.push({ kind, drop, best: bests[i] });
    counts[side][kind]++;
    acc[side].push(Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669)));
  }
  const mean = (a) => (a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null);
  return { evals, bests, marks, accuracy: { w: mean(acc.w), b: mean(acc.b) }, counts };
}
