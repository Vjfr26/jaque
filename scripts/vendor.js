// Prepara en public/vendor los archivos de terceros que necesita el navegador.
// Se ejecuta automáticamente tras `npm install` (postinstall).
import { build } from 'esbuild';
import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const nm = join(root, 'node_modules');
const out = join(root, 'public', 'vendor');

const files = [
  ['chess.js/dist/esm/chess.js', 'chess.js'],
  ['chessground/dist/chessground.min.js', 'chessground.min.js'],
  ['chessground/assets/chessground.base.css', 'chessground.base.css'],
  ['chessground/assets/chessground.cburnett.css', 'chessground.cburnett.css'],
  ['socket.io/client-dist/socket.io.esm.min.js', 'socket.io.esm.min.js'],
  // Stockfish "lite single-threaded": ~1.8 MB y no requiere cabeceras COOP/COEP.
  ['stockfish/bin/stockfish-19-lite-single.js', 'stockfish/stockfish.js'],
  ['stockfish/bin/stockfish-19-lite-single.wasm', 'stockfish/stockfish.wasm'],
];

for (const [from, to] of files) {
  const dest = join(out, to);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(join(nm, from), dest);
}

// Three.js: un único módulo minificado con solo lo que usa el tablero 3D.
await build({
  entryPoints: [join(root, 'scripts', 'three-entry.js')],
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2020',
  legalComments: 'eof',
  outfile: join(out, 'three.js'),
  logLevel: 'warning',
});

console.log(`vendor: ${files.length + 1} archivos preparados en public/vendor`);
