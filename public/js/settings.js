// Preferencias del jugador (guardadas en este navegador).
const KEY = 'jaque.settings';

const DEFAULTS = {
  theme: 'auto', // auto | dark | light
  view: '3d', // 3d | 2d
  board: 'brown', // paleta de casillas (BOARDS) o 'custom'
  boardLight: '#f0d9b5', // casillas claras con paleta personalizada
  boardDark: '#b58863', // casillas oscuras con paleta personalizada
  boardStyle: 'wood', // material del tablero 3D: wood | marble | glass | modern
  scenery: 'studio', // escenario 3D: studio | table | forest | desert | snow | moon | space
  sceneryMotion: true, // animaciones del escenario (nieve, estrellas)
  backdrop: 'plain', // fondo de la página: plain | scenery
  accent: 'amber', // color de la interfaz: amber | violet | blue | green | rose | teal
  pieceStyle: 'staunton', // diseño de las piezas 3D: staunton | modern | faceted
  pieceFinish: 'ivory', // acabado: ivory | wood | marble | metal | glass
  pieceMotion: true, // animación en reposo de las criaturas
  whiteColor: '', // color propio de las blancas ('' = el del acabado)
  blackColor: '', // color propio de las negras
  hlMove: '#22c55e', // casilla libre y segura
  hlCapture: '#3b82f6', // captura segura
  hlDanger: '#ef4444', // casilla donde te pueden comer
  showDanger: true,
  sound: true,
  notation: 'figurine', // figurine | es | en
  autoQueen: false,
  showDests: true,
  premove: true,
  confirmResign: true,
};

function load() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

export const settings = load();
const listeners = new Set();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // almacenamiento no disponible: el ajuste dura hasta recargar
  }
}

export function saveSetting(key, value) {
  settings[key] = value;
  persist();
  applyAppearance();
  for (const fn of listeners) fn(key, value);
}

/** Cambia varios ajustes a la vez (avisa una vez por clave). */
export function saveSettings(values) {
  Object.assign(settings, values);
  persist();
  applyAppearance();
  for (const key of Object.keys(values)) for (const fn of listeners) fn(key, values[key]);
}

export function onSettings(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export const BOARDS = {
  brown: ['#f0d9b5', '#b58863'],
  green: ['#ebecd0', '#739552'],
  blue: ['#dee3e6', '#8ca2ad'],
  gray: ['#e3e3e3', '#a1a1a1'],
  purple: ['#ece4f6', '#8a6bbd'],
  night: ['#c9d1df', '#4a5a77'],
  coral: ['#f7e4d8', '#c8735e'],
};

/** Colores [claras, oscuras] de las casillas según la paleta elegida. */
export function boardColors() {
  if (settings.board === 'custom') return [settings.boardLight, settings.boardDark];
  return BOARDS[settings.board] ?? BOARDS.brown;
}

export function applyAppearance() {
  const root = document.documentElement;
  if (settings.theme === 'auto') root.removeAttribute('data-theme');
  else root.dataset.theme = settings.theme;
  root.dataset.board = settings.board;
  root.dataset.accent = settings.accent;
  root.dataset.backdrop = settings.backdrop === 'scenery' ? settings.scenery : 'plain';
  const [light, dark] = boardColors();
  root.style.setProperty('--sq-light', light);
  root.style.setProperty('--sq-dark', dark);
  root.style.setProperty('--hl-move', settings.hlMove);
  root.style.setProperty('--hl-capture', settings.hlCapture);
  root.style.setProperty('--hl-danger', settings.hlDanger);
}

export const HIGHLIGHT_DEFAULTS = { hlMove: DEFAULTS.hlMove, hlCapture: DEFAULTS.hlCapture, hlDanger: DEFAULTS.hlDanger };

// Notación algebraica: figuras, letras en español o en inglés.
const FIGURINES = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
const SPANISH = { K: 'R', Q: 'D', R: 'T', B: 'A', N: 'C' };

export function fmtSan(san) {
  if (settings.notation === 'en') return san;
  const map = settings.notation === 'es' ? SPANISH : FIGURINES;
  return san.replace(/[KQRBN]/g, (c) => map[c]);
}
