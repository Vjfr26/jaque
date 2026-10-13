// Conexión en tiempo real (Socket.IO) y API REST.
import { io } from '/vendor/socket.io.esm.min.js';
import { set, store } from './store.js';

let socket = null;

export function getSocket() {
  if (socket) return socket;
  socket = io({ transports: ['websocket', 'polling'], reconnectionDelayMax: 4000 });
  socket.on('connect', () => set('connected', true));
  socket.on('disconnect', () => set('connected', false));
  socket.on('me', (data) => {
    set('me', { ...(store.me ?? {}), ...data.identity });
    set('activeGame', data.activeGame);
  });
  return socket;
}

/** Envía un evento y espera la respuesta del servidor. Rechaza con el mensaje de error. */
export function request(event, data, timeout = 10_000) {
  return new Promise((resolve, reject) => {
    getSocket()
      .timeout(timeout)
      .emit(event, data, (err, res) => {
        if (err) reject(new Error('El servidor no responde. Revisa tu conexión.'));
        else if (res?.error) reject(new Error(res.error));
        else resolve(res ?? {});
      });
  });
}

/** Escucha eventos del socket; devuelve una función para dejar de escuchar. */
export function listen(handlers) {
  const s = getSocket();
  for (const [event, fn] of Object.entries(handlers)) s.on(event, fn);
  return () => {
    for (const [event, fn] of Object.entries(handlers)) s.off(event, fn);
  };
}

/** Reconecta para que el servidor lea la nueva cookie de sesión. */
export function reconnect() {
  if (!socket) return;
  socket.disconnect();
  socket.connect();
}

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
  } catch {
    throw new Error('Sin conexión con el servidor.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Error ${res.status}`), { status: res.status });
  return data;
}
