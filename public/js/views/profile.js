// Perfil de un jugador: ratings, estadísticas e historial de partidas.
import { CATEGORIES, CATEGORY_NAMES } from '/shared/tc.js';
import { avatarEl, fill, fmtDate, h, modal, signed, timeAgo, toast } from '../dom.js';
import { icon } from '../icons.js';
import { api } from '../net.js';
import { respondRequest, sendFriendRequest, social } from '../social.js';
import { set, store } from '../store.js';
import { REASONS, plural } from '../text.js';
import { openFriends } from './friends.js';

/** Selector de avatar: icono y color de fondo. */
async function openAvatarPicker(current, onSaved) {
  const { icons, colors } = await api('/avatars');
  const sel = { icon: current?.icon ?? icons[0], color: current?.color ?? colors[0] };
  const preview = h('div', { class: 'avatar-preview' });
  const renderPreview = () => fill(preview, avatarEl(sel, 84));
  const pick = (list, key, render) => {
    const el = h('div', { class: `avatar-grid ${key}` });
    for (const value of list) {
      const b = h('button', { type: 'button', class: 'avatar-opt', 'aria-pressed': String(sel[key] === value), onClick: () => {
        sel[key] = value;
        for (const x of el.children) x.setAttribute('aria-pressed', String(x === b));
        renderPreview();
      } }, render(value));
      el.append(b);
    }
    return el;
  };
  renderPreview();
  const dlg = modal({
    title: 'Tu avatar',
    className: 'modal-narrow',
    body: h(
      'div',
      { class: 'form' },
      preview,
      h('div', { class: 'field' }, h('span', null, 'Icono'), pick(icons, 'icon', (v) => h('span', { class: 'avatar-opt-icon' }, v))),
      h('div', { class: 'field' }, h('span', null, 'Color'), pick(colors, 'color', (v) => h('span', { class: 'avatar-opt-color', style: { background: v } }))),
      h(
        'button',
        {
          class: 'btn btn-primary btn-block',
          onClick: async () => {
            try {
              const { avatar } = await api('/me/avatar', { method: 'POST', body: sel });
              set('me', { ...store.me, avatar });
              dlg.close();
              onSaved(avatar);
            } catch (err) {
              toast(err.message, { type: 'error' });
            }
          },
        },
        'Guardar avatar',
      ),
    ),
  });
}

export default function profile(root, rawName) {
  const name = decodeURIComponent(rawName);
  let disposed = false;
  const page = h('div', { class: 'page' }, h('div', { class: 'panel' }, h('div', { class: 'spinner' })));
  root.append(page);

  function outcome(g) {
    if (g.result === '1/2-1/2') return ['draw', 'Tablas'];
    const won = (g.result === '1-0') === (g.color === 'white');
    return won ? ['win', 'Victoria'] : ['loss', 'Derrota'];
  }

  function gameRow(g) {
    const me = g[g.color];
    const opp = g[g.color === 'white' ? 'black' : 'white'];
    const [cls, label] = outcome(g);
    return h(
      'tr',
      { class: 'clickable', onClick: () => (location.hash = `/game/${g.id}`) },
      h('td', null, h('span', { class: `result-badge ${cls}` }, label), h('div', { class: 'muted small' }, REASONS[g.reason] ?? '')),
      h('td', null, h('span', { class: `piece-dot ${g.color === 'white' ? 'black' : 'white'}` }), ' ', h('a', { href: `#/@/${encodeURIComponent(opp.name)}`, onClick: (e) => e.stopPropagation() }, opp.name), opp.rating != null && h('span', { class: 'muted' }, ` (${opp.rating})`)),
      h('td', { class: 'num' }, me.diff != null ? h('span', { class: `diff ${me.diff > 0 ? 'up' : me.diff < 0 ? 'down' : ''}` }, signed(me.diff)) : h('span', { class: 'muted' }, '—')),
      h('td', { class: 'hide-sm' }, `${g.tc ?? '∞'} · ${CATEGORY_NAMES[g.category]}`, h('div', { class: 'muted small' }, g.rated ? 'Clasificatoria' : 'Amistosa')),
      h('td', { class: 'num hide-sm muted' }, Math.ceil(g.plies / 2)),
      h('td', { class: 'num muted small' }, timeAgo(g.endedAt)),
    );
  }

  api(`/users/${encodeURIComponent(name)}`)
    .then(({ user, games }) => {
      if (disposed) return;
      document.title = `${user.username} · Jaque`;
      const tbody = h('tbody', null, games.map(gameRow));
      let last = games.at(-1)?.endedAt;
      const more = h(
        'button',
        {
          class: 'btn',
          hidden: games.length < 20,
          onClick: async () => {
            more.disabled = true;
            const res = await api(`/users/${encodeURIComponent(user.username)}/games?before=${last}`).catch(() => ({ games: [] }));
            tbody.append(...res.games.map(gameRow));
            last = res.games.at(-1)?.endedAt ?? last;
            more.hidden = res.games.length < 20;
            more.disabled = false;
          },
        },
        'Cargar más',
      );
      const s = user.stats;
      let avatarBox;
      function relationActions(u) {
        const box = h('div', { class: 'row profile-actions' });
        const render = (rel) => {
          const btns = [];
          if (rel === 'self') {
            btns.push(h('button', { class: 'btn btn-small', onClick: () => openAvatarPicker(u.avatar, (a) => ((u.avatar = a), fill(avatarBox, avatarEl(a, 64)))) }, 'Cambiar avatar'));
          } else if (store.me && !store.me.guest) {
            if (rel === 'friends') {
              btns.push(
                h('button', { class: 'btn btn-small btn-primary', onClick: () => openFriends({ chatWith: u.userId }) }, icon('message', { size: 15 }), h('span', null, 'Mensaje')),
                h('span', { class: 'chip' }, '✓ Amigos'),
              );
            } else if (rel === 'outgoing') {
              btns.push(h('span', { class: 'chip' }, 'Solicitud enviada'));
            } else if (rel === 'incoming') {
              btns.push(h('button', { class: 'btn btn-small btn-primary', onClick: async () => (await respondRequest(u.userId, true), render('friends')) }, 'Aceptar solicitud de amistad'));
            } else {
              btns.push(
                h(
                  'button',
                  {
                    class: 'btn btn-small btn-primary',
                    onClick: async () => {
                      try {
                        const res = await sendFriendRequest(u.username);
                        render(res.accepted ? 'friends' : 'outgoing');
                      } catch (err) {
                        toast(err.message, { type: 'error' });
                      }
                    },
                  },
                  icon('plus', { size: 15 }),
                  h('span', null, 'Añadir amigo'),
                ),
              );
            }
          }
          fill(box, btns);
        };
        render(social.friends.has(u.userId) ? 'friends' : u.relation);
        return box;
      }
      fill(
        page,
        h(
          'section',
          { class: 'panel profile-head' },
          (avatarBox = h('div', { class: 'profile-avatar' }, avatarEl(user.avatar, 64))),
          h(
            'div',
            { class: 'profile-id' },
            h('h1', null, user.username),
            h('p', { class: 'muted' }, `Miembro desde el ${fmtDate(user.createdAt)} · visto ${timeAgo(user.lastSeen)}`),
            relationActions(user),
          ),
          h(
            'div',
            { class: 'profile-stats' },
            h('div', null, h('strong', null, s.games), h('span', null, 'partidas')),
            h('div', { class: 'win' }, h('strong', null, s.wins), h('span', null, 'victorias')),
            h('div', null, h('strong', null, s.draws), h('span', null, 'tablas')),
            h('div', { class: 'loss' }, h('strong', null, s.losses), h('span', null, 'derrotas')),
          ),
        ),
        h(
          'section',
          { class: 'rating-cards' },
          CATEGORIES.map((c) => {
            const r = user.ratings[c];
            return h(
              'div',
              { class: 'panel rating-card' },
              h('div', { class: 'muted' }, CATEGORY_NAMES[c]),
              h('div', { class: 'rating-big' }, r.rating, r.provisional && h('span', { class: 'prov', title: 'Rating provisional: juega más partidas para fijarlo' }, '?')),
              h('div', { class: 'muted small' }, r.games ? `${plural(r.games, 'partida', 'partidas')} · máx. ${r.peak}` : 'Sin partidas clasificatorias'),
              r.games > 0 && h('div', { class: 'wdl', title: `${r.wins} victorias, ${r.draws} tablas, ${r.losses} derrotas` }, wdlBar(r)),
            );
          }),
        ),
        h(
          'section',
          { class: 'panel' },
          h('div', { class: 'panel-head' }, h('h2', null, 'Partidas recientes')),
          games.length
            ? h('div', { class: 'table-wrap' }, h('table', { class: 'table games-table' }, h('thead', null, h('tr', null, h('th', null, 'Resultado'), h('th', null, 'Rival'), h('th', { class: 'num' }, 'Rating'), h('th', { class: 'hide-sm' }, 'Ritmo'), h('th', { class: 'num hide-sm' }, 'Jugadas'), h('th', { class: 'num' }, 'Fecha'))), tbody))
            : h('p', { class: 'muted' }, 'Todavía no ha jugado ninguna partida.'),
          h('div', { class: 'center' }, more),
        ),
      );
    })
    .catch((err) => {
      if (disposed) return;
      fill(page, h('div', { class: 'panel empty-state' }, h('h1', null, err.status === 404 ? 'Jugador no encontrado' : 'Error'), h('p', { class: 'muted' }, err.message), h('a', { class: 'btn btn-primary', href: '#/' }, icon('prev'), h('span', null, 'Volver'))));
    });

  function wdlBar(r) {
    const total = r.wins + r.draws + r.losses || 1;
    return [
      h('span', { class: 'w', style: { width: `${(r.wins / total) * 100}%` } }),
      h('span', { class: 'd', style: { width: `${(r.draws / total) * 100}%` } }),
      h('span', { class: 'l', style: { width: `${(r.losses / total) * 100}%` } }),
    ];
  }

  return () => {
    disposed = true;
    document.title = 'Jaque · Ajedrez online competitivo';
  };
}
