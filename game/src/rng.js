// Deterministic randomness: seeded noise for the island, stable hashes for the
// per-block colour variation. Nothing here touches Math.random, so one seed
// always grows the same island — the screenshots depend on that.

// splitmix32: small and well mixed. The xorshift flavour used first had a weak
// low bit on tiny seeds, which showed up as repeating terrace edges.
export function makeRng(seed) {
  let s = (seed >>> 0) || 0x9e3779b9;
  return function rng() {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad) >>> 0;
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97) >>> 0;
    z = (z ^ (z >>> 15)) >>> 0;
    return z / 4294967296;
  };
}

export function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function hash3(x, y, z) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(z | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Smooth value noise on a wrapping size x size lattice. The lattice is a torus,
// so x = size reads the same as x = 0 and the seams close cleanly.
export function valueNoise2(rng, size) {
  const grid = new Float32Array(size * size);
  for (let i = 0; i < grid.length; i++) grid[i] = rng();
  const at = (i, j) => grid[(((j % size) + size) % size) * size + (((i % size) + size) % size)];
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const tx = x - xi, ty = y - yi;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    const top = a + (b - a) * sx;
    const v = top + ((c + (d - c) * sx) - top) * sy;
    // Terrain compares these against thresholds, so keep them inside 0..1.
    return v < 0 ? 0 : v > 1 ? 1 : v;
  };
}

// Fractal value noise. Each octave gets its own lattice offset so the layers do
// not stack into visible grid seams.
export function fbm2(rng, size, octaves = 4) {
  const layers = [];
  const offsets = [];
  for (let o = 0; o < octaves; o++) {
    layers.push(valueNoise2(rng, size));
    offsets.push([rng() * 64, rng() * 64]);
  }
  return (x, y) => {
    let sum = 0, amp = 1, total = 0, freq = 1;
    for (let o = 0; o < octaves; o++) {
      const off = offsets[o];
      sum += layers[o](x * freq + off[0], y * freq + off[1]) * amp;
      total += amp;
      amp *= 0.5;
      freq *= 2.07;
    }
    return sum / total;
  };
}

// One draw from a weighted set, returning its index. Zero weights only get
// drawn when every weight is zero, which keeps the caller's loop finite.
export function weightedPick(rng, list, weightOf) {
  if (list.length === 0) return -1;
  let total = 0;
  for (const item of list) total += Math.max(0, weightOf(item));
  if (total <= 0) return Math.floor(rng() * list.length) % list.length;
  let roll = rng() * total;
  for (let i = 0; i < list.length; i++) {
    roll -= Math.max(0, weightOf(list[i]));
    if (roll <= 0) return i;
  }
  return list.length - 1;
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const range = (rng, lo, hi) => lo + rng() * (hi - lo);

// A readable `if` for scatter passes: `if (chance(rng, 0.11)) plant a weed`.
export function chance(rng, p) {
  return rng() < p;
}

// Uniform pick, for props and spawn jitter; null when the list is empty.
export function pickOne(rng, list) {
  return list.length ? list[Math.min(list.length - 1, Math.floor(rng() * list.length))] : null;
}
