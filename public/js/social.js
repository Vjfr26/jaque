// Estado social en tiempo real: amigos, actividad, solicitudes, mensajes e invitaciones.
import { avatarEl, h, timeAgo, toast } from './dom.js';
import { listen, request } from './net.js';
import { play } from './sound.js';
import { emit, navigate, on, store } from './store.js';
import { gameKind } from './text.js';

export const social = {
  ready: false,
  friends: new Map(), // userId -> { userId, username, avatar, activity, unread, lastSeen }
  incoming: [],
  outgoing: [],
  openChat: null, // userId de la conversación abierta en el panel
};

const changed = () => emit('social', social);

export function unreadTotal() {
  let n = social.incoming.length;
  for (const f of social.friends.values()) n += f.unread ?? 0;
  return n;
}

export async function refreshSocial() {
  if (!store.me || store.me.guest || !store.connected) {
    social.ready = false;
    social.friends.clear();
    social.incoming = [];
    social.outgoing = [];
    changed();
    return;
  }
  try {
    const data = await request('friends:list');
    social.friends = new Map(data.friends.map((f) => [f.userId, f]));
    social.incoming = data.incoming;
    social.outgoing = data.outgoing;
    social.ready = true;
    changed();
  } catch {
    // sin conexión: se reintentará al reconectar
  }
}

/** Texto corto con la actividad de un amigo. */
export function activityText(f) {
  const a = f.activity ?? { state: 'offline', lastSeen: f.lastSeen };
  if (a.state === 'playing') return `Jugando ${a.tc ?? 'sin reloj'} contra ${a.opponent}`;
  if (a.state === 'seeking') return `Buscando partida ${a.tc}`;
  if (a.state === 'online') return 'En línea';
  return a.lastSeen ? `Desconectado · visto ${timeAgo(a.lastSeen)}` : 'Desconectado';
}

const STATE_ORDER = { playing: 0, seeking: 1, online: 2, offline: 3 };
export const sortedFriends = () =>
  [...social.friends.values()].sort(
    (a, b) => (STATE_ORDER[a.activity?.state] ?? 3) - (STATE_ORDER[b.activity?.state] ?? 3) || a.username.localeCompare(b.username),
  );

let openPanel = () => {};
/** El panel de amigos registra aquí cómo abrirse (evita dependencias circulares). */
export function setPanelOpener(fn) {
  openPanel = fn;
}

listen({
  connect: () => refreshSocial(),
  'friends:activity': ({ userId, activity }) => {
    const f = social.friends.get(userId);
    if (!f) return;
    const was = f.activity?.state;
    f.activity = activity;
    changed();
    if (was === 'offline' && activity.state !== 'offline') {
      toast(`${f.username} se ha conectado`, { icon: avatarEl(f.avatar, 28), timeout: 3500 });
    }
  },
  'friends:request': ({ user }) => {
    if (!social.incoming.some((u) => u.userId === user.userId)) social.incoming.unshift(user);
    changed();
    play('notify');
    toast(`${user.username} quiere ser tu amigo`, {
      icon: avatarEl(user.avatar, 28),
      timeout: 8000,
      actions: [
        { label: 'Aceptar', primary: true, run: () => respondRequest(user.userId, true) },
        { label: 'Ver', run: () => openPanel() },
      ],
    });
  },
  'friends:accepted': ({ user, activity }) => {
    social.outgoing = social.outgoing.filter((u) => u.userId !== user.userId);
    social.friends.set(user.userId, { ...user, activity, unread: 0 });
    changed();
    play('notify');
    toast(`${user.username} y tú ya sois amigos`, { icon: avatarEl(user.avatar, 28), type: 'success' });
  },
  'friends:removed': ({ userId }) => {
    social.friends.delete(userId);
    social.outgoing = social.outgoing.filter((u) => u.userId !== userId);
    changed();
  },
  'chat:message': ({ message, from }) => {
    const mine = message.from === store.me?.userId;
    const otherId = mine ? message.to : message.from;
    emit('chat:message', message);
    if (mine) return;
    const f = social.friends.get(otherId);
    if (social.openChat === otherId) {
      request('chat:read', { with: otherId }).catch(() => {});
      return;
    }
    if (f) f.unread = (f.unread ?? 0) + 1;
    changed();
    play('notify');
    toast(h('span', null, h('strong', null, from.username), `: ${message.body.length > 80 ? `${message.body.slice(0, 80)}…` : message.body}`), {
      icon: avatarEl(from.avatar, 28),
      timeout: 7000,
      action: { label: 'Responder', run: () => openPanel({ chatWith: otherId }) },
    });
  },
  'challenge:invite': (c) => {
    play('notify');
    const close = toast(h('span', null, h('strong', null, c.from.username), ` te reta: ${gameKind(c)}`), {
      icon: avatarEl(c.from.avatar, 28),
      type: 'invite',
      timeout: 30_000,
      actions: [
        {
          label: 'Aceptar',
          primary: true,
          run: async () => {
            try {
              const { gameId } = await request('challenge:accept', c.id);
              navigate(`/game/${gameId}`);
            } catch (err) {
              toast(err.message, { type: 'error' });
            }
          },
        },
        { label: 'Rechazar', run: () => request('challenge:decline', c.id).catch(() => {}) },
      ],
    });
    invites.set(c.id, close);
  },
  'challenge:cancelled': ({ id }) => {
    invites.get(id)?.();
    invites.delete(id);
  },
});

const invites = new Map();

export async function sendFriendRequest(username) {
  const res = await request('friends:request', username);
  if (res.accepted) {
    social.friends.set(res.user.userId, { ...res.user, activity: res.activity, unread: 0 });
    social.incoming = social.incoming.filter((u) => u.userId !== res.user.userId);
  } else if (!social.outgoing.some((u) => u.userId === res.user.userId)) {
    social.outgoing.unshift(res.user);
  }
  changed();
  return res;
}

export async function respondRequest(userId, accept) {
  try {
    const res = await request('friends:respond', { userId, accept });
    social.incoming = social.incoming.filter((u) => u.userId !== userId);
    if (res.accepted && res.user) social.friends.set(userId, { ...res.user, unread: 0 });
    changed();
  } catch (err) {
    toast(err.message, { type: 'error' });
  }
}

export async function removeFriend(userId) {
  await request('friends:remove', userId);
  social.friends.delete(userId);
  social.outgoing = social.outgoing.filter((u) => u.userId !== userId);
  changed();
}

let lastUser;
on('me', (me) => {
  const uid = me && !me.guest ? me.userId : null;
  if (uid === lastUser && social.ready) return;
  lastUser = uid;
  refreshSocial();
});
