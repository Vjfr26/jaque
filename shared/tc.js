// Controles de tiempo y categorías de rating. Compartido por servidor y navegador.

export const PRESETS = ['1+0', '2+1', '3+0', '3+2', '5+0', '5+3', '10+0', '10+5', '15+10', '30+0', '30+20'];

export const CATEGORIES = ['bullet', 'blitz', 'rapid', 'classical'];

export const CATEGORY_NAMES = {
  bullet: 'Bala',
  blitz: 'Blitz',
  rapid: 'Rápidas',
  classical: 'Clásicas',
  unlimited: 'Sin reloj',
};

/**
 * Convierte "min+inc" en { key, base, inc } (milisegundos).
 * null, "" o "-" significan partida sin reloj y devuelven null.
 */
export function parseTc(key) {
  if (key == null || key === '' || key === '-') return null;
  const m = /^(\d{1,3})\+(\d{1,2})$/.exec(String(key));
  if (!m) throw new Error('Control de tiempo inválido');
  const min = Number(m[1]);
  const inc = Number(m[2]);
  if (min < 1 || min > 180 || inc > 60) throw new Error('Control de tiempo fuera de rango');
  return { key: `${min}+${inc}`, base: min * 60_000, inc: inc * 1000 };
}

/** Categoría según la duración estimada (base + 40 × incremento), como en Lichess. */
export function categoryOf(tc) {
  if (!tc) return 'unlimited';
  const est = tc.base / 1000 + 40 * (tc.inc / 1000);
  if (est < 180) return 'bullet';
  if (est < 480) return 'blitz';
  if (est < 1500) return 'rapid';
  return 'classical';
}

export function tcLabel(tc) {
  return tc ? tc.key : '∞';
}
