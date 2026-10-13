// Amigos, chat, actividad en tiempo real e invitaciones (servidor real + sockets).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { createAppServer } from '../server/index.js';
import { openDb } from '../server/db.js';
import { SocialError, createSocial } from '../server/social.js';

test('solicitudes, aceptación mutua y mensajes solo entre amigos', () => {
  const db = openDb(':memory:');
  const social = createSocial(db);
  const a = db.createUser('ana', 'x');
  const b = db.createUser('bea', 'x');
  const c = db.createUser('carlos', 'x');
  assert.throws(() => social.request(a.id, 'nadie'), SocialError);
  assert.throws(() => social.request(a.id, 'ana'), SocialError);
  assert.equal(social.request(a.id, 'bea').accepted, false);
  assert.throws(() => social.request(a.id, 'BEA'), SocialError, 'solicitud duplicada');
  assert.equal(social.relation(a.id, b.id), 'outgoing');
  assert.equal(social.relation(b.id, a.id), 'incoming');
  assert.throws(() => social.send(a.id, b.id, 'hola'), SocialError, 'aún no son amigos');
  // Si B también envía solicitud, se aceptan automáticamente.
  assert.equal(social.request(b.id, 'ana').accepted, true);
  assert.equal(social.relation(a.id, b.id), 'friends');
  const m = social.send(a.id, b.id, '  hola\u0007 ');
  assert.equal(m.body, 'hola');
  assert.equal(social.overview(b.id).friends[0].unread, 1);
  assert.equal(social.history(b.id, a.id).length, 1);
  assert.equal(social.overview(b.id).friends[0].unread, 0, 'leer el historial marca como leído');
  assert.throws(() => social.send(a.id, b.id, '   '), SocialError);
  assert.equal(social.send(a.id, b.id, 'x'.repeat(900)).body.length, 500);
  // Rechazar y eliminar
  social.request(c.id, 'ana');
  social.respond(a.id, c.id, false);
  assert.equal(social.relation(a.id, c.id), 'none');
  social.remove(a.id, b.id);
  assert.equal(social.relation(a.id, b.id), 'none');
  assert.throws(() => social.setAvatar(a.id, '💣', '#000000'), SocialError);
  assert.deepEqual(social.setAvatar(a.id, '🦉', '#3b82f6'), { icon: '🦉', color: '#3b82f6' });
});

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

async function register(username) {
  const res = await fetch(`${base}/api/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password: 'clave123' }),
  });
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const s = connect(base, { transports: ['websocket'], extraHeaders: { cookie }, forceNew: true });
  sockets.push(s);
  await new Promise((r) => s.once('me', r));
  return { s, cookie, userId: (await res.json()).me.userId };
}

const once = (s, event) => new Promise((r) => s.once(event, r));
const emit = (s, event, data) => new Promise((r) => s.emit(event, data, r));

test('amigos en tiempo real: solicitud, chat, actividad e invitación a jugar', async () => {
  const ana = await register('ana_rt');
  const beto = await register('beto_rt');

  const requested = once(beto.s, 'friends:request');
  assert.equal((await emit(ana.s, 'friends:request', 'beto_rt')).ok, true);
  assert.equal((await requested).user.username, 'ana_rt');

  const accepted = once(ana.s, 'friends:accepted');
  await emit(beto.s, 'friends:respond', { userId: ana.userId, accept: true });
  const acc = await accepted;
  assert.equal(acc.user.username, 'beto_rt');
  assert.equal(acc.activity.state, 'online');

  const list = await emit(ana.s, 'friends:list');
  assert.equal(list.friends.length, 1);
  assert.equal(list.friends[0].activity.state, 'online');

  // Chat
  const got = once(beto.s, 'chat:message');
  const sent = await emit(ana.s, 'chat:send', { to: beto.userId, body: '¿Una partida?' });
  assert.equal(sent.message.body, '¿Una partida?');
  const msg = await got;
  assert.equal(msg.from.username, 'ana_rt');
  const hist = await emit(beto.s, 'chat:history', { with: ana.userId });
  assert.equal(hist.messages.length, 1);

  // Actividad: buscar partida
  const activity = once(beto.s, 'friends:activity');
  await emit(ana.s, 'seek', { tc: '5+0', rated: false });
  const act = await activity;
  assert.equal(act.activity.state, 'seeking');
  await emit(ana.s, 'seek:cancel');

  // Invitación a jugar
  const invited = once(beto.s, 'challenge:invite');
  const inv = await emit(ana.s, 'friends:invite', { userId: beto.userId, tc: '3+2', rated: false, color: 'white' });
  assert.ok(inv.id);
  const invite = await invited;
  assert.equal(invite.from.username, 'ana_rt');
  assert.equal(invite.tc.key, '3+2');
  const started = once(ana.s, 'challenge:accepted');
  const playing = once(ana.s, 'friends:activity');
  const res = await emit(beto.s, 'challenge:accept', invite.id);
  assert.ok(res.gameId);
  await started;
  const now = await playing;
  assert.equal(now.activity.state, 'playing');
  assert.equal(now.activity.opponent, 'ana_rt');

  // Los invitados no tienen amigos
  const guest = connect(base, { transports: ['websocket'], forceNew: true });
  sockets.push(guest);
  await once(guest, 'me');
  assert.match((await emit(guest, 'friends:list')).error, /cuenta/);
});

test('avatar y relación en el perfil', async () => {
  const u = await register('cata_av');
  const bad = await fetch(`${base}/api/me/avatar`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: u.cookie }, body: JSON.stringify({ icon: 'x', color: '#000' }) });
  assert.equal(bad.status, 400);
  const ok = await fetch(`${base}/api/me/avatar`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: u.cookie }, body: JSON.stringify({ icon: '🐉', color: '#a855f7' }) });
  assert.equal(ok.status, 200);
  const profile = await (await fetch(`${base}/api/users/cata_av`, { headers: { cookie: u.cookie } })).json();
  assert.deepEqual(profile.user.avatar, { icon: '🐉', color: '#a855f7' });
  assert.equal(profile.user.relation, 'self');
});
