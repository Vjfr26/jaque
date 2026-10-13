// Modelos 3D de las piezas, generados por código, y sus acabados.
// Estilos: Staunton (clásico), Moderno (geométrico) y Facetado (low-poly).
// Acabados: marfil y ébano, madera, mármol, metal y cristal; con colores personalizables.
import * as T from '/vendor/three.js';
import { settings } from './settings.js';
import { pieceGrainTexture, pieceMarbleTexture } from './textures3d.js';

export const PIECE_STYLES = { staunton: 'Staunton', modern: 'Moderno', faceted: 'Facetado', creatures: 'Criaturas animadas' };

// Resolución de las piezas torneadas (Facetado usa muy pocos lados).
let segments = 48;
let curveSegments = 14;

/** Construye un perfil (radio, altura) con líneas, curvas cuadráticas y arcos. */
function profile(draw) {
  const pts = [];
  const api = {
    M: (r, y) => pts.push(new T.Vector2(r, y)),
    L: (r, y) => pts.push(new T.Vector2(r, y)),
    Q(cr, cy, r, y, n = 8) {
      const p0 = pts.at(-1);
      for (let i = 1; i <= n; i++) {
        const t = i / n;
        const a = (1 - t) * (1 - t);
        const b = 2 * (1 - t) * t;
        const c = t * t;
        pts.push(new T.Vector2(a * p0.x + b * cr + c * r, a * p0.y + b * cy + c * y));
      }
    },
    A(cx, cy, rad, a0, a1, n = 14) {
      for (let i = 0; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        pts.push(new T.Vector2(Math.max(0, cx + rad * Math.cos(a)), cy + rad * Math.sin(a)));
      }
    },
  };
  draw(api);
  return pts;
}

const lathe = (pts) => new T.LatheGeometry(pts, segments);
const deg = (d) => (d * Math.PI) / 180;
const at = (g, x, y, z) => g.translate(x, y, z);

// ---- Staunton ----------------------------------------------------------------------------

/** Peana común: disco con canto redondeado, moldura cóncava y anillo. */
function base(p, k) {
  p.M(0, 0);
  p.L(0.33 * k, 0);
  p.Q(0.37 * k, 0, 0.37 * k, 0.035);
  p.Q(0.37 * k, 0.07, 0.335 * k, 0.078);
  p.Q(0.295 * k, 0.085, 0.305 * k, 0.105);
  p.Q(0.318 * k, 0.128, 0.28 * k, 0.138);
}

// Silueta del caballo (juego "cburnett" de Colin M.L. Burnett, GPL), en unidades de 45×45.
const KNIGHT_BODY = 'M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21z';
const KNIGHT_HEAD =
  'M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3z';

function knightPart(d, depth) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><path fill="#fff" d="${d}"/></svg>`;
  const data = new T.SVGLoader().parse(svg);
  const shapes = data.paths.flatMap((path) => path.toShapes(true));
  const g = new T.ExtrudeGeometry(shapes, {
    depth,
    curveSegments,
    bevelEnabled: true,
    bevelThickness: 0.9,
    bevelSize: 0.6,
    bevelSegments: curveSegments > 6 ? 4 : 1,
  });
  // Centrar, voltear el eje Y del SVG (y Z para conservar la orientación de las caras) y escalar.
  g.translate(-23, -39, -depth / 2);
  const s = 0.0275;
  g.scale(s, -s, -s);
  g.translate(0, 0.2, 0);
  return g;
}

const STAUNTON = {
  p: () => [
    lathe(
      profile((p) => {
        base(p, 0.88);
        p.Q(0.2, 0.16, 0.175, 0.25);
        p.Q(0.135, 0.36, 0.118, 0.425);
        p.L(0.19, 0.44);
        p.Q(0.215, 0.455, 0.19, 0.475);
        p.L(0.11, 0.49);
        p.A(0, 0.635, 0.165, deg(-56), deg(90), 18);
      }),
    ),
  ],
  r: () => {
    const body = lathe(
      profile((p) => {
        base(p, 0.95);
        p.Q(0.27, 0.16, 0.25, 0.25);
        p.Q(0.225, 0.45, 0.22, 0.6);
        p.Q(0.215, 0.665, 0.285, 0.69);
        p.L(0.29, 0.71);
        p.L(0.29, 0.845);
        p.L(0.2, 0.845);
        p.L(0.2, 0.8);
        p.L(0, 0.8);
      }),
    );
    const merlons = [];
    for (let i = 0; i < 6; i++) {
      const a0 = deg(i * 60 + 12);
      const a1 = deg(i * 60 + 48);
      const s = new T.Shape();
      s.moveTo(Math.cos(a0) * 0.29, Math.sin(a0) * 0.29);
      s.absarc(0, 0, 0.29, a0, a1, false);
      s.lineTo(Math.cos(a1) * 0.2, Math.sin(a1) * 0.2);
      s.absarc(0, 0, 0.2, a1, a0, true);
      s.closePath();
      const g = new T.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false, curveSegments: Math.max(2, curveSegments / 2) });
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0.84, 0);
      merlons.push(g);
    }
    return [body, ...merlons];
  },
  n: () => [
    lathe(
      profile((p) => {
        base(p, 0.98);
        p.Q(0.275, 0.16, 0.27, 0.2);
        p.L(0.26, 0.235);
        p.Q(0.2, 0.25, 0, 0.25);
      }),
    ),
    knightPart(KNIGHT_BODY, 9),
    knightPart(KNIGHT_HEAD, 10.5),
  ],
  b: () => [
    lathe(
      profile((p) => {
        base(p, 0.92);
        p.Q(0.245, 0.17, 0.225, 0.25);
        p.Q(0.155, 0.42, 0.125, 0.6);
        p.L(0.2, 0.62);
        p.Q(0.225, 0.645, 0.2, 0.67);
        p.L(0.11, 0.69);
        p.Q(0.2, 0.75, 0.175, 0.86);
        p.Q(0.15, 0.97, 0.04, 1.0);
        p.A(0, 1.045, 0.055, deg(-50), deg(90), 10);
      }),
    ),
  ],
  q: () => {
    const parts = [
      lathe(
        profile((p) => {
          base(p, 1);
          p.Q(0.27, 0.17, 0.25, 0.26);
          p.Q(0.15, 0.5, 0.13, 0.78);
          p.L(0.215, 0.8);
          p.Q(0.24, 0.825, 0.215, 0.85);
          p.L(0.13, 0.87);
          p.Q(0.16, 0.98, 0.245, 1.1);
          p.Q(0.26, 1.125, 0.225, 1.125);
          p.Q(0.12, 1.125, 0.1, 1.18);
          p.Q(0.085, 1.215, 0, 1.22);
        }),
      ),
    ];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      parts.push(at(new T.SphereGeometry(0.042, 12, 8), Math.cos(a) * 0.225, 1.14, Math.sin(a) * 0.225));
    }
    parts.push(at(new T.SphereGeometry(0.065, 16, 12), 0, 1.27, 0));
    return parts;
  },
  k: () => [
    lathe(
      profile((p) => {
        base(p, 1.03);
        p.Q(0.28, 0.17, 0.26, 0.27);
        p.Q(0.16, 0.55, 0.14, 0.86);
        p.L(0.225, 0.88);
        p.Q(0.25, 0.905, 0.225, 0.93);
        p.L(0.14, 0.95);
        p.Q(0.17, 1.05, 0.235, 1.14);
        p.Q(0.245, 1.165, 0.21, 1.17);
        p.Q(0.12, 1.2, 0.06, 1.26);
        p.L(0, 1.27);
      }),
    ),
    at(new T.BoxGeometry(0.075, 0.27, 0.075), 0, 1.39, 0),
    at(new T.BoxGeometry(0.21, 0.075, 0.075), 0, 1.41, 0),
  ],
};

// ---- Moderno (formas geométricas puras) ---------------------------------------------------

function modernBase(p, r) {
  p.M(0, 0);
  p.L(r, 0);
  p.Q(r + 0.012, 0, r + 0.012, 0.02);
  p.L(r + 0.012, 0.07);
  p.Q(r + 0.012, 0.085, r - 0.01, 0.09);
}

const torus = (r, tube, y) => {
  const g = new T.TorusGeometry(r, tube, 10, segments);
  g.rotateX(Math.PI / 2);
  return at(g, 0, y, 0);
};

const MODERN = {
  p: () => [
    lathe(
      profile((p) => {
        modernBase(p, 0.29);
        p.L(0.12, 0.42);
        p.L(0.09, 0.44);
      }),
    ),
    at(new T.SphereGeometry(0.15, segments, segments / 2), 0, 0.57, 0),
  ],
  r: () => [
    lathe(
      profile((p) => {
        modernBase(p, 0.31);
        p.L(0.25, 0.12);
        p.L(0.25, 0.86);
        p.L(0.17, 0.86);
        p.L(0.17, 0.8);
        p.L(0, 0.8);
      }),
    ),
    torus(0.25, 0.03, 0.62),
  ],
  n: () => {
    const s = new T.Shape();
    // Cabeza de caballo abstracta (mira hacia -X).
    s.moveTo(0.22, 0);
    s.lineTo(0.22, 0.42);
    s.lineTo(0.06, 0.78);
    s.lineTo(-0.06, 0.7);
    s.lineTo(-0.3, 0.52);
    s.lineTo(-0.3, 0.4);
    s.lineTo(-0.04, 0.38);
    s.lineTo(-0.2, 0);
    s.closePath();
    const head = new T.ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.025, bevelSegments: 2, curveSegments: 4 });
    head.translate(0, 0.1, -0.1);
    return [
      lathe(
        profile((p) => {
          modernBase(p, 0.31);
          p.L(0.26, 0.13);
          p.L(0, 0.13);
        }),
      ),
      head,
    ];
  },
  b: () => [
    lathe(
      profile((p) => {
        modernBase(p, 0.29);
        p.L(0.08, 0.95);
        p.L(0, 0.97);
      }),
    ),
    torus(0.13, 0.025, 0.62),
    at(new T.SphereGeometry(0.07, segments, segments / 2), 0, 1.02, 0),
  ],
  q: () => [
    lathe(
      profile((p) => {
        modernBase(p, 0.33);
        p.L(0.12, 0.9);
        p.L(0.24, 1.12);
        p.L(0.2, 1.15);
        p.L(0, 1.15);
      }),
    ),
    at(new T.SphereGeometry(0.075, segments, segments / 2), 0, 1.23, 0),
  ],
  k: () => [
    lathe(
      profile((p) => {
        modernBase(p, 0.34);
        p.L(0.14, 1.0);
        p.L(0.22, 1.16);
        p.L(0, 1.16);
      }),
    ),
    at(new T.BoxGeometry(0.08, 0.28, 0.08), 0, 1.3, 0),
    at(new T.BoxGeometry(0.22, 0.08, 0.08), 0, 1.32, 0),
  ],
};

// ---- Criaturas (personajes originales con ojos, accesorios y animación) ----------------------
// Cada pieza es un personaje: lancero, golem, jinete, mago, hechicera y rey.
// Las partes se agrupan por material: cuerpo (color del bando), ojos, pupilas, oro, acero y capa.

export const CREATURE_SLOTS = ['body', 'eye', 'pupil', 'gold', 'steel', 'cape'];

const sph = (r, x, y, z, [sx, sy, sz] = [1, 1, 1], seg = 22) => new T.SphereGeometry(r, seg, Math.round(seg * 0.7)).scale(sx, sy, sz).translate(x, y, z);
const cyl = (rt, rb, hgt, x, y, z, seg = 14) => new T.CylinderGeometry(rt, rb, hgt, seg).translate(x, y, z);
const cone = (r, hgt, x, y, z, seg = 16) => new T.ConeGeometry(r, hgt, seg).translate(x, y, z);
const box = (w, hgt, d, x, y, z) => new T.BoxGeometry(w, hgt, d).translate(x, y, z);
const ring = (r, tube, y) => new T.TorusGeometry(r, tube, 8, 28).rotateX(Math.PI / 2).translate(0, y, 0);

/** Ojos que miran hacia +Z (el frente de la criatura). */
function eyes(y, spread, z, size = 1) {
  return {
    eye: [sph(0.062 * size, -spread, y, z), sph(0.062 * size, spread, y, z)],
    pupil: [sph(0.032 * size, -spread, y + 0.006, z + 0.045 * size), sph(0.032 * size, spread, y + 0.006, z + 0.045 * size)],
  };
}
const feet = (spread = 0.11) => [sph(0.085, -spread, 0.06, 0.04, [1, 0.7, 1.3]), sph(0.085, spread, 0.06, 0.04, [1, 0.7, 1.3])];

function creature(parts) {
  const out = Object.fromEntries(CREATURE_SLOTS.map((k) => [k, []]));
  for (const p of parts) for (const [k, list] of Object.entries(p)) out[k].push(...list);
  return out;
}

const CREATURES = {
  // Lancero: pequeño, con casco dorado y lanza.
  p: () =>
    creature([
      { body: [sph(0.21, 0, 0.3, 0, [1, 1.08, 0.95]), ...feet(0.1)] },
      eyes(0.35, 0.075, 0.18),
      {
        gold: [new T.SphereGeometry(0.2, 22, 11, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.4, 0), sph(0.035, 0, 0.62, 0)],
        steel: [cyl(0.018, 0.018, 0.85, 0.27, 0.46, 0.04), cone(0.045, 0.14, 0.27, 0.95, 0.04)],
      },
    ]),
  // Golem: bloque de piedra con almenas en la cabeza.
  r: () =>
    creature([
      {
        body: [
          box(0.5, 0.48, 0.42, 0, 0.37, 0),
          ...[-0.18, 0.18].flatMap((x) => [box(0.11, 0.11, 0.11, x, 0.665, 0.12), box(0.11, 0.11, 0.11, x, 0.665, -0.12)]),
          box(0.12, 0.3, 0.15, -0.32, 0.33, 0),
          box(0.12, 0.3, 0.15, 0.32, 0.33, 0),
          box(0.16, 0.12, 0.2, -0.13, 0.06, 0.02),
          box(0.16, 0.12, 0.2, 0.13, 0.06, 0.02),
        ],
      },
      eyes(0.45, 0.11, 0.215, 1.1),
      { gold: [sph(0.045, 0, 0.28, 0.215)] },
    ]),
  // Jinete: criatura con cabeza de caballo, orejas y crin dorada.
  n: () =>
    creature([
      {
        body: [
          sph(0.23, 0, 0.3, 0, [1, 1.05, 1]),
          ...feet(0.11),
          sph(0.15, 0, 0.6, 0.08, [0.85, 0.95, 1.45]).rotateX(0.3),
          cone(0.045, 0.14, -0.07, 0.8, 0.0),
          cone(0.045, 0.14, 0.07, 0.8, 0.0),
        ],
      },
      eyes(0.64, 0.085, 0.24, 0.95),
      { gold: [box(0.05, 0.12, 0.34, 0, 0.72, -0.08).rotateX(0.35), ring(0.12, 0.018, 0.5)], pupil: [sph(0.02, -0.04, 0.55, 0.33), sph(0.02, 0.04, 0.55, 0.33)] },
    ]),
  // Mago: sombrero puntiagudo y bastón con orbe.
  b: () =>
    creature([
      { body: [sph(0.23, 0, 0.32, 0, [1, 1.12, 1]), ...feet(0.1), cone(0.19, 0.5, 0, 0.82, -0.02), cyl(0.27, 0.27, 0.025, 0, 0.56, 0, 24)] },
      eyes(0.4, 0.08, 0.205),
      { gold: [ring(0.17, 0.02, 0.6), sph(0.06, 0.3, 1.0, 0.04)], steel: [cyl(0.02, 0.02, 0.95, 0.3, 0.48, 0.04)] },
    ]),
  // Hechicera: vestido, corona y orbe flotante.
  q: () =>
    creature([
      { body: [sph(0.23, 0, 0.47, 0, [1, 1.3, 1]), cone(0.3, 0.36, 0, 0.18, 0, 24)] },
      eyes(0.56, 0.08, 0.205),
      {
        gold: [
          ring(0.14, 0.024, 0.8),
          ...[0, 1, 2, 3, 4].map((i) => sph(0.03, Math.cos((i / 5) * Math.PI * 2) * 0.14, 0.85, Math.sin((i / 5) * Math.PI * 2) * 0.14)),
          sph(0.075, 0.33, 0.72, 0.06),
        ],
      },
    ]),
  // Rey: el más grande, con corona, cruz y capa.
  k: () =>
    creature([
      { body: [sph(0.26, 0, 0.5, 0, [1, 1.28, 1]), cone(0.33, 0.38, 0, 0.19, 0, 24)] },
      eyes(0.62, 0.09, 0.225, 1.05),
      { gold: [cyl(0.15, 0.15, 0.12, 0, 0.88, 0, 20), box(0.05, 0.2, 0.05, 0, 1.03, 0), box(0.14, 0.05, 0.05, 0, 1.05, 0)] },
      { cape: [new T.CylinderGeometry(0.2, 0.3, 0.5, 24, 1, true, Math.PI / 2 + 0.55, Math.PI - 1.1).translate(0, 0.42, -0.05)] },
    ]),
};

// ---- Geometrías ---------------------------------------------------------------------------

const geometries = new Map();

/** Geometría (compartida) de una pieza: 'p' | 'n' | 'b' | 'r' | 'q' | 'k'. */
export function pieceGeometry(type, style = settings.pieceStyle) {
  if (!PIECE_STYLES[style]) style = 'staunton';
  const key = `${style}:${type}`;
  if (!geometries.has(key)) {
    const faceted = style === 'faceted';
    segments = faceted ? 8 : 48;
    curveSegments = faceted ? 3 : 14;
    const clean = (g) => {
      const ng = g.index ? g.toNonIndexed() : g;
      for (const name of Object.keys(ng.attributes)) if (!['position', 'normal', 'uv'].includes(name)) ng.deleteAttribute(name);
      return ng;
    };
    let merged;
    if (style === 'creatures') {
      // Una geometría con un grupo por material (índice = posición en CREATURE_SLOTS).
      const slots = CREATURES[type]();
      const used = CREATURE_SLOTS.map((k, i) => [i, slots[k]]).filter(([, list]) => list.length);
      merged = T.mergeGeometries(
        used.map(([, list]) => T.mergeGeometries(list.map(clean), false)),
        true,
      );
      merged.groups.forEach((g, i) => (g.materialIndex = used[i][0]));
    } else {
      const builders = style === 'modern' ? MODERN : STAUNTON;
      merged = T.mergeGeometries(builders[type]().map(clean), false);
    }
    // Facetado: normales por cara (aspecto tallado).
    if (faceted) merged.computeVertexNormals();
    merged.computeBoundingSphere();
    merged.computeBoundingBox();
    geometries.set(key, merged);
    segments = 48;
    curveSegments = 14;
  }
  return geometries.get(key);
}

// ---- Acabados -------------------------------------------------------------------------------

export const PIECE_FINISHES = {
  ivory: {
    label: 'Marfil y ébano',
    colors: ['#f3e7d3', '#2b211c'],
    make: (color, side) =>
      new T.MeshPhysicalMaterial({
        color,
        roughness: side === 'w' ? 0.38 : 0.32,
        clearcoat: side === 'w' ? 0.7 : 0.9,
        clearcoatRoughness: side === 'w' ? 0.22 : 0.12,
        sheen: side === 'w' ? 0.3 : 0,
        sheenColor: new T.Color(0xfff6e6),
      }),
  },
  wood: {
    label: 'Madera',
    colors: ['#e6c48f', '#5a3320'],
    make: (color) => new T.MeshPhysicalMaterial({ color, map: pieceGrainTexture(), roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.4 }),
  },
  marble: {
    label: 'Mármol',
    colors: ['#f5f3ef', '#3b3d42'],
    make: (color) => new T.MeshPhysicalMaterial({ color, map: pieceMarbleTexture(), roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.06 }),
  },
  metal: {
    label: 'Metal',
    colors: ['#e9cf83', '#7d848c'],
    make: (color) => new T.MeshStandardMaterial({ color, metalness: 1, roughness: 0.26 }),
  },
  glass: {
    label: 'Cristal',
    colors: ['#e8f4ff', '#3a4a8c'],
    // Cristal translúcido con reflejos (más ligero que la transmisión física y no se oscurece sobre fondos transparentes).
    make: (color, side) =>
      new T.MeshPhysicalMaterial({
        color,
        transparent: true,
        opacity: side === 'w' ? 0.62 : 0.78,
        roughness: 0.04,
        metalness: 0,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        ior: 1.5,
        specularIntensity: 1,
        envMapIntensity: 1.6,
      }),
  },
};

/** Colores efectivos de blancas y negras según el acabado y los colores personalizados. */
export function pieceColors() {
  const finish = PIECE_FINISHES[settings.pieceFinish] ?? PIECE_FINISHES.ivory;
  return [settings.whiteColor || finish.colors[0], settings.blackColor || finish.colors[1]];
}

const materials = new Map();

let creatureExtras = null;
/** Materiales fijos de las criaturas: ojos, pupilas, oro, acero y capa. */
function creatureMaterials() {
  creatureExtras ??= {
    eye: new T.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25 }),
    pupil: new T.MeshStandardMaterial({ color: 0x111111, roughness: 0.2 }),
    gold: new T.MeshStandardMaterial({ color: 0xe8c25a, metalness: 0.85, roughness: 0.28 }),
    steel: new T.MeshStandardMaterial({ color: 0xc2ccd6, metalness: 0.9, roughness: 0.3 }),
    cape: new T.MeshStandardMaterial({ color: 0xb4232c, roughness: 0.7, side: T.DoubleSide }),
  };
  return creatureExtras;
}

/** Material(es) de las piezas de un color ('w' | 'b') con el estilo y acabado actuales. */
export function pieceMaterial(side) {
  const base = finishMaterial(side);
  if (settings.pieceStyle !== 'creatures') return base;
  const x = creatureMaterials();
  return [base, x.eye, x.pupil, x.gold, x.steel, x.cape];
}

function finishMaterial(side) {
  const finishKey = PIECE_FINISHES[settings.pieceFinish] ? settings.pieceFinish : 'ivory';
  const [white, black] = pieceColors();
  const color = side === 'w' ? white : black;
  const key = `${finishKey}:${side}:${color}`;
  if (!materials.has(key)) {
    materials.set(key, PIECE_FINISHES[finishKey].make(color, side));
    // Al probar colores se crean muchos materiales: conservar solo los recientes.
    // (No se llama a dispose(): los comparten varios renderizadores y el recolector los libera.)
    if (materials.size > 24) {
      const [oldest] = materials.keys();
      if (oldest !== key) materials.delete(oldest);
    }
  }
  return materials.get(key);
}
