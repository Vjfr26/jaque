// Prueba de integración: servidor real + clientes Socket.IO.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { createAppServer } from '../server/index.js';

let srv;
let base;
const sockets = [];

before(async () => {
  srv = createAppServer({ dbPath: ':memory:', limits: { register: 100, login: 100 }, log: { error() {}, log() {} } });
  await new Promise((r) => srv.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${srv.server.address().port}`;
});

after(async () => {
  for (const s of sockets) s.disconnect();
  await srv.close();
  srv.server.close();
});

async function http(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.getSetCookie().map((c) => c.split(';')[0]);
  const type = res.headers.get('content-type') ?? '';
  const data = type.includes('json') ? await res.json() : await res.text();
  return { status: res.status, data, cookie: setCookie.join('; ') };
}

function client(cookie) {
  const s = connect(base, { transports: ['websocket'], extraHeaders: cookie ? { cookie } : {}, forceNew: true });
  sockets.push(s);
  return s;
}

const once = (s, event) => new Promise((r) => s.once(event, r));
const emit = (s, event, data) => new Promise((r) => s.emit(event, data, r));

test('registro, inicio de sesión y validaciones', async () => {
  const bad = await http('/api/register', { method: 'POST', body: { username: 'a', password: '123456' } });
  assert.equal(bad.status, 400);
  const ok = await http('/api/register', { method: 'POST', body: { username: 'carla', password: 'secreto1' } });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.me.name, 'carla');
  const dup = await http('/api/register', { method: 'POST', body: { username: 'CARLA', password: 'secreto1' } });
  assert.equal(dup.status, 409);
  const wrong = await http('/api/login', { method: 'POST', body: { username: 'carla', password: 'otra-cosa' } });
  assert.equal(wrong.status, 401);
  const login = await http('/api/login', { method: 'POST', body: { username: 'Carla', password: 'secreto1' } });
  assert.equal(login.status, 200);
  const me = await http('/api/me', { cookie: login.cookie });
  assert.equal(me.data.me.name, 'carla');
  assert.equal(me.data.me.ratings.blitz.rating, 1500);
  const cross = await fetch(base + '/api/logout', { method: 'POST', headers: { origin: 'https://malo.example', cookie: login.cookie } });
  assert.equal(cross.status, 403);
});

test('emparejamiento clasificatorio, partida completa y actualización de rating', async () => {
  const a = await http('/api/register', { method: 'POST', body: { username: 'alicia', password: 'clave123' } });
  const b = await http('/api/register', { method: 'POST', body: { username: 'bruno', password: 'clave123' } });
  const sa = client(a.cookie);
  const sb = client(b.cookie);
  const [meA] = await Promise.all([once(sa, 'me'), once(sb, 'me')]);
  assert.equal(meA.identity.name, 'alicia');

  const matchedA = once(sa, 'seek:matched');
  const matchedB = once(sb, 'seek:matched');
  assert.equal((await emit(sa, 'seek', { tc: '3+2', rated: true })).ok, true);
  assert.equal((await emit(sb, 'seek', { tc: '3+2', rated: true })).ok, true);
  const [{ gameId }, mb] = await Promise.all([matchedA, matchedB]);
  assert.equal(gameId, mb.gameId);

  const [wa, wb] = await Promise.all([emit(sa, 'game:watch', gameId), emit(sb, 'game:watch', gameId)]);
  assert.equal(wa.state.rated, true);
  assert.equal(wa.state.category, 'blitz');
  const white = wa.state.you === 'white' ? sa : sb;
  const black = white === sa ? sb : sa;
  const whiteName = wa.state.you === 'white' ? 'alicia' : 'bruno';
  assert.notEqual(wa.state.you, wb.state.you);

  // Una segunda búsqueda durante la partida se rechaza.
  assert.match((await emit(sa, 'seek', { tc: '3+2', rated: true })).error, /partida/);

  const ended = once(sa, 'game:end');
  const moves = ['f2f3', 'e7e5', 'g2g4', 'd8h4'];
  for (let i = 0; i < moves.length; i++) {
    const res = await emit(i % 2 === 0 ? white : black, 'game:move', { id: gameId, uci: moves[i], ply: i });
    assert.equal(res.ok, true);
    assert.equal(res.rejected, undefined);
  }
  const { state } = await ended;
  assert.equal(state.result, '0-1');
  assert.equal(state.reason, 'mate');
  assert.ok(state.ratingDiff.black > 0 && state.ratingDiff.white < 0);

  const profile = await http(`/api/users/${whiteName}`);
  assert.equal(profile.data.user.ratings.blitz.games, 1);
  assert.equal(profile.data.user.ratings.blitz.losses, 1);
  assert.ok(profile.data.user.ratings.blitz.rating < 1500);
  assert.equal(profile.data.games.length, 1);
  assert.equal(profile.data.games[0].plies, 4);

  const pgn = await http(`/api/games/${gameId}/pgn`);
  assert.match(pgn.data, /\[WhiteElo "1500"\]/);
  assert.match(pgn.data, /2\. g4 Qh4# 0-1/);

  // Revancha: colores invertidos.
  const rematch = once(sa, 'game:rematch');
  await emit(sa, 'game:rematch', { id: gameId, action: 'offer' });
  await emit(sb, 'game:rematch', { id: gameId, action: 'offer' });
  const { newId } = await rematch;
  const r = await emit(white, 'game:watch', newId);
  assert.equal(r.state.you, 'black');
  assert.equal((await emit(white, 'game:abort', newId)).ok, true);
});

test('los invitados no pueden jugar clasificatorias pero sí desafíos amistosos', async () => {
  const guest = client();
  const meG = await once(guest, 'me');
  assert.equal(meG.identity.guest, true);
  const rejected = await emit(guest, 'seek', { tc: '5+0', rated: true });
  assert.match(rejected.error, /Inicia sesión/);

  const host = await http('/api/register', { method: 'POST', body: { username: 'diana', password: 'clave123' } });
  const sh = client(host.cookie);
  await once(sh, 'me');
  const { id } = await emit(sh, 'challenge:create', { tc: '-', rated: false, color: 'white' });
  const info = await emit(guest, 'challenge:get', id);
  assert.equal(info.challenge.creator.name, 'diana');
  assert.equal(info.challenge.tc, null);
  const accepted = once(sh, 'challenge:accepted');
  const acc = await emit(guest, 'challenge:accept', id);
  const { gameId } = await accepted;
  assert.equal(acc.gameId, gameId);
  const w = await emit(sh, 'game:watch', gameId);
  assert.equal(w.state.you, 'white');
  assert.equal(w.state.rated, false);
  assert.equal(w.state.clock, null);
});

test('Luna: consejos por socket, informes y aprendizaje de partidas online', async () => {
  const s = client();
  await once(s, 'me');
  // La partida online del test anterior (mate del loco) ya está en su memoria.
  const advice = await emit(s, 'luna:advice', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  assert.ok(advice.moves.some((m) => m.move === 'f2f3'));
  const bad = await emit(s, 'luna:report', { moves: ['e2e4'], result: '1-0', reason: 'mate', lunaColor: 'black', level: 2 });
  assert.match(bad.error, /corta/);
  const rep = await emit(s, 'luna:report', { moves: ['e2e4', 'e7e5', 'g1f3', 'b8c6'], result: '0-1', reason: 'resign', lunaColor: 'black', level: 2 });
  assert.equal(rep.ok, true);
  assert.ok(rep.positions >= 4);
  const info = await http('/api/luna');
  assert.equal(info.data.luna.games, 1);
  assert.ok(info.data.luna.onlineGames >= 1);
  assert.equal(info.data.luna.levels.length, 8);
});

test('la clasificación solo muestra ratings establecidos', async () => {
  const lb = await http('/api/leaderboard?cat=blitz');
  assert.equal(lb.status, 200);
  assert.deepEqual(lb.data.players, []);
});
