// Utilidades de DOM (solo dependen de las traducciones).
import { t } from './i18n.js';

/** Crea un elemento: h('button', { class: 'btn', onClick }, 'Texto', otroNodo) */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'hidden') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, children);
  return el;
}

export function add(el, children) {
  for (const c of [children].flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

export function fill(el, ...children) {
  el.replaceChildren();
  return add(el, children);
}

// ---- Avisos ----------------------------------------------------------------

/**
 * Aviso flotante. `message` puede ser texto o un nodo. Admite una acción (`action`)
 * o varias (`actions: [{ label, run, primary }]`) y un icono/avatar (`icon`).
 */
export function toast(message, { type = 'info', timeout = 4000, action, actions, icon } = {}) {
  let box = document.getElementById('toasts');
  if (!box) {
    box = h('div', { id: 'toasts', 'aria-live': 'polite' });
    document.body.append(box);
  }
  const list = actions ?? (action ? [action] : []);
  const el = h(
    'div',
    { class: `toast toast-${type}`, role: type === 'error' ? 'alert' : 'status' },
    icon,
    h('div', { class: 'toast-text' }, message),
    list.length > 0 &&
      h(
        'div',
        { class: 'toast-actions' },
        list.map((a) => h('button', { class: `btn btn-small${a.primary ? ' btn-primary' : ''}`, onClick: () => (a.run(), close()) }, a.label)),
      ),
  );
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    el.classList.add('leaving');
    setTimeout(() => el.remove(), 220);
  };
  box.append(el);
  if (timeout) setTimeout(close, timeout);
  return close;
}

/** Avatar de perfil: icono sobre un color. avatar = { icon, color } o null. */
export function avatarEl(avatar, size = 32, fallbackName = '') {
  const icon = avatar?.icon ?? (fallbackName ? fallbackName.charAt(0).toUpperCase() : '♞');
  return h(
    'span',
    {
      class: 'avatar-emoji',
      style: { width: `${size}px`, height: `${size}px`, fontSize: `${Math.round(size * 0.56)}px`, background: avatar?.color ?? 'var(--surface-3)' },
      'aria-hidden': 'true',
    },
    icon,
  );
}

// ---- Ventanas modales ----------------------------------------------------------

let openModals = 0;

/** Abre una ventana modal. Devuelve { el, body, close }. */
export function modal({ title, body, className = '', onClose } = {}) {
  const previous = document.activeElement;
  const content = h('div', { class: 'modal-body' }, body);
  const closeBtn = h('button', { class: 'icon-btn modal-close', 'aria-label': t('Cerrar'), onClick: () => close() }, '×');
  const dialog = h(
    'div',
    { class: `modal ${className}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title ?? '' },
    h('header', { class: 'modal-head' }, h('h2', null, title ?? ''), closeBtn),
    content,
  );
  const backdrop = h('div', { class: 'modal-backdrop', onMousedown: (e) => e.target === backdrop && close() }, dialog);
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (--openModals === 0) document.body.classList.remove('modal-open');
    previous?.focus?.();
    onClose?.();
  }
  document.addEventListener('keydown', onKey);
  document.body.append(backdrop);
  openModals++;
  document.body.classList.add('modal-open');
  requestAnimationFrame(() => (dialog.querySelector('input, select, .btn-primary') ?? closeBtn).focus());
  return { el: dialog, body: content, close };
}

/** Botón que pide una segunda pulsación para confirmar. */
export function confirmButton({ label, confirmLabel = t('¿Seguro?'), className = 'btn', icon, onConfirm, needsConfirm = () => true }) {
  let armed = false;
  let timer;
  const text = h('span', null, label);
  const btn = h('button', {
    class: className,
    onClick: () => {
      if (!needsConfirm() || armed) {
        clearTimeout(timer);
        armed = false;
        btn.classList.remove('armed');
        text.textContent = label;
        onConfirm();
        return;
      }
      armed = true;
      btn.classList.add('armed');
      text.textContent = confirmLabel;
      timer = setTimeout(() => {
        armed = false;
        btn.classList.remove('armed');
        text.textContent = label;
      }, 3000);
    },
  });
  add(btn, [icon, text]);
  return btn;
}

// ---- Formato -------------------------------------------------------------------

export function fmtClock(ms) {
  ms = Math.max(0, ms);
  if (ms < 10_000) {
    const s = Math.floor(ms / 1000);
    const t = Math.floor((ms % 1000) / 100);
    return `0:0${s}.${t}`;
  }
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' });
export function timeAgo(ts) {
  const diff = (ts - Date.now()) / 1000;
  const units = [
    ['year', 31_536_000],
    ['month', 2_592_000],
    ['week', 604_800],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, secs] of units) {
    if (Math.abs(diff) >= secs) return rtf.format(Math.round(diff / secs), unit);
  }
  return 'ahora mismo';
}

export const fmtDate = (ts) => new Date(ts).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' });

export function signed(n) {
  if (n == null) return '';
  return n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0';
}
