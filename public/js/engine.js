// Stockfish 19 (WASM, "lite" de un hilo) ejecutándose en un Web Worker.
import { Chess } from '/vendor/chess.js';
import { t } from './i18n.js';

let instance = null;
export const getEngine = () => (instance ??= new Engine());

class Engine {
  constructor() {
    this.handlers = new Set();
    this.lock = Promise.resolve();
    this.searching = false;
    this.analysis = null;
    this.failed = null;
    this.worker = new Worker('/vendor/stockfish/stockfish.js');
    this.worker.onmessage = (e) => {
      const line = String(e.data);
      for (const fn of [...this.handlers]) fn(line);
    };
    this.ready = new Promise((resolve, reject) => {
      this.worker.onerror = (e) => {
        this.failed = new Error(t('No se pudo cargar Stockfish.'));
        reject(this.failed);
        e.preventDefault?.();
      };
      this.send('uci');
      this.waitFor((l) => l === 'uciok')
        .then(() => {
          this.send('setoption name Hash value 32');
          this.send('isready');
          return this.waitFor((l) => l === 'readyok');
        })
        .then(resolve);
    });
    this.ready.catch(() => {});
  }

  send(cmd) {
    this.worker.postMessage(cmd);
  }

  waitFor(pred) {
    return new Promise((resolve) => {
      const fn = (line) => {
        if (pred(line)) {
          this.handlers.delete(fn);
          resolve(line);
        }
      };
      this.handlers.add(fn);
    });
  }

  /** Ejecuta búsquedas de una en una. */
  exclusive(task) {
    const run = this.lock.then(task, task);
    this.lock = run.catch(() => {});
    return run;
  }

  async search(fen, go, onLine) {
    await this.ready;
    this.send(`position fen ${fen}`);
    this.searching = true;
    if (onLine) this.handlers.add(onLine);
    const done = this.waitFor((l) => l.startsWith('bestmove'));
    this.send(go);
    const line = await done;
    if (onLine) this.handlers.delete(onLine);
    this.searching = false;
    return line.split(' ')[1];
  }

  newGame() {
    this.stopAnalysis();
    return this.exclusive(async () => {
      await this.ready;
      this.send('ucinewgame');
      this.send('isready');
      await this.waitFor((l) => l === 'readyok');
    });
  }

  /** Mejor jugada (UCI) para un nivel dado. */
  bestMove(fen, { skill = 20, depth = 18, movetime = 1500 } = {}) {
    this.stopAnalysis();
    return this.exclusive(async () => {
      await this.ready;
      this.send(`setoption name Skill Level value ${skill}`);
      this.send('setoption name MultiPV value 1');
      return this.search(fen, `go depth ${depth} movetime ${movetime}`);
    });
  }

  /**
   * Varias jugadas candidatas con su evaluación desde el punto de vista del bando que mueve:
   * [{ move, depth, cp, mate }], de mejor a peor.
   */
  candidates(fen, { depth = 12, movetime = 1000, multipv = 4 } = {}) {
    this.stopAnalysis();
    return this.exclusive(async () => {
      await this.ready;
      this.send('setoption name Skill Level value 20');
      this.send(`setoption name MultiPV value ${multipv}`);
      const lines = new Map();
      await this.search(fen, `go depth ${depth} movetime ${movetime}`, (line) => {
        if (!line.startsWith('info') || !line.includes(' pv ') || /bound/.test(line)) return;
        const t = line.split(' ');
        const idx = (k) => t.indexOf(k);
        const s = idx('score');
        if (s < 0) return;
        const k = idx('multipv') >= 0 ? Number(t[idx('multipv') + 1]) : 1;
        const kind = t[s + 1];
        const value = Number(t[s + 2]);
        lines.set(k, {
          move: t[idx('pv') + 1],
          depth: Number(t[idx('depth') + 1]),
          cp: kind === 'cp' ? value : null,
          mate: kind === 'mate' ? value : null,
        });
      });
      this.send('setoption name MultiPV value 1');
      return [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
    });
  }

  /** Análisis continuo de una posición. onInfo recibe { depth, cp, mate, pv } desde el punto de vista de las blancas. */
  analyse(fen, onInfo, { depth = 20 } = {}) {
    this.stopAnalysis();
    const job = { cancelled: false, stop: () => {} };
    this.analysis = job;
    const blackToMove = fen.split(' ')[1] === 'b';
    this.exclusive(async () => {
      await this.ready;
      if (job.cancelled) return;
      this.send('setoption name Skill Level value 20');
      this.send('setoption name MultiPV value 1');
      job.stop = () => this.send('stop');
      await this.search(fen, `go depth ${depth}`, (line) => {
        if (job.cancelled) return job.stop();
        if (!line.startsWith('info') || !line.includes(' pv ') || /bound/.test(line)) return;
        const info = parseInfo(line, blackToMove);
        if (info) onInfo(info);
      });
    }).catch(() => {});
    return () => {
      job.cancelled = true;
      job.stop();
    };
  }

  stopAnalysis() {
    if (this.analysis) {
      this.analysis.cancelled = true;
      this.analysis.stop();
      this.analysis = null;
    }
  }
}

function parseInfo(line, blackToMove) {
  const t = line.split(' ');
  const at = (k) => t.indexOf(k);
  const depth = Number(t[at('depth') + 1]);
  const s = at('score');
  if (s < 0) return null;
  const sign = blackToMove ? -1 : 1;
  const kind = t[s + 1];
  const value = Number(t[s + 2]) * sign;
  const pv = t.slice(at('pv') + 1);
  return { depth, cp: kind === 'cp' ? value : null, mate: kind === 'mate' ? value : null, pv };
}

/** Convierte una variante UCI en SAN para mostrarla. */
export function pvToSan(fen, pv, max = 8) {
  const c = new Chess(fen);
  const out = [];
  for (const uci of pv.slice(0, max)) {
    try {
      const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      out.push({ san: m.san, color: m.color, moveNumber: c.moveNumber() - (m.color === 'b' ? 1 : 0) });
    } catch {
      break;
    }
  }
  return out;
}

export function evalText({ cp, mate }) {
  if (mate != null) return mate === 0 ? '#' : `#${mate}`;
  const v = cp / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}`;
}

/** Porcentaje de la barra de evaluación ocupado por las blancas. */
export function evalPercent({ cp, mate }) {
  if (mate != null) return mate > 0 ? 100 : mate < 0 ? 0 : 50;
  const winning = 2 / (1 + Math.exp(-0.00368208 * cp)) - 1;
  return 50 + 50 * winning;
}
