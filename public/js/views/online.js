// Partida online (como jugador o espectador).
import { other } from '/shared/clock.js';
import { confirmButton, h, toast } from '../dom.js';
import { GameScreen } from '../game-screen.js';
import { icon } from '../icons.js';
import { listen, request } from '../net.js';
import { settings } from '../settings.js';
import { play } from '../sound.js';
import { navigate, store } from '../store.js';
import { COLOR_NAMES, REASONS, gameKind, resultTitle } from '../text.js';
import { replayView } from './replay.js';

export default function onlineGame(root, id) {
  let screen = null;
  let state = null;
  let disposed = false;
  let replayCleanup = null;
  let receivedAt = 0;

  const btn = (label, iconName, onClick, cls = 'btn') => h('button', { class: cls, onClick }, iconName && icon(iconName), h('span', null, label));

  async function watch() {
    let res;
    try {
      res = await request('game:watch', id);
    } catch (err) {
      if (!screen) root.replaceChildren(h('div', { class: 'panel empty-state' }, h('p', null, err.message)));
      else toast(err.message, { type: 'error' });
      return;
    }
    if (disposed) return;
    if (res.notFound) {
      replayCleanup = replayView(root, id);
      return;
    }
    load(res.state);
  }

  function load(s) {
    const fresh = !screen;
    state = s;
    receivedAt = performance.now();
    if (!screen) {
      root.replaceChildren();
      screen = new GameScreen(root, { orientation: s.you ?? 'white', you: s.you, onMove: userMove });
    }
    screen.load(s.moves);
    screen.setClock(s.clock);
    if (fresh && s.status === 'playing' && s.you && s.moves.length < 2) {
      play('start');
      screen.flash(`¡Empieza la partida! Juegas con ${COLOR_NAMES[s.you]}`, { kind: 'start', duration: 2200 });
    }
    refresh();
    if (s.status === 'ended') showEnd(false);
  }

  function refresh() {
    updatePlayers();
    screen.setMovable(state.status === 'playing' && state.you ? state.you : null);
    updatePanel();
    updateTitle();
  }

  async function userMove(uci) {
    if (!state || state.status !== 'playing' || state.you !== screen.turn) return;
    const ply = screen.ply;
    const m = screen.push(uci);
    if (!m) return screen.renderBoard();
    if (state.clock && ply >= 2) {
      // Respuesta inmediata en pantalla; el servidor enviará los tiempos exactos.
      const snap = { white: screen.clockMs('white'), black: screen.clockMs('black'), running: other(state.you) };
      snap[state.you] += state.tc.inc;
      screen.setClock(snap);
    }
    refresh();
    try {
      const res = await request('game:move', { id, uci: m.lan, ply });
      if (res.rejected) {
        toast(res.rejected, { type: 'error' });
        load(res.state);
      }
    } catch (err) {
      toast(err.message, { type: 'error' });
      watch();
    }
  }

  const offEvents = listen({
    connect: () => {
      if (state) watch();
    },
    'game:move': (p) => {
      if (p.id !== id || !state) return;
      if (p.ply === screen.ply) {
        if (screen.history.at(-1)?.lan !== p.uci) return watch();
      } else if (p.ply === screen.ply + 1) {
        const m = screen.push(p.uci);
        if (!m) return watch();
        if (m.san.includes('+') && !m.san.includes('#') && screen.turn === state.you) screen.flash('¡Jaque!', { kind: 'danger' });
      } else {
        return watch();
      }
      Object.assign(state, { clock: p.clock, drawOffer: p.drawOffer, abortIn: p.abortIn });
      receivedAt = performance.now();
      screen.setClock(p.clock);
      refresh();
      if (state.you === screen.turn) screen.playPremove();
    },
    'game:end': (p) => {
      if (p.id !== id || !state) return;
      const wasPlaying = state.status === 'playing';
      state = { ...p.state, you: state.you };
      receivedAt = performance.now();
      if (p.state.moves.length !== screen.ply) screen.load(p.state.moves);
      screen.setClock(state.clock);
      refresh();
      showEnd(wasPlaying);
    },
    'game:offers': (p) => {
      if (p.id !== id || !state) return;
      const incoming =
        (p.drawOffer && p.drawOffer !== state.you && p.drawOffer !== state.drawOffer) ||
        (p.rematchOffer && p.rematchOffer !== state.you && p.rematchOffer !== state.rematchOffer);
      Object.assign(state, { drawOffer: p.drawOffer, rematchOffer: p.rematchOffer });
      if (incoming && state.you) play('notify');
      updateOffers();
      updateActions();
    },
    'game:presence': (p) => {
      if (p.id !== id || !state) return;
      state.presence = { white: p.white, black: p.black, spectators: p.spectators };
      receivedAt = performance.now();
      updatePlayers();
      updateStatus();
    },
    'game:rematch': (p) => {
      if (p.id === id) navigate(`/game/${p.newId}`);
    },
  });

  // Cuentas atrás (primera jugada, reclamar victoria).
  const countdown = setInterval(() => {
    if (state?.status === 'playing') updateStatus();
  }, 1000);

  function goneMs(color) {
    const g = state.presence?.[color];
    return g == null ? null : g + (performance.now() - receivedAt);
  }

  function updatePlayers() {
    const p = (color) => {
      const pl = state[color];
      return {
        name: pl.name,
        avatar: pl.avatar,
        href: pl.guest ? null : `#/@/${encodeURIComponent(pl.name)}`,
        rating: state.newRatings?.[color]?.rating ?? pl.rating,
        provisional: state.newRatings?.[color]?.provisional ?? pl.provisional,
        diff: state.ratingDiff?.[color] ?? null,
        online: state.status === 'playing' ? state.presence?.[color] == null : null,
      };
    };
    screen.setPlayers(p('white'), p('black'));
  }

  function updateTitle() {
    const myTurn = state.status === 'playing' && state.you === screen.turn;
    document.title = myTurn ? '● Tu turno · Jaque' : 'Partida · Jaque';
  }

  function updatePanel() {
    updateStatus();
    updateOffers();
    updateActions();
  }

  function updateStatus() {
    const you = state.you;
    const opp = you && other(you);
    const playing = state.status === 'playing';
    const lines = [h('div', { class: 'game-kind' }, gameKind(state))];

    if (playing) {
      const abortLeft = state.abortIn == null ? null : Math.max(0, state.abortIn - (performance.now() - receivedAt));
      if (you) {
        if (abortLeft != null && screen.ply < 2) {
          const secs = Math.ceil(abortLeft / 1000);
          lines.push(
            h(
              'div',
              { class: 'status-main' },
              screen.turn === you ? `Haz tu primera jugada · ${secs} s` : `Esperando la primera jugada del rival · ${secs} s`,
            ),
          );
        } else {
          lines.push(h('div', { class: `status-main ${screen.turn === you ? 'your-turn' : ''}` }, screen.turn === you ? 'Te toca mover' : 'Turno del rival'));
        }
        const gone = goneMs(opp);
        if (gone != null) {
          const left = Math.ceil((state.claimAfter - gone) / 1000);
          lines.push(
            h(
              'div',
              { class: 'warning' },
              left > 0
                ? `Tu rival se ha desconectado. Podrás reclamar la victoria en ${left} s.`
                : h('span', null, 'Tu rival sigue desconectado. ', btn('Reclamar victoria', 'trophy', () => act('game:claim', id), 'btn btn-small btn-primary')),
            ),
          );
        }
      } else {
        lines.push(h('div', { class: 'status-main' }, `Juegan las ${COLOR_NAMES[screen.turn]}`));
      }
    } else {
      lines.push(h('div', { class: 'status-main result' }, resultTitle(state.result)), h('div', { class: 'muted' }, REASONS[state.reason] ?? ''));
      if (state.ratingDiff && you) {
        const d = state.ratingDiff[you];
        lines.push(h('div', { class: `rating-change ${d > 0 ? 'up' : d < 0 ? 'down' : ''}` }, `Rating ${d > 0 ? '+' : ''}${d}`));
      }
    }
    if (state.presence?.spectators) {
      lines.push(h('div', { class: 'muted small' }, icon('eye', { size: 14 }), ` ${state.presence.spectators} espectador${state.presence.spectators === 1 ? '' : 'es'}`));
    }
    screen.setStatus(...lines);
  }

  function updateOffers() {
    const you = state.you;
    const opp = you && other(you);
    const playing = state.status === 'playing';
    const offers = [];
    if (playing && you && state.drawOffer === opp) {
      offers.push(
        h(
          'div',
          { class: 'offer' },
          h('span', null, 'Tu rival ofrece tablas'),
          btn('Aceptar', 'check', () => act('game:draw', { id, action: 'accept' }), 'btn btn-small btn-primary'),
          btn('Rechazar', 'x', () => act('game:draw', { id, action: 'decline' }), 'btn btn-small'),
        ),
      );
    } else if (playing && you && state.drawOffer === you) {
      offers.push(h('div', { class: 'offer muted' }, 'Has ofrecido tablas'));
    }
    if (!playing && you && state.rematchOffer === opp && !state.rematchId) {
      offers.push(
        h(
          'div',
          { class: 'offer' },
          h('span', null, 'Tu rival quiere la revancha'),
          btn('Aceptar', 'check', () => act('game:rematch', { id, action: 'offer' }), 'btn btn-small btn-primary'),
          btn('Rechazar', 'x', () => act('game:rematch', { id, action: 'decline' }), 'btn btn-small'),
        ),
      );
    } else if (!playing && you && state.rematchOffer === you) {
      offers.push(h('div', { class: 'offer muted' }, 'Revancha propuesta. Esperando respuesta…'));
    }
    screen.setOffers(...offers);
  }

  let actionsKey = '';
  function updateActions() {
    const you = state.you;
    const playing = state.status === 'playing';
    // No reconstruir los botones si nada relevante cambió (mantiene la confirmación de "Rendirse").
    const key = [state.status, you, screen.ply < 2, state.drawOffer, state.rematchOffer, state.rematchId, screen.analysisOn].join('|');
    if (key === actionsKey) return;
    actionsKey = key;
    const actions = [];
    if (playing && you) {
      if (screen.ply < 2) {
        actions.push(btn('Cancelar partida', 'x', () => act('game:abort', id)));
      } else {
        actions.push(
          h(
            'button',
            { class: 'btn', disabled: state.drawOffer === you, onClick: () => act('game:draw', { id, action: 'offer' }) },
            h('span', { class: 'half' }, '½'),
            h('span', null, 'Ofrecer tablas'),
          ),
          confirmButton({
            label: 'Rendirse',
            confirmLabel: '¿Rendirse?',
            className: 'btn btn-danger',
            icon: icon('flag'),
            needsConfirm: () => settings.confirmResign,
            onConfirm: () => act('game:resign', id),
          }),
        );
      }
    } else if (!playing) {
      const aborted = state.result === '*';
      if (you && !aborted && !state.rematchId && state.rematchOffer !== you) {
        actions.push(btn('Revancha', 'repeat', () => act('game:rematch', { id, action: 'offer' }), 'btn btn-primary'));
      }
      if (state.tc) {
        actions.push(
          btn('Nueva partida', 'plus', () => {
            store.autoSeek = { tc: state.tc.key, rated: state.rated };
            navigate('/');
          }),
        );
      }
      actions.push(btn(screen.analysisOn ? 'Ocultar análisis' : 'Analizar', 'activity', () => (screen.toggleAnalysis(), updatePanel())));
      if (!aborted) actions.push(h('a', { class: 'btn', href: `/api/games/${id}/pgn`, download: '' }, icon('download'), h('span', null, 'PGN')));
    }
    screen.setActions(...actions);
  }

  function showEnd(animate) {
    screen.setResult(`${state.result === '*' ? '' : `${state.result} · `}${resultTitle(state.result)}`);
    document.title = 'Partida terminada · Jaque';
    if (!animate) return;
    const you = state.you;
    const aborted = state.result === '*';
    let outcome = 'neutral';
    let title = resultTitle(state.result);
    if (!aborted && you) {
      outcome = state.winner === you ? 'win' : state.winner ? 'loss' : 'draw';
      title = { win: '¡Victoria!', loss: 'Derrota', draw: 'Tablas' }[outcome];
    }
    const actions = [];
    if (you && !aborted) actions.push({ label: 'Revancha', icon: 'repeat', primary: true, run: () => act('game:rematch', { id, action: 'offer' }) });
    if (state.tc) {
      actions.push({
        label: 'Nueva partida',
        icon: 'plus',
        run: () => {
          store.autoSeek = { tc: state.tc.key, rated: state.rated };
          navigate('/');
        },
      });
    }
    if (!aborted) {
      actions.push({
        label: 'Analizar',
        icon: 'activity',
        run: () => {
          if (!screen.analysisOn) screen.toggleAnalysis();
          updateActions();
        },
      });
    }
    screen.showResult({
      outcome,
      title,
      subtitle: REASONS[state.reason] ?? '',
      ratingDiff: you && state.ratingDiff ? state.ratingDiff[you] : null,
      newRating: you && state.newRatings ? state.newRatings[you].rating : null,
      actions,
    });
  }

  async function act(event, data) {
    try {
      await request(event, data);
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  }

  watch();

  return () => {
    disposed = true;
    clearInterval(countdown);
    offEvents();
    if (state) request('game:unwatch', id).catch(() => {});
    screen?.destroy();
    replayCleanup?.();
    document.title = 'Jaque · Ajedrez online competitivo';
  };
}
