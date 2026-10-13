// Tablero interactivo: chessground (UI de Lichess) + chess.js para las jugadas legales.
import { Chess } from '/vendor/chess.js';
import { Chessground } from '/vendor/chessground.min.js';
import { h } from './dom.js';
import { onSettings, settings } from './settings.js';

const PROMO_ROLES = [
  ['queen', 'q'],
  ['knight', 'n'],
  ['rook', 'r'],
  ['bishop', 'b'],
];

export const colorOf = (chess) => (chess.turn() === 'w' ? 'white' : 'black');

export function toDests(chess) {
  const dests = new Map();
  for (const m of chess.moves({ verbose: true })) {
    const list = dests.get(m.from);
    if (list) list.push(m.to);
    else dests.set(m.from, [m.to]);
  }
  return dests;
}

/**
 * Clasifica las casillas a las que puede ir la pieza de `from`:
 * 'move' (libre y segura), 'capture' (captura segura) o 'danger' (allí te la pueden comer).
 * Para saberlo se prueba cada jugada y se miran las respuestas legales del rival
 * (tiene en cuenta clavadas, defensas y la captura al paso).
 */
export function destInfo(chess, from, { danger = true } = {}) {
  const c = new Chess(chess.fen());
  const out = new Map();
  for (const m of c.moves({ square: from, verbose: true })) {
    if (out.has(m.to)) continue; // coronaciones: una sola casilla
    let kind = m.captured ? 'capture' : 'move';
    if (danger) {
      c.move({ from: m.from, to: m.to, promotion: m.promotion });
      const hit = c
        .moves({ verbose: true })
        .some((x) => x.to === m.to || (x.flags.includes('e') && m.flags.includes('b') && x.to[0] === m.to[0]));
      c.undo();
      if (hit) kind = 'danger';
    }
    out.set(m.to, kind);
  }
  return out;
}

/** ¿Está atacada ahora mismo la pieza de esa casilla? */
export function isThreatened(chess, sq) {
  const p = chess.get(sq);
  return !!p && chess.isAttacked(sq, p.color === 'w' ? 'b' : 'w');
}

export class Board {
  /**
   * @param {HTMLElement} el contenedor cuadrado
   * @param {object} o { orientation, onMove(uci) }
   */
  constructor(el, { orientation = 'white', onMove }) {
    this.el = el;
    this.onMove = onMove;
    this.chess = null;
    this.opts = {};
    this.promo = null;
    const cgEl = h('div', { class: 'cg-host' });
    el.append(cgEl);
    this.cg = Chessground(cgEl, {
      orientation,
      coordinates: true,
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      movable: {
        free: false,
        color: undefined,
        showDests: settings.showDests,
        events: { after: (orig, dest, meta) => this.afterMove(orig, dest, meta) },
      },
      premovable: { enabled: settings.premove },
      draggable: { enabled: true, showGhost: true },
      drawable: { enabled: true, eraseOnClick: true },
      events: { select: (key) => this.onSelect(key) },
    });
    this.resizer = new ResizeObserver(() => this.cg.redrawAll());
    this.resizer.observe(el);
    this.offSettings = onSettings((key, value) => {
      if (key === 'showDests') this.cg.set({ movable: { showDests: value } });
      if (key === 'premove') this.cg.set({ premovable: { enabled: value } });
    });
  }

  get orientation() {
    return this.cg.state.orientation;
  }

  setOrientation(color) {
    if (this.orientation !== color) this.cg.toggleOrientation();
  }

  /**
   * Muestra la posición de `chess`.
   * movable: color que puede mover ('white' | 'black' | 'both' | null).
   */
  set(chess, { lastMove = null, movable = null } = {}) {
    this.chess = chess;
    this.opts = { lastMove, movable };
    this.cancelPromotion();
    const turn = colorOf(chess);
    const canMove = !chess.isGameOver() && (movable === 'both' || movable === turn);
    this.cg.set({
      fen: chess.fen(),
      turnColor: turn,
      lastMove: lastMove ?? undefined,
      check: chess.inCheck() ? turn : false,
      movable: {
        color: chess.isGameOver() ? undefined : (movable ?? undefined),
        dests: canMove ? toDests(chess) : new Map(),
      },
      highlight: { custom: new Map() },
    });
    if (!movable) this.cg.cancelPremove();
  }

  /** Al seleccionar una pieza propia: colorear capturas, casillas peligrosas y si está amenazada. */
  onSelect(key) {
    const custom = new Map();
    const chess = this.chess;
    const p = chess?.get(key);
    if (p && settings.showDests) {
      const color = p.color === 'w' ? 'white' : 'black';
      const { movable } = this.opts;
      if ((movable === 'both' || movable === color) && color === colorOf(chess)) {
        for (const [sq, kind] of destInfo(chess, key, { danger: settings.showDanger })) if (kind !== 'move') custom.set(sq, kind);
        if (settings.showDanger && isThreatened(chess, key)) custom.set(key, 'threat');
      }
    }
    this.cg.set({ highlight: { custom } });
  }

  /** Ejecuta la premove guardada si es legal en la posición actual. */
  playPremove() {
    return this.cg.playPremove();
  }

  async afterMove(orig, dest, meta) {
    const piece = this.chess?.get(orig);
    let promotion = '';
    if (piece?.type === 'p' && (dest[1] === '8' || dest[1] === '1')) {
      const color = piece.color === 'w' ? 'white' : 'black';
      promotion = settings.autoQueen || meta?.premove ? 'q' : await this.askPromotion(dest, color);
      if (!promotion) {
        this.set(this.chess, this.opts); // cancelada: deshacer en el tablero
        return;
      }
    }
    this.onMove?.(orig + dest + promotion);
  }

  askPromotion(dest, color) {
    this.cancelPromotion();
    return new Promise((resolve) => {
      const file = dest.charCodeAt(0) - 97;
      const flipped = this.orientation === 'black';
      const atTop = (dest[1] === '8') !== flipped;
      const left = (flipped ? 7 - file : file) * 12.5;
      const done = (letter) => {
        this.promo?.el.remove();
        this.promo = null;
        resolve(letter);
      };
      const col = h(
        'div',
        { class: 'promo-col', style: { left: `${left}%`, [atTop ? 'top' : 'bottom']: '0' } },
        (atTop ? PROMO_ROLES : [...PROMO_ROLES].reverse()).map(([role, letter]) =>
          h(
            'button',
            { class: 'promo-btn', 'aria-label': role, onClick: (e) => (e.stopPropagation(), done(letter)) },
            h('piece', { class: `${role} ${color}` }),
          ),
        ),
      );
      const el = h('div', { class: 'promo cg-wrap', onClick: () => done('') }, col);
      this.el.append(el);
      this.promo = { el, cancel: () => done('') };
    });
  }

  cancelPromotion() {
    this.promo?.cancel();
  }

  arrows(shapes) {
    this.cg.setAutoShapes(shapes.map(({ uci, brush = 'paleBlue' }) => ({ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush })));
  }

  destroy() {
    this.cancelPromotion();
    this.resizer.disconnect();
    this.offSettings();
    this.cg.destroy();
  }
}
