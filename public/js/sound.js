// Efectos de sonido sintetizados con Web Audio (sin archivos).
import { settings } from './settings.js';

let ctx = null;
let unlocked = false;

function audio() {
  if (!unlocked) return null;
  if (!ctx) {
    const AC = window.AudioContext ?? window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

// Desbloquear el audio con la primera interacción (requisito de los navegadores).
for (const ev of ['pointerdown', 'keydown']) {
  window.addEventListener(
    ev,
    () => {
      unlocked = true;
      audio();
    },
    { once: true, capture: true },
  );
}

function knock(ac, at, { freq = 1800, q = 1.2, gain = 0.5, decay = 0.07 }) {
  const len = Math.floor(ac.sampleRate * decay);
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = q;
  const g = ac.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(ac.destination);
  src.start(at);
}

function tone(ac, at, { freq, dur = 0.15, gain = 0.15, type = 'sine' }) {
  const osc = ac.createOscillator();
  osc.type = type;
  osc.frequency.value = freq;
  const g = ac.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(gain, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

const SOUNDS = {
  move: (ac, t) => knock(ac, t, { freq: 1500, gain: 0.9 }),
  capture: (ac, t) => {
    knock(ac, t, { freq: 900, gain: 1.1, decay: 0.09 });
    knock(ac, t + 0.045, { freq: 1300, gain: 0.6 });
  },
  check: (ac, t) => {
    knock(ac, t, { freq: 1500, gain: 0.8 });
    tone(ac, t + 0.02, { freq: 880, dur: 0.18, gain: 0.08, type: 'triangle' });
  },
  start: (ac, t) => {
    tone(ac, t, { freq: 523, dur: 0.18 });
    tone(ac, t + 0.12, { freq: 784, dur: 0.3 });
  },
  end: (ac, t) => {
    tone(ac, t, { freq: 784, dur: 0.2 });
    tone(ac, t + 0.15, { freq: 659, dur: 0.2 });
    tone(ac, t + 0.3, { freq: 523, dur: 0.4 });
  },
  notify: (ac, t) => tone(ac, t, { freq: 660, dur: 0.2, gain: 0.12 }),
  win: (ac, t) => {
    [523, 659, 784, 1046].forEach((f, i) => tone(ac, t + i * 0.11, { freq: f, dur: 0.32, gain: 0.13, type: 'triangle' }));
    tone(ac, t + 0.48, { freq: 1318, dur: 0.6, gain: 0.08 });
  },
  loss: (ac, t) => {
    tone(ac, t, { freq: 392, dur: 0.35, gain: 0.12, type: 'triangle' });
    tone(ac, t + 0.3, { freq: 330, dur: 0.35, gain: 0.12, type: 'triangle' });
    tone(ac, t + 0.6, { freq: 262, dur: 0.7, gain: 0.12, type: 'triangle' });
  },
  lowtime: (ac, t) => {
    tone(ac, t, { freq: 1046, dur: 0.08, gain: 0.1, type: 'square' });
    tone(ac, t + 0.14, { freq: 1046, dur: 0.08, gain: 0.1, type: 'square' });
  },
};

export function play(name) {
  if (!settings.sound) return;
  const ac = audio();
  if (!ac || ac.state !== 'running') return;
  SOUNDS[name]?.(ac, ac.currentTime + 0.005);
}

/** Sonido adecuado para una jugada de chess.js. */
export function playMove(move) {
  if (!move) return;
  if (move.san.includes('+') || move.san.includes('#')) play('check');
  else if (move.captured) play('capture');
  else play('move');
}
