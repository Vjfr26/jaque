// Estado global mínimo con suscripciones.
export const store = {
  me: null, // { name, guest, userId, ratings? }
  connected: false,
  lobby: null, // estadísticas del lobby
};

const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
  return () => listeners.get(event)?.delete(fn);
}

export function emit(event, data) {
  for (const fn of [...(listeners.get(event) ?? [])]) fn(data);
}

export function set(key, value) {
  store[key] = value;
  emit(key, value);
}

export const navigate = (path) => {
  if (location.hash !== `#${path}`) location.hash = path;
};
