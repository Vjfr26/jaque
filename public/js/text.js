// Textos de resultados y motivos de fin de partida.
import { CATEGORY_NAMES } from '/shared/tc.js';
import { t } from './i18n.js';

export const REASONS = {
  mate: t('Jaque mate'),
  resign: t('Rendición'),
  timeout: t('Tiempo agotado'),
  timeoutVsInsufficient: t('Tiempo agotado, pero sin material para ganar'),
  stalemate: t('Rey ahogado'),
  insufficient: t('Material insuficiente'),
  repetition: t('Triple repetición'),
  fifty: t('Regla de los 50 movimientos'),
  agreement: t('Tablas por acuerdo'),
  abandon: t('Abandono por desconexión'),
  abort: t('Partida cancelada'),
  noStart: t('Cancelada: no se hizo la primera jugada a tiempo'),
  shutdown: t('Cancelada por reinicio del servidor'),
};

export function resultTitle(result) {
  if (result === '1-0') return t('Ganan las blancas');
  if (result === '0-1') return t('Ganan las negras');
  if (result === '1/2-1/2') return t('Tablas');
  return t('Partida cancelada');
}

export const COLOR_NAMES = { white: 'blancas', black: 'negras', random: 'al azar' };

export const colorText = (color, verb = 'Juegas') => (color === 'random' ? 'Color al azar' : `${verb} con ${COLOR_NAMES[color]}`);

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function gameKind({ rated, category, tc }) {
  const parts = tc ? [typeof tc === 'string' ? tc : tc.key, CATEGORY_NAMES[category]] : ['Sin reloj'];
  parts.push(rated ? 'Clasificatoria' : 'Amistosa');
  return parts.filter(Boolean).join(' · ');
}
