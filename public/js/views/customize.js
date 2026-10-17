// Editor de aspecto: diseño y acabado de las piezas 3D, colores, estilo del tablero
// y colores de las casillas, con vista previa 3D en vivo.
import { Chess } from '/vendor/chess.js';
import { can3d } from '../board-view.js';
import { BOARD_STYLES, Board3D } from '../board3d.js';
import { h, modal } from '../dom.js';
import { icon } from '../icons.js';
import { PIECE_FINISHES, PIECE_STYLES, pieceColors } from '../pieces3d.js';
import { SCENERIES } from '../scenery3d.js';
import { BOARDS, HIGHLIGHT_DEFAULTS, boardColors, saveSetting, saveSettings, settings } from '../settings.js';
import { t } from '../i18n.js';

// Posición de muestra: el caballo de f3 tiene casillas libres, capturas seguras y casillas peligrosas.
const PREVIEW_FEN = 'rnb1kbnr/pppp1ppp/8/4p3/4P2q/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
const PREVIEW_SELECTED = 'f3';
const BOARD_NAMES = { brown: t('Clásico'), green: t('Verde'), blue: t('Azul'), gray: t('Gris'), purple: t('Lunar'), night: t('Noche'), coral: t('Coral') };

/** Grupo de botones excluyentes enlazado a un ajuste. */
function choice(key, options, onPick) {
  const el = h('div', { class: 'seg seg-wrap', role: 'radiogroup' });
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
          onPick?.(value);
        },
      },
      label,
    );
    el.append(b);
  }
  return el;
}

/** Ejecuta fn como mucho cada `ms` milisegundos (la última llamada siempre se aplica). */
function throttle(fn, ms) {
  let timer = null;
  let last = 0;
  let args;
  return (...a) => {
    args = a;
    const wait = ms - (Date.now() - last);
    if (wait <= 0) {
      last = Date.now();
      fn(...args);
    } else if (!timer) {
      timer = setTimeout(() => {
        timer = null;
        last = Date.now();
        fn(...args);
      }, wait);
    }
  };
}

const ACCENTS = { amber: '#e8a33d', violet: '#8b5cf6', blue: '#3b82f6', green: '#16a34a', rose: '#e11d48', teal: '#0d9488' };
const ACCENT_NAMES = { amber: t('Ámbar'), violet: t('Violeta'), blue: t('Azul'), green: t('Verde'), rose: t('Rosa'), teal: t('Turquesa') };

const swatchBg = ([light, dark]) => `conic-gradient(${dark} 0 25%, ${light} 0 50%, ${dark} 0 75%, ${light} 0)`;

export function openCustomize() {
  let preview = null;

  // ---- Piezas ----
  const whiteInput = h('input', { type: 'color', class: 'color-input', 'aria-label': t('Color de las blancas') });
  const blackInput = h('input', { type: 'color', class: 'color-input', 'aria-label': t('Color de las negras') });
  const syncPieceColors = () => {
    const [w, b] = pieceColors();
    whiteInput.value = w;
    blackInput.value = b;
  };
  syncPieceColors();
  const setWhite = throttle((v) => saveSetting('whiteColor', v), 120);
  const setBlack = throttle((v) => saveSetting('blackColor', v), 120);
  whiteInput.addEventListener('input', (e) => setWhite(e.target.value));
  blackInput.addEventListener('input', (e) => setBlack(e.target.value));

  // ---- Casillas ----
  const lightInput = h('input', { type: 'color', class: 'color-input', 'aria-label': t('Casillas claras') });
  const darkInput = h('input', { type: 'color', class: 'color-input', 'aria-label': t('Casillas oscuras') });
  const swatches = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': t('Colores del tablero') });
  const syncSquares = () => {
    const [l, d] = boardColors();
    lightInput.value = l;
    darkInput.value = d;
    for (const b of swatches.children) b.setAttribute('aria-checked', String(b.dataset.board === settings.board));
  };
  for (const [name, colors] of Object.entries(BOARDS)) {
    swatches.append(
      h('button', {
        type: 'button',
        class: 'swatch',
        role: 'radio',
        title: BOARD_NAMES[name] ?? name,
        'aria-label': BOARD_NAMES[name] ?? name,
        dataset: { board: name },
        style: { background: swatchBg(colors) },
        onClick: () => {
          saveSetting('board', name);
          syncSquares();
        },
      }),
    );
  }
  const customSwatch = h(
    'button',
    {
      type: 'button',
      class: 'swatch swatch-custom',
      role: 'radio',
      title: t('Personalizado'),
      'aria-label': t('Personalizado'),
      dataset: { board: 'custom' },
      onClick: () => {
        const [l, d] = boardColors();
        saveSettings({ board: 'custom', boardLight: l, boardDark: d });
        syncSquares();
      },
    },
    icon('palette', { size: 18 }),
  );
  swatches.append(customSwatch);
  const setSquares = throttle((l, d) => {
    saveSettings({ board: 'custom', boardLight: l, boardDark: d });
    for (const b of swatches.children) b.setAttribute('aria-checked', String(b.dataset.board === 'custom'));
  }, 150);
  lightInput.addEventListener('input', () => setSquares(lightInput.value, darkInput.value));
  darkInput.addEventListener('input', () => setSquares(lightInput.value, darkInput.value));
  syncSquares();

  const colorField = (label, input) => h('label', { class: 'color-field' }, input, h('span', null, label));

  // ---- Jugadas posibles ----
  const hlInputs = {
    hlMove: h('input', { type: 'color', class: 'color-input', 'aria-label': t('Casilla libre') }),
    hlCapture: h('input', { type: 'color', class: 'color-input', 'aria-label': t('Captura') }),
    hlDanger: h('input', { type: 'color', class: 'color-input', 'aria-label': t('Te pueden comer') }),
  };
  const syncHighlights = () => {
    for (const [key, input] of Object.entries(hlInputs)) input.value = settings[key];
  };
  for (const [key, input] of Object.entries(hlInputs)) {
    const save = throttle((v) => saveSetting(key, v), 100);
    input.addEventListener('input', (e) => save(e.target.value));
  }
  syncHighlights();
  const dangerToggle = h('input', { type: 'checkbox', checked: settings.showDanger, onChange: (e) => saveSetting('showDanger', e.target.checked) });

  const accentRow = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': t('Color de la interfaz') });
  for (const [name, color] of Object.entries(ACCENTS)) {
    const b = h('button', {
      type: 'button',
      class: 'swatch accent-swatch',
      role: 'radio',
      title: ACCENT_NAMES[name],
      'aria-label': ACCENT_NAMES[name],
      'aria-checked': String(settings.accent === name),
      style: { background: color },
      onClick: () => {
        for (const x of accentRow.children) x.setAttribute('aria-checked', String(x === b));
        saveSetting('accent', name);
      },
    });
    accentRow.append(b);
  }
  const motionToggle = h('input', { type: 'checkbox', checked: settings.sceneryMotion, onChange: (e) => saveSetting('sceneryMotion', e.target.checked) });
  const pieceMotionToggle = h('input', { type: 'checkbox', checked: settings.pieceMotion, onChange: (e) => saveSetting('pieceMotion', e.target.checked) });

  const stage = h('div', { class: 'customize-stage' });
  const controls = h(
    'div',
    { class: 'form customize-controls' },
    h('h3', { class: 'section-title' }, t('Piezas 3D')),
    h('div', { class: 'field' }, h('span', null, t('Diseño')), choice('pieceStyle', Object.entries(PIECE_STYLES).map(([k, v]) => [k, t(v)]))),
    h('label', { class: 'check' }, pieceMotionToggle, h('span', null, t('Animar las criaturas en reposo'))),
    h(
      'div',
      { class: 'field' },
      h('span', null, t('Acabado')),
      choice(
        'pieceFinish',
        Object.entries(PIECE_FINISHES).map(([k, f]) => [k, t(f.label)]),
        () => {
          // Al cambiar de acabado se vuelve a sus colores originales.
          saveSettings({ whiteColor: '', blackColor: '' });
          syncPieceColors();
        },
      ),
    ),
    h(
      'div',
      { class: 'field' },
      h('span', null, t('Colores')),
      h(
        'div',
        { class: 'color-row' },
        colorField(t('Blancas'), whiteInput),
        colorField(t('Negras'), blackInput),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-small btn-ghost',
            onClick: () => {
              saveSettings({ whiteColor: '', blackColor: '' });
              syncPieceColors();
            },
          },
          t('Colores del acabado'),
        ),
      ),
    ),
    h('h3', { class: 'section-title' }, t('Escenario 3D')),
    h('div', { class: 'field' }, h('span', null, t('Terreno de fondo')), choice('scenery', Object.entries(SCENERIES).map(([k, sc]) => [k, t(sc.label)]))),
    h('label', { class: 'check' }, motionToggle, h('span', null, t('Animar el escenario (nevada, estrellas)'))),
    h('div', { class: 'field' }, h('span', null, t('Fondo de la página')), choice('backdrop', [['plain', t('Liso')], ['scenery', t('A juego con el escenario')]])),
    h('h3', { class: 'section-title' }, t('Interfaz')),
    h('div', { class: 'field' }, h('span', null, t('Color de la interfaz')), accentRow),
    h('h3', { class: 'section-title' }, t('Jugadas posibles')),
    h('p', { class: 'muted small' }, t('Al seleccionar una pieza, cada casilla a la que puede ir se ilumina según lo que pasaría al mover allí.')),
    h('div', { class: 'color-row' }, colorField(t('Libre'), hlInputs.hlMove), colorField(t('Captura'), hlInputs.hlCapture), colorField(t('Te pueden comer'), hlInputs.hlDanger)),
    h('label', { class: 'check' }, dangerToggle, h('span', null, t('Avisar en rojo de las casillas donde te pueden comer'))),
    h(
      'button',
      {
        type: 'button',
        class: 'btn btn-small btn-ghost reset-look',
        onClick: () => {
          saveSettings({ ...HIGHLIGHT_DEFAULTS, showDanger: true });
          dangerToggle.checked = true;
          syncHighlights();
        },
      },
      t('Colores originales'),
    ),
    h('h3', { class: 'section-title' }, t('Tablero')),
    h('div', { class: 'field' }, h('span', null, t('Material (3D)')), choice('boardStyle', Object.entries(BOARD_STYLES).map(([k, s]) => [k, t(s.label)]))),
    h('div', { class: 'field' }, h('span', null, t('Colores de las casillas (2D y 3D)')), swatches),
    h('div', { class: 'color-row' }, colorField(t('Claras'), lightInput), colorField(t('Oscuras'), darkInput)),
    h(
      'button',
      {
        type: 'button',
        class: 'btn btn-ghost btn-small reset-look',
        onClick: () => {
          saveSettings({
            pieceStyle: 'staunton',
            pieceFinish: 'ivory',
            whiteColor: '',
            blackColor: '',
            boardStyle: 'wood',
            board: 'brown',
            scenery: 'studio',
            backdrop: 'plain',
            accent: 'amber',
            ...HIGHLIGHT_DEFAULTS,
            showDanger: true,
          });
          dlg.close();
          openCustomize();
        },
      },
      icon('undo', { size: 15 }),
      h('span', null, t('Restablecer el aspecto original')),
    ),
  );

  const dlg = modal({
    title: t('Personalizar piezas y tablero'),
    className: 'modal-wide',
    body: h('div', { class: 'customize' }, can3d() ? stage : null, controls),
    onClose: () => preview?.destroy(),
  });

  if (can3d()) {
    requestAnimationFrame(() => {
      try {
        preview = new Board3D(stage, { viewOnly: true, autoRotate: true });
        preview.view.phi = 0.85;
        preview.set(new Chess(PREVIEW_FEN), { lastMove: ['d8', 'h4'] });
        preview.showSelection(PREVIEW_SELECTED);
      } catch {
        stage.remove();
      }
    });
  }
  return dlg;
}
