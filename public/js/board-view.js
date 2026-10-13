// Elige el tablero según los ajustes: 3D (Three.js) si hay WebGL, si no 2D (chessground).
import { Board } from './board.js';
import { Board3D, webglAvailable } from './board3d.js';
import { settings } from './settings.js';

export const can3d = () => webglAvailable();

export function createBoard(el, opts) {
  el.classList.remove('is-3d');
  if (settings.view === '3d' && webglAvailable()) {
    try {
      const board = new Board3D(el, opts);
      el.classList.add('is-3d');
      return board;
    } catch (err) {
      console.warn('No se pudo iniciar el tablero 3D; se usa el 2D.', err);
      el.replaceChildren();
    }
  }
  return new Board(el, opts);
}

export const is3d = (board) => board instanceof Board3D;
