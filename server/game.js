// Una partida online: validación de jugadas (servidor autoritativo), relojes,
// tablas, abandono, cancelación y fin de partida.
import { Chess } from 'chess.js';
import { Clock, other } from '../shared/clock.js';

/** Tiempo que tiene cada jugador para hacer su primera jugada antes de cancelar la partida. */
export const FIRST_MOVE_MS = 30_000;
/** Tiempo que debe estar desconectado el rival para poder reclamar la victoria. */
export const CLAIM_AFTER_MS = 30_000;

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export class GameError extends Error {}

/** Motivos de fin que anulan la partida (no cuenta para el rating ni se guarda). */
export const ABORT_REASONS = new Set(['abort', 'noStart', 'shutdown']);

/** ¿Puede `color` dar mate con el material que le queda (con ayuda del rival)? */
export function canMate(chess, color) {
  const c = color[0];
  const mine = [];
  let opponentHasPieces = false;
  for (const row of chess.board()) {
    for (const sq of row) {
      if (!sq || sq.type === 'k') continue;
      if (sq.color === c) mine.push(sq.type);
      else opponentHasPieces = true;
    }
  }
  if (mine.length === 0) return false;
  // Rey + caballo o rey + alfil solo pueden dar mate si el rival tiene piezas que tapen la huida.
  if (mine.length === 1 && (mine[0] === 'n' || mine[0] === 'b')) return opponentHasPieces;
  return true;
}

export class Game {
  /**
   * @param {object} o
   * @param {string} o.id
   * @param {object} o.white  { id, userId, name, guest, rating, rd }
   * @param {object} o.black
   * @param {object|null} o.tc { key, base, inc } o null (sin reloj)
   * @param {boolean} o.rated
   * @param {string} o.category
   * @param {object} o.hooks  { emit(event, payload), onEnd(game) -> extra, onRematch(game) }
   */
  constructor({ id, white, black, tc, rated, category, hooks, now = () => Date.now(), clockNow }) {
    this.id = id;
    this.tc = tc;
    this.rated = rated;
    this.category = category;
    this.hooks = hooks;
    this.now = now;
    const startedAt = now();
    this.players = {
      white: { ...white, sockets: new Set(), goneSince: startedAt },
      black: { ...black, sockets: new Set(), goneSince: startedAt },
    };
    this.spectators = new Set();
    this.chess = new Chess();
    this.moves = [];
    this.sans = [];
    this.clock = tc ? new Clock(tc, clockNow) : null;
    this.status = 'playing';
    this.result = null;
    this.reason = null;
    this.winner = null;
    this.ratingDiff = null;
    this.drawOffer = null;
    this.lastDrawOfferPly = { white: -10, black: -10 };
    this.rematchOffer = null;
    this.rematchId = null;
    this.startedAt = startedAt;
    this.endedAt = null;
    this.flagTimer = null;
    this.abortTimer = null;
    this.abortAt = null;
    this.armAbortTimer();
  }

  get ply() {
    return this.moves.length;
  }

  get turn() {
    return this.chess.turn() === 'w' ? 'white' : 'black';
  }

  get playing() {
    return this.status === 'playing';
  }

  colorOf(identityId) {
    if (this.players.white.id === identityId) return 'white';
    if (this.players.black.id === identityId) return 'black';
    return null;
  }

  emit(event, payload) {
    this.hooks.emit?.(event, { id: this.id, ...payload });
  }

  // ---- Conexión de jugadores ---------------------------------------------------

  attach(socketId, color) {
    if (!color) {
      this.spectators.add(socketId);
      return;
    }
    const p = this.players[color];
    const wasGone = p.sockets.size === 0;
    p.sockets.add(socketId);
    if (wasGone) {
      p.goneSince = null;
      this.emit('game:presence', this.presence());
    }
  }

  detach(socketId) {
    this.spectators.delete(socketId);
    for (const color of ['white', 'black']) {
      const p = this.players[color];
      if (p.sockets.delete(socketId) && p.sockets.size === 0) {
        p.goneSince = this.now();
        this.emit('game:presence', this.presence());
      }
    }
  }

  presence() {
    const now = this.now();
    const gone = (p) => (p.goneSince == null ? null : now - p.goneSince);
    return {
      white: gone(this.players.white),
      black: gone(this.players.black),
      spectators: this.spectators.size,
    };
  }

  // ---- Jugadas -----------------------------------------------------------------

  move(color, uci, ply) {
    if (!this.playing) throw new GameError('La partida ha terminado.');
    if (color !== this.turn) throw new GameError('No es tu turno.');
    if (ply !== this.ply) throw new GameError('Posición desincronizada.');
    if (typeof uci !== 'string' || !UCI_RE.test(uci)) throw new GameError('Jugada no válida.');

    const before = this.ply;
    // Comprobar la caída de bandera antes de aceptar la jugada.
    if (this.clock && before >= 2 && this.clock.flagged()) {
      this.onFlag();
      throw new GameError('Se te acabó el tiempo.');
    }

    let mv;
    try {
      mv = this.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      throw new GameError('Jugada ilegal.');
    }

    if (this.clock) {
      if (before >= 2) {
        if (!this.clock.press(color)) {
          this.chess.undo();
          this.onFlag(color);
          throw new GameError('Se te acabó el tiempo.');
        }
      } else if (before === 1) {
        // Los relojes arrancan cuando ambos jugadores han hecho su primera jugada.
        this.clock.start('white');
      }
    }

    this.moves.push(mv.lan);
    this.sans.push(mv.san);
    if (this.drawOffer === other(color)) this.drawOffer = null; // mover rechaza la oferta del rival
    this.armAbortTimer();

    this.emit('game:move', {
      uci: mv.lan,
      san: mv.san,
      ply: this.ply,
      fen: this.chess.fen(),
      clock: this.clock?.snapshot() ?? null,
      drawOffer: this.drawOffer,
      abortIn: this.abortIn(),
    });

    if (this.chess.isCheckmate()) this.end(color, 'mate');
    else if (this.chess.isStalemate()) this.end(null, 'stalemate');
    else if (this.chess.isInsufficientMaterial()) this.end(null, 'insufficient');
    else if (this.chess.isThreefoldRepetition()) this.end(null, 'repetition');
    else if (this.chess.isDrawByFiftyMoves()) this.end(null, 'fifty');
    else this.armFlagTimer();
    return mv;
  }

  // ---- Relojes y temporizadores ------------------------------------------------

  armFlagTimer() {
    clearTimeout(this.flagTimer);
    this.flagTimer = null;
    if (!this.clock || !this.clock.running || !this.playing) return;
    const ms = this.clock.remaining(this.clock.running);
    this.flagTimer = setTimeout(() => {
      if (this.clock.flagged()) this.onFlag();
      else this.armFlagTimer();
    }, ms + 25);
    this.flagTimer.unref?.();
  }

  onFlag(color = this.clock.running) {
    if (!this.playing || !color) return;
    const winner = other(color);
    if (canMate(this.chess, winner)) this.end(winner, 'timeout');
    else this.end(null, 'timeoutVsInsufficient');
  }

  armAbortTimer() {
    clearTimeout(this.abortTimer);
    this.abortTimer = null;
    this.abortAt = null;
    if (!this.playing || this.ply >= 2 || !this.tc) return;
    this.abortAt = this.now() + FIRST_MOVE_MS;
    this.abortTimer = setTimeout(() => this.end(null, 'noStart'), FIRST_MOVE_MS);
    this.abortTimer.unref?.();
  }

  abortIn() {
    return this.abortAt == null ? null : Math.max(0, this.abortAt - this.now());
  }

  // ---- Acciones de los jugadores -----------------------------------------------

  resign(color) {
    if (!this.playing) throw new GameError('La partida ha terminado.');
    if (this.ply < 2) return this.abort(color);
    this.end(other(color), 'resign');
  }

  abort(color) {
    if (!this.playing) throw new GameError('La partida ha terminado.');
    if (this.ply >= 2) throw new GameError('Ya no se puede cancelar la partida.');
    this.end(null, 'abort', color);
  }

  offerDraw(color) {
    if (!this.playing) throw new GameError('La partida ha terminado.');
    if (this.ply < 2) throw new GameError('Aún no se pueden ofrecer tablas.');
    if (this.drawOffer === other(color)) return this.end(null, 'agreement');
    if (this.drawOffer === color) return;
    if (this.ply - this.lastDrawOfferPly[color] < 4) throw new GameError('Espera unas jugadas antes de volver a ofrecer tablas.');
    this.lastDrawOfferPly[color] = this.ply;
    this.drawOffer = color;
    this.emit('game:offers', this.offers());
  }

  answerDraw(color, accept) {
    if (!this.playing || this.drawOffer !== other(color)) throw new GameError('No hay oferta de tablas.');
    if (accept) return this.end(null, 'agreement');
    this.drawOffer = null;
    this.emit('game:offers', this.offers());
  }

  claimVictory(color) {
    if (!this.playing) throw new GameError('La partida ha terminado.');
    const opp = this.players[other(color)];
    if (opp.goneSince == null || this.now() - opp.goneSince < CLAIM_AFTER_MS) {
      throw new GameError('Tu rival sigue conectado.');
    }
    if (this.ply < 2) return this.end(null, 'abort');
    this.end(color, 'abandon');
  }

  offerRematch(color) {
    if (this.playing) throw new GameError('La partida aún no ha terminado.');
    if (ABORT_REASONS.has(this.reason)) throw new GameError('No hay revancha en partidas canceladas.');
    if (this.rematchId) throw new GameError('La revancha ya ha empezado.');
    if (this.rematchOffer === other(color)) {
      this.rematchOffer = null;
      this.rematchId = this.hooks.onRematch?.(this) ?? null;
      if (this.rematchId) this.emit('game:rematch', { newId: this.rematchId });
      return;
    }
    this.rematchOffer = color;
    this.emit('game:offers', this.offers());
  }

  declineRematch(color) {
    if (this.rematchOffer !== other(color)) return;
    this.rematchOffer = null;
    this.emit('game:offers', this.offers());
  }

  offers() {
    return { drawOffer: this.drawOffer, rematchOffer: this.rematchOffer };
  }

  // ---- Fin de la partida -------------------------------------------------------

  end(winner, reason, by = null) {
    if (!this.playing) return;
    this.status = 'ended';
    this.winner = winner;
    this.reason = reason;
    this.result = ABORT_REASONS.has(reason) ? '*' : winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : '1/2-1/2';
    this.abortedBy = by;
    this.endedAt = this.now();
    this.drawOffer = null;
    clearTimeout(this.flagTimer);
    clearTimeout(this.abortTimer);
    this.flagTimer = this.abortTimer = null;
    this.abortAt = null;
    this.clock?.stop();
    const extra = this.hooks.onEnd?.(this) ?? {};
    if (extra.ratingDiff) this.ratingDiff = extra.ratingDiff;
    if (extra.newRatings) this.newRatings = extra.newRatings;
    this.emit('game:end', { state: this.toJSON() });
  }

  /** Detiene temporizadores sin emitir nada (apagado del servidor). */
  dispose() {
    clearTimeout(this.flagTimer);
    clearTimeout(this.abortTimer);
  }

  pgn({ site = 'Jaque' } = {}) {
    const d = new Date(this.startedAt);
    const pad = (n) => String(n).padStart(2, '0');
    const c = new Chess();
    for (const m of this.moves) c.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
    const headers = {
      Event: `${this.rated ? 'Partida clasificatoria' : 'Partida amistosa'} ${this.tc?.key ?? 'sin reloj'}`,
      Site: site,
      Date: `${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`,
      White: this.players.white.name,
      Black: this.players.black.name,
      Result: this.result ?? '*',
      TimeControl: this.tc ? `${this.tc.base / 1000}+${this.tc.inc / 1000}` : '-',
      Termination: { timeout: 'Time forfeit', timeoutVsInsufficient: 'Time forfeit', abandon: 'Abandoned' }[this.reason] ?? 'Normal',
    };
    if (this.players.white.rating != null) headers.WhiteElo = String(Math.round(this.players.white.rating));
    if (this.players.black.rating != null) headers.BlackElo = String(Math.round(this.players.black.rating));
    for (const [k, v] of Object.entries(headers)) c.setHeader(k, v);
    return c.pgn();
  }

  publicPlayer(color) {
    const p = this.players[color];
    return {
      name: p.name,
      guest: p.guest,
      rating: p.rating == null ? null : Math.round(p.rating),
      provisional: p.provisional ?? false,
      avatar: p.avatar ?? null,
    };
  }

  toJSON() {
    return {
      id: this.id,
      rated: this.rated,
      category: this.category,
      tc: this.tc,
      white: this.publicPlayer('white'),
      black: this.publicPlayer('black'),
      moves: this.moves,
      sans: this.sans,
      fen: this.chess.fen(),
      status: this.status,
      result: this.result,
      winner: this.winner,
      reason: this.reason,
      ratingDiff: this.ratingDiff,
      newRatings: this.newRatings ?? null,
      clock: this.clock?.snapshot() ?? null,
      abortIn: this.abortIn(),
      drawOffer: this.drawOffer,
      rematchOffer: this.rematchOffer,
      rematchId: this.rematchId,
      presence: this.presence(),
      claimAfter: CLAIM_AFTER_MS,
      startedAt: this.startedAt,
    };
  }
}
