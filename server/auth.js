// Contraseñas (scrypt), tokens de sesión y cookies.
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(scryptCb);
const KEYLEN = 64;

export const SESSION_COOKIE = 'sid';
export const GUEST_COOKIE = 'gid';
export const SESSION_TTL = 30 * 86_400_000;

export const USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{2,19}$/;
const RESERVED = new Set(['admin', 'administrador', 'invitado', 'anonimo', 'anónimo', 'stockfish', 'sistema', 'moderador']);

export function validateCredentials(username, password) {
  if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
    return 'El nombre debe tener 3-20 caracteres: letras, números, "_" o "-", empezando por letra o número.';
  }
  if (RESERVED.has(username.toLowerCase())) return 'Ese nombre de usuario está reservado.';
  if (typeof password !== 'string' || password.length < 6 || password.length > 200) {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  return null;
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, KEYLEN);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password, stored) {
  const [scheme, saltB64, hashB64] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(String(password).normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

export const newToken = () => randomBytes(32).toString('base64url');
export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (!k || k in out) continue;
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

export function cookieString(name, value, { maxAge, secure } = {}) {
  let s = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax`;
  if (maxAge != null) s += `; Max-Age=${Math.floor(maxAge / 1000)}`;
  if (secure) s += '; Secure';
  return s;
}

/** Nombre visible estable para un invitado a partir de su identificador. */
export function guestName(gid) {
  const n = parseInt(createHash('sha256').update(gid).digest('hex').slice(0, 6), 16) % 10000;
  return `Invitado${String(n).padStart(4, '0')}`;
}

/**
 * Resuelve la identidad a partir de las cookies: usuario registrado (sesión válida)
 * o invitado (cookie gid). Devuelve null si no hay ninguna de las dos.
 */
export function identityFromCookies(db, cookies) {
  const sid = cookies[SESSION_COOKIE];
  if (sid) {
    const user = db.sessionUser(hashToken(sid));
    if (user) {
      return { id: `u:${user.id}`, userId: user.id, name: user.username, guest: false };
    }
  }
  const gid = cookies[GUEST_COOKIE];
  if (gid && /^[A-Za-z0-9_-]{16,64}$/.test(gid)) {
    return { id: `g:${gid}`, userId: null, name: guestName(gid), guest: true };
  }
  return null;
}

/** Limitador sencillo por clave (p. ej. IP) con ventana fija. */
export function rateLimiter({ max, windowMs }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs);
  timer.unref();
  return (key) => {
    const now = Date.now();
    let h = hits.get(key);
    if (!h || h.reset <= now) {
      h = { count: 0, reset: now + windowMs };
      hits.set(key, h);
    }
    h.count++;
    return h.count <= max;
  };
}
