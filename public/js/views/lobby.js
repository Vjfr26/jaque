// Inicio: emparejamiento rápido, accesos a los otros modos y partidas en directo.
import { Chess } from '/vendor/chess.js';
import { Chessground } from '/vendor/chessground.min.js';
import { CATEGORIES, CATEGORY_NAMES, PRESETS, categoryOf, parseTc } from '/shared/tc.js';
import { fill, h, toast } from '../dom.js';
import { can3d } from '../board-view.js';
import { Board3D } from '../board3d.js';
import { icon, lunaAvatar } from '../icons.js';
import { settings } from '../settings.js';
import { api, listen, request } from '../net.js';
import { navigate, on, set, store } from '../store.js';
import { desafiosResumen } from './desafios.js';
import { openAuth } from './auth.js';
import { openCustomize } from './customize.js';
import { loadJson, openCustomSeek, openFriendSetup, openLocalSetup, openLunaSetup, saveJson } from './setup.js';

const CATEGORY_ICONS = { bullet: 'bolt', blitz: 'flame', rapid: 'clock', classical: 'hourglass' };
// Posición de muestra para el tablero 3D decorativo (Giuoco Piano).
const SHOWCASE_FEN = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2N2N2/PPPP1PPP/R1BQK2R w KQkq - 6 5';

export default function lobby(root) {
  let rated = loadJson('jaque.rated', true);
  let seeking = null;
  let seekTimer = null;
  const miniBoards = new Map();

  const isGuest = () => !store.me || store.me.guest;

  // ---- Emparejamiento rápido ----
  const modeSeg = h('div', { class: 'seg', role: 'radiogroup' });
  const grid = h('div', { class: 'tc-grid' });
  const quick = h(
    'section',
    { class: 'panel quick' },
    h('div', { class: 'panel-head' }, h('div', null, h('h1', null, 'Jugar online'), h('p', { class: 'muted small' }, 'Elige un ritmo y te buscamos rival de tu nivel.')), modeSeg),
    grid,
    h(
      'p',
      { class: 'tc-help muted small' },
      icon('info', { size: 15 }),
      h('span', null, 'Cada jugador tiene los minutos indicados para toda la partida. El incremento suma esos segundos a tu reloj después de cada jugada. ', h('strong', null, 'Bala'), ' y ', h('strong', null, 'Blitz'), ' son partidas muy rápidas; ', h('strong', null, 'Rápidas'), ' y ', h('strong', null, 'Clásicas'), ' dan más tiempo para pensar.'),
    ),
  );

  function renderMode() {
    const effective = rated && !isGuest();
    fill(
      modeSeg,
      h('button', { role: 'radio', 'aria-checked': String(effective), onClick: () => setRated(true) }, icon('trophy', { size: 15 }), ' Clasificatoria'),
      h('button', { role: 'radio', 'aria-checked': String(!effective), onClick: () => setRated(false) }, 'Amistosa'),
    );
  }

  function setRated(v) {
    if (v && isGuest()) {
      openAuth({ reason: 'Inicia sesión o crea una cuenta para jugar partidas clasificatorias y tener rating.' });
      return;
    }
    rated = v;
    saveJson('jaque.rated', v);
    renderMode();
  }

  // Los botones se crean una vez; las estadísticas solo actualizan los contadores
  // (recrearlos cada pocos segundos podía hacer que se perdiera un clic).
  const waitEls = new Map();
  const tcButtons = [
    ...PRESETS.map((key) => {
      const wait = h('span', { class: 'tc-wait', title: 'Jugadores buscando', hidden: true });
      waitEls.set(key, wait);
      const tc = parseTc(key);
      const cat = categoryOf(tc);
      const min = tc.base / 60_000;
      const inc = tc.inc / 1000;
      return h(
        'button',
        {
          class: 'tc-btn',
          dataset: { cat, tc: key },
          title: `${min} ${min === 1 ? 'minuto' : 'minutos'} para cada jugador${inc ? ` y ${inc} ${inc === 1 ? 'segundo' : 'segundos'} más por cada jugada` : ', sin tiempo extra'}`,
          onClick: () => startSeek(key),
        },
        h('span', { class: 'tc-chip' }, icon(CATEGORY_ICONS[cat], { size: 13 }), CATEGORY_NAMES[cat]),
        h('span', { class: 'tc-time' }, h('strong', null, min), ' min'),
        h('span', { class: 'tc-inc' }, inc ? `+${inc} s por jugada` : 'sin incremento'),
        wait,
      );
    }),
    h(
      'button',
      { class: 'tc-btn tc-custom', title: 'Elige tú los minutos y el incremento', onClick: () => openCustomSeek(startSeek) },
      h('span', { class: 'tc-chip' }, icon('sliders', { size: 13 }), 'A medida'),
      h('span', { class: 'tc-time' }, h('strong', null, '?'), ' min'),
      h('span', { class: 'tc-inc' }, 'elige tu tiempo'),
    ),
  ];

  function renderGrid() {
    if (seeking) return renderSeeking();
    if (grid.firstChild !== tcButtons[0]) fill(grid, tcButtons);
    const counts = store.lobby?.seeks ?? {};
    for (const [key, el] of waitEls) {
      el.hidden = !counts[key];
      el.textContent = counts[key] ? `${counts[key]} buscando` : '';
    }
  }

  function renderSeeking() {
    if (!seeking) {
      clearInterval(seekTimer);
      return renderGrid();
    }
    const secs = Math.floor((Date.now() - seeking.since) / 1000);
    const range = Math.round(Math.min(1000, 150 + 25 * secs));
    fill(
      grid,
      h(
        'div',
        { class: 'seeking' },
        h('div', { class: 'spinner', 'aria-hidden': 'true' }),
        h('div', { class: 'seeking-title' }, `Buscando rival · ${seeking.tc}`),
        h(
          'div',
          { class: 'muted' },
          seeking.rated ? `Clasificatoria · rango ±${range >= 1000 ? 'cualquiera' : range}` : 'Amistosa',
          ` · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`,
        ),
        h('button', { class: 'btn', onClick: cancelSeek }, icon('x'), h('span', null, 'Cancelar')),
      ),
    );
  }

  async function startSeek(tc) {
    const r = rated && !isGuest();
    try {
      await request('seek', { tc, rated: r });
    } catch (err) {
      toast(err.message, { type: 'error' });
      return;
    }
    seeking = { tc, rated: r, since: Date.now() };
    clearInterval(seekTimer);
    seekTimer = setInterval(renderSeeking, 1000);
    renderGrid();
  }

  function cancelSeek() {
    request('seek:cancel').catch(() => {});
    seeking = null;
    clearInterval(seekTimer);
    renderGrid();
  }

  // ---- Otros modos ----
  const bigBtn = (iconOrName, title, sub, onClick, cls = '') =>
    h(
      'button',
      { class: `big-btn ${cls}`, onClick },
      typeof iconOrName === 'string' ? h('span', { class: 'big-icon' }, icon(iconOrName, { size: 24 })) : iconOrName,
      h('span', null, h('strong', null, title), h('small', null, sub)),
    );

  const statsEl = h('div', { class: 'stats' });
  const ratingsEl = h('div', { class: 'panel my-ratings' });
  const side = h(
    'aside',
    { class: 'lobby-side' },
    bigBtn('link', 'Jugar con un amigo', 'Comparte un enlace de invitación', openFriendSetup),
    bigBtn(lunaAvatar(44), 'Contra Luna', 'La IA que aprende de cada partida', openLunaSetup, 'luna-btn'),
    bigBtn('puzzle', 'Desafíos', desafiosResumen(), () => navigate('/desafios'), 'puzzle-btn'),
    bigBtn('users', 'Dos jugadores', 'En este dispositivo, también sin conexión', openLocalSetup),
    statsEl,
    ratingsEl,
  );

  function renderStats() {
    const s = store.lobby;
    if (!store.connected) {
      fill(statsEl, h('span', { class: 'offline' }, icon('wifiOff', { size: 16 }), ' Sin conexión: puedes jugar contra Luna o en local.'));
      return;
    }
    if (!s) return fill(statsEl);
    fill(
      statsEl,
      h('span', null, h('strong', null, s.online), ` jugador${s.online === 1 ? '' : 'es'} en línea`),
      h('span', null, h('strong', null, s.playing), ` partida${s.playing === 1 ? '' : 's'} en juego`),
    );
  }

  function renderRatings() {
    const me = store.me;
    if (!me || me.guest) {
      fill(
        ratingsEl,
        h('h2', null, 'Compite por el ranking'),
        h('p', { class: 'muted' }, 'Crea una cuenta gratis para tener rating Glicko-2 en cada ritmo y aparecer en la clasificación.'),
        h('div', { class: 'row' }, h('button', { class: 'btn btn-primary', onClick: () => openAuth({ tab: 'register' }) }, 'Crear cuenta'), h('button', { class: 'btn', onClick: () => openAuth() }, 'Entrar')),
      );
      return;
    }
    fill(
      ratingsEl,
      h('h2', null, h('a', { href: `#/@/${encodeURIComponent(me.name)}` }, 'Tus ratings')),
      h(
        'div',
        { class: 'rating-chips' },
        CATEGORIES.map((c) => {
          const r = me.ratings?.[c];
          return h('div', { class: 'rating-chip' }, h('span', { class: 'muted small' }, CATEGORY_NAMES[c]), h('strong', null, r ? `${r.rating}${r.provisional ? '?' : ''}` : '1500?'));
        }),
      ),
    );
  }

  // ---- Partidas en directo ----
  const liveGrid = h('div', { class: 'live-grid' });
  const live = h('section', { class: 'panel live' }, h('div', { class: 'panel-head' }, h('h2', null, 'Partidas en directo')), liveGrid);

  function renderLive() {
    const games = store.lobby?.live ?? [];
    const ids = games.map((g) => g.id).join(',');
    if (ids !== liveGrid.dataset.ids) {
      liveGrid.dataset.ids = ids;
      for (const cg of miniBoards.values()) cg.destroy();
      miniBoards.clear();
      if (!games.length) {
        fill(liveGrid, h('p', { class: 'muted' }, 'Ahora mismo no hay partidas en juego. ¡Empieza una!'));
        return;
      }
      fill(
        liveGrid,
        games.map((g) => {
          const boardEl = h('div', { class: 'mini-board' });
          const name = (p) => h('div', { class: 'mini-player' }, h('span', null, p.name), p.rating != null && h('span', { class: 'muted' }, ` ${p.rating}${p.provisional ? '?' : ''}`));
          const card = h('a', { class: 'live-card', href: `#/game/${g.id}` }, name(g.black), h('div', { class: 'mini-wrap' }, boardEl), name(g.white), h('div', { class: 'muted small' }, `${g.tc ?? '∞'} · ${g.rated ? 'Clasificatoria' : 'Amistosa'}`));
          queueMicrotask(() => {
            miniBoards.set(
              g.id,
              Chessground(boardEl, { viewOnly: true, coordinates: false, fen: g.fen, lastMove: g.lastMove ? [g.lastMove.slice(0, 2), g.lastMove.slice(2, 4)] : undefined, animation: { duration: 150 } }),
            );
          });
          return card;
        }),
      );
      return;
    }
    for (const g of games) miniBoards.get(g.id)?.set({ fen: g.fen, lastMove: g.lastMove ? [g.lastMove.slice(0, 2), g.lastMove.slice(2, 4)] : undefined });
  }

  // Tablero 3D girando como portada (solo en pantallas anchas).
  let showcase = null;
  let gone = false;
  if (settings.view === '3d' && can3d() && matchMedia('(min-width: 900px)').matches) {
    const stage = h('div', { class: 'showcase-stage' });
    side.prepend(
      h(
        'div',
        { class: 'panel showcase' },
        stage,
        h(
          'div',
          { class: 'showcase-caption' },
          h('div', null, h('strong', null, 'Ajedrez en 3D'), h('span', { class: 'muted small' }, 'Arrastra para girar el tablero')),
          h('button', { class: 'btn btn-small', onClick: openCustomize }, icon('palette', { size: 15 }), h('span', null, 'Personalizar')),
        ),
      ),
    );
    requestAnimationFrame(() => {
      if (gone) return;
      try {
        showcase = new Board3D(stage, { viewOnly: true, autoRotate: true });
        showcase.view.phi = 0.9;
        showcase.set(new Chess(SHOWCASE_FEN), { lastMove: ['g8', 'f6'] });
      } catch {
        stage.closest('.showcase')?.remove();
      }
    });
  }

  root.append(h('div', { class: 'lobby' }, quick, side, live));
  renderMode();
  renderGrid();
  renderStats();
  renderRatings();
  renderLive();

  // ---- Tiempo real ----
  const subscribe = () =>
    request('lobby:subscribe')
      .then(({ stats }) => {
        store.lobby = stats;
        renderStats();
        renderLive();
        if (!seeking) renderGrid();
      })
      .catch(() => {});
  subscribe();
  // Ratings al día (pueden haber cambiado tras una partida).
  api('/me')
    .then(({ me }) => set('me', me))
    .catch(() => {});

  const offSocket = listen({
    'lobby:stats': (stats) => {
      store.lobby = stats;
      renderStats();
      renderLive();
      if (!seeking) renderGrid();
    },
    'seek:matched': ({ gameId }) => {
      seeking = null;
      clearInterval(seekTimer);
      navigate(`/game/${gameId}`);
    },
    connect: subscribe,
    disconnect: () => {
      if (seeking) {
        seeking = null;
        clearInterval(seekTimer);
        renderGrid();
      }
    },
  });
  const offStore = [
    on('me', () => {
      renderMode();
      renderRatings();
    }),
    on('connected', renderStats),
  ];

  if (store.autoSeek) {
    const { tc, rated: r } = store.autoSeek;
    store.autoSeek = null;
    rated = r;
    renderMode();
    startSeek(tc);
  }

  return () => {
    if (seeking) request('seek:cancel').catch(() => {});
    clearInterval(seekTimer);
    request('lobby:unsubscribe').catch(() => {});
    offSocket();
    for (const off of offStore) off();
    for (const cg of miniBoards.values()) cg.destroy();
    gone = true;
    showcase?.destroy();
  };
}
