// Textos de resultados y motivos de fin de partida.
import { CATEGORY_NAMES } from '/shared/tc.js';

export const REASONS = {
  mate: 'Jaque mate',
  resign: 'Rendición',
  timeout: 'Tiempo agotado',
  timeoutVsInsufficient: 'Tiempo agotado, pero sin material para ganar',
  stalemate: 'Rey ahogado',
  insufficient: 'Material insuficiente',
  repetition: 'Triple repetición',
  fifty: 'Regla de los 50 movimientos',
  agreement: 'Tablas por acuerdo',
  abandon: 'Abandono por desconexión',
  abort: 'Partida cancelada',
  noStart: 'Cancelada: no se hizo la primera jugada a tiempo',
  shutdown: 'Cancelada por reinicio del servidor',
};

export function resultTitle(result) {
  if (result === '1-0') return 'Ganan las blancas';
  if (result === '0-1') return 'Ganan las negras';
  if (result === '1/2-1/2') return 'Tablas';
  return 'Partida cancelada';
}

export const COLOR_NAMES = { white: 'blancas', black: 'negras', random: 'al azar' };

export const colorText = (color, verb = 'Juegas') => (color === 'random' ? 'Color al azar' : `${verb} con ${COLOR_NAMES[color]}`);

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function gameKind({ rated, category, tc }) {
  const parts = tc ? [typeof tc === 'string' ? tc : tc.key, CATEGORY_NAMES[category]] : ['Sin reloj'];
  parts.push(rated ? 'Clasificatoria' : 'Amistosa');
  return parts.filter(Boolean).join(' · ');
}
