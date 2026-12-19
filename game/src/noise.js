// Deterministic value noise. Every blade of terrain, every cloud and every gust in SKYWARD comes
// from these functions, so a seed reproduces a world exactly — which is what lets the screenshot
// modes in shots.js frame the same mountain twice.

/** Integer hash: three rounds of xorshift-multiply, returned as a float in [0, 1). */
export function hash2(ix, iy, seed) {
  let h = (ix | 0) * 374761393 + (iy | 0) * 668265263 + (seed | 0) * 2147483647;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 1540483477);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export function hash3(ix, iy, iz, seed) {
  return hash2(ix * 73856093 + iz * 19349663, iy, seed);
}

/** A small seeded pseudo-random stream for scattering landmarks and clouds. */
export function createRandomStream(seed) {
  let state = (seed | 0) || 1;
  return function next() {
    state = (Math.imul(state, 1664525) + 1013904223) | 0;
    return ((state >>> 8) & 0xffffff) / 0x1000000;
  };
}

function fade(t) {
  return t * t * (3 - 2 * t);
}

/** Bilinear value noise on the unit grid. */
export function valueNoise2(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = fade(x - ix);
  const fy = fade(y - iy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fy;
}

/** Sum of octaves, normalised to roughly [0, 1]. */
export function fractalNoise2(x, y, seed, octaves, lacunarity = 2.03, gain = 0.5) {
  let sum = 0;
  let amplitude = 1;
  let total = 0;
  let fx = x;
  let fy = y;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise2(fx, fy, seed + i * 1013) * amplitude;
    total += amplitude;
    amplitude *= gain;
    fx *= lacunarity;
    fy *= lacunarity;
  }
  return sum / total;
}

/**
 * Ridged multifractal: the shape that gives mountains sharp crests and smooth flanks instead of
 * the rolling blobs plain fractal noise makes.
 */
export function ridgedNoise2(x, y, seed, octaves, lacunarity = 2.07, gain = 0.52) {
  let sum = 0;
  let amplitude = 1;
  let total = 0;
  let weight = 1;
  let fx = x;
  let fy = y;
  for (let i = 0; i < octaves; i++) {
    let n = 1 - Math.abs(valueNoise2(fx, fy, seed + i * 7919) * 2 - 1);
    n *= n;
    n *= weight;
    weight = Math.min(1, n * 1.8);
    sum += n * amplitude;
    total += amplitude;
    amplitude *= gain;
    fx *= lacunarity;
    fy *= lacunarity;
  }
  return sum / total;
}

/** Smooth 1-D noise, used for wind gusts and the slow wander of a cloud deck. */
export function valueNoise1(t, seed) {
  const i = Math.floor(t);
  const f = fade(t - i);
  const a = hash2(i, 0, seed);
  const b = hash2(i + 1, 0, seed);
  return a + (b - a) * f;
}

export function fractalNoise1(t, seed, octaves = 3) {
  let sum = 0;
  let amplitude = 1;
  let total = 0;
  let ft = t;
  for (let i = 0; i < octaves; i++) {
    sum += valueNoise1(ft, seed + i * 331) * amplitude;
    total += amplitude;
    amplitude *= 0.5;
    ft *= 2.11;
  }
  return sum / total;
}
