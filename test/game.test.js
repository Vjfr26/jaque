import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { Game, GameError, canMate } from '../server/game.js';
import { parseTc } from '../shared/tc.js';

function makeGame({ tc = '5+0', clockNow, now } = {}) {
  const events = [];
  const ended = [];
  const game = new Game({
    id: 'test',
    white: { id: 'u:1', userId: 1, name: 'Ana', guest: false, rating: 1500 },
    black: { id: 'u:2', userId: 2, name: 'Bea', guest: false, rating: 1500 },
    tc: parseTc(tc),
    rated: true,
    category: 'blitz',
    hooks: {
      emit: (event, payload) => events.push([event, payload]),
      onEnd: (g) => {
        ended.push(g.result);
        return {};
      },
      onRematch: () => 'rematch1',
    },
    clockNow,
    now,
  });
  return { game, events, ended };
}

function play(game, ...ucis) {
  for (const u of ucis) game.move(game.turn, u, game.ply);
}

test('mate del loco: termina con victoria de negras', () => {
  const { game, ended } = makeGame();
  play(game, 'f2f3', 'e7e5', 'g2g4', 'd8h4');
  assert.equal(game.status, 'ended');
  assert.equal(game.result, '0-1');
  assert.equal(game.reason, 'mate');
  assert.deepEqual(ended, ['0-1']);
  assert.match(game.pgn(), /1\. f3 e5 2\. g4 Qh4# 0-1/);
  game.dispose();
});

test('rechaza jugadas ilegales, fuera de turno o desincronizadas', () => {
  const { game } = makeGame();
  assert.throws(() => game.move('black', 'e7e5', 0), GameError);
  assert.throws(() => game.move('white', 'e2e5', 0), GameError);
  assert.throws(() => game.move('white', 'e2e4', 3), GameError);
  assert.throws(() => game.move('white', 'zz', 0), GameError);
  game.move('white', 'e2e4', 0);
  assert.equal(game.ply, 1);
  game.dispose();
});

test('cancelar solo es posible antes de que ambos jueguen; rendirse después', () => {
  const { game, ended } = makeGame();
  play(game, 'e2e4', 'e7e5');
  assert.throws(() => game.abort('white'), GameError);
  game.resign('white');
  assert.equal(game.result, '0-1');
  assert.equal(game.reason, 'resign');
  assert.deepEqual(ended, ['0-1']);

  const g2 = makeGame();
  play(g2.game, 'e2e4');
  g2.game.abort('black');
  assert.equal(g2.game.result, '*');
  assert.equal(g2.game.reason, 'abort');
});

test('tablas por acuerdo; mover rechaza la oferta del rival', () => {
  const { game } = makeGame();
  play(game, 'e2e4', 'e7e5');
  game.offerDraw('white');
  play(game, 'g1f3'); // la oferta de blancas sigue en pie tras su propia jugada
  assert.equal(game.drawOffer, 'white');
  play(game, 'b8c6'); // negras mueven: rechazan implícitamente
  assert.equal(game.drawOffer, null);
  assert.throws(() => game.offerDraw('white'), GameError, 'no se puede repetir la oferta enseguida');
  play(game, 'f1c4');
  game.offerDraw('black');
  game.answerDraw('white', true);
  assert.equal(game.result, '1/2-1/2');
  assert.equal(game.reason, 'agreement');
});

test('triple repetición termina en tablas', () => {
  const { game } = makeGame();
  play(game, 'g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8');
  assert.equal(game.result, '1/2-1/2');
  assert.equal(game.reason, 'repetition');
});

test('caída de bandera: pierde quien se queda sin tiempo', () => {
  let t = 0;
  const { game } = makeGame({ tc: '1+0', clockNow: () => t });
  play(game, 'e2e4', 'e7e5');
  t = 61_000;
  assert.throws(() => game.move('white', 'g1f3', 2), GameError);
  assert.equal(game.result, '0-1');
  assert.equal(game.reason, 'timeout');
});

test('caída de bandera contra material insuficiente es tablas', () => {
  const c = new Chess('8/8/8/4k3/8/8/8/4K2Q w - - 0 1');
  assert.equal(canMate(c, 'white'), true);
  assert.equal(canMate(c, 'black'), false);
  const knight = new Chess('8/8/8/4k3/8/8/8/4K2N w - - 0 1');
  assert.equal(canMate(knight, 'white'), false);
  const knightVsPawn = new Chess('8/8/8/4k3/7p/8/8/4K2N w - - 0 1');
  assert.equal(canMate(knightVsPawn, 'white'), true);
});

test('reclamar la victoria si el rival lleva tiempo desconectado', () => {
  let t = 1000;
  const { game } = makeGame({ now: () => t });
  game.attach('s1', 'white');
  game.attach('s2', 'black');
  play(game, 'e2e4', 'e7e5');
  game.detach('s2');
  t += 5000;
  assert.throws(() => game.claimVictory('white'), GameError);
  t += 30_000;
  game.claimVictory('white');
  assert.equal(game.result, '1-0');
  assert.equal(game.reason, 'abandon');
});

test('revancha cuando ambos la aceptan', () => {
  const { game, events } = makeGame();
  play(game, 'e2e4', 'e7e5');
  game.resign('black');
  game.offerRematch('white');
  assert.equal(game.rematchOffer, 'white');
  game.offerRematch('black');
  assert.equal(game.rematchId, 'rematch1');
  assert.ok(events.some(([e, p]) => e === 'game:rematch' && p.newId === 'rematch1'));
});
