// Reloj de ajedrez con incremento Fischer. Compartido por servidor y navegador.

export const other = (color) => (color === 'white' ? 'black' : 'white');

const defaultNow = () => performance.now();

export class Clock {
  constructor({ base, inc }, now = defaultNow) {
    this.inc = inc;
    this.time = { white: base, black: base };
    this.running = null;
    this.since = 0;
    this.now = now;
  }

  /** Tiempo restante de `color` en este instante (ms). */
  remaining(color) {
    let t = this.time[color];
    if (this.running === color) t -= this.now() - this.since;
    return Math.max(0, t);
  }

  start(color) {
    this.running = color;
    this.since = this.now();
  }

  /**
   * `color` termina su jugada: descuenta el tiempo usado, suma el incremento
   * y pone en marcha el reloj del rival. Devuelve false si ya no le quedaba tiempo.
   */
  press(color) {
    const now = this.now();
    if (this.running === color) this.time[color] -= now - this.since;
    if (this.time[color] <= 0) {
      this.time[color] = 0;
      this.running = null;
      return false;
    }
    this.time[color] += this.inc;
    this.running = other(color);
    this.since = now;
    return true;
  }

  stop() {
    if (this.running) this.time[this.running] = this.remaining(this.running);
    this.running = null;
  }

  flagged() {
    return this.running !== null && this.remaining(this.running) <= 0;
  }

  snapshot() {
    return {
      white: Math.round(this.remaining('white')),
      black: Math.round(this.remaining('black')),
      running: this.running,
    };
  }
}
