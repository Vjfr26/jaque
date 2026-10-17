// Ventanas para configurar partidas: contra Luna, local, con un amigo y personalizada.
import { CATEGORY_NAMES, PRESETS, categoryOf, parseTc } from '/shared/tc.js';
import { h, modal, toast } from '../dom.js';
import { icon, lunaAvatar } from '../icons.js';
import { adaptiveLevel, levelRating, lunaSummary, playerEstimate } from '../luna.js';
import { request } from '../net.js';
import { emit, navigate, store } from '../store.js';
import { openAuth } from './auth.js';
import { t } from '../i18n.js';

export function loadJson(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function saveJson(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // sin almacenamiento disponible
  }
}

/** Grupo de botones excluyentes. */
function segmented(options, value, onChange, { className = '' } = {}) {
  const el = h('div', { class: `seg ${className}`, role: 'radiogroup' });
  for (const [val, label, extra] of options) {
    const b = h(
      'button',
      {
        type: 'button',
        role: 'radio',
        'aria-checked': String(val === value),
        disabled: extra?.disabled,
        title: extra?.title,
        onClick: () => {
          for (const x of el.children) x.setAttribute('aria-checked', String(x === b));
          onChange(val);
        },
      },
      label,
    );
    el.append(b);
  }
  return el;
}

const colorOptions = [
  ['white', h('span', { class: 'color-opt' }, h('span', { class: 'piece-dot white' }), t('Blancas'))],
  ['random', h('span', { class: 'color-opt' }, h('span', { class: 'piece-dot random' }), t('Al azar'))],
  ['black', h('span', { class: 'color-opt' }, h('span', { class: 'piece-dot black' }), t('Negras'))],
];
const cloneOptions = (opts) => opts.map(([v, node]) => [v, node.cloneNode(true)]);

function tcSelect(value, { allowNone = false } = {}) {
  const sel = h(
    'select',
    { class: 'select' },
    allowNone && h('option', { value: '-' }, t('Sin reloj')),
    PRESETS.map((k) => h('option', { value: k }, `${k} · ${t(CATEGORY_NAMES[categoryOf(parseTc(k))])}`)),
  );
  sel.value = value;
  return sel;
}

// ---- Contra Luna ---------------------------------------------------------------------------

export function openLunaSetup() {
  const stored = loadJson('jaque.ai.config', { level: 'auto', color: 'white' });
  const cfg = { level: stored.level ?? 'auto', color: stored.color ?? 'white' };
  const levelInfo = h('p', { class: 'muted center small level-info' });
  const memory = h('p', { class: 'luna-memory muted small' }, t('Consultando la memoria de Luna…'));

  const showLevel = () => {
    if (cfg.level === 'auto') {
      const est = playerEstimate();
      const l = adaptiveLevel();
      levelInfo.textContent = t('Luna elegirá su nivel según tus resultados. Ahora jugaría a nivel {l} (tu nivel estimado: {r}).', { l, r: est.rating });
      return;
    }
    const r = levelRating(cfg.level);
    levelInfo.textContent = r.measured
      ? t('Nivel {n} · rating {r}, medido en {g} partidas', { n: cfg.level, r: r.rating, g: r.games })
      : t('Nivel {n} · rating estimado ≈ {r}', { n: cfg.level, r: r.rating });
  };

  const levels = segmented(
    [['auto', t('Adaptativo')], ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, String(n)])],
    cfg.level,
    (v) => {
      cfg.level = v;
      showLevel();
    },
    { className: 'seg-levels' },
  );
  showLevel();

  lunaSummary({ fresh: true }).then((s) => {
    if (!s) {
      memory.textContent = 'Sin conexión: Luna jugará con lo que ya sabe y aprenderá de la partida cuando vuelvas a estar en línea.';
      return;
    }
    const record = s.games ? ` Contra personas: ${s.wins} victorias, ${s.draws} tablas y ${s.losses} derrotas.` : '';
    memory.textContent = `Recuerda ${s.positions.toLocaleString('es')} posiciones de ${(s.games + s.onlineGames).toLocaleString('es')} partidas.${record}`;
    showLevel();
  });

  const dlg = modal({
    title: t('Jugar contra Luna'),
    body: h(
      'div',
      { class: 'form' },
      h(
        'div',
        { class: 'luna-intro' },
        lunaAvatar(56),
        h(
          'div',
          null,
          h('strong', null, 'Luna'),
          h('p', { class: 'muted small' }, 'IA que aprende de cada partida: piensa con Stockfish 19 y recuerda qué jugadas funcionaron, en sus partidas y en las de todo el sitio.'),
        ),
      ),
      memory,
      h('div', { class: 'field' }, h('span', null, t('Nivel')), levels),
      levelInfo,
      h('div', { class: 'field' }, h('span', null, t('Juegas con')), segmented(cloneOptions(colorOptions), cfg.color, (v) => (cfg.color = v))),
      h(
        'button',
        {
          class: 'btn btn-primary btn-block',
          onClick: () => {
            saveJson('jaque.ai.config', cfg);
            saveJson('jaque.ai.game', null);
            dlg.close();
            startLocal('/play/luna');
          },
        },
        h('span', null, t('Jugar contra Luna')),
      ),
    ),
    className: 'modal-narrow',
  });
}

// ---- Dos jugadores en el mismo dispositivo -----------------------------------------

export function openLocalSetup() {
  const cfg = loadJson('jaque.local.config', { tc: '-', autoFlip: false });
  const sel = tcSelect(cfg.tc, { allowNone: true });
  const flip = h('input', { type: 'checkbox', checked: cfg.autoFlip });
  const dlg = modal({
    title: t('Dos jugadores'),
    body: h(
      'div',
      { class: 'form' },
      h('p', { class: 'muted' }, t('Jugad por turnos en este dispositivo. Funciona también sin conexión.')),
      h('label', { class: 'field' }, h('span', null, t('Reloj')), sel),
      h('label', { class: 'check' }, flip, h('span', null, t('Girar el tablero tras cada jugada'))),
      h(
        'button',
        {
          class: 'btn btn-primary btn-block',
          onClick: () => {
            saveJson('jaque.local.config', { tc: sel.value, autoFlip: flip.checked });
            saveJson('jaque.local.game', null);
            dlg.close();
            startLocal('/play/local');
          },
        },
        icon('users'),
        h('span', null, t('Empezar')),
      ),
    ),
    className: 'modal-narrow',
  });
}

function startLocal(path) {
  if (location.hash === `#${path}`) emit('route:reload');
  else navigate(path);
}

// ---- Con un amigo ---------------------------------------------------------------------

export function openFriendSetup() {
  const guest = !store.me || store.me.guest;
  const cfg = { ...loadJson('jaque.friend.config', { tc: '5+3', rated: false, color: 'random' }) };
  if (guest) cfg.rated = false;
  const sel = tcSelect(cfg.tc, { allowNone: true });
  const ratedBox = h('div');
  const renderRated = () => {
    const noClock = sel.value === '-';
    if (noClock) cfg.rated = false;
    ratedBox.replaceChildren(
      segmented(
        [
          [false, 'Amistosa'],
          [true, 'Clasificatoria', { disabled: guest || noClock, title: guest ? 'Inicia sesión para jugar partidas clasificatorias' : noClock ? 'Las clasificatorias necesitan reloj' : '' }],
        ],
        cfg.rated,
        (v) => (cfg.rated = v),
      ),
    );
  };
  sel.addEventListener('change', renderRated);
  renderRated();
  const create = h(
    'button',
    {
      class: 'btn btn-primary btn-block',
      onClick: async () => {
        cfg.tc = sel.value;
        saveJson('jaque.friend.config', cfg);
        create.disabled = true;
        try {
          const { id } = await request('challenge:create', cfg);
          dlg.close();
          navigate(`/c/${id}`);
        } catch (err) {
          toast(err.message, { type: 'error' });
          create.disabled = false;
        }
      },
    },
    icon('link'),
    h('span', null, 'Crear enlace de invitación'),
  );
  const dlg = modal({
    title: 'Jugar con un amigo',
    body: h(
      'div',
      { class: 'form' },
      h('label', { class: 'field' }, h('span', null, 'Control de tiempo'), sel),
      h('div', { class: 'field' }, h('span', null, 'Modalidad'), ratedBox),
      h('div', { class: 'field' }, h('span', null, 'Juegas con'), segmented(cloneOptions(colorOptions), cfg.color, (v) => (cfg.color = v))),
      guest && h('p', { class: 'muted small' }, h('a', { href: '#', onClick: (e) => (e.preventDefault(), dlg.close(), openAuth({ tab: 'register' })) }, 'Crea una cuenta'), ' para jugar desafíos clasificatorios.'),
      create,
    ),
    className: 'modal-narrow',
  });
}

// ---- Control de tiempo personalizado -----------------------------------------------------

const MINUTES = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 45, 60, 75, 90, 120, 150, 180];
const INCREMENTS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 45, 60];

export function openCustomSeek(onSeek) {
  const cfg = loadJson('jaque.custom.config', { min: 7, inc: 2 });
  const minSel = h('select', { class: 'select' }, MINUTES.map((m) => h('option', { value: m }, `${m} min`)));
  const incSel = h('select', { class: 'select' }, INCREMENTS.map((s) => h('option', { value: s }, `${s} s`)));
  minSel.value = String(cfg.min);
  incSel.value = String(cfg.inc);
  const label = h('p', { class: 'muted center' });
  const update = () => {
    const tc = parseTc(`${minSel.value}+${incSel.value}`);
    label.textContent = `${tc.key} · ${CATEGORY_NAMES[categoryOf(tc)]}`;
  };
  minSel.addEventListener('change', update);
  incSel.addEventListener('change', update);
  update();
  const dlg = modal({
    title: 'Control de tiempo personalizado',
    body: h(
      'div',
      { class: 'form' },
      h('div', { class: 'row-2' }, h('label', { class: 'field' }, h('span', null, 'Minutos por jugador'), minSel), h('label', { class: 'field' }, h('span', null, 'Incremento por jugada'), incSel)),
      label,
      h('p', { class: 'muted small' }, 'Solo te emparejaremos con alguien que busque exactamente el mismo control de tiempo.'),
      h(
        'button',
        {
          class: 'btn btn-primary btn-block',
          onClick: () => {
            saveJson('jaque.custom.config', { min: Number(minSel.value), inc: Number(incSel.value) });
            dlg.close();
            onSeek(`${minSel.value}+${incSel.value}`);
          },
        },
        icon('search'),
        h('span', null, 'Buscar rival'),
      ),
    ),
    className: 'modal-narrow',
  });
}
