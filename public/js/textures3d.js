// Texturas procedurales (sin imágenes): madera, mármol y metal cepillado.
import * as T from '/vendor/three.js';

export function rng(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** Rectángulo con veta de madera. */
export function drawWood(ctx, x, y, w, h, color, { horizontal = true, grain = 0.15, seed = 1 } = {}) {
  const r = rng(seed);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  const across = horizontal ? h : w;
  const along = horizontal ? w : h;
  const lines = Math.round(across / 2.4);
  for (let i = 0; i < lines; i++) {
    const pos = (horizontal ? y : x) + r() * across;
    const dark = r() < 0.65;
    ctx.strokeStyle = dark ? `rgba(55,28,8,${grain * (0.25 + r() * 0.75)})` : `rgba(255,244,225,${grain * 0.6 * r()})`;
    ctx.lineWidth = 0.4 + r() * 1.6;
    const amp = 0.5 + r() * 2.5;
    const freq = 0.006 + r() * 0.025;
    const phase = r() * 6.28;
    ctx.beginPath();
    for (let s = -4; s <= along + 4; s += 5) {
      const off = Math.sin(s * freq + phase) * amp + Math.sin(s * freq * 3.1 + phase) * amp * 0.3;
      const px = horizontal ? x + s : pos + off;
      const py = horizontal ? pos + off : y + s;
      if (s === -4) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Rectángulo de mármol con vetas. */
export function drawMarble(ctx, x, y, w, h, color, { seed = 1, strength = 1 } = {}) {
  const r = rng(seed);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  // Manchas suaves
  for (let i = 0; i < 14; i++) {
    const cx = x + r() * w;
    const cy = y + r() * h;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, (0.2 + r() * 0.5) * w);
    const light = r() < 0.5;
    g.addColorStop(0, light ? `rgba(255,255,255,${0.08 * strength})` : `rgba(40,40,50,${0.07 * strength})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  }
  // Vetas: caminos aleatorios que cruzan el rectángulo
  for (let v = 0; v < 5; v++) {
    let px = x + r() * w * 0.3 - w * 0.15;
    let py = y + r() * h;
    let angle = (r() - 0.5) * 1.2;
    const dark = r() < 0.7;
    ctx.strokeStyle = dark ? `rgba(60,60,72,${(0.12 + r() * 0.25) * strength})` : `rgba(255,255,255,${(0.2 + r() * 0.3) * strength})`;
    ctx.lineWidth = 0.6 + r() * 2.2;
    ctx.beginPath();
    ctx.moveTo(px, py);
    for (let s = 0; s < 60; s++) {
      angle += (r() - 0.5) * 0.5;
      px += Math.cos(angle) * w * 0.03;
      py += Math.sin(angle) * h * 0.03;
      ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Metal cepillado (líneas finas horizontales). */
export function drawBrushed(ctx, x, y, w, h, color, { seed = 1 } = {}) {
  const r = rng(seed);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  for (let i = 0; i < h; i += 1.5) {
    ctx.strokeStyle = r() < 0.5 ? `rgba(255,255,255,${0.03 + r() * 0.05})` : `rgba(0,0,0,${0.04 + r() * 0.06})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + i);
    ctx.lineTo(x + w, y + i + (r() - 0.5) * 2);
    ctx.stroke();
  }
}

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function tex(canvas, repeat = 1) {
  const t = new T.CanvasTexture(canvas);
  t.colorSpace = T.SRGBColorSpace;
  t.wrapS = t.wrapT = T.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  return t;
}

let grain = null;
/** Veta de madera clara para teñir las piezas (se multiplica por su color). */
export function pieceGrainTexture() {
  if (!grain) {
    const c = makeCanvas(256);
    drawWood(c.getContext('2d'), 0, 0, 256, 256, '#ffffff', { horizontal: false, grain: 0.5, seed: 7 });
    grain = tex(c);
  }
  return grain;
}

let marble = null;
/** Mármol blanco con vetas para teñir las piezas. */
export function pieceMarbleTexture() {
  if (!marble) {
    const c = makeCanvas(512);
    drawMarble(c.getContext('2d'), 0, 0, 512, 512, '#ffffff', { seed: 11, strength: 1.6 });
    marble = tex(c);
  }
  return marble;
}
