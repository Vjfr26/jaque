// Amigos, mensajes privados y avatares de perfil.

/** Iconos de avatar permitidos (se muestran sobre un color de fondo). */
export const AVATARS = ['♞', '♛', '♜', '♝', '♚', '♟', '🦉', '🦊', '🐺', '🐉', '🦁', '🐯', '🐼', '🐙', '🦄', '🌙', '⭐', '🔥', '⚡', '🍀', '🎯', '👑', '🛡️', '🚀'];
export const AVATAR_COLORS = ['#e8a33d', '#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#6366f1', '#a855f7', '#ec4899', '#64748b', '#1f2937'];

export const MAX_MESSAGE = 500;
const MAX_PENDING = 50;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS friendships (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,  -- quien envió la solicitud
  friend_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status      TEXT NOT NULL,                                            -- 'pending' | 'accepted'
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, friend_id)
);
CREATE INDEX IF NOT EXISTS friendships_friend ON friendships (friend_id, status);

CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY,
  from_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  to_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  read_at     INTEGER
);
CREATE INDEX IF NOT EXISTS messages_pair ON messages (from_id, to_id, id);
CREATE INDEX IF NOT EXISTS messages_unread ON messages (to_id, read_at);
`;

export class SocialError extends Error {}

/** Avatar público de un usuario (con valores por defecto). */
export function avatarOf(user) {
  if (!user) return null;
  return { icon: user.avatar || '♞', color: user.avatar_color || '#e8a33d' };
}

const publicUser = (u) => ({ userId: u.id, username: u.username, avatar: avatarOf(u) });

export function createSocial(db, { now = () => Date.now() } = {}) {
  const raw = db.raw;
  raw.exec(SCHEMA);

  const q = {
    pair: raw.prepare('SELECT * FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)'),
    insert: raw.prepare('INSERT INTO friendships (user_id, friend_id, status, created_at) VALUES (?, ?, ?, ?)'),
    accept: raw.prepare("UPDATE friendships SET status = 'accepted', created_at = ? WHERE user_id = ? AND friend_id = ?"),
    remove: raw.prepare('DELETE FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)'),
    friends: raw.prepare(`
      SELECT u.*, f.created_at AS since FROM friendships f
      JOIN users u ON u.id = CASE WHEN f.user_id = $me THEN f.friend_id ELSE f.user_id END
      WHERE (f.user_id = $me OR f.friend_id = $me) AND f.status = 'accepted'
      ORDER BY u.username COLLATE NOCASE`),
    friendIds: raw.prepare(`
      SELECT CASE WHEN user_id = $me THEN friend_id ELSE user_id END AS id
      FROM friendships WHERE (user_id = $me OR friend_id = $me) AND status = 'accepted'`),
    incoming: raw.prepare(
      "SELECT u.*, f.created_at AS since FROM friendships f JOIN users u ON u.id = f.user_id WHERE f.friend_id = ? AND f.status = 'pending' ORDER BY f.created_at DESC",
    ),
    outgoing: raw.prepare(
      "SELECT u.*, f.created_at AS since FROM friendships f JOIN users u ON u.id = f.friend_id WHERE f.user_id = ? AND f.status = 'pending' ORDER BY f.created_at DESC",
    ),
    countOutgoing: raw.prepare("SELECT count(*) AS n FROM friendships WHERE user_id = ? AND status = 'pending'"),
    insertMsg: raw.prepare('INSERT INTO messages (from_id, to_id, body, created_at) VALUES (?, ?, ?, ?)'),
    msg: raw.prepare('SELECT * FROM messages WHERE id = ?'),
    history: raw.prepare(`
      SELECT * FROM messages
      WHERE ((from_id = $a AND to_id = $b) OR (from_id = $b AND to_id = $a)) AND id < $before
      ORDER BY id DESC LIMIT $limit`),
    markRead: raw.prepare('UPDATE messages SET read_at = ? WHERE to_id = ? AND from_id = ? AND read_at IS NULL'),
    unread: raw.prepare('SELECT from_id, count(*) AS n FROM messages WHERE to_id = ? AND read_at IS NULL GROUP BY from_id'),
  };

  const pairRow = (a, b) => q.pair.get(a, b, b, a);

  function relation(me, otherId) {
    if (!me || !otherId) return 'none';
    if (me === otherId) return 'self';
    const f = pairRow(me, otherId);
    if (!f) return 'none';
    if (f.status === 'accepted') return 'friends';
    return f.user_id === me ? 'outgoing' : 'incoming';
  }

  /** Envía una solicitud (o la acepta si la otra persona ya había enviado una). */
  function request(me, username) {
    const other = typeof username === 'string' ? db.userByName(username.trim()) : null;
    if (!other) throw new SocialError('No existe ningún jugador con ese nombre.');
    if (other.id === me) throw new SocialError('No puedes añadirte a ti mismo.');
    const f = pairRow(me, other.id);
    if (f?.status === 'accepted') throw new SocialError(`${other.username} ya es tu amigo.`);
    if (f && f.user_id === me) throw new SocialError(`Ya enviaste una solicitud a ${other.username}.`);
    if (f) {
      q.accept.run(now(), other.id, me);
      return { accepted: true, user: publicUser(other) };
    }
    if (q.countOutgoing.get(me).n >= MAX_PENDING) throw new SocialError('Tienes demasiadas solicitudes pendientes.');
    q.insert.run(me, other.id, 'pending', now());
    return { accepted: false, user: publicUser(other) };
  }

  function respond(me, otherId, accept) {
    const f = pairRow(me, otherId);
    if (!f || f.status !== 'pending' || f.friend_id !== me) throw new SocialError('No hay ninguna solicitud de ese jugador.');
    if (accept) q.accept.run(now(), otherId, me);
    else q.remove.run(me, otherId, otherId, me);
    return { accepted: !!accept };
  }

  /** Elimina una amistad o cancela una solicitud enviada. */
  function remove(me, otherId) {
    q.remove.run(me, otherId, otherId, me);
  }

  const friendIds = (me) => q.friendIds.all({ $me: me }).map((r) => r.id);
  const areFriends = (a, b) => pairRow(a, b)?.status === 'accepted';

  function overview(me) {
    const unread = Object.fromEntries(q.unread.all(me).map((r) => [r.from_id, r.n]));
    return {
      friends: q.friends.all({ $me: me }).map((u) => ({ ...publicUser(u), lastSeen: u.last_seen, since: u.since, unread: unread[u.id] ?? 0 })),
      incoming: q.incoming.all(me).map((u) => ({ ...publicUser(u), since: u.since })),
      outgoing: q.outgoing.all(me).map((u) => ({ ...publicUser(u), since: u.since })),
    };
  }

  const publicMessage = (m) => ({ id: m.id, from: m.from_id, to: m.to_id, body: m.body, at: m.created_at, read: m.read_at != null });

  function send(me, to, body) {
    if (!areFriends(me, to)) throw new SocialError('Solo puedes escribir a tus amigos.');
    const text = String(body ?? '')
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '')
      .trim()
      .slice(0, MAX_MESSAGE);
    if (!text) throw new SocialError('El mensaje está vacío.');
    const { lastInsertRowid } = q.insertMsg.run(me, to, text, now());
    return publicMessage(q.msg.get(Number(lastInsertRowid)));
  }

  /** Últimos mensajes con un amigo (los más recientes al final). Marca como leídos los recibidos. */
  function history(me, other, { before = Number.MAX_SAFE_INTEGER, limit = 50 } = {}) {
    if (!areFriends(me, other)) throw new SocialError('Solo puedes ver conversaciones con tus amigos.');
    const rows = q.history.all({ $a: me, $b: other, $before: before, $limit: Math.min(100, limit) });
    q.markRead.run(now(), me, other);
    return rows.reverse().map(publicMessage);
  }

  const markRead = (me, other) => q.markRead.run(now(), me, other);

  function setAvatar(me, icon, color) {
    if (!AVATARS.includes(icon) || !AVATAR_COLORS.includes(color)) throw new SocialError('Avatar no válido.');
    db.setAvatar(me, icon, color);
    return { icon, color };
  }

  return { request, respond, remove, relation, friendIds, areFriends, overview, send, history, markRead, setAvatar };
}
