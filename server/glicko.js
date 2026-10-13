// Sistema de rating Glicko-2 (Mark Glickman, http://www.glicko.net/glicko/glicko2.pdf).
// Se actualiza tras cada partida, como hace Lichess.

const SCALE = 173.7178;
const TAU = 0.5;
const EPSILON = 1e-6;

export const DEFAULT_RATING = Object.freeze({ rating: 1500, rd: 350, vol: 0.06 });
export const MIN_RD = 45;
export const MAX_RD = 350;
export const MAX_VOL = 0.1;
/** Por encima de este RD el rating se considera provisional (se muestra con "?"). */
export const PROVISIONAL_RD = 110;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const g = (phi) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const expected = (mu, muj, phij) => 1 / (1 + Math.exp(-g(phij) * (mu - muj)));

/**
 * Aumenta la desviación (RD) por inactividad: un periodo de rating por día.
 */
export function withInactivity(player, days) {
  if (!(days > 0)) return { ...player };
  const phi = player.rd / SCALE;
  const phiStar = Math.sqrt(phi * phi + player.vol * player.vol * days);
  return { ...player, rd: Math.min(MAX_RD, phiStar * SCALE) };
}

/**
 * Nuevo rating de `player` tras un periodo con los resultados dados.
 * results: [{ opponent: {rating, rd}, score: 1 | 0.5 | 0 }]
 */
export function rate(player, results, { clampRd = true } = {}) {
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.vol;
  if (results.length === 0) return { ...player };

  let vInv = 0;
  let deltaSum = 0;
  for (const { opponent, score } of results) {
    const muj = (opponent.rating - 1500) / SCALE;
    const phij = opponent.rd / SCALE;
    const gj = g(phij);
    const e = expected(mu, muj, phij);
    vInv += gj * gj * e * (1 - e);
    deltaSum += gj * (score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;

  // Nueva volatilidad (algoritmo de Illinois).
  const a = Math.log(sigma * sigma);
  const phi2 = phi * phi;
  const f = (x) => {
    const ex = Math.exp(x);
    const d = phi2 + v + ex;
    return (ex * (delta * delta - phi2 - v - ex)) / (2 * d * d) - (x - a) / (TAU * TAU);
  };
  let A = a;
  let B;
  if (delta * delta > phi2 + v) {
    B = Math.log(delta * delta - phi2 - v);
  } else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A);
  let fB = f(B);
  while (Math.abs(B - A) > EPSILON) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA /= 2;
    }
    B = C;
    fB = fC;
  }
  const newSigma = Math.exp(A / 2);

  const phiStar = Math.sqrt(phi2 + newSigma * newSigma);
  const newPhi = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const newMu = mu + newPhi * newPhi * deltaSum;

  const rd = newPhi * SCALE;
  return {
    rating: newMu * SCALE + 1500,
    rd: clampRd ? clamp(rd, MIN_RD, MAX_RD) : rd,
    vol: clampRd ? Math.min(newSigma, MAX_VOL) : newSigma,
  };
}

/** Actualiza a ambos jugadores tras una partida. score = puntos de blancas (1, 0.5, 0). */
export function ratePair(white, black, score) {
  return {
    white: rate(white, [{ opponent: black, score }]),
    black: rate(black, [{ opponent: white, score: 1 - score }]),
  };
}

export const isProvisional = (rd) => rd > PROVISIONAL_RD;
