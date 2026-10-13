// Persistencia con SQLite integrado en Node (node:sqlite).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { CATEGORIES } from '../shared/tc.js';
import { DEFAULT_RATING, PROVISIONAL_RD, withInactivity } from './glicko.js';

const DAY = 86_400_000;

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash   TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ratings (
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category    TEXT NOT NULL,
  rating      REAL NOT NULL,
  rd          REAL NOT NULL,
  vol         REAL NOT NULL,
  games       INTEGER NOT NULL DEFAULT 0,
  wins        INTEGER NOT NULL DEFAULT 0,
  losses      INTEGER NOT NULL DEFAULT 0,
  draws       INTEGER NOT NULL DEFAULT 0,
  peak        REAL NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, category)
);
CREATE INDEX IF NOT EXISTS ratings_board ON ratings (category, rating DESC);

CREATE TABLE IF NOT EXISTS games (
  id            TEXT PRIMARY KEY,
  white_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  black_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  white_name    TEXT NOT NULL,
  black_name    TEXT NOT NULL,
  white_rating  INTEGER,
  black_rating  INTEGER,
  white_diff    INTEGER,
  black_diff    INTEGER,
  rated         INTEGER NOT NULL,
  category      TEXT NOT NULL,
  tc            TEXT,
  result        TEXT NOT NULL,
  reason        TEXT NOT NULL,
  moves         TEXT NOT NULL,
  pgn           TEXT NOT NULL,
  started_at    INTEGER NOT NULL,
  ended_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS games_white ON games (white_id, ended_at DESC);
CREATE INDEX IF NOT EXISTS games_black ON games (black_id, ended_at DESC);
`;

export function openDb(path = ':memory:') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(SCHEMA);
  // Migraciones sencillas: columnas añadidas después de la primera versión.
  const ensureColumn = (table, column, ddl) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  };
  ensureColumn('users', 'avatar', 'avatar TEXT');
  ensureColumn('users', 'avatar_color', 'avatar_color TEXT');

  const q = {
    insertUser: db.prepare('INSERT INTO users (username, pass_hash, created_at, last_seen) VALUES (?, ?, ?, ?)'),
    userByName: db.prepare('SELECT * FROM users WHERE username = ?'),
    userById: db.prepare('SELECT * FROM users WHERE id = ?'),
    touchUser: db.prepare('UPDATE users SET last_seen = ? WHERE id = ?'),
    setAvatar: db.prepare('UPDATE users SET avatar = ?, avatar_color = ? WHERE id = ?'),

    insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    sessionUser: db.prepare(
      'SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?',
    ),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),

    rating: db.prepare('SELECT * FROM ratings WHERE user_id = ? AND category = ?'),
    ratingsOf: db.prepare('SELECT * FROM ratings WHERE user_id = ?'),
    upsertRating: db.prepare(`
      INSERT INTO ratings (user_id, category, rating, rd, vol, games, wins, losses, draws, peak, updated_at)
      VALUES ($user_id, $category, $rating, $rd, $vol, $games, $wins, $losses, $draws, $peak, $updated_at)
      ON CONFLICT (user_id, category) DO UPDATE SET
        rating = excluded.rating, rd = excluded.rd, vol = excluded.vol, games = excluded.games,
        wins = excluded.wins, losses = excluded.losses, draws = excluded.draws,
        peak = excluded.peak, updated_at = excluded.updated_at`),
    leaderboard: db.prepare(`
      SELECT u.username, r.rating, r.rd, r.games, r.wins, r.losses, r.draws
      FROM ratings r JOIN users u ON u.id = r.user_id
      WHERE r.category = ? AND r.games > 0 AND r.rd <= ?
      ORDER BY r.rating DESC LIMIT ?`),

    insertGame: db.prepare(`
      INSERT INTO games (id, white_id, black_id, white_name, black_name, white_rating, black_rating,
        white_diff, black_diff, rated, category, tc, result, reason, moves, pgn, started_at, ended_at)
      VALUES ($id, $white_id, $black_id, $white_name, $black_name, $white_rating, $black_rating,
        $white_diff, $black_diff, $rated, $category, $tc, $result, $reason, $moves, $pgn, $started_at, $ended_at)`),
    game: db.prepare('SELECT * FROM games WHERE id = ?'),
    gamesOf: db.prepare(`
      SELECT id, white_id, black_id, white_name, black_name, white_rating, black_rating, white_diff, black_diff,
             rated, category, tc, result, reason, ended_at,
             (length(moves) - length(replace(moves, ' ', '')) + (moves <> '')) AS plies
      FROM games WHERE (white_id = $uid OR black_id = $uid) AND ended_at < $before
      ORDER BY ended_at DESC LIMIT $limit`),
    statsOf: db.prepare(`
      SELECT
        count(*) AS games,
        sum((white_id = $uid AND result = '1-0') OR (black_id = $uid AND result = '0-1')) AS wins,
        sum((white_id = $uid AND result = '0-1') OR (black_id = $uid AND result = '1-0')) AS losses,
        sum(result = '1/2-1/2') AS draws
      FROM games WHERE white_id = $uid OR black_id = $uid`),
    countUsers: db.prepare('SELECT count(*) AS n FROM users'),
    countGames: db.prepare('SELECT count(*) AS n FROM games'),
  };

  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Rating actual (con el aumento de RD por inactividad ya aplicado). */
  function getRating(userId, category, now = Date.now()) {
    const row = q.rating.get(userId, category);
    if (!row) {
      return { ...DEFAULT_RATING, games: 0, wins: 0, losses: 0, draws: 0, peak: DEFAULT_RATING.rating };
    }
    const decayed = withInactivity(row, (now - row.updated_at) / DAY);
    return {
      rating: row.rating,
      rd: decayed.rd,
      vol: row.vol,
      games: row.games,
      wins: row.wins,
      losses: row.losses,
      draws: row.draws,
      peak: row.peak,
    };
  }

  return {
    raw: db,
    transaction,

    createUser(username, passHash, now = Date.now()) {
      const { lastInsertRowid } = q.insertUser.run(username, passHash, now, now);
      return q.userById.get(Number(lastInsertRowid));
    },
    userByName: (name) => q.userByName.get(name),
    userById: (id) => q.userById.get(id),
    touchUser: (id, now = Date.now()) => q.touchUser.run(now, id),
    setAvatar: (id, avatar, color) => q.setAvatar.run(avatar, color, id),

    createSession: (tokenHash, userId, expiresAt) => q.insertSession.run(tokenHash, userId, expiresAt),
    sessionUser: (tokenHash, now = Date.now()) => q.sessionUser.get(tokenHash, now),
    deleteSession: (tokenHash) => q.deleteSession.run(tokenHash),
    purgeSessions: (now = Date.now()) => q.purgeSessions.run(now),

    getRating,
    ratingsOf(userId, now = Date.now()) {
      const out = {};
      for (const cat of CATEGORIES) out[cat] = getRating(userId, cat, now);
      return out;
    },
    saveRating(userId, category, r, now = Date.now()) {
      q.upsertRating.run({
        $user_id: userId,
        $category: category,
        $rating: r.rating,
        $rd: r.rd,
        $vol: r.vol,
        $games: r.games,
        $wins: r.wins,
        $losses: r.losses,
        $draws: r.draws,
        $peak: r.peak,
        $updated_at: now,
      });
    },
    leaderboard: (category, limit = 100) => q.leaderboard.all(category, PROVISIONAL_RD, limit),

    saveGame(g) {
      q.insertGame.run({
        $id: g.id,
        $white_id: g.white_id ?? null,
        $black_id: g.black_id ?? null,
        $white_name: g.white_name,
        $black_name: g.black_name,
        $white_rating: g.white_rating ?? null,
        $black_rating: g.black_rating ?? null,
        $white_diff: g.white_diff ?? null,
        $black_diff: g.black_diff ?? null,
        $rated: g.rated ? 1 : 0,
        $category: g.category,
        $tc: g.tc ?? null,
        $result: g.result,
        $reason: g.reason,
        $moves: g.moves,
        $pgn: g.pgn,
        $started_at: g.started_at,
        $ended_at: g.ended_at,
      });
    },
    getGame: (id) => q.game.get(id),
    gamesOf: (uid, { before = Number.MAX_SAFE_INTEGER, limit = 20 } = {}) =>
      q.gamesOf.all({ $uid: uid, $before: before, $limit: limit }),
    statsOf(uid) {
      const s = q.statsOf.get({ $uid: uid });
      return { games: s.games ?? 0, wins: s.wins ?? 0, losses: s.losses ?? 0, draws: s.draws ?? 0 };
    },
    counts: () => ({ users: q.countUsers.get().n, games: q.countGames.get().n }),
    close: () => db.close(),
  };
}
