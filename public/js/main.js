// Arranque de la aplicación: cabecera, enrutado y conexión.
import { avatarEl, fill, h, toast } from './dom.js';
import { icon } from './icons.js';
import { api, getSocket } from './net.js';
import { applyAppearance } from './settings.js';
import { unreadTotal } from './social.js';
import { navigate, on, set, store } from './store.js';
import { logout, openAuth } from './views/auth.js';
import challenge from './views/challenge.js';
import desafios, { desafio } from './views/desafios.js';
import { openFriends } from './views/friends.js';
import leaderboard from './views/leaderboard.js';
import lobby from './views/lobby.js';
import localGame from './views/local.js';
import onlineGame from './views/online.js';
import { openPrefs } from './views/prefs.js';
import profile from './views/profile.js';

applyAppearance();

const routes = [
  [/^\/?$/, (root) => lobby(root)],
  [/^\/play\/luna$/, (root) => localGame(root, 'luna')],
  [/^\/play\/ai$/, () => navigate('/play/luna')],
  [/^\/play\/local$/, (root) => localGame(root, 'hotseat')],
  [/^\/game\/([A-Za-z0-9]{4,16})$/, (root, id) => onlineGame(root, id)],
  [/^\/c\/([A-Za-z0-9]{4,16})$/, (root, id) => challenge(root, id)],
  [/^\/leaderboard(?:\/(\w+))?$/, (root, cat) => leaderboard(root, cat)],
  [/^\/@\/([^/]+)$/, (root, name) => profile(root, name)],
  [/^\/desafios$/, (root) => desafios(root)],
  [/^\/desafios\/([\w-]+)$/, (root, id) => desafio(root, id)],
];

const app = document.getElementById('app');
let cleanup = null;
let currentPath = null;

function route() {
  const path = location.hash.replace(/^#/, '') || '/';
  currentPath = path;
  try {
    cleanup?.();
  } catch (err) {
    console.error(err);
  }
  cleanup = null;
  app.replaceChildren();
  window.scrollTo(0, 0);
  updateNav(path);
  for (const [re, view] of routes) {
    const m = path.match(re);
    if (m) {
      cleanup = view(app, ...m.slice(1)) ?? null;
      return;
    }
  }
  app.append(h('div', { class: 'panel empty-state narrow' }, h('h1', null, 'Página no encontrada'), h('a', { class: 'btn btn-primary', href: '#/' }, 'Ir al inicio')));
}

// ---- Cabecera ----
const navLinks = {
  play: h('a', { href: '#/', class: 'nav-link' }, 'Jugar'),
  desafios: h('a', { href: '#/desafios', class: 'nav-link' }, icon('puzzle', { size: 16 }), h('span', null, 'Desafíos')),
  leaderboard: h('a', { href: '#/leaderboard', class: 'nav-link' }, icon('trophy', { size: 16 }), h('span', null, 'Clasificación')),
};
const onlineEl = h('span', { class: 'online-count', title: 'Jugadores en línea' });
const friendsBadge = h('span', { class: 'badge', hidden: true });
const friendsBtn = h(
  'button',
  { class: 'icon-btn badge-host', title: 'Amigos y mensajes', 'aria-label': 'Amigos y mensajes', onClick: () => openFriends() },
  icon('users'),
  friendsBadge,
);
function renderFriendsBadge() {
  const n = unreadTotal();
  friendsBadge.hidden = n === 0;
  friendsBadge.textContent = n > 99 ? '99+' : String(n);
}
const accountEl = h('div', { class: 'account' });

function updateNav(path) {
  navLinks.play.classList.toggle('active', path === '/' || path.startsWith('/play') || path.startsWith('/game'));
  navLinks.leaderboard.classList.toggle('active', path.startsWith('/leaderboard'));
  navLinks.desafios.classList.toggle('active', path.startsWith('/desafios'));
}

function renderAccount() {
  const me = store.me;
  if (!me || me.guest) {
    fill(
      accountEl,
      h('button', { class: 'btn btn-ghost', onClick: () => openAuth() }, 'Entrar'),
      h('button', { class: 'btn btn-primary hide-xs', onClick: () => openAuth({ tab: 'register' }) }, 'Crear cuenta'),
    );
    return;
  }
  const menu = h(
    'div',
    { class: 'menu', hidden: true },
    h('a', { href: `#/@/${encodeURIComponent(me.name)}`, class: 'menu-item' }, icon('user', { size: 16 }), h('span', null, 'Mi perfil')),
    h('button', { class: 'menu-item', onClick: () => logout() }, icon('logout', { size: 16 }), h('span', null, 'Cerrar sesión')),
  );
  const toggleBtn = h(
    'button',
    {
      class: 'btn btn-ghost user-btn',
      'aria-haspopup': 'menu',
      onClick: (e) => {
        e.stopPropagation();
        menu.hidden = !menu.hidden;
      },
    },
    me.avatar ? avatarEl(me.avatar, 24) : icon('user', { size: 16 }),
    h('span', { class: 'user-name' }, me.name),
  );
  fill(accountEl, h('div', { class: 'menu-wrap' }, toggleBtn, menu));
}
document.addEventListener('click', () => {
  for (const m of document.querySelectorAll('.menu')) m.hidden = true;
});

function renderOnline() {
  if (!store.connected) {
    fill(onlineEl, icon('wifiOff', { size: 15 }), h('span', { class: 'hide-xs' }, ' sin conexión'));
    onlineEl.classList.add('offline');
    return;
  }
  onlineEl.classList.remove('offline');
  const n = store.lobby?.online;
  fill(onlineEl, h('span', { class: 'dot' }), n != null ? ` ${n}` : '');
}

document.getElementById('topbar').append(
  h('a', { href: '#/', class: 'brand', 'aria-label': 'Jaque, inicio' }, h('img', { src: '/icons/favicon.svg', alt: '', width: 28, height: 28 }), h('span', null, 'Jaque')),
  h('nav', { class: 'main-nav' }, navLinks.play, navLinks.desafios, navLinks.leaderboard),
  h('div', { class: 'top-right' }, onlineEl, friendsBtn, h('button', { class: 'icon-btn', title: 'Ajustes', 'aria-label': 'Ajustes', onClick: openPrefs }, icon('sliders')), accountEl),
);

on('me', renderAccount);
on('social', renderFriendsBadge);
on('connected', renderOnline);
on('route:reload', route);

// Si tienes una partida en curso, volver a ella.
on('activeGame', (gameId) => {
  if (!gameId || currentPath === `/game/${gameId}`) return;
  if (currentPath === '/' || currentPath?.startsWith('/c/')) navigate(`/game/${gameId}`);
  else toast('Tienes una partida en curso.', { action: { label: 'Volver', run: () => navigate(`/game/${gameId}`) }, timeout: 10_000 });
});

// Recuento de jugadores en la cabecera.
getSocket().on('lobby:stats', (s) => {
  store.lobby = s;
  renderOnline();
});

window.addEventListener('hashchange', route);
renderAccount();
renderOnline();

api('/me')
  .then(({ me }) => set('me', me))
  .catch(() => {});
getSocket();
route();

// Aplicación instalable y modos sin conexión (contra Luna y local).
if ('serviceWorker' in navigator && window.isSecureContext) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
