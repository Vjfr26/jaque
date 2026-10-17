// Ventana de ajustes.
import { h, modal } from '../dom.js';
import { can3d } from '../board-view.js';
import { icon } from '../icons.js';
import { saveSetting, settings } from '../settings.js';
import { openCustomize } from './customize.js';
import { t } from '../i18n.js';

function choice(key, options) {
  const el = h('div', { class: 'seg', role: 'radiogroup' });
  for (const [value, label] of options) {
    const b = h(
      'button',
      {
        type: 'button',
        role: 'radio',
        'aria-checked': String(settings[key] === value),
        onClick: () => {
          for (const x of el.children) x.setAttribute('aria-checked', String(x === b));
          saveSetting(key, value);
        },
      },
      label,
    );
    el.append(b);
  }
  return el;
}

function toggle(key, label) {
  return h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: settings[key], onChange: (e) => saveSetting(key, e.target.checked) }), h('span', null, label));
}

export function openPrefs() {
  const dlg = modal({
    title: t('Ajustes'),
    className: 'modal-narrow',
    body: h(
      'div',
      { class: 'form' },
      h('div', { class: 'field' }, h('span', null, t('Tema')), choice('theme', [['auto', t('Automático')], ['dark', t('Oscuro')], ['light', t('Claro')]])),
      can3d()
        ? h('div', { class: 'field' }, h('span', null, t('Vista del tablero')), choice('view', [['3d', '3D'], ['2d', '2D']]))
        : h('p', { class: 'muted small' }, t('Tu navegador no admite WebGL: se usa el tablero 2D.')),
      h(
        'button',
        { type: 'button', class: 'btn btn-block', onClick: () => (dlg.close(), openCustomize()) },
        icon('palette', { size: 16 }),
        h('span', null, t('Personalizar piezas y tablero')),
      ),
      h('div', { class: 'field' }, h('span', null, t('Notación')), choice('notation', [['figurine', '♘f3'], ['es', 'Cf3'], ['en', 'Nf3']])),
      toggle('sound', t('Sonidos')),
      toggle('showDests', t('Iluminar las jugadas posibles')),
      toggle('showDanger', t('Avisar en rojo de las casillas donde te pueden comer')),
      toggle('premove', t('Permitir premovimientos')),
      toggle('autoQueen', t('Coronar siempre dama')),
      toggle('confirmResign', t('Confirmar antes de rendirse')),
    ),
  });
}
