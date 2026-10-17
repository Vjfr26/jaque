// Pantalla de partida reutilizable: tablero, barras de jugador con reloj y material,
// lista de jugadas con navegación, estado, acciones y análisis con Stockfish.
import { Chess } from '/vendor/chess.js';
import { other } from '/shared/clock.js';
import { can3d, createBoard, is3d } from './board-view.js';
import { avatarEl, fill, fmtClock, h, signed } from './dom.js';
import { evalPercent, evalText, getEngine, pvToSan } from './engine.js';
import { flash, resultOverlay } from './fx.js';
import { MARKS, reviewGame, winPct } from './review.js';
import { icon, lunaAvatar } from './icons.js';
import { fmtSan, onSettings, saveSetting, settings } from './settings.js';
import { play, playMove } from './sound.js';
import { t } from './i18n.js';

const VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const ROLE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
const LOW_TIME_MS = 10_000;

export class GameScreen {
  /**
   * @param {HTMLElement} root
   * @param {object} o
   * @param {'white'|'black'} o.orientation
   * @param {(uci: string) => void} o.onMove  jugada hecha por el usuario en el tablero
   * @param {'white'|'black'|null} o.you      color del usuario (para el aviso de poco tiempo)
   */
  constructor(root, { orientation = 'white', onMove, you = null } = {}) {
    this.onMove = onMove;
    this.you = you;
    this.chess = new Chess();
    this.history = [];
    this.fens = [this.chess.fen()];
    this.cursor = null; // null = posición actual; número = jugada que se está revisando
    this.movable = null;
    this.players = { white: {}, black: {} };
    this.clock = null;
    this.clockAt = 0;
    this.lowWarned = false;
    this.analysisOn = false;
    this.stopAnalysis = null;
    this.clockEls = { white: h('div', { class: 'clock' }), black: h('div', { class: 'clock' }) };

    const navBtn = (name, label, fn) => h('button', { class: 'icon-btn', title: label, 'aria-label': label, onClick: fn }, icon(name));
    this.el = h(
      'div',
      { class: 'game' },
      (this.boardCol = h(
        'div',
        { class: 'board-col' },
        (this.topBar = h('div', { class: 'player-bar top' })),
        h(
          'div',
          { class: 'board-area' },
          (this.evalBar = h(
            'div',
            { class: 'eval-bar', hidden: true, 'aria-hidden': 'true' },
            (this.evalFill = h('div', { class: 'eval-fill' })),
            (this.evalLabel = h('span', { class: 'eval-label' })),
          )),
          (this.boardWrap = h('div', { class: 'board-wrap' })),
        ),
        (this.bottomBar = h('div', { class: 'player-bar bottom' })),
      )),
      h(
        'aside',
        { class: 'side' },
        (this.statusEl = h('div', { class: 'status', 'aria-live': 'polite' })),
        (this.reviewEl = h('div', { class: 'review', hidden: true })),
        (this.commentEl = h('div', { class: 'move-comment', hidden: true })),
        (this.engineEl = h('div', { class: 'engine-line', hidden: true })),
        (this.movesEl = h('div', { class: 'moves', role: 'list', 'aria-label': t('Jugadas') })),
        h(
          'div',
          { class: 'nav' },
          navBtn('first', t('Inicio'), () => this.goTo(0)),
          navBtn('prev', t('Anterior'), () => this.goTo(this.viewPly - 1)),
          navBtn('next', t('Siguiente'), () => this.goTo(this.viewPly + 1)),
          navBtn('last', t('Final'), () => this.goTo(this.history.length)),
          navBtn('flip', t('Girar tablero (F)'), () => this.flip()),
          can3d() && (this.viewBtn = h('button', { class: 'icon-btn view-toggle', onClick: () => saveSetting('view', settings.view === '3d' ? '2d' : '3d') })),
        ),
        (this.offersEl = h('div', { class: 'offers' })),
        (this.actionsEl = h('div', { class: 'actions' })),
      ),
    );
    root.append(this.el);
    this.mountBoard(orientation);

    this.onKey = (e) => {
      if (e.target.closest?.('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
      const keys = {
        ArrowLeft: () => this.goTo(this.viewPly - 1),
        ArrowRight: () => this.goTo(this.viewPly + 1),
        ArrowUp: () => this.goTo(0),
        ArrowDown: () => this.goTo(this.history.length),
        Home: () => this.goTo(0),
        End: () => this.goTo(this.history.length),
        f: () => this.flip(),
      };
      if (keys[e.key]) {
        e.preventDefault();
        keys[e.key]();
      }
    };
    document.addEventListener('keydown', this.onKey);
    this.offSettings = onSettings((key) => {
      if (key === 'notation') this.renderMoves();
      if (key === 'view') {
        this.mountBoard(this.orientation);
        this.renderBoard();
        if (this.analysisOn) this.runAnalysis();
      }
    });
    this.ticker = setInterval(() => this.renderClocks(), 100);
    this.renderBars();
    this.render();
  }

  get ply() {
    return this.history.length;
  }

  get viewPly() {
    return this.cursor ?? this.history.length;
  }

  get turn() {
    return this.chess.turn() === 'w' ? 'white' : 'black';
  }

  get orientation() {
    return this.board.orientation;
  }

  // ---- Partida -----------------------------------------------------------------

  /** Carga una lista de jugadas UCI desde la posición inicial (o desde `fen`). */
  load(moves = [], fen) {
    this.chess = new Chess(fen);
    this.history = [];
    this.fens = [this.chess.fen()];
    for (const uci of moves) this.apply(uci);
    this.cursor = null;
    this.render();
  }

  apply(uci) {
    let m;
    try {
      m = this.chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    } catch {
      return null;
    }
    this.history.push(m);
    this.fens.push(this.chess.fen());
    return m;
  }

  /** Añade una jugada al final de la partida. Devuelve la jugada de chess.js o null si es ilegal. */
  push(uci, { sound = true } = {}) {
    const m = this.apply(uci);
    if (!m) return null;
    this.cursor = null;
    if (sound) playMove(m);
    this.render();
    return m;
  }

  undo(n = 1) {
    for (let i = 0; i < n && this.history.length; i++) {
      this.chess.undo();
      this.history.pop();
      this.fens.pop();
    }
    this.cursor = null;
    this.render();
  }

  setMovable(color) {
    this.movable = color;
    this.renderBoard();
  }

  /** Crea (o recrea al cambiar de vista) el tablero 2D o 3D. */
  mountBoard(orientation) {
    this.board?.destroy();
    this.boardWrap.replaceChildren();
    this.board = createBoard(this.boardWrap, { orientation, onMove: (uci) => this.handleBoardMove(uci), safeArea: () => this.safeArea() });
    const three = is3d(this.board);
    this.el.classList.toggle('view-3d', three);
    if (this.viewBtn) {
      const label = three ? t('Ver en 2D') : t('Ver en 3D');
      this.viewBtn.title = label;
      this.viewBtn.setAttribute('aria-label', label);
      fill(this.viewBtn, icon(three ? 'grid' : 'cube'), h('span', { class: 'view-label' }, three ? '2D' : '3D'));
    }
  }

  /** Márgenes que el tablero 3D debe dejar libres (barras de jugador superpuestas). */
  safeArea() {
    const gap = 22;
    return {
      top: this.topBar.offsetHeight + gap,
      bottom: this.bottomBar.offsetHeight + gap,
      left: this.analysisOn ? 36 : 12,
      right: 12,
    };
  }

  handleBoardMove(uci) {
    if (this.cursor !== null) return;
    this.onMove?.(uci);
  }

  playPremove() {
    if (this.cursor === null) this.board.playPremove();
  }

  // ---- Jugadores y relojes ------------------------------------------------------

  /** p: { name, href, rating, provisional, diff, label, online } */
  setPlayers(white, black) {
    this.players = { white: white ?? {}, black: black ?? {} };
    this.renderBars();
  }

  setClock(snapshot) {
    const toggled = !this.clock !== !snapshot;
    this.clock = snapshot;
    this.clockAt = performance.now();
    if (snapshot?.running && this.you === snapshot.running && snapshot[this.you] > LOW_TIME_MS) this.lowWarned = false;
    if (toggled) this.renderBars();
    else this.renderClocks();
  }

  clockMs(color) {
    if (!this.clock) return null;
    let t = this.clock[color];
    if (this.clock.running === color) t -= performance.now() - this.clockAt;
    return Math.max(0, t);
  }

  renderClocks() {
    if (!this.clock) return;
    for (const color of ['white', 'black']) {
      const el = this.clockEls[color];
      const ms = this.clockMs(color);
      const text = fmtClock(ms);
      if (el.textContent !== text) el.textContent = text;
      el.classList.toggle('running', this.clock.running === color);
      el.classList.toggle('low', ms < LOW_TIME_MS);
      if (color === this.you && this.clock.running === color && ms < LOW_TIME_MS && !this.lowWarned && ms > 0) {
        this.lowWarned = true;
        play('lowtime');
      }
    }
  }

  renderBars() {
    const bottom = this.orientation;
    this.evalBar.classList.toggle('flipped', bottom === 'black');
    this.fillBar(this.bottomBar, bottom);
    this.fillBar(this.topBar, other(bottom));
    this.renderMaterial();
    this.renderClocks();
  }

  fillBar(bar, color) {
    const p = this.players[color] ?? {};
    const nameEl = p.href ? h('a', { class: 'player-name', href: p.href }, p.name ?? '') : h('span', { class: 'player-name' }, p.name ?? '');
    const rating =
      p.rating != null &&
      h(
        'span',
        { class: 'player-rating' },
        `${p.rating}${p.provisional ? '?' : ''}`,
        p.diff != null && h('span', { class: `diff ${p.diff > 0 ? 'up' : p.diff < 0 ? 'down' : ''}` }, ` ${signed(p.diff)}`),
      );
    bar.dataset.color = color;
    fill(
      bar,
      h(
        'div',
        { class: `avatar-sm ${color}${p.avatar ? ' is-custom' : ''}`, title: color === 'white' ? t('Blancas') : t('Negras') },
        p.avatar === 'luna' ? lunaAvatar(34) : p.avatar?.icon ? avatarEl(p.avatar, 34) : (p.name ?? '?').charAt(0).toUpperCase(),
        p.online != null && h('span', { class: `online-dot ${p.online ? 'on' : 'off'}`, title: p.online ? t('Conectado') : t('Desconectado') }),
      ),
      h(
        'div',
        { class: 'player-meta' },
        h('div', { class: 'player-info' }, nameEl, rating, p.label && h('span', { class: 'player-label' }, p.label)),
        h('div', { class: 'material', dataset: { color } }),
      ),
      this.clock ? this.clockEls[color] : null,
    );
  }

  renderMaterial() {
    const fen = this.fens[this.viewPly];
    const counts = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
    for (const ch of fen.split(' ')[0]) {
      const lower = ch.toLowerCase();
      if (!(lower in VALUES)) continue;
      counts[ch === lower ? 'b' : 'w'][lower]++;
    }
    let score = 0;
    for (const k of Object.keys(VALUES)) score += (counts.w[k] - counts.b[k]) * VALUES[k];
    for (const bar of [this.topBar, this.bottomBar]) {
      const color = bar.dataset.color;
      const me = color === 'white' ? 'w' : 'b';
      const them = me === 'w' ? 'b' : 'w';
      const el = bar.querySelector('.material');
      if (!el) continue;
      const pieces = [];
      // Piezas del rival capturadas de más por este jugador.
      for (const k of ['q', 'r', 'b', 'n', 'p']) {
        const n = counts[me][k] - counts[them][k];
        for (let i = 0; i < n; i++) pieces.push(h('piece', { class: `${ROLE[k]} ${color === 'white' ? 'black' : 'white'}` }));
      }
      const adv = color === 'white' ? score : -score;
      fill(el, h('span', { class: 'cg-wrap mat-pieces' }, pieces), adv > 0 && h('span', { class: 'mat-score' }, `+${adv}`));
    }
  }

  // ---- Renderizado ----------------------------------------------------------------

  render() {
    this.renderBoard();
    this.renderMoves();
    this.renderMaterial();
    this.renderReviewCursor();
    if (this.analysisOn) this.runAnalysis();
  }

  renderBoard() {
    const ply = this.viewPly;
    const live = this.cursor === null;
    const chess = live ? this.chess : new Chess(this.fens[ply]);
    const last = this.history[ply - 1];
    this.board.set(chess, { lastMove: last ? [last.from, last.to] : null, movable: live ? this.movable : null });
    this.el.classList.toggle('reviewing', !live);
  }

  renderMoves() {
    const items = [];
    const current = this.viewPly - 1;
    // Si la partida empieza en una posición dada, la numeración sigue la de su FEN
    const start = new Chess(this.fens[0]);
    const offset = start.turn() === 'b' ? 1 : 0;
    for (let i = -offset; i < this.history.length; i += 2) {
      items.push(h('span', { class: 'mn' }, `${start.moveNumber() + (i + offset) / 2}.`));
      for (const j of [i, i + 1]) {
        const m = j >= 0 ? this.history[j] : null;
        items.push(
          m
            ? h(
                'button',
                { class: `mv${j === current ? ' current' : ''}${this.marks?.[j] ? ` mark-${this.marks[j].kind}` : ''}`, role: 'listitem', onClick: () => this.goTo(j + 1) },
                fmtSan(m.san),
                this.marks?.[j] && MARKS[this.marks[j].kind].symbol ? h('span', { class: 'mark-symbol' }, MARKS[this.marks[j].kind].symbol) : null,
              )
            : h('span', { class: 'mv empty' }, j < 0 ? '…' : ''),
        );
      }
    }
    if (this.resultText) items.push(h('div', { class: 'moves-result' }, this.resultText));
    fill(this.movesEl, items);
    const cur = this.movesEl.querySelector('.current');
    if (cur) {
      const top = cur.offsetTop - this.movesEl.offsetTop;
      if (top < this.movesEl.scrollTop || top > this.movesEl.scrollTop + this.movesEl.clientHeight - cur.offsetHeight) {
        this.movesEl.scrollTop = top - this.movesEl.clientHeight / 2;
      }
    } else if (this.cursor === null) {
      this.movesEl.scrollTop = this.movesEl.scrollHeight;
    }
  }

  goTo(ply) {
    ply = Math.max(0, Math.min(this.history.length, ply));
    const next = ply === this.history.length ? null : ply;
    if (next === this.cursor) return;
    this.cursor = next;
    const m = this.history[ply - 1];
    if (m) playMove(m);
    this.render();
  }

  flip() {
    this.board.setOrientation(other(this.orientation));
    this.renderBars();
  }

  setOrientation(color) {
    this.board.setOrientation(color);
    this.renderBars();
  }

  setStatus(...nodes) {
    fill(this.statusEl, nodes);
  }

  setOffers(...nodes) {
    fill(this.offersEl, nodes);
  }

  setActions(...nodes) {
    fill(this.actionsEl, nodes);
  }

  setResult(text) {
    this.resultText = text;
    this.renderMoves();
  }

  arrows(shapes) {
    this.board.arrows(shapes);
  }

  /** Pantalla de resultado animada sobre el tablero. */
  showResult(opts) {
    play(opts.outcome === 'win' ? 'win' : opts.outcome === 'loss' ? 'loss' : 'end');
    return resultOverlay(this.boardCol, opts);
  }

  flash(text, opts) {
    flash(this.boardCol, text, opts);
  }

  // ---- Análisis ---------------------------------------------------------------

  toggleAnalysis(on = !this.analysisOn) {
    this.analysisOn = on;
    this.evalBar.hidden = !on;
    this.engineEl.hidden = !on;
    this.reviewEl.hidden = !on;
    this.commentEl.hidden = !on;
    this.el.classList.toggle('analysing', on);
    this.board.render?.();
    if (on) {
      const key = this.history.map((m) => m.lan).join(' ');
      if (this.review?.key === key) {
        this.renderReview();
        this.runAnalysis();
      } else {
        this.startReview(key);
      }
    } else {
      this.reviewToken = (this.reviewToken ?? 0) + 1;
      this.reviewing = false;
      this.stopAnalysis?.();
      this.board.arrows([]);
    }
    return on;
  }

  // ---- Revisión de la partida ----

  async startReview(key) {
    const token = (this.reviewToken = (this.reviewToken ?? 0) + 1);
    this.reviewing = true;
    this.stopAnalysis?.();
    const bar = h('div', { class: 'review-progress-fill' });
    const pct = h('span', null, '0 %');
    fill(
      this.reviewEl,
      h('div', { class: 'review-head' }, h('strong', null, t('Analizando la partida…')), pct),
      h('div', { class: 'review-progress' }, bar),
      h('p', { class: 'muted small' }, t('Stockfish revisa cada jugada para encontrar errores y la mejor alternativa.')),
    );
    fill(this.engineEl, h('span', { class: 'muted' }, t('Stockfish 19 · revisando jugadas…')));
    let data = null;
    try {
      data = await reviewGame(this.fens.slice(), this.history.map((m) => m.lan), {
        onProgress: (p) => {
          bar.style.width = `${Math.round(p * 100)}%`;
          pct.textContent = `${Math.round(p * 100)} %`;
        },
        cancelled: () => token !== this.reviewToken,
      });
    } catch {
      fill(this.reviewEl, h('p', { class: 'muted' }, t('No se pudo cargar Stockfish en este navegador.')));
    }
    if (token !== this.reviewToken) return;
    this.reviewing = false;
    if (!data) return;
    this.review = { key, data };
    this.marks = data.marks;
    this.renderReview();
    this.renderMoves();
    this.runAnalysis();
  }

  renderReview() {
    const data = this.review?.data;
    if (!data) return;
    const n = data.evals.length - 1;
    const w = Math.max(1, n);
    const pts = data.evals.map((ev, i) => `${(i / w) * 100},${100 - winPct(ev)}`);
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'review-graph');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('Gráfica de la ventaja a lo largo de la partida'));
    svg.innerHTML = `
      <rect width="100" height="100" class="g-black"/>
      <polygon class="g-white" points="0,100 ${pts.join(' ')} 100,100"/>
      <line x1="0" y1="50" x2="100" y2="50" class="g-mid" vector-effect="non-scaling-stroke"/>
      ${data.marks
        .map((m, i) => (['mistake', 'blunder', 'inaccuracy'].includes(m.kind) ? `<line x1="${((i + 1) / w) * 100}" y1="0" x2="${((i + 1) / w) * 100}" y2="100" class="g-${m.kind}" vector-effect="non-scaling-stroke"/>` : ''))
        .join('')}
      <line class="g-cursor" x1="0" y1="0" x2="0" y2="100" vector-effect="non-scaling-stroke"/>`;
    svg.addEventListener('click', (e) => {
      const r = svg.getBoundingClientRect();
      this.goTo(Math.round(((e.clientX - r.left) / r.width) * n));
    });
    this.graphCursor = svg.querySelector('.g-cursor');
    const wName = this.players.white?.name ?? t('Blancas');
    const bName = this.players.black?.name ?? t('Negras');
    const row = (name, side, colorName) =>
      h(
        'div',
        { class: 'review-player' },
        h('span', { class: `piece-dot ${colorName}` }),
        h('span', { class: 'review-name' }, name),
        h('span', { class: 'review-acc', title: t('Precisión (como en Lichess)') }, data.accuracy[side] != null ? `${data.accuracy[side]} %` : '—'),
        h('span', { class: 'review-count c-inaccuracy', title: t('Imprecisiones') }, `${data.counts[side].inaccuracy} ?!`),
        h('span', { class: 'review-count c-mistake', title: t('Errores') }, `${data.counts[side].mistake} ?`),
        h('span', { class: 'review-count c-blunder', title: t('Errores graves') }, `${data.counts[side].blunder} ??`),
      );
    fill(
      this.reviewEl,
      h('div', { class: 'review-head' }, h('strong', null, t('Análisis de la partida')), h('span', { class: 'muted small' }, t('Pulsa la gráfica para ir a una jugada'))),
      svg,
      h('div', { class: 'review-players' }, row(wName, 'w', 'white'), row(bName, 'b', 'black')),
    );
    this.renderReviewCursor();
  }

  renderReviewCursor() {
    const data = this.review?.data;
    if (!this.analysisOn || !data) return;
    const n = Math.max(1, data.evals.length - 1);
    const x = (this.viewPly / n) * 100;
    this.graphCursor?.setAttribute('x1', x);
    this.graphCursor?.setAttribute('x2', x);
    // Comentario de la jugada que se está viendo
    const i = this.viewPly - 1;
    const mark = this.marks?.[i];
    if (!mark) {
      fill(this.commentEl, h('span', { class: 'muted' }, i < 0 ? t('Posición inicial') : ''));
      return;
    }
    const move = this.history[i];
    let bestSan = null;
    if (mark.best && mark.kind !== 'best') {
      try {
        bestSan = new Chess(this.fens[i]).move({ from: mark.best.slice(0, 2), to: mark.best.slice(2, 4), promotion: mark.best[4] }).san;
      } catch {
        bestSan = null;
      }
    }
    fill(
      this.commentEl,
      h('span', { class: `comment-badge mark-${mark.kind}` }, `${fmtSan(move.san)}${MARKS[mark.kind].symbol}`),
      h('span', null, ` ${MARKS[mark.kind].label}.`),
      bestSan ? h('span', null, ` ${t('Mejor era')} `, h('strong', null, fmtSan(bestSan)), '.') : null,
    );
  }

  runAnalysis() {
    this.stopAnalysis?.();
    if (this.reviewing) return;
    const fen = this.fens[this.viewPly];
    const chess = new Chess(fen);
    fill(this.engineEl, h('span', { class: 'muted' }, t('Stockfish 19 · cargando…')));
    if (chess.isGameOver()) {
      const mate = chess.isCheckmate();
      const score = mate ? { mate: 0, cp: null } : { cp: 0, mate: null };
      this.evalFill.style.height = `${mate ? (chess.turn() === 'w' ? 0 : 100) : 50}%`;
      this.evalLabel.textContent = mate ? '#' : '0.0';
      fill(this.engineEl, h('strong', null, mate ? t('Jaque mate') : t('Tablas')), score.cp === 0 ? ' · 0.0' : '');
      this.board.arrows([]);
      return;
    }
    try {
      this.stopAnalysis = getEngine().analyse(fen, (info) => {
        this.evalFill.style.height = `${evalPercent(info)}%`;
        this.evalLabel.textContent = evalText(info);
        this.evalLabel.classList.toggle('black-adv', evalPercent(info) < 50);
        const line = pvToSan(fen, info.pv);
        fill(
          this.engineEl,
          h('strong', { class: 'eval' }, evalText(info)),
          h('span', { class: 'muted' }, ` ${t('prof.')} ${info.depth} · `),
          h(
            'span',
            { class: 'pv' },
            line.map((m, i) => `${m.color === 'w' ? `${m.moveNumber}. ` : i === 0 ? `${m.moveNumber}… ` : ''}${fmtSan(m.san)} `),
          ),
        );
        if (info.pv[0]) this.board.arrows([{ uci: info.pv[0], brush: 'paleBlue' }]);
      });
    } catch {
      fill(this.engineEl, t('No se pudo iniciar Stockfish en este navegador.'));
    }
  }

  destroy() {
    clearInterval(this.ticker);
    document.removeEventListener('keydown', this.onKey);
    this.offSettings();
    this.stopAnalysis?.();
    this.board.destroy();
    this.el.remove();
  }
}

