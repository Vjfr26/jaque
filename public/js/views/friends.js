// Panel lateral de amigos: lista con actividad, solicitudes, chat privado y retos.
import { CATEGORY_NAMES, PRESETS, categoryOf, parseTc } from '/shared/tc.js';
import { avatarEl, fill, h, toast } from '../dom.js';
import { icon } from '../icons.js';
import { request } from '../net.js';
import { activityText, removeFriend, respondRequest, sendFriendRequest, setPanelOpener, social, sortedFriends } from '../social.js';
import { navigate, on, store } from '../store.js';
import { openAuth } from './auth.js';

let panel = null;

export function openFriends({ chatWith } = {}) {
  if (!store.me || store.me.guest) {
    openAuth({ tab: 'register', reason: 'Crea una cuenta para añadir amigos, chatear con ellos y ver qué están jugando.' });
    return;
  }
  if (!panel) panel = createPanel();
  panel.show();
  if (chatWith) panel.chat(chatWith);
  else panel.list();
}
setPanelOpener(openFriends);

const timeFmt = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });

function createPanel() {
  const body = h('div', { class: 'drawer-body' });
  const title = h('h2', null, 'Amigos');
  const backBtn = h('button', { class: 'icon-btn', 'aria-label': 'Volver', hidden: true, onClick: () => list() }, icon('prev'));
  const drawer = h(
    'aside',
    { class: 'drawer', role: 'dialog', 'aria-label': 'Amigos', 'aria-modal': 'false' },
    h('header', { class: 'drawer-head' }, backBtn, title, h('button', { class: 'icon-btn', 'aria-label': 'Cerrar', onClick: () => hide() }, icon('x'))),
    body,
  );
  const scrim = h('div', { class: 'drawer-scrim', onClick: () => hide() });
  document.body.append(scrim, drawer);

  let mode = 'list';
  let chatId = null;
  let offMsg = null;

  const onKey = (e) => {
    if (e.key === 'Escape' && drawer.classList.contains('open')) hide();
  };
  document.addEventListener('keydown', onKey);
  // Al entrar en una partida (o un reto) el panel se cierra para dejar libre el tablero.
  window.addEventListener('hashchange', () => {
    if (/^#\/(game|c|play)\//.test(location.hash)) hide();
  });
  on('social', () => {
    if (mode === 'list') renderList();
    else if (mode === 'chat') renderChatHeader();
  });

  function show() {
    drawer.classList.add('open');
    scrim.classList.add('open');
  }

  function hide() {
    drawer.classList.remove('open');
    scrim.classList.remove('open');
    social.openChat = null;
    offMsg?.();
    offMsg = null;
    mode = 'list';
  }

  // ---- Lista ----
  function list() {
    mode = 'list';
    social.openChat = null;
    offMsg?.();
    offMsg = null;
    backBtn.hidden = true;
    title.textContent = 'Amigos';
    renderList();
  }

  function renderList() {
    const input = h('input', { class: 'field-input', placeholder: 'Nombre de usuario', maxlength: 20, autocomplete: 'off', spellcheck: 'false' });
    const addForm = h(
      'form',
      {
        class: 'add-friend',
        onSubmit: async (e) => {
          e.preventDefault();
          const name = input.value.trim();
          if (!name) return;
          try {
            const res = await sendFriendRequest(name);
            input.value = '';
            toast(res.accepted ? `${res.user.username} y tú ya sois amigos` : `Solicitud enviada a ${res.user.username}`, { type: 'success' });
          } catch (err) {
            toast(err.message, { type: 'error' });
          }
        },
      },
      input,
      h('button', { class: 'btn btn-primary', type: 'submit' }, icon('plus', { size: 16 }), h('span', null, 'Añadir')),
    );

    const sections = [addForm];
    if (social.incoming.length) {
      sections.push(
        h('h3', { class: 'drawer-section' }, `Solicitudes (${social.incoming.length})`),
        social.incoming.map((u) =>
          h(
            'div',
            { class: 'friend-row' },
            avatarEl(u.avatar, 38),
            h('div', { class: 'friend-main' }, h('a', { class: 'friend-name', href: `#/@/${encodeURIComponent(u.username)}` }, u.username), h('span', { class: 'muted small' }, 'Quiere ser tu amigo')),
            h('button', { class: 'btn btn-small btn-primary', onClick: () => respondRequest(u.userId, true) }, 'Aceptar'),
            h('button', { class: 'icon-btn', title: 'Rechazar', 'aria-label': 'Rechazar', onClick: () => respondRequest(u.userId, false) }, icon('x', { size: 16 })),
          ),
        ),
      );
    }

    const friends = sortedFriends();
    const online = friends.filter((f) => f.activity?.state && f.activity.state !== 'offline').length;
    sections.push(h('h3', { class: 'drawer-section' }, friends.length ? `Amigos · ${online} en línea` : 'Amigos'));
    if (!social.ready) sections.push(h('p', { class: 'muted small' }, 'Conectando…'));
    else if (!friends.length) sections.push(h('p', { class: 'muted small empty-friends' }, 'Aún no tienes amigos. Escribe el nombre de otro jugador para enviarle una solicitud.'));
    for (const f of friends) sections.push(friendRow(f));

    if (social.outgoing.length) {
      sections.push(
        h('h3', { class: 'drawer-section' }, 'Solicitudes enviadas'),
        social.outgoing.map((u) =>
          h(
            'div',
            { class: 'friend-row muted-row' },
            avatarEl(u.avatar, 32),
            h('div', { class: 'friend-main' }, h('span', { class: 'friend-name' }, u.username), h('span', { class: 'muted small' }, 'Pendiente')),
            h('button', { class: 'btn btn-small btn-ghost', onClick: () => removeFriend(u.userId).catch((e) => toast(e.message, { type: 'error' })) }, 'Cancelar'),
          ),
        ),
      );
    }
    fill(body, sections);
  }

  function friendRow(f) {
    const state = f.activity?.state ?? 'offline';
    const actions = [];
    actions.push(
      h(
        'button',
        { class: 'icon-btn badge-host', title: 'Mensaje', 'aria-label': `Mensaje a ${f.username}`, onClick: () => chat(f.userId) },
        icon('message', { size: 18 }),
        f.unread ? h('span', { class: 'badge' }, f.unread) : null,
      ),
    );
    if (state === 'playing') {
      actions.push(h('button', { class: 'icon-btn', title: 'Ver su partida', 'aria-label': 'Ver su partida', onClick: () => (hide(), navigate(`/game/${f.activity.gameId}`)) }, icon('eye', { size: 18 })));
    } else if (state !== 'offline') {
      actions.push(h('button', { class: 'icon-btn', title: 'Retar a una partida', 'aria-label': `Retar a ${f.username}`, onClick: (e) => challenge(f, e.currentTarget) }, icon('swords', { size: 18 })));
    }
    return h(
      'div',
      { class: `friend-row state-${state}` },
      h('span', { class: 'avatar-wrap' }, avatarEl(f.avatar, 38), h('span', { class: `presence ${state}` })),
      h(
        'div',
        { class: 'friend-main' },
        h('a', { class: 'friend-name', href: `#/@/${encodeURIComponent(f.username)}`, onClick: () => hide() }, f.username),
        h('span', { class: 'muted small activity' }, activityText(f)),
      ),
      actions,
    );
  }

  function challenge(f, anchor) {
    document.querySelector('.invite-pop')?.remove();
    const sel = h('select', { class: 'select' }, PRESETS.map((k) => h('option', { value: k }, `${k} · ${CATEGORY_NAMES[categoryOf(parseTc(k))]}`)), h('option', { value: '-' }, 'Sin reloj'));
    sel.value = '5+3';
    const color = h('select', { class: 'select' }, h('option', { value: 'random' }, 'Color al azar'), h('option', { value: 'white' }, 'Juego con blancas'), h('option', { value: 'black' }, 'Juego con negras'));
    const pop = h(
      'div',
      { class: 'invite-pop' },
      h('strong', null, `Retar a ${f.username}`),
      sel,
      color,
      h(
        'div',
        { class: 'row' },
        h(
          'button',
          {
            class: 'btn btn-primary btn-small',
            onClick: async () => {
              try {
                const { id } = await request('friends:invite', { userId: f.userId, tc: sel.value, rated: false, color: color.value });
                pop.remove();
                hide();
                navigate(`/c/${id}`);
                toast(`Reto enviado a ${f.username}`, { type: 'success' });
              } catch (err) {
                toast(err.message, { type: 'error' });
              }
            },
          },
          'Enviar reto',
        ),
        h('button', { class: 'btn btn-small btn-ghost', onClick: () => pop.remove() }, 'Cancelar'),
      ),
    );
    anchor.closest('.friend-row').after(pop);
  }

  // ---- Chat ----
  let messagesEl = null;
  let chatHead = null;

  async function chat(userId) {
    const f = social.friends.get(userId);
    if (!f) return list();
    mode = 'chat';
    chatId = userId;
    social.openChat = userId;
    backBtn.hidden = false;
    title.textContent = f.username;
    chatHead = h('div', { class: 'chat-head' });
    messagesEl = h('div', { class: 'chat-messages', 'aria-live': 'polite' }, h('div', { class: 'spinner small' }));
    const input = h('textarea', { class: 'chat-input', rows: 1, maxlength: 500, placeholder: `Escribe a ${f.username}…` });
    const send = async () => {
      const text = input.value.trim();
      if (!text) return;
      input.value = '';
      try {
        const { message } = await request('chat:send', { to: userId, body: text });
        appendMessage(message);
      } catch (err) {
        input.value = text;
        toast(err.message, { type: 'error' });
      }
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        send();
      }
    });
    fill(
      body,
      chatHead,
      messagesEl,
      h('form', { class: 'chat-form', onSubmit: (e) => (e.preventDefault(), send()) }, input, h('button', { class: 'btn btn-primary', type: 'submit', 'aria-label': 'Enviar' }, icon('send', { size: 16 }))),
    );
    renderChatHeader();
    offMsg?.();
    offMsg = on('chat:message', (m) => {
      if (mode === 'chat' && (m.from === chatId || m.to === chatId)) appendMessage(m);
    });
    try {
      const { messages } = await request('chat:history', { with: userId });
      if (chatId !== userId) return;
      f.unread = 0;
      fill(messagesEl);
      lastDay = null;
      if (!messages.length) messagesEl.append(h('p', { class: 'muted small center chat-empty' }, `Aquí empieza tu conversación con ${f.username}.`));
      for (const m of messages) appendMessage(m, false);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      input.focus();
    } catch (err) {
      fill(messagesEl, h('p', { class: 'muted' }, err.message));
    }
  }

  function renderChatHeader() {
    const f = social.friends.get(chatId);
    if (!f || !chatHead) return;
    const state = f.activity?.state ?? 'offline';
    fill(
      chatHead,
      h('span', { class: 'avatar-wrap' }, avatarEl(f.avatar, 34), h('span', { class: `presence ${state}` })),
      h('div', { class: 'friend-main' }, h('strong', null, f.username), h('span', { class: 'muted small' }, activityText(f))),
      state === 'playing'
        ? h('button', { class: 'btn btn-small', onClick: () => (hide(), navigate(`/game/${f.activity.gameId}`)) }, icon('eye', { size: 15 }), h('span', null, 'Ver'))
        : state !== 'offline'
          ? h('button', { class: 'btn btn-small', onClick: (e) => challengeFromChat(f, e.currentTarget) }, icon('swords', { size: 15 }), h('span', null, 'Retar'))
          : null,
    );
  }

  function challengeFromChat(f) {
    list();
    const row = [...body.querySelectorAll('.friend-row')].find((r) => r.querySelector('.friend-name')?.textContent === f.username);
    const btn = row?.querySelector('[aria-label^="Retar"]');
    if (btn) challenge(f, btn);
  }

  let lastDay = null;
  function appendMessage(m, scroll = true) {
    if (!messagesEl || m.id && messagesEl.querySelector(`[data-id="${m.id}"]`)) return;
    messagesEl.querySelector('.chat-empty')?.remove();
    const day = new Date(m.at).toDateString();
    if (day !== lastDay) {
      lastDay = day;
      messagesEl.append(h('div', { class: 'chat-day' }, day === new Date().toDateString() ? 'Hoy' : dayFmt.format(m.at)));
    }
    const mine = m.from === store.me?.userId;
    messagesEl.append(h('div', { class: `bubble ${mine ? 'mine' : 'theirs'}`, dataset: { id: m.id } }, h('p', null, m.body), h('time', null, timeFmt.format(m.at))));
    if (scroll) messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  return { show, hide, list, chat };
}
