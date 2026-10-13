// Escenarios 3D alrededor del tablero: cielo, terreno, decorado, luces, niebla y efectos.
// Todo se genera por código (texturas en canvas y geometrías simples de estilo low-poly).
import * as T from '/vendor/three.js';
import { drawWood, rng } from './textures3d.js';

export const SCENERIES = {
  studio: { label: 'Estudio', hint: 'Fondo limpio' },
  table: { label: 'Mesa de madera', hint: 'Salón con lámpara' },
  forest: { label: 'Bosque', hint: 'Claro entre árboles' },
  desert: { label: 'Desierto', hint: 'Dunas al sol' },
  snow: { label: 'Nieve', hint: 'Nevada en el bosque' },
  moon: { label: 'Luna', hint: 'Superficie lunar' },
  space: { label: 'Espacio', hint: 'Plataforma entre estrellas' },
};

const GROUND_Y = -4.6;

function canvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function texture(c, repeat = 1) {
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  return t;
}

/** Cielo: esfera con degradado vertical (arriba → horizonte → abajo). */
function sky(stops) {
  const c = canvas(4, 512);
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 0, 512);
  for (const [at, color] of stops) g.addColorStop(at, color);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 4, 512);
  const mesh = new T.Mesh(new T.SphereGeometry(220, 32, 16), new T.MeshBasicMaterial({ map: texture(c), side: T.BackSide, fog: false, depthWrite: false }));
  mesh.renderOrder = -10;
  return mesh;
}

/** Textura de terreno con ruido de color. */
function noiseGround(base, speckles, { size = 256, seed = 1, extra } = {}) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  const r = rng(seed);
  for (const [color, n, max] of speckles) {
    ctx.fillStyle = color;
    for (let i = 0; i < n; i++) {
      const s = 1 + r() * max;
      ctx.globalAlpha = 0.25 + r() * 0.5;
      ctx.fillRect(r() * size, r() * size, s, s);
    }
  }
  ctx.globalAlpha = 1;
  extra?.(ctx, r, size);
  return c;
}

function ground(c, repeat, { radius = 170, roughness = 1, color = 0xffffff } = {}) {
  const mesh = new T.Mesh(new T.CircleGeometry(radius, 64).rotateX(-Math.PI / 2), new T.MeshStandardMaterial({ map: texture(c, repeat), roughness, color }));
  mesh.position.y = GROUND_Y;
  mesh.receiveShadow = true;
  return mesh;
}

/** Coloca `count` instancias en un anillo alrededor del tablero. */
function scatter(geometry, material, count, { rMin, rMax, seed, scale = [0.8, 1.6], y = GROUND_Y, tilt = 0 }) {
  const mesh = new T.InstancedMesh(geometry, material, count);
  const r = rng(seed);
  const m = new T.Matrix4();
  const q = new T.Quaternion();
  const e = new T.Euler();
  for (let i = 0; i < count; i++) {
    const a = r() * Math.PI * 2;
    const d = rMin + Math.sqrt(r()) * (rMax - rMin);
    const s = scale[0] + r() * (scale[1] - scale[0]);
    e.set((r() - 0.5) * tilt, r() * Math.PI * 2, (r() - 0.5) * tilt);
    q.setFromEuler(e);
    m.compose(new T.Vector3(Math.cos(a) * d, y, Math.sin(a) * d), q, new T.Vector3(s, s, s));
    mesh.setMatrixAt(i, m);
  }
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return mesh;
}

/** Mesa redonda bajo el tablero (madera o piedra). */
function roundTable(color, { stone = false } = {}) {
  const g = new T.Group();
  const c = canvas(512);
  if (stone) {
    const ctx = c.getContext('2d');
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 512, 512);
    const r = rng(4);
    for (let i = 0; i < 2500; i++) {
      ctx.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.1)';
      ctx.fillRect(r() * 512, r() * 512, 2, 2);
    }
  } else {
    drawWood(c.getContext('2d'), 0, 0, 512, 512, color, { grain: 0.4, seed: 21 });
  }
  const mat = new T.MeshStandardMaterial({ map: texture(c), roughness: stone ? 0.9 : 0.6 });
  const top = new T.Mesh(new T.CylinderGeometry(6.9, 6.7, 0.35, 64), mat);
  top.position.y = -0.42 - 0.18;
  top.receiveShadow = true;
  top.castShadow = true;
  const leg = new T.Mesh(new T.CylinderGeometry(0.9, 1.4, -GROUND_Y - 0.6, 24), mat);
  leg.position.y = (GROUND_Y - 0.6) / 2;
  leg.castShadow = true;
  const foot = new T.Mesh(new T.CylinderGeometry(2.6, 2.9, 0.3, 32), mat);
  foot.position.y = GROUND_Y + 0.15;
  foot.receiveShadow = true;
  g.add(top, leg, foot);
  return g;
}

/** Campo de estrellas. */
function stars(count, radius, seed, size = 0.7) {
  const r = rng(seed);
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const u = r() * 2 - 1;
    const a = r() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    pos.set([Math.cos(a) * s * radius, u * radius, Math.sin(a) * s * radius], i * 3);
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  return new T.Points(geo, new T.PointsMaterial({ color: 0xffffff, size, sizeAttenuation: true, fog: false, transparent: true, opacity: 0.9, depthWrite: false }));
}

function planetTexture(seed) {
  const c = canvas(512, 256);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1f5fbf';
  ctx.fillRect(0, 0, 512, 256);
  const r = rng(seed);
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = r() < 0.6 ? '#3f8f45' : '#a88c58';
    ctx.beginPath();
    ctx.ellipse(r() * 512, 40 + r() * 176, 20 + r() * 60, 10 + r() * 30, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 40; i++) {
    ctx.beginPath();
    ctx.ellipse(r() * 512, r() * 256, 10 + r() * 50, 3 + r() * 8, r() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  return texture(c);
}

// ---- Escenarios -------------------------------------------------------------------------------

const BUILDERS = {
  studio: () => ({ transparent: true }),

  table: () => {
    const group = new T.Group();
    const c = canvas(1024, 512);
    const ctx = c.getContext('2d');
    for (let i = 0; i < 6; i++) drawWood(ctx, 0, i * 86, 1024, 86, i % 2 ? '#6b4128' : '#74482c', { grain: 0.4, seed: 30 + i });
    const top = new T.Mesh(new T.BoxGeometry(18, 0.5, 13), new T.MeshStandardMaterial({ map: texture(c), roughness: 0.55 }));
    top.position.y = -0.42 - 0.25;
    top.receiveShadow = true;
    group.add(top);
    const floor = ground(noiseGround('#2a1d14', [['#3a2a1d', 900, 3]], { seed: 9 }), 20, { roughness: 0.9 });
    group.add(floor, sky([[0, '#1a120c'], [0.5, '#2a1c13'], [1, '#120c08']]));
    const lamp = new T.PointLight(0xffc98a, 30, 30, 1.6);
    lamp.position.set(-2, 9, 2);
    group.add(lamp);
    return { group, fog: new T.Fog(0x1d140d, 18, 60), sun: [0xffe2b8, 1.6], hemi: [0xffd9a8, 0x2a1a10, 0.45] };
  },

  forest: () => {
    const group = new T.Group();
    group.add(sky([[0, '#5aa7f0'], [0.46, '#d9efff'], [0.52, '#c9e3c0'], [1, '#6f9a5c']]));
    group.add(ground(noiseGround('#5d8f45', [['#4b7a37', 2200, 3], ['#77a855', 1200, 2], ['#8a6a3c', 120, 3]], { seed: 3 }), 40));
    const leaves = new T.MeshStandardMaterial({ color: 0x2f6b3a, roughness: 0.9, flatShading: true });
    const leaves2 = new T.MeshStandardMaterial({ color: 0x3d8046, roughness: 0.9, flatShading: true });
    const trunk = new T.MeshStandardMaterial({ color: 0x5b3b22, roughness: 1, flatShading: true });
    const cone = new T.ConeGeometry(1.8, 5, 7).translate(0, 4.6, 0);
    const cone2 = new T.ConeGeometry(1.4, 3.6, 7).translate(0, 6.6, 0);
    const stem = new T.CylinderGeometry(0.28, 0.4, 2.6, 6).translate(0, 1.3, 0);
    const opts = { rMin: 11, rMax: 70, seed: 7, scale: [0.8, 2.3] };
    group.add(scatter(cone, leaves, 140, opts), scatter(cone2, leaves2, 140, opts), scatter(stem, trunk, 140, opts));
    const rock = new T.DodecahedronGeometry(0.8, 0).translate(0, 0.3, 0);
    group.add(scatter(rock, new T.MeshStandardMaterial({ color: 0x8a8f86, roughness: 1, flatShading: true }), 40, { rMin: 9, rMax: 40, seed: 12, scale: [0.4, 1.4], tilt: 1 }));
    group.add(roundTable('#8a5a34'));
    return { group, fog: new T.Fog(0xcfe6f2, 30, 120), sun: [0xfff1d6, 2.4], hemi: [0xcfe9ff, 0x4f7a3a, 0.75] };
  },

  desert: () => {
    const group = new T.Group();
    group.add(sky([[0, '#2f86d9'], [0.45, '#bfe0f5'], [0.5, '#f6d7a4'], [1, '#d9a866']]));
    const sand = noiseGround('#e2b97a', [['#d4a663', 1800, 2], ['#f0cf98', 1400, 2]], {
      seed: 5,
      extra: (ctx, r, n) => {
        ctx.strokeStyle = 'rgba(160,110,50,0.18)';
        for (let i = 0; i < 30; i++) {
          ctx.beginPath();
          const y = r() * n;
          ctx.moveTo(0, y);
          for (let x = 0; x <= n; x += 16) ctx.lineTo(x, y + Math.sin(x * 0.05 + i) * 4);
          ctx.stroke();
        }
      },
    });
    group.add(ground(sand, 30));
    const duneMat = new T.MeshStandardMaterial({ map: texture(sand, 6), roughness: 1 });
    const dune = new T.SphereGeometry(10, 24, 12).scale(1.6, 0.32, 1);
    group.add(scatter(dune, duneMat, 22, { rMin: 26, rMax: 110, seed: 2, scale: [1, 2.6] }));
    const cactusMat = new T.MeshStandardMaterial({ color: 0x4f8a3c, roughness: 0.8, flatShading: true });
    const cactus = [new T.CylinderGeometry(0.35, 0.4, 3.4, 8).translate(0, 1.7, 0), new T.CylinderGeometry(0.22, 0.22, 1.2, 8).translate(0.7, 2.2, 0), new T.CylinderGeometry(0.22, 0.22, 1.0, 8).translate(-0.65, 1.8, 0)];
    for (const g of cactus) group.add(scatter(g, cactusMat, 26, { rMin: 11, rMax: 60, seed: 40, scale: [0.7, 1.5] }));
    const sun = new T.Mesh(new T.SphereGeometry(9, 24, 12), new T.MeshBasicMaterial({ color: 0xfff1c2, fog: false }));
    sun.position.set(-90, 55, -150);
    group.add(sun, roundTable('#a9744a'));
    return { group, fog: new T.Fog(0xf2d8ab, 40, 170), sun: [0xffe7bf, 2.9], hemi: [0xbfe0f5, 0xc99a5c, 0.7] };
  },

  snow: () => {
    const group = new T.Group();
    group.add(sky([[0, '#8fa9c4'], [0.48, '#e4ecf4'], [1, '#f4f7fa']]));
    group.add(ground(noiseGround('#f1f5f9', [['#dce6ef', 1600, 3], ['#ffffff', 900, 2]], { seed: 8 }), 30, { roughness: 0.85 }));
    const pine = new T.MeshStandardMaterial({ color: 0x24493b, roughness: 0.9, flatShading: true });
    const cap = new T.MeshStandardMaterial({ color: 0xf4f8fb, roughness: 0.9, flatShading: true });
    const opts = { rMin: 11, rMax: 70, seed: 17, scale: [0.8, 2.2] };
    group.add(
      scatter(new T.ConeGeometry(1.9, 3.4, 7).translate(0, 2.8, 0), pine, 120, opts),
      scatter(new T.ConeGeometry(1.4, 2.8, 7).translate(0, 4.6, 0), pine, 120, opts),
      scatter(new T.ConeGeometry(0.75, 1.6, 7).translate(0, 6.3, 0), cap, 120, opts),
    );
    group.add(roundTable('#7b5232'));
    // Nevada
    const count = 1600;
    const pos = new Float32Array(count * 3);
    const r = rng(23);
    for (let i = 0; i < count; i++) pos.set([(r() - 0.5) * 60, r() * 30 - 4, (r() - 0.5) * 60], i * 3);
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    const snowflakes = new T.Points(geo, new T.PointsMaterial({ color: 0xffffff, size: 0.12, transparent: true, opacity: 0.9, depthWrite: false }));
    group.add(snowflakes);
    const animate = (dt, t) => {
      const p = geo.attributes.position.array;
      for (let i = 0; i < count; i++) {
        p[i * 3 + 1] -= dt * (1.2 + (i % 7) * 0.12);
        p[i * 3] += Math.sin(t * 0.8 + i) * dt * 0.25;
        if (p[i * 3 + 1] < GROUND_Y) p[i * 3 + 1] = 26;
      }
      geo.attributes.position.needsUpdate = true;
    };
    return { group, fog: new T.Fog(0xe9eff5, 18, 85), sun: [0xe8f0ff, 1.9], hemi: [0xf0f6ff, 0xb9c7d6, 0.8], animate };
  },

  moon: () => {
    const group = new T.Group();
    group.add(sky([[0, '#000000'], [0.5, '#05060c'], [1, '#0d0f16']]));
    group.add(stars(1800, 180, 31, 0.9));
    const regolith = noiseGround('#8d8d92', [['#7a7a80', 2000, 3], ['#a3a3a8', 1500, 2]], {
      seed: 13,
      extra: (ctx, r, n) => {
        for (let i = 0; i < 24; i++) {
          const x = r() * n;
          const y = r() * n;
          const rad = 4 + r() * 18;
          const g = ctx.createRadialGradient(x, y, rad * 0.3, x, y, rad);
          g.addColorStop(0, 'rgba(40,40,45,0.35)');
          g.addColorStop(0.8, 'rgba(60,60,66,0.15)');
          g.addColorStop(1, 'rgba(220,220,225,0.25)');
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      },
    });
    group.add(ground(regolith, 24));
    group.add(scatter(new T.IcosahedronGeometry(0.9, 0), new T.MeshStandardMaterial({ color: 0x77777c, roughness: 1, flatShading: true }), 70, { rMin: 9, rMax: 60, seed: 19, scale: [0.3, 1.6], tilt: 1.2 }));
    const earth = new T.Mesh(new T.SphereGeometry(14, 48, 24), new T.MeshStandardMaterial({ map: planetTexture(5), roughness: 0.8, emissive: 0x112244, emissiveIntensity: 0.4 }));
    earth.position.set(70, 60, -150);
    group.add(earth, roundTable('#6f6f75', { stone: true }));
    return { group, fog: null, sun: [0xffffff, 3.1], hemi: [0x8090b0, 0x202024, 0.25] };
  },

  space: () => {
    const group = new T.Group();
    const c = canvas(1024, 512);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#04030b';
    ctx.fillRect(0, 0, 1024, 512);
    const r = rng(77);
    for (const color of ['rgba(120,60,200,0.35)', 'rgba(40,90,220,0.3)', 'rgba(220,60,140,0.22)', 'rgba(60,200,220,0.18)']) {
      for (let i = 0; i < 3; i++) {
        const x = r() * 1024;
        const y = 100 + r() * 300;
        const g = ctx.createRadialGradient(x, y, 0, x, y, 120 + r() * 200);
        g.addColorStop(0, color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, 1024, 512);
      }
    }
    const nebula = new T.Mesh(new T.SphereGeometry(220, 32, 16), new T.MeshBasicMaterial({ map: texture(c), side: T.BackSide, fog: false, depthWrite: false }));
    const starfield = stars(3000, 160, 41, 0.8);
    const spin = new T.Group();
    spin.add(nebula, starfield);
    group.add(spin);
    const platformMat = new T.MeshStandardMaterial({ color: 0x2a2f3d, metalness: 0.85, roughness: 0.3 });
    const platform = new T.Mesh(new T.CylinderGeometry(7.2, 6.4, 0.6, 6), platformMat);
    platform.position.y = -0.42 - 0.3;
    platform.receiveShadow = true;
    const rim = new T.Mesh(new T.TorusGeometry(7.0, 0.07, 8, 6).rotateX(Math.PI / 2), new T.MeshBasicMaterial({ color: 0x67e8f9 }));
    rim.position.y = -0.42 - 0.02;
    rim.rotation.y = Math.PI / 6;
    const planet = new T.Mesh(new T.SphereGeometry(18, 48, 24), new T.MeshStandardMaterial({ color: 0xc9884f, roughness: 0.9 }));
    planet.position.set(-80, -10, -140);
    const ring = new T.Mesh(new T.RingGeometry(24, 38, 64), new T.MeshBasicMaterial({ color: 0xe8c79a, side: T.DoubleSide, transparent: true, opacity: 0.5 }));
    ring.position.copy(planet.position);
    ring.rotation.set(-1.2, 0.3, 0.2);
    group.add(platform, rim, planet, ring);
    const animate = (dt) => {
      spin.rotation.y += dt * 0.01;
      planet.rotation.y += dt * 0.05;
    };
    return { group, fog: null, sun: [0xe4ecff, 2.6], hemi: [0x8a7cff, 0x101028, 0.45], animate };
  },
};

/** Construye un escenario. Devuelve { group, fog, sun, hemi, transparent, animate }. */
export function buildScenery(name) {
  const build = BUILDERS[name] ?? BUILDERS.studio;
  return { group: null, fog: null, sun: null, hemi: null, transparent: false, animate: null, ...build() };
}

/** Libera la memoria de un escenario. */
export function disposeScenery(s) {
  s?.group?.traverse((o) => {
    o.geometry?.dispose();
    const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
    for (const m of mats) {
      m.map?.dispose();
      m.dispose();
    }
  });
}
