// Desafíos: problemas de mate en tres capítulos (mate en 1, en 2 y en 3), con pistas,
// estrellas y progreso guardado en este navegador. Los problemas y sus soluciones están en
// desafios-datos.js, comprobados con un resolvedor: aquí solo se comparan las jugadas.
import { Chess } from '/vendor/chess.js';
import { CAPITULOS } from '../desafios-datos.js';
import { h } from '../dom.js';
import { GameScreen } from '../game-screen.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { play } from '../sound.js';
import { navigate } from '../store.js';

const CLAVE = 'jaque.desafios';
/** Problemas resueltos del capítulo anterior que hacen falta para abrir cada capítulo. */
const PARA_ABRIR = [0, 6, 5];
const TITULOS = ['Mate en 1', 'Mate en 2', 'Mate en 3'];
const DESCRIPCIONES = [
  'Los patrones de mate que todo jugador debe reconocer.',
  'Una jugada que prepara el golpe y, después, el mate.',
  'Combinaciones de tres jugadas con jaques en cadena.',
];
const TODOS = CAPITULOS.flatMap((c) => c.problemas);

function progreso() {
  try {
    return JSON.parse(localStorage.getItem(CLAVE)) ?? {};
  } catch {
    return {};
  }
}

function guardar(p) {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(p));
  } catch {
    // sin almacenamiento
  }
}

const resueltos = (p, cap) => CAPITULOS[cap].problemas.filter((x) => (p[x.id] ?? 0) > 0).length;
const abierto = (p, cap) => cap === 0 || resueltos(p, cap - 1) >= PARA_ABRIR[cap];
const estrellas = (p) => TODOS.reduce((s, x) => s + (p[x.id] ?? 0), 0);
const fichaEstrellas = (n, total = 3) =>
  h('span', { class: 'estrellas', 'aria-label': t('{n} de {total} estrellas', { n, total }) }, Array.from({ length: total }, (_, i) => h('span', { class: i < n ? 'llena' : 'vacia' }, '★')));

/** Resumen para el botón del inicio. */
export function desafiosResumen() {
  const p = progreso();
  const n = TODOS.filter((x) => (p[x.id] ?? 0) > 0).length;
  return n ? t('{n} de {total} resueltos · {e} ★', { n, total: TODOS.length, e: estrellas(p) }) : t('Problemas de mate con pistas y estrellas');
}

/* ---------------------------------------------------------------- lista de capítulos */

export default function desafios(root) {
  const p = progreso();
  const cabecera = h(
    'section',
    { class: 'panel desafios-cabecera' },
    h('div', null, h('h1', null, t('Desafíos')), h('p', { class: 'muted small' }, t('Encuentra el mate. Sin fallos ni pistas ganas las tres estrellas.'))),
    h('div', { class: 'desafios-total' }, icon('star', { size: 20 }), h('strong', null, `${estrellas(p)} / ${TODOS.length * 3}`)),
  );
  const capitulos = CAPITULOS.map((cap, k) => {
    const abre = abierto(p, k);
    return h(
      'section',
      { class: `panel capitulo${abre ? '' : ' cerrado'}` },
      h(
        'div',
        { class: 'capitulo-cabeza' },
        h('div', null, h('h2', null, t(TITULOS[k])), h('p', { class: 'muted small' }, t(DESCRIPCIONES[k]))),
        h(
          'span',
          { class: 'capitulo-estado' },
          abre ? t('{n}/{total} resueltos', { n: resueltos(p, k), total: cap.problemas.length }) : [icon('lock', { size: 15 }), ' ', t('Resuelve {n} del capítulo anterior', { n: PARA_ABRIR[k] })],
        ),
      ),
      h(
        'div',
        { class: 'retos' },
        cap.problemas.map((pr, i) =>
          h(
            'button',
            {
              class: `reto${(p[pr.id] ?? 0) > 0 ? ' hecho' : ''}`,
              disabled: !abre,
              title: t(pr.titulo),
              onClick: () => navigate(`/desafios/${pr.id}`),
            },
            h('span', { class: 'reto-num' }, String(i + 1)),
            h('span', { class: 'reto-nombre' }, t(pr.titulo)),
            fichaEstrellas(p[pr.id] ?? 0),
          ),
        ),
      ),
    );
  });
  root.append(h('div', { class: 'desafios' }, cabecera, ...capitulos));
}

/* ---------------------------------------------------------------- un problema */

export function desafio(root, id) {
  const pr = TODOS.find((x) => x.id === id);
  const cap = pr ? pr.n - 1 : -1;
  if (!pr || !abierto(progreso(), cap)) {
    navigate('/desafios');
    return null;
  }
  const lista = CAPITULOS[cap].problemas;
  const indice = lista.indexOf(pr);
  const yo = new Chess(pr.fen).turn() === 'w' ? 'white' : 'black';
  let nodo = pr.arbol;
  let fallos = 0;
  let pistas = 0;
  let resuelto = false;
  let solucionVista = false;
  let ocupado = false;
  let aviso = null;
  const timers = new Set();
  const despues = (ms, fn) => {
    const id2 = setTimeout(() => {
      timers.delete(id2);
      fn();
    }, ms);
    timers.add(id2);
  };

  const screen = new GameScreen(root, { orientation: yo, you: yo, onMove: jugada });
  screen.load([], pr.fen);
  const yoJugador = { name: t('Tú') };
  const rival = { name: t('Defensa'), label: t(TITULOS[cap]) };
  screen.setPlayers(yo === 'white' ? yoJugador : rival, yo === 'white' ? rival : yoJugador);

  /** La primera jugada aceptada en el nodo actual (para pistas y solución). */
  const claveDe = (n) => Object.keys(n)[0];

  function jugada(uci) {
    if (resuelto || ocupado || screen.turn !== yo) return;
    const clave = nodo[uci] !== undefined ? uci : uci.length === 4 && nodo[`${uci}q`] !== undefined ? `${uci}q` : null;
    screen.arrows([]);
    if (!clave) {
      const m = screen.push(uci);
      if (!m) return screen.renderBoard();
      fallos++;
      ocupado = true;
      aviso = { tipo: 'mal', texto: t('Esa no es la jugada. Prueba otra vez.') };
      screen.flash(t('No es esa'), { kind: 'danger', duration: 900 });
      refrescar();
      despues(850, () => {
        screen.undo(1);
        ocupado = false;
        refrescar();
      });
      return;
    }
    avanzar(clave);
  }

  /** Juega una jugada correcta (tuya o de la solución) y la respuesta del rival. */
  function avanzar(clave, { auto = false } = {}) {
    screen.push(clave);
    const sig = nodo[clave];
    if (sig === 1) {
      terminar();
      return;
    }
    ocupado = true;
    aviso = { tipo: 'ok', texto: auto ? t('Así se juega…') : t('¡Bien! Ahora responde el rival…') };
    refrescar();
    despues(700, () => {
      screen.push(sig.r);
      nodo = sig.s;
      ocupado = false;
      aviso = { tipo: 'info', texto: t('Te toca: sigue hasta el mate.') };
      refrescar();
      if (auto) despues(700, () => avanzar(claveDe(nodo), { auto: true }));
    });
  }

  function pista() {
    if (resuelto || ocupado) return;
    const clave = claveDe(nodo);
    pistas++;
    // Primera pista: la pieza que hay que mover. Segunda: la jugada entera.
    const desde = clave.slice(0, 2);
    screen.arrows(pistas % 2 === 1 ? [{ uci: desde + desde, brush: 'green' }] : [{ uci: clave, brush: 'green' }]);
    aviso = { tipo: 'info', texto: pistas % 2 === 1 ? t('Pista: mueve la pieza marcada.') : t('Pista: esta es la jugada.') };
    refrescar();
  }

  function reiniciar() {
    timers.forEach(clearTimeout);
    timers.clear();
    nodo = pr.arbol;
    resuelto = false;
    ocupado = false;
    aviso = null;
    screen.load([], pr.fen);
    screen.setResult(null);
    screen.arrows([]);
    refrescar();
  }

  function verSolucion() {
    if (resuelto) return;
    solucionVista = true;
    reiniciar();
    ocupado = true;
    aviso = { tipo: 'info', texto: t('Así se juega…') };
    refrescar();
    despues(500, () => {
      ocupado = false;
      avanzar(claveDe(nodo), { auto: true });
    });
  }

  function siguiente() {
    const p = progreso();
    if (indice + 1 < lista.length) return navigate(`/desafios/${lista[indice + 1].id}`);
    if (cap + 1 < CAPITULOS.length && abierto(p, cap + 1)) return navigate(`/desafios/${CAPITULOS[cap + 1].problemas[0].id}`);
    return navigate('/desafios');
  }

  function terminar() {
    resuelto = true;
    ocupado = false;
    const ganadas = solucionVista ? 0 : fallos + pistas === 0 ? 3 : fallos + pistas <= 2 ? 2 : 1;
    const p = progreso();
    const antes = p[pr.id] ?? 0;
    if (ganadas > antes) {
      p[pr.id] = ganadas;
      guardar(p);
    }
    screen.setResult(t('Jaque mate'));
    aviso = { tipo: 'ok', texto: ganadas ? t('¡Mate! Problema resuelto.') : t('Ahora inténtalo tú sin ayuda.') };
    refrescar();
    if (!ganadas) return;
    const abreCapitulo = cap + 1 < CAPITULOS.length && !abierto({ ...p, [pr.id]: antes }, cap + 1) && abierto(p, cap + 1);
    screen.showResult({
      outcome: 'win',
      title: t('¡Problema resuelto!'),
      subtitle: abreCapitulo ? t('¡Has abierto el capítulo «{c}»!', { c: t(TITULOS[cap + 1]) }) : t(pr.titulo),
      extra: h('div', { class: 'result-estrellas' }, fichaEstrellas(ganadas)),
      actions: [
        { label: t('Siguiente'), icon: 'next', primary: true, run: siguiente },
        { label: t('Repetir'), icon: 'repeat', run: reiniciar },
        { label: t('Desafíos'), icon: 'puzzle', run: () => navigate('/desafios') },
      ],
    });
  }

  function refrescar() {
    screen.setMovable(resuelto || ocupado ? null : yo);
    const instruccion = yo === 'white' ? t('Juegan las blancas y dan mate en {n}', { n: pr.n }) : t('Juegan las negras y dan mate en {n}', { n: pr.n });
    const mejor = progreso()[pr.id] ?? 0;
    screen.setStatus(
      h('div', { class: 'game-kind' }, `${t('Desafíos')} · ${t(TITULOS[cap])} · ${indice + 1}/${lista.length}`),
      h('div', { class: 'status-main' }, t(pr.titulo)),
      h('div', { class: 'desafio-instruccion' }, instruccion),
      aviso && h('div', { class: `desafio-aviso aviso-${aviso.tipo}` }, aviso.texto),
      mejor > 0 && h('div', { class: 'desafio-mejor muted small' }, t('Tu mejor marca:'), ' ', fichaEstrellas(mejor)),
    );
    const btn = (label, nombreIcono, onClick, cls = 'btn') => h('button', { class: cls, onClick }, icon(nombreIcono), h('span', null, label));
    const acciones = [];
    if (!resuelto) {
      acciones.push(btn(t('Pista'), 'bulb', pista), btn(t('Reiniciar'), 'undo', reiniciar), btn(t('Ver solución'), 'eye', verSolucion));
    } else {
      acciones.push(btn(t('Siguiente'), 'next', siguiente, 'btn btn-primary'), btn(t('Repetir'), 'repeat', reiniciar));
    }
    acciones.push(btn(t('Desafíos'), 'puzzle', () => navigate('/desafios')));
    screen.setActions(...acciones);
  }

  refrescar();
  screen.flash(yo === 'white' ? t('Juegan las blancas') : t('Juegan las negras'), { kind: 'start', duration: 1400 });
  play('start');

  return () => {
    timers.forEach(clearTimeout);
    screen.destroy();
  };
}
