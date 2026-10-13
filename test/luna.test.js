import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { createLuna, LEARN_PLIES, LunaError } from '../server/luna.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const FOOLS_MATE = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];

function setup() {
  const db = openDb(':memory:');
  return { db, luna: createLuna(db) };
}

test('aprende de una partida: recuerda jugadas y su resultado para el bando que movió', () => {
  const { luna } = setup();
  const learned = luna.learnFromGame({ moves: FOOLS_MATE, result: '0-1' });
  assert.equal(learned, 4);
  const [first] = luna.advice(START);
  assert.equal(first.move, 'f2f3');
  assert.equal(first.score, 0, 'f3 llevó a perder a las blancas');
  const afterF3 = luna.advice('rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1');
  assert.equal(afterF3[0].move, 'e7e5');
  assert.equal(afterF3[0].score, 1, 'e5 llevó a ganar a las negras');
  // La misma partida otra vez no añade combinaciones nuevas, pero suma experiencia.
  assert.equal(luna.learnFromGame({ moves: FOOLS_MATE, result: '0-1' }), 0);
  assert.equal(luna.advice(START)[0].n, 2);
});

test('solo memoriza las primeras jugadas de cada partida', () => {
  const { luna } = setup();
  const moves = [];
  for (let i = 0; i < 12; i++) moves.push(...['g1f3', 'g8f6', 'f3g1', 'f6g8']);
  luna.learnFromGame({ moves, result: '1/2-1/2' });
  const total = luna.summary().moves;
  assert.ok(total <= LEARN_PLIES);
});

test('valida los informes de partidas contra Luna', () => {
  const { luna } = setup();
  const base = { moves: FOOLS_MATE, result: '0-1', reason: 'mate', lunaColor: 'black', level: 3 };
  assert.throws(() => luna.report(null, { ...base, moves: ['e2e5', 'e7e5', 'g1f3', 'b8c6'] }), LunaError);
  assert.throws(() => luna.report(null, { ...base, result: '1-0' }), LunaError, 'el resultado no coincide con el mate');
  assert.throws(() => luna.report(null, { ...base, level: 9 }), LunaError);
  // Abandono: solo puede abandonar el humano, así que el resultado debe ser victoria de Luna.
  const open = ['e2e4', 'e7e5', 'g1f3', 'b8c6'];
  assert.throws(() => luna.report(null, { moves: open, result: '1-0', reason: 'resign', lunaColor: 'black', level: 3 }), LunaError);
  const ok = luna.report(null, { moves: open, result: '0-1', reason: 'resign', lunaColor: 'black', level: 3 });
  assert.equal(ok.learned, 4);
  assert.equal(ok.level.measured, false, 'un invitado no sirve para medir el nivel');
  const res = luna.report(null, base);
  assert.ok(res.positions > 0);
  const s = luna.summary();
  assert.equal(s.games, 2);
  assert.equal(s.wins, 2);
});

test('el rating de cada nivel se mide contra jugadores con rating establecido', () => {
  const { db, luna } = setup();
  const user = db.createUser('ana', 'x');
  db.saveRating(user.id, 'blitz', { rating: 1800, rd: 60, vol: 0.06, games: 40, wins: 20, losses: 15, draws: 5, peak: 1850 });
  const identity = { id: `u:${user.id}`, userId: user.id, name: 'ana', guest: false };
  const before = luna.summary(identity).levels.find((l) => l.level === 4).rating;
  // Luna (nivel 4, ~1500) gana a una jugadora de 1800: el nivel sube.
  const res = luna.report(identity, { moves: ['f2f3', 'e7e5', 'g2g4', 'd8h4'], result: '0-1', reason: 'mate', lunaColor: 'black', level: 4 });
  assert.equal(res.level.measured, true);
  assert.ok(res.level.rating > before + 50);
  assert.equal(luna.summary(identity).you.rating, 1800);
});
