import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rate, ratePair, withInactivity, DEFAULT_RATING } from '../server/glicko.js';
import { Clock } from '../shared/clock.js';
import { parseTc, categoryOf } from '../shared/tc.js';

test('Glicko-2 reproduce el ejemplo del artículo de Glickman', () => {
  const r = rate({ rating: 1500, rd: 200, vol: 0.06 }, [
    { opponent: { rating: 1400, rd: 30 }, score: 1 },
    { opponent: { rating: 1550, rd: 100 }, score: 0 },
    { opponent: { rating: 1700, rd: 300 }, score: 0 },
  ]);
  assert.ok(Math.abs(r.rating - 1464.06) < 0.05, `rating ${r.rating}`);
  assert.ok(Math.abs(r.rd - 151.52) < 0.05, `rd ${r.rd}`);
  assert.ok(Math.abs(r.vol - 0.05999) < 0.0001, `vol ${r.vol}`);
});

test('el ganador sube, el perdedor baja y las tablas entre iguales no cambian el rating', () => {
  const a = { rating: 1600, rd: 80, vol: 0.06 };
  const b = { rating: 1600, rd: 80, vol: 0.06 };
  const win = ratePair(a, b, 1);
  assert.ok(win.white.rating > 1600 && win.black.rating < 1600);
  assert.ok(Math.abs(win.white.rating - 1600 - (1600 - win.black.rating)) < 1e-6);
  const draw = ratePair(a, b, 0.5);
  assert.ok(Math.abs(draw.white.rating - 1600) < 1e-6);
  assert.ok(draw.white.rd < 80, 'jugar reduce la incertidumbre');
});

test('ganar a un rival mucho más fuerte da más puntos', () => {
  const me = { ...DEFAULT_RATING, rd: 60 };
  const vsWeak = rate(me, [{ opponent: { rating: 1300, rd: 60 }, score: 1 }]).rating - 1500;
  const vsStrong = rate(me, [{ opponent: { rating: 1800, rd: 60 }, score: 1 }]).rating - 1500;
  assert.ok(vsStrong > vsWeak * 2);
});

test('la inactividad aumenta el RD sin pasar del máximo', () => {
  const p = { rating: 1700, rd: 50, vol: 0.06 };
  assert.ok(withInactivity(p, 60).rd > 50);
  assert.equal(withInactivity(p, 1e6).rd, 350);
  assert.equal(withInactivity(p, 0).rd, 50);
});

test('reloj: descuenta el tiempo usado, suma incremento y detecta la bandera', () => {
  let t = 0;
  const c = new Clock({ base: 60_000, inc: 2000 }, () => t);
  c.start('white');
  t = 5000;
  assert.equal(c.remaining('white'), 55_000);
  assert.equal(c.press('white'), true);
  assert.equal(c.remaining('white'), 57_000);
  assert.equal(c.running, 'black');
  t += 61_000;
  assert.equal(c.flagged(), true);
  assert.equal(c.press('black'), false);
  assert.equal(c.remaining('black'), 0);
});

test('controles de tiempo y categorías', () => {
  assert.deepEqual(parseTc('3+2'), { key: '3+2', base: 180_000, inc: 2000 });
  assert.equal(parseTc('-'), null);
  assert.throws(() => parseTc('0+0'));
  assert.throws(() => parseTc('abc'));
  assert.equal(categoryOf(parseTc('1+0')), 'bullet');
  assert.equal(categoryOf(parseTc('2+1')), 'bullet');
  assert.equal(categoryOf(parseTc('3+0')), 'blitz');
  assert.equal(categoryOf(parseTc('5+3')), 'blitz');
  assert.equal(categoryOf(parseTc('10+0')), 'rapid');
  assert.equal(categoryOf(parseTc('15+10')), 'rapid');
  assert.equal(categoryOf(parseTc('30+0')), 'classical');
  assert.equal(categoryOf(null), 'unlimited');
});
