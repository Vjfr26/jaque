// Desafío por enlace: el creador espera; quien abre el enlace puede aceptarlo.
import { fill, h, toast } from '../dom.js';
import { icon } from '../icons.js';
import { listen, request } from '../net.js';
import { navigate, store } from '../store.js';
import { colorText, gameKind } from '../text.js';
import { openAuth } from './auth.js';

export default function challengeView(root, id) {
  let disposed = false;
  let mine = false;
  let accepted = false;
  const box = h('div', { class: 'panel challenge' }, h('div', { class: 'spinner' }));
  root.append(h('div', { class: 'narrow' }, box));

  const off = listen({
    'challenge:accepted': (p) => {
      if (p.id !== id) return;
      accepted = true;
      navigate(`/game/${p.gameId}`);
    },
    connect: () => !disposed && load(),
  });

  async function load() {
    try {
      const res = await request('challenge:get', id);
      if (disposed) return;
      mine = res.mine;
      if (mine) renderMine(res.challenge);
      else renderOther(res.challenge);
    } catch (err) {
      if (disposed) return;
      fill(box, h('h1', null, 'Desafío no disponible'), h('p', { class: 'muted' }, err.message), h('a', { class: 'btn btn-primary', href: '#/' }, 'Ir al inicio'));
    }
  }

  function renderMine(c) {
    const link = `${location.origin}/#/c/${id}`;
    const input = h('input', { class: 'link-input', value: link, readonly: true, onFocus: (e) => e.target.select() });
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(link);
        toast('Enlace copiado', { type: 'success', timeout: 2000 });
      } catch {
        input.select();
      }
    };
    fill(
      box,
      h('h1', null, 'Invita a un amigo'),
      h('p', { class: 'muted' }, 'Envíale este enlace. La partida empezará en cuanto lo abra y acepte.'),
      h(
        'div',
        { class: 'link-row' },
        input,
        h('button', { class: 'btn btn-primary', onClick: copy }, icon('copy'), h('span', null, 'Copiar')),
        navigator.share && h('button', { class: 'btn', onClick: () => navigator.share({ title: 'Partida de ajedrez', text: '¿Jugamos una partida?', url: link }).catch(() => {}) }, 'Compartir'),
      ),
      h('div', { class: 'challenge-meta' }, h('span', null, gameKind(c)), h('span', null, colorText(c.color))),
      h('div', { class: 'waiting' }, h('div', { class: 'spinner small' }), h('span', null, 'Esperando a tu rival…')),
      h(
        'button',
        {
          class: 'btn',
          onClick: () => {
            request('challenge:cancel', id).catch(() => {});
            navigate('/');
          },
        },
        icon('x'),
        h('span', null, 'Cancelar desafío'),
      ),
    );
  }

  function renderOther(c) {
    const yourColor = c.color === 'random' ? 'random' : c.color === 'white' ? 'black' : 'white';
    const acceptBtn = h(
      'button',
      {
        class: 'btn btn-primary btn-big',
        onClick: async () => {
          if (c.rated && (!store.me || store.me.guest)) {
            openAuth({ reason: 'Es un desafío clasificatorio: inicia sesión o crea una cuenta para aceptarlo.' });
            return;
          }
          acceptBtn.disabled = true;
          try {
            const { gameId } = await request('challenge:accept', id);
            navigate(`/game/${gameId}`);
          } catch (err) {
            toast(err.message, { type: 'error' });
            acceptBtn.disabled = false;
          }
        },
      },
      'Aceptar desafío',
    );
    fill(
      box,
      h('h1', null, `${c.creator.name} te desafía`),
      c.creator.rating != null && h('p', { class: 'muted' }, `Rating ${c.creator.rating}`),
      h('div', { class: 'challenge-meta' }, h('span', null, gameKind(c)), h('span', null, colorText(yourColor, 'Jugarás'))),
      acceptBtn,
      h('a', { class: 'btn btn-ghost', href: '#/' }, 'Ahora no'),
    );
  }

  load();

  return () => {
    disposed = true;
    off();
    if (mine && !accepted) request('challenge:cancel', id).catch(() => {});
  };
}
