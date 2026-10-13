// Clasificación por ritmo de juego.
import { CATEGORIES, CATEGORY_NAMES } from '/shared/tc.js';
import { fill, h } from '../dom.js';
import { api } from '../net.js';
import { navigate, store } from '../store.js';

export default function leaderboard(root, cat) {
  const category = CATEGORIES.includes(cat) ? cat : 'blitz';
  const body = h('div', { class: 'table-wrap' }, h('div', { class: 'spinner' }));
  let disposed = false;

  root.append(
    h(
      'div',
      { class: 'page' },
      h(
        'div',
        { class: 'panel' },
        h(
          'div',
          { class: 'panel-head' },
          h('h1', null, 'Clasificación'),
          h(
            'div',
            { class: 'seg', role: 'tablist' },
            CATEGORIES.map((c) =>
              h('button', { role: 'tab', 'aria-selected': String(c === category), onClick: () => navigate(`/leaderboard/${c}`) }, CATEGORY_NAMES[c]),
            ),
          ),
        ),
        h('p', { class: 'muted small' }, 'Rating Glicko-2. Solo aparecen los jugadores con rating establecido (tras unas cuantas partidas clasificatorias).'),
        body,
      ),
    ),
  );

  api(`/leaderboard?cat=${category}`)
    .then(({ players }) => {
      if (disposed) return;
      if (!players.length) {
        fill(body, h('div', { class: 'empty-state' }, h('p', null, 'Todavía no hay nadie con rating establecido en esta categoría.'), h('a', { class: 'btn btn-primary', href: '#/' }, 'Jugar una clasificatoria')));
        return;
      }
      fill(
        body,
        h(
          'table',
          { class: 'table' },
          h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Jugador'), h('th', { class: 'num' }, 'Rating'), h('th', { class: 'num hide-sm' }, 'Partidas'), h('th', { class: 'num hide-sm' }, 'G / T / P'))),
          h(
            'tbody',
            null,
            players.map((p) =>
              h(
                'tr',
                { class: store.me?.name === p.username ? 'me' : '' },
                h('td', { class: `rank rank-${p.rank}` }, p.rank),
                h('td', null, h('a', { href: `#/@/${encodeURIComponent(p.username)}` }, p.username)),
                h('td', { class: 'num strong' }, p.rating),
                h('td', { class: 'num hide-sm' }, p.games),
                h('td', { class: 'num hide-sm muted' }, `${p.wins} / ${p.draws} / ${p.losses}`),
              ),
            ),
          ),
        ),
      );
    })
    .catch((err) => !disposed && fill(body, h('p', { class: 'muted' }, err.message)));

  return () => {
    disposed = true;
  };
}
