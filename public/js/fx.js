// Efectos visuales: pantalla de resultado animada, confeti y avisos sobre el tablero.
import { h } from './dom.js';
import { icon } from './icons.js';
import { t } from './i18n.js';

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Lluvia de confeti sobre un contenedor (canvas temporal). */
export function confetti(container, { count = 160, duration = 3200 } = {}) {
  if (reducedMotion()) return;
  const canvas = h('canvas', { class: 'confetti', 'aria-hidden': 'true' });
  container.append(canvas);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const { width, height } = container.getBoundingClientRect();
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const colors = ['#f59e0b', '#ef4444', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#fde68a'];
  const parts = Array.from({ length: count }, () => ({
    x: width / 2 + (Math.random() - 0.5) * width * 0.3,
    y: height * 0.35,
    vx: (Math.random() - 0.5) * 11,
    vy: -Math.random() * 12 - 4,
    w: 5 + Math.random() * 6,
    h: 8 + Math.random() * 8,
    rot: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3,
    color: colors[Math.floor(Math.random() * colors.length)],
  }));
  const start = performance.now();
  let last = start;
  const frame = (now) => {
    const dt = Math.min(32, now - last) / 16;
    last = now;
    const t = (now - start) / duration;
    ctx.clearRect(0, 0, width, height);
    for (const p of parts) {
      p.vy += 0.32 * dt;
      p.vx *= 0.99;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t * t);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.rot * 2)));
      ctx.restore();
    }
    if (t < 1) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

/** Número que cuenta hasta su valor (para el cambio de rating). */
function countUp(el, to, { prefix = '', duration = 1100 } = {}) {
  if (reducedMotion()) {
    el.textContent = `${prefix}${to}`;
    return;
  }
  const start = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const v = Math.round(to * (1 - (1 - t) ** 3));
    el.textContent = `${prefix}${v > 0 ? '+' : v < 0 ? '−' : '±'}${Math.abs(v)}`;
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const EMBLEMS = { win: 'trophy', loss: 'flag', draw: 'handshake', neutral: 'flag' };

/**
 * Pantalla de fin de partida sobre el tablero.
 * outcome: 'win' | 'loss' | 'draw' | 'neutral'
 */
export function resultOverlay(container, { outcome = 'neutral', title, subtitle, ratingDiff = null, newRating = null, extra = null, actions = [] }) {
  container.querySelector('.result-overlay')?.remove();
  const close = () => {
    overlay.classList.add('leaving');
    setTimeout(() => overlay.remove(), 250);
  };
  const ratingEl = ratingDiff != null && h('span', { class: `result-diff ${ratingDiff > 0 ? 'up' : ratingDiff < 0 ? 'down' : ''}` }, '±0');
  const emblem = EMBLEMS[outcome];
  const overlay = h(
    'div',
    { class: `result-overlay outcome-${outcome}`, role: 'dialog', 'aria-label': title },
    h(
      'div',
      { class: 'result-card' },
      h('button', { class: 'icon-btn result-close', 'aria-label': t('Ver el tablero'), title: t('Ver el tablero'), onClick: close }, icon('x')),
      h('div', { class: 'result-emblem' }, emblem === 'handshake' ? h('span', { class: 'half-big' }, '½') : icon(emblem, { size: 40 })),
      h('h2', { class: 'result-title' }, title),
      subtitle && h('p', { class: 'result-sub' }, subtitle),
      ratingEl && h('div', { class: 'result-rating' }, h('span', { class: 'muted' }, newRating != null ? `Rating ${newRating}` : 'Rating'), ratingEl),
      extra,
      actions.length > 0 &&
        h(
          'div',
          { class: 'result-actions' },
          actions.map((a) =>
            h('button', { class: `btn${a.primary ? ' btn-primary' : ''}`, onClick: () => (close(), a.run()) }, a.icon && icon(a.icon), h('span', null, a.label)),
          ),
        ),
    ),
  );
  container.append(overlay);
  if (ratingEl) setTimeout(() => countUp(ratingEl, ratingDiff), 350);
  if (outcome === 'win') setTimeout(() => confetti(container), 150);
  return { el: overlay, close };
}

/** Aviso breve en el centro del tablero ("¡Jaque!", "Empieza la partida"…). */
export function flash(container, text, { kind = 'info', duration = 1500 } = {}) {
  const el = h('div', { class: `board-flash flash-${kind}` }, text);
  container.append(el);
  if (kind === 'danger') {
    container.classList.remove('check-pulse');
    void container.offsetWidth;
    container.classList.add('check-pulse');
  }
  setTimeout(() => el.classList.add('leaving'), duration);
  setTimeout(() => el.remove(), duration + 400);
}
