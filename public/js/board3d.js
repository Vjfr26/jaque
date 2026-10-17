// Tablero 3D con Three.js. Misma interfaz que el tablero 2D (board.js):
// set(), setOrientation(), playPremove(), arrows(), destroy().
import { Chess } from '/vendor/chess.js';
import * as T from '/vendor/three.js';
import { colorOf, destInfo, isThreatened, toDests } from './board.js';
import { h } from './dom.js';
import { icon } from './icons.js';
import { pieceGeometry, pieceMaterial } from './pieces3d.js';
import { boardColors, onSettings, settings } from './settings.js';
import { buildScenery, disposeScenery } from './scenery3d.js';
import { drawBrushed, drawMarble, drawWood } from './textures3d.js';
import { t } from './i18n.js';

const FILES = 'abcdefgh';
const SURFACE_Y = 0.004; // altura de las casillas (las piezas se apoyan aquí)
const FRAME = 9.2;
const FRAME_H = 0.42;
const DEFAULT_PHI = 0.7; // inclinación de la cámara respecto a la vertical (rad)
/** Con un escenario de fondo la cámara se inclina más para que se vea el horizonte. */
const defaultPhi = () => (settings.scenery && settings.scenery !== 'studio' ? 1.02 : DEFAULT_PHI);
const ROLES = { queen: 'q', knight: 'n', rook: 'r', bishop: 'b' };
const BRUSHES = { paleBlue: 0x3f7ad1, blue: 0x1f4fb0, green: 0x1f8a32, red: 0xc0392b, yellow: 0xe0a800 };
const PIECE_KEYS = new Set(['pieceStyle', 'pieceFinish', 'whiteColor', 'blackColor']);
const creaturesOn = () => settings.pieceStyle === 'creatures';
const creaturesAnimated = () => creaturesOn() && settings.pieceMotion !== false;
const SCENERY_KEYS = new Set(['scenery']);
const BOARD_KEYS = new Set(['board', 'boardLight', 'boardDark', 'boardStyle']);
const HIGHLIGHT_KEYS = new Set(['hlMove', 'hlCapture', 'hlDanger', 'showDanger', 'showDests']);
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const squareXZ = (sq) => [sq.charCodeAt(0) - 97 - 3.5, 3.5 - (Number(sq[1]) - 1)];

function squareAt(x, z) {
  const f = Math.floor(x + 4);
  const r = Math.floor(4 - z);
  return f >= 0 && f < 8 && r >= 0 && r < 8 ? FILES[f] + (r + 1) : null;
}

let webgl = null;
export function webglAvailable() {
  if (webgl === null) {
    try {
      const c = document.createElement('canvas');
      const ctx = c.getContext('webgl2') ?? c.getContext('webgl');
      webgl = !!ctx;
      ctx?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      webgl = false;
    }
  }
  return webgl;
}

// ---- Estilos de tablero ----------------------------------------------------------------

/** Material de las casillas y del marco para cada estilo de tablero 3D. */
export const BOARD_STYLES = {
  wood: {
    label: 'Madera',
    square: (ctx, x, y, s, color, i) =>
      drawWood(ctx, x, y, s, s, color, { horizontal: i % 2 === 0, grain: settings.board === 'brown' ? 0.24 : 0.12, seed: i * 7 + 3 }),
    squareMat: { roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.25, metalness: 0, transparent: false, opacity: 1 },
    frame: { draw: (ctx, n) => drawWood(ctx, 0, 0, n, n, '#3f2716', { grain: 0.35, seed: 99 }), label: 'rgba(232, 214, 180, 0.92)', inlay: '#c9a874' },
    frameMat: { color: 0x5a3a24, roughness: 0.5, metalness: 0 },
    topMat: { roughness: 0.45, clearcoat: 0.5, clearcoatRoughness: 0.3, metalness: 0 },
  },
  marble: {
    label: 'Mármol',
    square: (ctx, x, y, s, color, i) => drawMarble(ctx, x, y, s, s, color, { seed: i * 13 + 5 }),
    squareMat: { roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.06, metalness: 0, transparent: false, opacity: 1 },
    frame: { draw: (ctx, n) => drawMarble(ctx, 0, 0, n, n, '#2d2f35', { seed: 3, strength: 1.4 }), label: 'rgba(228, 228, 232, 0.9)', inlay: '#b9b9bd' },
    frameMat: { color: 0x3a3c42, roughness: 0.22, metalness: 0 },
    topMat: { roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.08, metalness: 0 },
  },
  glass: {
    label: 'Cristal',
    square: (ctx, x, y, s, color) => {
      const g = ctx.createLinearGradient(x, y, x + s, y + s);
      g.addColorStop(0, color);
      g.addColorStop(1, shade(color, -0.12));
      ctx.fillStyle = g;
      ctx.fillRect(x, y, s, s);
    },
    squareMat: { roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0.03, metalness: 0, transparent: true, opacity: 0.74 },
    frame: { draw: (ctx, n) => drawBrushed(ctx, 0, 0, n, n, '#20252d', { seed: 5 }), label: 'rgba(220, 235, 250, 0.92)', inlay: '#7fa7d9' },
    frameMat: { color: 0x8c96a2, roughness: 0.3, metalness: 0.9 },
    topMat: { roughness: 0.35, clearcoat: 0.6, clearcoatRoughness: 0.2, metalness: 0.6 },
  },
  modern: {
    label: 'Moderno',
    square: (ctx, x, y, s, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, s, s);
    },
    squareMat: { roughness: 0.85, clearcoat: 0, clearcoatRoughness: 0, metalness: 0, transparent: false, opacity: 1 },
    frame: {
      draw: (ctx, n) => {
        ctx.fillStyle = '#1f2023';
        ctx.fillRect(0, 0, n, n);
      },
      label: 'rgba(160, 166, 176, 0.9)',
      inlay: null,
    },
    frameMat: { color: 0x26272b, roughness: 0.8, metalness: 0 },
    topMat: { roughness: 0.85, clearcoat: 0, clearcoatRoughness: 0, metalness: 0 },
  },
};

/** Aclara (+) u oscurece (−) un color hexadecimal. */
function shade(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.round(Math.min(255, Math.max(0, amount < 0 ? c * (1 + amount) : c + (255 - c) * amount)));
  return `rgb(${f(n >> 16)}, ${f((n >> 8) & 255)}, ${f(n & 255)})`;
}

function canvasTexture(canvas, renderer) {
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

function squaresCanvas(style, [light, dark]) {
  const size = 1024;
  const sq = size / 8;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  for (let f = 0; f < 8; f++) {
    for (let r = 0; r < 8; r++) {
      const isLight = (f + r) % 2 === 1;
      style.square(ctx, f * sq, (7 - r) * sq, sq, isLight ? light : dark, f * 8 + r);
    }
  }
  return c;
}

function frameCanvas(style) {
  const size = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const unit = size / (FRAME - 0.2);
  const border = (size - 8 * unit) / 2;
  style.frame.draw(ctx, size);
  if (style.frame.inlay) {
    // Filete alrededor de las casillas.
    ctx.strokeStyle = style.frame.inlay;
    ctx.lineWidth = 5;
    ctx.strokeRect(border - 7, border - 7, 8 * unit + 14, 8 * unit + 14);
  }
  ctx.fillStyle = style.frame.label;
  ctx.font = `600 ${Math.round(unit * 0.27)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = (text, x, y, flipped) => {
    ctx.save();
    ctx.translate(x, y);
    if (flipped) ctx.rotate(Math.PI);
    ctx.fillText(text, 0, 0);
    ctx.restore();
  };
  for (let i = 0; i < 8; i++) {
    const mid = border + (i + 0.5) * unit;
    label(FILES[i], mid, size - border / 2 + 2, false); // lado de las blancas
    label(FILES[i], mid, border / 2 - 2, true); // lado de las negras
    label(String(8 - i), border / 2 - 2, mid, false);
    label(String(8 - i), size - border / 2 + 2, mid, true);
  }
  return c;
}

function glowCanvas() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,40,30,1)');
  g.addColorStop(0.35, 'rgba(230,20,10,0.85)');
  g.addColorStop(1, 'rgba(160,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return c;
}

/** Casilla "iluminada": relleno suave con los bordes brillantes (se tiñe con el color del material). */
function squareGlowCanvas() {
  const n = 128;
  const c = document.createElement('canvas');
  c.width = c.height = n;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(255,255,255,0.4)';
  ctx.fillRect(0, 0, n, n);
  for (let i = 0; i < 18; i++) {
    ctx.strokeStyle = `rgba(255,255,255,${((1 - i / 18) ** 2 * 0.6).toFixed(3)})`;
    ctx.lineWidth = 2;
    ctx.strokeRect(i + 1, i + 1, n - 2 * (i + 1), n - 2 * (i + 1));
  }
  return c;
}

// ---- Geometrías compartidas para resaltados --------------------------------------------

let shared = null;
function sharedGeometries() {
  if (!shared) {
    const flat = (g) => g.rotateX(-Math.PI / 2);
    shared = {
      quad: flat(new T.PlaneGeometry(1, 1)),
    };
  }
  return shared;
}

const overlay = (color, opacity, extra = {}) =>
  new T.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    ...extra,
  });

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

export class Board3D {
  /**
   * @param {HTMLElement} el
   * @param {object} o { orientation, onMove(uci), viewOnly, autoRotate }
   */
  constructor(el, { orientation = 'white', onMove, viewOnly = false, autoRotate = false, safeArea = null } = {}) {
    this.safeArea = safeArea;
    this.sparks = [];
    this.el = el;
    this.onMove = onMove;
    this.viewOnly = viewOnly;
    this.autoRotate = autoRotate;
    this._orientation = orientation;
    this.chess = new Chess();
    this.opts = { lastMove: null, movable: null };
    this.dests = new Map();
    this.pieces = new Map();
    this.selected = null;
    this.premove = null;
    this.hover = null;
    this.drag = null;
    this.down = null;
    this.pointers = new Map();
    this.tweens = [];
    this.shapes = [];
    this.setCount = 0;
    this.animMs = reducedMotion() ? 0 : 230;
    this.view = { theta: orientation === 'white' ? 0 : Math.PI, phi: defaultPhi(), zoom: 1 };
    this.fitCache = null;

    // Renderizador
    const renderer = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, autoRotate ? 1.5 : 2));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFShadowMap;
    renderer.setClearColor(0x000000, 0);
    this.renderer = renderer;
    this.canvas = renderer.domElement;
    this.canvas.className = 'board3d-canvas';
    el.append(this.canvas);
    el._board3d = this;

    // Escena
    const scene = new T.Scene();
    this.scene = scene;
    this.pmrem = new T.PMREMGenerator(renderer);
    this.envMap = this.pmrem.fromScene(new T.RoomEnvironment(), 0.04).texture;
    scene.environment = this.envMap;
    scene.environmentIntensity = 0.55;

    this.camera = new T.PerspectiveCamera(30, 1, 0.5, 600);

    const key = new T.DirectionalLight(0xfff1dc, 2.4);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 40 });
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 3;
    scene.add(key, key.target);
    this.keyLight = key;
    this.hemi = new T.HemisphereLight(0xfff8f0, 0x3a2a1c, 0.55);
    scene.add(this.hemi);

    // Tablero (los materiales los rellena applyBoardStyle según el estilo elegido)
    this.frameMat = new T.MeshStandardMaterial();
    this.frameTopMat = new T.MeshPhysicalMaterial();
    this.squaresMat = new T.MeshPhysicalMaterial();
    const frame = new T.Mesh(new T.RoundedBoxGeometry(FRAME, FRAME_H, FRAME, 4, 0.1), this.frameMat);
    frame.position.y = -FRAME_H / 2;
    frame.receiveShadow = true;
    frame.castShadow = true;
    const frameTop = new T.Mesh(new T.PlaneGeometry(FRAME - 0.2, FRAME - 0.2).rotateX(-Math.PI / 2), this.frameTopMat);
    frameTop.position.y = 0.001;
    frameTop.receiveShadow = true;
    this.applyBoardStyle();
    const squares = new T.Mesh(new T.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), this.squaresMat);
    squares.position.y = SURFACE_Y;
    squares.receiveShadow = true;
    const catcher = new T.Mesh(new T.PlaneGeometry(40, 40).rotateX(-Math.PI / 2), new T.ShadowMaterial({ opacity: 0.3 }));
    catcher.position.y = -FRAME_H - 0.001;
    catcher.receiveShadow = true;
    this.catcher = catcher;
    this.boardMeshes = [frame, frameTop, squares, catcher];
    scene.add(...this.boardMeshes);

    this.highlights = new T.Group();
    this.pieceGroup = new T.Group();
    this.arrowGroup = new T.Group();
    scene.add(this.highlights, this.pieceGroup, this.arrowGroup);
    this.glowTex = canvasTexture(glowCanvas(), renderer);
    this.squareGlowTex = canvasTexture(squareGlowCanvas(), renderer);
    this.mats = {
      last: overlay(0xd4e157, 0.42),
      selected: overlay(0xffffff, 0.9, { map: this.squareGlowTex }),
      premove: overlay(0x7c6cf0, 0.5),
      hover: overlay(0xffffff, 0.28),
      destPre: overlay(0x7c6cf0, 0.45),
      check: overlay(0xffffff, 0.95, { map: this.glowTex }),
      // Jugadas posibles (colores configurables): libre, captura y peligro.
      move: overlay(0xffffff, 0.95, { map: this.squareGlowTex }),
      capture: overlay(0xffffff, 0.95, { map: this.squareGlowTex }),
      danger: overlay(0xffffff, 0.95, { map: this.squareGlowTex }),
      threat: overlay(0xffffff, 0.5),
    };
    this.applyHighlightColors();

    this.raycaster = new T.Raycaster();
    this.ground = new T.Plane(new T.Vector3(0, 1, 0), -SURFACE_Y);

    // Controles
    if (!viewOnly) {
      this.resetBtn = h(
        'button',
        { class: 'board3d-reset icon-btn', title: t('Restablecer cámara (arrastra el tablero para girarlo)'), 'aria-label': t('Restablecer cámara'), onClick: () => this.resetView() },
        icon('refresh', { size: 16 }),
      );
      el.append(this.resetBtn);
    }
    this.handlers = {
      pointerdown: (e) => this.onPointerDown(e),
      pointermove: (e) => this.onPointerMove(e),
      pointerup: (e) => this.onPointerUp(e),
      pointercancel: (e) => this.onPointerUp(e, true),
      wheel: (e) => this.onWheel(e),
      contextmenu: (e) => e.preventDefault(),
    };
    for (const [ev, fn] of Object.entries(this.handlers)) this.canvas.addEventListener(ev, fn, { passive: ev !== 'wheel' && ev !== 'contextmenu' });

    this.resizer = new ResizeObserver(() => this.resize());
    this.resizer.observe(el);
    this.offSettings = onSettings((k) => {
      if (PIECE_KEYS.has(k) || k === 'pieceMotion') this.refreshPieces();
      if (HIGHLIGHT_KEYS.has(k)) {
        this.applyHighlightColors();
        this.selInfo = null;
        this.updateHighlights();
        this.render();
      }
      if (SCENERY_KEYS.has(k)) {
        this.applyScenery();
        if (!this.userOrbited && !this.viewOnly) this.view.phi = defaultPhi();
        this.render();
      }
      if (BOARD_KEYS.has(k) && !this.styleQueued) {
        // Varios ajustes pueden cambiar a la vez: regenerar las texturas una sola vez.
        this.styleQueued = true;
        queueMicrotask(() => {
          this.styleQueued = false;
          if (this.destroyed) return;
          this.applyBoardStyle();
          this.render();
        });
      }
    });
    this.onVisibility = () => {
      if (!document.hidden && this.autoRotate) this.render();
    };
    document.addEventListener('visibilitychange', this.onVisibility);

    this.applyScenery();
    this.placeLight();
    this.resize();
    this.syncPieces(false);
  }

  // ---- API común con el tablero 2D ------------------------------------------------------

  get orientation() {
    return this._orientation;
  }

  setOrientation(color) {
    if (color === this._orientation) return;
    this._orientation = color;
    const to = color === 'white' ? 0 : Math.PI;
    // Girar por el camino más corto desde el ángulo actual.
    let from = this.view.theta % (Math.PI * 2);
    if (from < 0) from += Math.PI * 2;
    let delta = to - from;
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    this.view.theta = from;
    this.camAnim = this.animMs ? { from, to: from + delta, t0: performance.now(), dur: 650 } : null;
    if (!this.animMs) this.view.theta = to;
    this.placeLight();
    this.render();
  }

  set(chess, { lastMove = null, movable = null } = {}) {
    this.setCount++;
    this.chess = chess;
    this.opts = { lastMove, movable };
    this.cancelPromotion();
    if (this.drag) this.endDrag(false);
    const turn = colorOf(chess);
    const over = chess.isGameOver();
    this.dests = !over && (movable === 'both' || movable === turn) ? toDests(chess) : new Map();
    if (!movable || over) this.premove = null;
    if (this.selected && !this.canPick(this.selected)) this.selected = null;
    this.syncPieces(true);
    this.updateHighlights();
    this.render();
  }

  playPremove() {
    const pm = this.premove;
    if (!pm) return false;
    this.premove = null;
    const legal = this.dests.get(pm.orig)?.includes(pm.dest);
    this.updateHighlights();
    this.render();
    if (!legal) return false;
    this.userMove(pm.orig, pm.dest, { premove: true });
    return true;
  }

  arrows(shapes) {
    this.shapes = shapes;
    for (const m of this.arrowGroup.children) m.geometry.dispose();
    this.arrowGroup.clear();
    for (const { uci, brush = 'paleBlue' } of shapes) {
      const mesh = this.arrowMesh(uci, BRUSHES[brush] ?? BRUSHES.paleBlue);
      if (mesh) this.arrowGroup.add(mesh);
    }
    this.render();
  }

  /** Posición en pantalla (coordenadas de cliente) del centro de una casilla. */
  squareToClient(sq, height = 0) {
    this.updateCamera();
    const [x, z] = squareXZ(sq);
    const v = new T.Vector3(x, SURFACE_Y + height, z).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  resetView() {
    this.view.phi = defaultPhi();
    this.view.zoom = 1;
    const to = this._orientation === 'white' ? 0 : Math.PI;
    let from = this.view.theta % (Math.PI * 2);
    if (from < 0) from += Math.PI * 2;
    let delta = to - from;
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    this.camAnim = this.animMs ? { from, to: from + delta, t0: performance.now(), dur: 500 } : null;
    if (!this.animMs) this.view.theta = to;
    this.fitCache = null;
    this.render();
  }

  destroy() {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    this.cancelPromotion();
    this.resizer.disconnect();
    this.offSettings();
    document.removeEventListener('visibilitychange', this.onVisibility);
    for (const [ev, fn] of Object.entries(this.handlers)) this.canvas.removeEventListener(ev, fn);
    // Al perder el contexto WebGL se libera toda su memoria de GPU de una vez; liberar objeto
    // por objeto antes daba avisos con las geometrías y materiales compartidos entre tableros.
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
    this.resetBtn?.remove();
    if (this.el._board3d === this) delete this.el._board3d;
  }

  // ---- Escena -------------------------------------------------------------------------

  /** Aplica el estilo de tablero y los colores de casillas actuales. */
  applyBoardStyle() {
    const style = BOARD_STYLES[settings.boardStyle] ?? BOARD_STYLES.wood;
    this.squaresTex?.dispose();
    this.frameTex?.dispose();
    this.squaresTex = canvasTexture(squaresCanvas(style, boardColors()), this.renderer);
    this.frameTex = canvasTexture(frameCanvas(style), this.renderer);
    Object.assign(this.squaresMat, style.squareMat, { map: this.squaresTex });
    Object.assign(this.frameTopMat, style.topMat, { map: this.frameTex });
    this.frameMat.color.set(style.frameMat.color);
    Object.assign(this.frameMat, { roughness: style.frameMat.roughness, metalness: style.frameMat.metalness, map: this.frameTex });
    for (const m of [this.squaresMat, this.frameTopMat, this.frameMat]) m.needsUpdate = true;
  }

  /** Cambia el diseño o el acabado de las piezas que ya están en el tablero. */
  refreshPieces() {
    for (const mesh of this.pieceGroup.children) {
      mesh.geometry = pieceGeometry(mesh.userData.type);
      mesh.material = pieceMaterial(mesh.userData.color);
      this.orientPiece(mesh);
      mesh.scale.setScalar(1);
    }
    this.render();
  }

  placeLight() {
    const s = this._orientation === 'white' ? 1 : -1;
    this.keyLight.position.set(3.5 * s, 14, 6 * s);
  }

  resize() {
    const w = this.el.clientWidth;
    const hgt = this.el.clientHeight;
    if (!w || !hgt) return;
    this.renderer.setSize(w, hgt, false);
    this.camera.aspect = w / hgt;
    this.camera.updateProjectionMatrix();
    this.fitCache = null;
    this.renderNow();
  }

  /** Distancia y punto de mira para que el tablero entero quepa en pantalla. */
  fit(theta, phi) {
    const sa = { ...(this.safeArea?.() ?? { top: 0, bottom: 0, left: 0, right: 0 }) };
    const W = this.el.clientWidth || 1;
    const H = this.el.clientHeight || 1;
    // Con escenario se deja aire por encima del tablero para que se vea el paisaje.
    if (settings.scenery && settings.scenery !== 'studio') sa.top += H * 0.14;
    // Rectángulo útil en coordenadas normalizadas (descontando las barras superpuestas).
    const sx0 = -1 + (2 * sa.left) / W;
    const sx1 = 1 - (2 * sa.right) / W;
    const sy0 = -1 + (2 * sa.bottom) / H;
    const sy1 = 1 - (2 * sa.top) / H;
    const key = `${phi.toFixed(3)}|${theta.toFixed(3)}|${this.camera.aspect.toFixed(3)}|${sx0.toFixed(3)}|${sx1.toFixed(3)}|${sy0.toFixed(3)}|${sy1.toFixed(3)}`;
    if (this.fitCache?.key === key) return this.fitCache;
    const cam = this.camera;
    const half = FRAME / 2;
    const corners = [];
    for (const x of [-half, half]) for (const z of [-half, half]) corners.push(new T.Vector3(x, 0, z), new T.Vector3(x, -FRAME_H, z), new T.Vector3(x * 0.76, 1.5, z * 0.76));
    const dir = new T.Vector3(Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta));
    const target = new T.Vector3(0, 0, 0);
    const p = new T.Vector3();
    const place = (d) => {
      cam.position.copy(target).addScaledVector(dir, d);
      cam.up.set(0, 1, 0);
      cam.lookAt(target);
      cam.updateMatrixWorld();
    };
    const bounds = () => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const c of corners) {
        p.copy(c).project(cam);
        x0 = Math.min(x0, p.x);
        x1 = Math.max(x1, p.x);
        y0 = Math.min(y0, p.y);
        y1 = Math.max(y1, p.y);
      }
      return { x0, x1, y0, y1 };
    };
    let d = 20;
    for (let iter = 0; iter < 3; iter++) {
      let lo = 4;
      let hi = 90;
      for (let i = 0; i < 28; i++) {
        const mid = (lo + hi) / 2;
        place(mid);
        const b = bounds();
        const fits = b.x1 - b.x0 <= (sx1 - sx0) * 0.965 && b.y1 - b.y0 <= (sy1 - sy0) * 0.965;
        if (!fits) lo = mid;
        else hi = mid;
      }
      d = hi;
      place(d);
      const b = bounds();
      const cx = (b.x0 + b.x1) / 2 - (sx0 + sx1) / 2;
      const cy = (b.y0 + b.y1) / 2 - (sy0 + sy1) / 2;
      const halfH = d * Math.tan(T.MathUtils.degToRad(cam.fov / 2));
      const right = new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 0);
      const up = new T.Vector3().setFromMatrixColumn(cam.matrixWorld, 1);
      target.addScaledVector(right, cx * halfH * cam.aspect).addScaledVector(up, cy * halfH);
    }
    this.fitCache = { key, d, target: target.clone() };
    return this.fitCache;
  }

  updateCamera() {
    const { theta, phi, zoom } = this.view;
    const { d, target } = this.fit(theta, phi);
    const dir = new T.Vector3(Math.sin(phi) * Math.sin(theta), Math.cos(phi), Math.sin(phi) * Math.cos(theta));
    this.camera.position.copy(target).addScaledVector(dir, d * zoom);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(target);
    this.camera.updateMatrixWorld();
  }

  render() {
    if (this.raf || this.destroyed) return;
    this.raf = requestAnimationFrame((t) => {
      this.raf = 0;
      this.frame(t);
    });
  }

  renderNow() {
    if (this.destroyed) return;
    this.updateCamera();
    this.renderer.render(this.scene, this.camera);
  }

  frame(now) {
    const dt = this.lastFrame ? Math.min(100, now - this.lastFrame) : 16;
    let active = this.stepTweens(now);
    if (this.stepSparks(dt / 1000)) active = true;
    if (this.camAnim) {
      const a = this.camAnim;
      const t = Math.min(1, (now - a.t0) / a.dur);
      this.view.theta = a.from + (a.to - a.from) * ease(t);
      if (t >= 1) this.camAnim = null;
      active = true;
    }
    let idleSpin = false;
    if (this.autoRotate && !document.hidden && !this.down) {
      this.view.theta += dt * 0.00012;
      idleSpin = !active;
      active = true;
    }
    if (creaturesAnimated() && !document.hidden) {
      this.idleCreatures(now);
      idleSpin = idleSpin || !active;
      active = true;
    }
    if (this.sceneryObj?.animate && settings.sceneryMotion && !document.hidden) {
      this.sceneryObj.animate(dt / 1000, now / 1000);
      idleSpin = idleSpin || !active;
      active = true;
    }
    this.lastFrame = now;
    // El giro decorativo se pinta a ~30 fps para ahorrar batería.
    if (!idleSpin || now - (this.lastPaint ?? 0) > 32) {
      this.lastPaint = now;
      this.renderNow();
    }
    if (active) this.render();
  }

  // ---- Piezas y animaciones -----------------------------------------------------------------

  makePiece(type, color, sq) {
    const mesh = new T.Mesh(pieceGeometry(type), pieceMaterial(color));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { type, color, square: sq };
    const [x, z] = squareXZ(sq);
    mesh.position.set(x, SURFACE_Y, z);
    mesh.userData.phase = Math.random() * Math.PI * 2;
    this.orientPiece(mesh);
    this.pieceGroup.add(mesh);
    return mesh;
  }

  /** Lleva las piezas en pantalla a la posición actual, animando los cambios. */
  syncPieces(animate) {
    const target = new Map();
    for (const row of this.chess.board()) for (const p of row) if (p) target.set(p.square, p);
    const keep = new Map();
    const extras = [];
    for (const [sq, mesh] of this.pieces) {
      const t = target.get(sq);
      if (t && t.type === mesh.userData.type && t.color === mesh.userData.color) keep.set(sq, mesh);
      else extras.push(mesh);
    }
    const missing = [];
    for (const [sq, t] of target) if (!keep.has(sq)) missing.push(t);
    const anim = animate && this.animMs > 0 && missing.length <= 4;
    const next = new Map(keep);
    for (const m of missing) {
      let best = -1;
      let bestD = Infinity;
      extras.forEach((mesh, i) => {
        if (mesh.userData.type !== m.type || mesh.userData.color !== m.color) return;
        const [ax, az] = squareXZ(mesh.userData.square);
        const [bx, bz] = squareXZ(m.square);
        const d = Math.hypot(ax - bx, az - bz);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      });
      if (best >= 0) {
        const [mesh] = extras.splice(best, 1);
        mesh.userData.square = m.square;
        this.moveMesh(mesh, m.square, anim);
        next.set(m.square, mesh);
      } else {
        const mesh = this.makePiece(m.type, m.color, m.square);
        if (anim && this.pieces.size) {
          mesh.scale.setScalar(0.01);
          this.tween(mesh, { scaleFrom: 0.01, scaleTo: 1 });
        }
        next.set(m.square, mesh);
      }
    }
    for (const mesh of extras) this.removeMesh(mesh, anim);
    this.pieces = next;
  }

  moveMesh(mesh, sq, animate) {
    const [x, z] = squareXZ(sq);
    const to = new T.Vector3(x, SURFACE_Y, z);
    if (!animate) {
      mesh.position.copy(to);
      return;
    }
    const dist = mesh.position.distanceTo(to);
    // Las criaturas avanzan dando un salto; el caballo siempre salta.
    const lift = creaturesOn() ? 0.3 + dist * 0.05 : mesh.userData.type === 'n' ? 0.55 : Math.min(0.3, dist * 0.06);
    this.tween(mesh, { from: mesh.position.clone(), to, lift, dur: this.animMs + dist * 12 });
  }

  removeMesh(mesh, animate) {
    mesh.userData.removing = true;
    if (!animate) {
      this.pieceGroup.remove(mesh);
      return;
    }
    const to = mesh.position.clone();
    to.y -= 0.25;
    this.spawnSparks(mesh.position.clone().setY(SURFACE_Y + 0.45), mesh.userData.color);
    if (creaturesOn()) {
      // Las criaturas capturadas giran y salen despedidas hacia arriba.
      to.y += 0.9;
      this.tween(mesh, { from: mesh.position.clone(), to, scaleFrom: 1, scaleTo: 0.01, spin: Math.PI * 4, rot0: mesh.rotation.y, dur: 520, onDone: () => this.pieceGroup.remove(mesh) });
      return;
    }
    this.tween(mesh, { from: mesh.position.clone(), to, scaleFrom: 1, scaleTo: 0.01, dur: 220, onDone: () => this.pieceGroup.remove(mesh) });
  }

  /** Orientación de una pieza según el estilo: las criaturas miran al rival de tres cuartos. */
  orientPiece(mesh) {
    const { type, color } = mesh.userData;
    mesh.rotation.set(0, 0, 0);
    if (creaturesOn()) mesh.rotation.y = color === 'w' ? Math.PI - 0.5 : 0.5;
    // Los caballos clásicos miran de lado, ligeramente hacia el rival.
    else if (type === 'n') mesh.rotation.y = color === 'w' ? -0.35 : Math.PI - 0.35;
  }

  /** Animación en reposo de las criaturas: respiran, se balancean y dan saltitos. */
  idleCreatures(now) {
    const t = now / 1000;
    const busy = new Set(this.tweens.map((tw) => tw.mesh));
    for (const mesh of this.pieceGroup.children) {
      if (mesh.userData.removing || busy.has(mesh) || mesh === this.drag?.mesh) continue;
      const ph = mesh.userData.phase ?? 0;
      const breath = Math.sin(t * 2.4 + ph);
      mesh.scale.set(1 - breath * 0.018, 1 + breath * 0.04, 1 - breath * 0.018);
      mesh.position.y = SURFACE_Y + Math.max(0, Math.sin(t * 1.7 + ph * 1.3)) ** 6 * 0.06;
      mesh.rotation.z = Math.sin(t * 1.3 + ph) * 0.05;
    }
  }

  /** Chispas al capturar una pieza. */
  spawnSparks(origin, side) {
    const n = 42;
    const pos = new Float32Array(n * 3);
    const vel = [];
    for (let i = 0; i < n; i++) {
      pos.set([origin.x, origin.y, origin.z], i * 3);
      const a = Math.random() * Math.PI * 2;
      const sp = 1.2 + Math.random() * 2.6;
      vel.push(new T.Vector3(Math.cos(a) * sp, 2 + Math.random() * 3.5, Math.sin(a) * sp));
    }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    const mat = new T.PointsMaterial({
      color: side === 'w' ? 0xfff2c4 : 0xffb36b,
      size: 0.1,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    });
    const pts = new T.Points(geo, mat);
    this.scene.add(pts);
    this.sparks.push({ pts, vel, t: 0 });
    this.render();
  }

  stepSparks(dt) {
    if (!this.sparks.length) return false;
    this.sparks = this.sparks.filter((s) => {
      s.t += dt;
      const p = s.pts.geometry.attributes.position.array;
      s.vel.forEach((v, i) => {
        v.y -= 9 * dt;
        p[i * 3] += v.x * dt;
        p[i * 3 + 1] = Math.max(SURFACE_Y, p[i * 3 + 1] + v.y * dt);
        p[i * 3 + 2] += v.z * dt;
      });
      s.pts.geometry.attributes.position.needsUpdate = true;
      s.pts.material.opacity = Math.max(0, 1 - s.t / 0.9);
      if (s.t < 0.9) return true;
      this.scene.remove(s.pts);
      s.pts.geometry.dispose();
      s.pts.material.dispose();
      return false;
    });
    return true;
  }

  /** Aplica el escenario elegido (cielo, terreno, decorado, luces y niebla). */
  applyScenery() {
    if (this.sceneryObj?.group) {
      this.scene.remove(this.sceneryObj.group);
      disposeScenery(this.sceneryObj);
    }
    const s = buildScenery(settings.scenery);
    this.sceneryObj = s;
    if (s.group) this.scene.add(s.group);
    this.scene.fog = s.fog;
    this.catcher.visible = s.transparent;
    const [sunColor, sunIntensity] = s.sun ?? [0xfff1dc, 2.4];
    this.keyLight.color.set(sunColor);
    this.keyLight.intensity = sunIntensity;
    const [sky, groundColor, hemiIntensity] = s.hemi ?? [0xfff8f0, 0x3a2a1c, 0.55];
    this.hemi.color.set(sky);
    this.hemi.groundColor.set(groundColor);
    this.hemi.intensity = hemiIntensity;
    this.el.classList.toggle('has-scenery', !s.transparent);
  }

  tween(mesh, o) {
    this.tweens = this.tweens.filter((t) => t.mesh !== mesh || t.onDone);
    this.tweens.push({ mesh, t0: performance.now(), dur: this.animMs, lift: 0, ...o });
    this.render();
  }

  stepTweens(now) {
    if (!this.tweens.length) return false;
    this.tweens = this.tweens.filter((tw) => {
      const t = Math.min(1, (now - tw.t0) / tw.dur);
      const k = ease(t);
      if (tw.from) {
        tw.mesh.position.lerpVectors(tw.from, tw.to, k);
        tw.mesh.position.y += Math.sin(Math.PI * t) * tw.lift;
      }
      if (tw.scaleFrom != null) tw.mesh.scale.setScalar(tw.scaleFrom + (tw.scaleTo - tw.scaleFrom) * k);
      if (tw.spin) tw.mesh.rotation.y = tw.rot0 + tw.spin * k;
      if (t >= 1) {
        tw.onDone?.();
        return false;
      }
      return true;
    });
    return true;
  }

  // ---- Resaltados y flechas ---------------------------------------------------------------

  updateHighlights() {
    const g = sharedGeometries();
    this.highlights.clear();
    let y = SURFACE_Y + 0.002;
    const add = (geo, mat, sq) => {
      const mesh = new T.Mesh(geo, mat);
      const [x, z] = squareXZ(sq);
      mesh.position.set(x, (y += 0.0002), z);
      mesh.renderOrder = 1;
      this.highlights.add(mesh);
    };
    const { lastMove } = this.opts;
    if (lastMove) for (const sq of lastMove) add(g.quad, this.mats.last, sq);
    if (this.chess.inCheck()) {
      const turn = this.chess.turn();
      const king = this.chess.findPiece({ type: 'k', color: turn })[0];
      if (king) add(g.quad, this.mats.check, king);
    }
    if (this.premove) {
      add(g.quad, this.mats.premove, this.premove.orig);
      add(g.quad, this.mats.premove, this.premove.dest);
    }
    if (this.selected) {
      const pre = this.isPremoveSquare(this.selected);
      const threatened = !pre && settings.showDanger && isThreatened(this.chess, this.selected);
      add(g.quad, threatened ? this.mats.threat : this.mats.selected, this.selected);
      if (settings.showDests) {
        if (pre) {
          for (const d of this.premoveDests(this.selected)) add(g.quad, this.mats.destPre, d);
        } else {
          for (const [d, kind] of this.selectionInfo()) add(g.quad, this.mats[kind], d);
        }
      }
    }
    if (this.hover && this.hover !== this.selected) add(g.quad, this.mats.hover, this.hover);
  }

  /** Jugadas de la pieza seleccionada clasificadas (libre, captura, peligro); se calcula una vez por selección. */
  selectionInfo() {
    const key = `${this.selected}|${this.chess.fen()}|${settings.showDanger}`;
    if (this.selInfo?.key !== key) this.selInfo = { key, info: destInfo(this.chess, this.selected, { danger: settings.showDanger }) };
    return this.selInfo.info;
  }

  applyHighlightColors() {
    this.mats.move.color.set(settings.hlMove);
    this.mats.capture.color.set(settings.hlCapture);
    this.mats.danger.color.set(settings.hlDanger);
    this.mats.threat.color.set(settings.hlDanger);
  }

  /** Muestra una pieza como seleccionada (para vistas previas sin interacción). */
  showSelection(sq) {
    this.selected = sq;
    this.updateHighlights();
    this.render();
  }

  arrowMesh(uci, color) {
    const [x0, z0] = squareXZ(uci.slice(0, 2));
    const [x1, z1] = squareXZ(uci.slice(2, 4));
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) {
      // Misma casilla: un aro para señalar la pieza (como el círculo del tablero 2D)
      const ring = new T.Mesh(
        new T.RingGeometry(0.34, 0.45, 40).rotateX(-Math.PI / 2),
        new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthTest: false, depthWrite: false, toneMapped: false }),
      );
      ring.position.set(x0, SURFACE_Y + 0.03, z0);
      ring.renderOrder = 10;
      return ring;
    }
    const start = 0.15;
    const head = 0.42;
    const shaft = 0.085;
    const wing = 0.24;
    const s = new T.Shape();
    s.moveTo(start, -shaft);
    s.lineTo(len - head, -shaft);
    s.lineTo(len - head, -wing);
    s.lineTo(len, 0);
    s.lineTo(len - head, wing);
    s.lineTo(len - head, shaft);
    s.lineTo(start, shaft);
    s.closePath();
    const geo = new T.ShapeGeometry(s).rotateX(-Math.PI / 2);
    const mat = new T.MeshBasicMaterial({ color, transparent: true, opacity: 0.72, depthTest: false, depthWrite: false, toneMapped: false });
    const mesh = new T.Mesh(geo, mat);
    mesh.position.set(x0, SURFACE_Y + 0.03, z0);
    mesh.rotation.y = Math.atan2(-dz, dx);
    mesh.renderOrder = 10;
    return mesh;
  }

  // ---- Interacción -------------------------------------------------------------------------

  pointerNdc(e) {
    const r = this.canvas.getBoundingClientRect();
    return new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  /** Casilla (y pieza) bajo el puntero. */
  /**
   * Casilla (y pieza) bajo el puntero. En 3D una pieza alta puede tapar otras casillas,
   * así que con una pieza seleccionada se prioriza la casilla de destino legal que hay
   * debajo del puntero aunque otra pieza la cubra en pantalla.
   */
  pick(e) {
    this.updateCamera();
    this.raycaster.setFromCamera(this.pointerNdc(e), this.camera);
    const meshes = this.pieceGroup.children.filter((m) => !m.userData.removing && m !== this.drag?.mesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    const p = new T.Vector3();
    const groundSq = this.raycaster.ray.intersectPlane(this.ground, p) ? squareAt(p.x, p.z) : null;
    if (this.selected) {
      const targets = this.targetsOf(this.selected);
      if (groundSq && targets.has(groundSq)) return { sq: groundSq, mesh: this.pieces.get(groundSq) ?? null, point: p };
      for (const h of hits) if (targets.has(h.object.userData.square)) return { sq: h.object.userData.square, mesh: h.object };
    }
    // Sin destino claro: la primera pieza propia que se pueda mover en la línea del clic.
    const own = hits.find((h) => this.canPick(h.object.userData.square));
    if (own) return { sq: own.object.userData.square, mesh: own.object };
    if (hits[0]) return { sq: hits[0].object.userData.square, mesh: hits[0].object };
    return { sq: groundSq, point: groundSq ? p : null };
  }

  /** Casillas a las que puede ir (o premover) la pieza de `sq`; se calcula una vez por posición. */
  targetsOf(sq) {
    const key = `${sq}|${this.chess.fen()}|${this.opts.movable}`;
    if (this.targetsCache?.key !== key) {
      const list = this.isPremoveSquare(sq) ? this.premoveDests(sq) : (this.dests.get(sq) ?? []);
      this.targetsCache = { key, set: new Set(list) };
    }
    return this.targetsCache.set;
  }

  groundPoint(e) {
    this.raycaster.setFromCamera(this.pointerNdc(e), this.camera);
    const p = new T.Vector3();
    return this.raycaster.ray.intersectPlane(this.ground, p) ? p : null;
  }

  isPremoveSquare(sq) {
    const p = this.chess.get(sq);
    if (!p || !settings.premove) return false;
    const color = p.color === 'w' ? 'white' : 'black';
    return this.opts.movable === color && colorOf(this.chess) !== color;
  }

  canPick(sq) {
    if (this.viewOnly || this.chess.isGameOver()) return false;
    const p = this.chess.get(sq);
    if (!p) return false;
    const color = p.color === 'w' ? 'white' : 'black';
    const turn = colorOf(this.chess);
    const { movable } = this.opts;
    if (movable === 'both') return color === turn;
    if (movable !== color) return false;
    return color === turn || settings.premove;
  }

  /** Casillas posibles para una premove: jugadas como si fuera su turno, más capturas de peón. */
  premoveDests(sq) {
    const piece = this.chess.get(sq);
    if (!piece) return [];
    const fen = this.chess.fen().split(' ');
    fen[1] = piece.color;
    fen[3] = '-';
    const out = new Set();
    try {
      const c = new Chess(fen.join(' '), { skipValidation: true });
      for (const m of c.moves({ square: sq, verbose: true })) out.add(m.to);
    } catch {
      // posición no válida con el turno cambiado
    }
    if (piece.type === 'p') {
      const dir = piece.color === 'w' ? 1 : -1;
      const f = sq.charCodeAt(0) - 97;
      const r = Number(sq[1]) + dir;
      for (const df of [-1, 1]) if (f + df >= 0 && f + df < 8 && r >= 1 && r <= 8) out.add(FILES[f + df] + r);
    }
    return [...out];
  }

  select(sq) {
    this.selected = sq;
    this.updateHighlights();
    this.render();
  }

  onSquareClick(sq) {
    if (this.premove && !this.selected) {
      this.premove = null;
    }
    if (this.selected && sq) {
      const orig = this.selected;
      if (sq === orig) return this.select(null);
      if (this.dests.get(orig)?.includes(sq)) {
        this.select(null);
        return this.userMove(orig, sq, {});
      }
      if (this.isPremoveSquare(orig) && this.premoveDests(orig).includes(sq)) {
        this.premove = { orig, dest: sq };
        return this.select(null);
      }
    }
    this.select(sq && this.canPick(sq) ? sq : null);
  }

  async userMove(orig, dest, { premove = false, dropped = false } = {}) {
    const piece = this.chess.get(orig);
    if (!piece) return;
    if (dropped) {
      // La pieza ya está en su destino: actualizar el mapa sin animar.
      const mesh = this.pieces.get(orig);
      const captured = this.pieces.get(dest);
      if (captured && captured !== mesh) this.removeMesh(captured, true);
      this.pieces.delete(orig);
      if (mesh) {
        mesh.userData.square = dest;
        this.pieces.set(dest, mesh);
      }
    }
    let promotion = '';
    if (piece.type === 'p' && (dest[1] === '8' || dest[1] === '1')) {
      promotion = settings.autoQueen || premove ? 'q' : await this.askPromotion(piece.color === 'w' ? 'white' : 'black');
      if (!promotion) {
        this.syncPieces(true);
        this.updateHighlights();
        this.render();
        return;
      }
    }
    const before = this.setCount;
    this.onMove?.(orig + dest + promotion);
    if (this.setCount === before && !this.destroyed) {
      // Nadie actualizó la posición: devolver la pieza a su sitio.
      this.syncPieces(true);
      this.updateHighlights();
      this.render();
    }
  }

  onPointerDown(e) {
    if (this.promo) return;
    if (e.button === 2) {
      this.premove = null;
      this.select(null);
      return;
    }
    this.canvas.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), zoom: this.view.zoom };
      if (this.drag) this.endDrag(false);
      this.down = null;
      return;
    }
    const hit = this.viewOnly ? { sq: null } : this.pick(e);
    this.down = {
      x: e.clientX,
      y: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      sq: hit.sq,
      moved: false,
      mode: hit.mesh && this.canPick(hit.sq) ? 'piece' : 'orbit',
    };
  }

  onPointerMove(e) {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pinch && this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      this.view.zoom = T.MathUtils.clamp((this.pinch.zoom * this.pinch.dist) / Math.max(1, dist), 0.6, 1.6);
      this.render();
      return;
    }
    const d = this.down;
    if (!d) {
      if (!this.viewOnly && e.pointerType === 'mouse') this.updateCursor(e);
      return;
    }
    if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
    d.moved = true;
    if (d.mode === 'piece') {
      if (!this.drag) this.startDrag(d.sq);
      this.moveDrag(e);
    } else {
      this.view.theta -= (e.clientX - d.lastX) * 0.008;
      this.view.phi = T.MathUtils.clamp(this.view.phi - (e.clientY - d.lastY) * 0.006, 0.08, settings.scenery !== 'studio' ? 1.38 : 1.25);
      this.userOrbited = true;
      this.camAnim = null;
      this.render();
    }
    d.lastX = e.clientX;
    d.lastY = e.clientY;
  }

  onPointerUp(e, cancelled = false) {
    this.pointers.delete(e.pointerId);
    if (this.pinch) {
      if (this.pointers.size < 2) this.pinch = null;
      this.down = null;
      return;
    }
    const d = this.down;
    this.down = null;
    if (!d || this.viewOnly) return;
    if (this.drag) {
      this.endDrag(!cancelled, e);
      return;
    }
    if (!d.moved && !cancelled) this.onSquareClick(this.pick(e).sq);
  }

  onWheel(e) {
    if (this.viewOnly) return;
    e.preventDefault();
    this.view.zoom = T.MathUtils.clamp(this.view.zoom * (1 + Math.sign(e.deltaY) * 0.08), 0.6, 1.6);
    this.render();
  }

  /** Cursor y resaltado de la casilla bajo el ratón (lo que se seleccionaría al pulsar). */
  updateCursor(e) {
    const { sq, mesh } = this.pick(e);
    let cursor = 'grab';
    let hover = null;
    const sel = this.selected;
    if (mesh && this.canPick(sq)) {
      cursor = 'pointer';
      hover = sq;
    } else if (sq && sel && (this.dests.get(sel)?.includes(sq) || (this.isPremoveSquare(sel) && this.premoveDests(sel).includes(sq)))) {
      cursor = 'pointer';
      hover = sq;
    }
    if (this.canvas.style.cursor !== cursor) this.canvas.style.cursor = cursor;
    if (hover !== this.hover) {
      this.hover = hover;
      this.updateHighlights();
      this.render();
    }
  }

  startDrag(sq) {
    const mesh = this.pieces.get(sq);
    if (!mesh) return;
    this.tweens = this.tweens.filter((t) => t.mesh !== mesh);
    this.drag = { sq, mesh };
    this.canvas.style.cursor = 'grabbing';
    this.selected = sq;
    this.updateHighlights();
  }

  moveDrag(e) {
    const p = this.groundPoint(e);
    if (!p || !this.drag) return;
    this.drag.mesh.position.set(p.x, SURFACE_Y + 0.35, p.z);
    const sq = squareAt(p.x, p.z);
    if (sq !== this.hover) {
      this.hover = sq;
      this.updateHighlights();
    }
    this.render();
  }

  endDrag(drop, e) {
    const { sq: orig, mesh } = this.drag;
    this.drag = null;
    this.hover = null;
    this.canvas.style.cursor = '';
    const p = drop && e ? this.groundPoint(e) : null;
    const dest = p ? squareAt(p.x, p.z) : null;
    if (dest && dest !== orig && this.dests.get(orig)?.includes(dest)) {
      const [x, z] = squareXZ(dest);
      mesh.position.set(x, SURFACE_Y, z);
      this.selected = null;
      this.updateHighlights();
      this.userMove(orig, dest, { dropped: true });
      return;
    }
    if (dest && dest !== orig && this.isPremoveSquare(orig) && this.premoveDests(orig).includes(dest)) {
      this.premove = { orig, dest };
      this.selected = null;
    } else if (dest !== orig) {
      this.selected = null;
    }
    this.moveMesh(mesh, orig, this.animMs > 0);
    this.updateHighlights();
    this.render();
  }

  askPromotion(color) {
    this.cancelPromotion();
    return new Promise((resolve) => {
      const done = (letter) => {
        this.promo?.el.remove();
        this.promo = null;
        resolve(letter);
      };
      const el = h(
        'div',
        { class: 'promo promo-center cg-wrap', onClick: () => done('') },
        h(
          'div',
          { class: 'promo-col' },
          Object.entries(ROLES).map(([role, letter]) =>
            h('button', { class: 'promo-btn', 'aria-label': role, onClick: (ev) => (ev.stopPropagation(), done(letter)) }, h('piece', { class: `${role} ${color}` })),
          ),
        ),
      );
      this.el.append(el);
      this.promo = { el, cancel: () => done('') };
    });
  }

  cancelPromotion() {
    this.promo?.cancel();
  }
}

