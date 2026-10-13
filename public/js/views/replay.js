// Partida terminada guardada en el servidor: revisión, análisis y PGN.
import { fmtDate, h } from '../dom.js';
import { GameScreen } from '../game-screen.js';
import { icon } from '../icons.js';
import { api } from '../net.js';
import { store } from '../store.js';
import { REASONS, gameKind, resultTitle } from '../text.js';

export function replayView(root, id) {
  let screen = null;
  let disposed = false;

  api(`/games/${encodeURIComponent(id)}`)
    .then(({ game }) => {
      if (disposed) return;
      root.replaceChildren();
      const mine = store.me && !store.me.guest ? (game.black.name === store.me.name ? 'black' : 'white') : 'white';
      screen = new GameScreen(root, { orientation: mine });
      const player = (p) => ({
        name: p.name,
        href: p.registered ? `#/@/${encodeURIComponent(p.name)}` : null,
        rating: p.rating,
        diff: p.diff,
      });
      screen.setPlayers(player(game.white), player(game.black));
      screen.load(game.moves);
      screen.setResult(`${game.result} · ${resultTitle(game.result)}`);
      screen.setStatus(
        h('div', { class: 'game-kind' }, gameKind(game)),
        h('div', { class: 'status-main result' }, resultTitle(game.result)),
        h('div', { class: 'muted' }, REASONS[game.reason] ?? ''),
        h('div', { class: 'muted small' }, fmtDate(game.endedAt)),
      );
      const analyse = h(
        'button',
        {
          class: 'btn btn-primary',
          onClick: () => {
            const on = screen.toggleAnalysis();
            analyse.lastChild.textContent = on ? 'Ocultar análisis' : 'Analizar';
          },
        },
        icon('activity'),
        h('span', null, 'Analizar'),
      );
      screen.setActions(analyse, h('a', { class: 'btn', href: `/api/games/${encodeURIComponent(id)}/pgn`, download: '' }, icon('download'), h('span', null, 'Descargar PGN')));
      screen.goTo(game.moves.length);
    })
    .catch((err) => {
      if (disposed) return;
      root.replaceChildren(
        h(
          'div',
          { class: 'panel empty-state' },
          h('h2', null, err.status === 404 ? 'Partida no encontrada' : 'No se pudo cargar la partida'),
          h('p', { class: 'muted' }, err.status === 404 ? 'Puede que se cancelara antes de empezar o que el enlace sea incorrecto.' : err.message),
          h('a', { class: 'btn btn-primary', href: '#/' }, 'Volver al inicio'),
        ),
      );
    });

  return () => {
    disposed = true;
    screen?.destroy();
  };
}
