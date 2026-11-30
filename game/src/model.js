// A tiny shaded box-mesh builder. The skull maidens, the tide chisel and any
// loose geometry are assembled from shaded boxes at run time. Each vertex
// carries position, colour and light so one model pipeline can draw them all.
import { hash3 } from './rng.js';

const FACES = [
  { n: [1, 0, 0], corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.86 },
  { n: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.74 },
  { n: [0, 1, 0], corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.0 },
  { n: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.5 },
  { n: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.78 },
  { n: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.66 },
];

const TRI = [0, 1, 2, 0, 2, 3];

export class MeshBuilder {
  constructor(seed = 0) {
    this.data = [];
    this.seed = seed | 0;
  }

  // Rotate one point about an axis through a pivot, or leave it alone.
  spinPoint(p, rot) {
    if (!rot) return p;
    const [px, py, pz] = rot.pivot;
    let x = p[0] - px, y = p[1] - py, z = p[2] - pz;
    const c = Math.cos(rot.angle), s = Math.sin(rot.angle);
    if (rot.axis === 'x') { const ny = y * c - z * s; z = y * s + z * c; y = ny; }
    else if (rot.axis === 'y') { const nx = x * c + z * s; z = -x * s + z * c; x = nx; }
    else { const nx = x * c - y * s; y = x * s + y * c; x = nx; }
    return [x + px, y + py, z + pz];
  }

  tri(a, b, c, color, shade) {
    for (const p of [a, b, c]) {
      this.data.push(p[0], p[1], p[2], color[0] * shade, color[1] * shade, color[2] * shade, shade);
    }
  }

  // The four corners of one box face, rotated about a pivot when given.
  rotated(cx, cy, cz, hx, hy, hz, corner, rot) {
    const p = [cx - hx + corner[0] * hx * 2, cy - hy + corner[1] * hy * 2, cz - hz + corner[2] * hz * 2];
    return this.spinPoint(p, rot);
  }

  // box: centre, size, colour; optional rotation about a pivot on one axis.
  // `jitter` adds a tiny per-box brightness wobble so a stack of identical bones
  // still reads as separate pieces.
  box(cx, cy, cz, sx, sy, sz, color, rot = null, jitter = 0.05) {
    const hx = sx / 2, hy = sy / 2, hz = sz / 2;
    const wobble = 1 + (hash3(cx * 37 + this.seed, cy * 53, cz * 71) - 0.5) * jitter * 2;
    for (const face of FACES) {
      // Opposite faces get slightly different light: cheap studio shading.
      const shade = face.shade * wobble;
      const quad = face.corners.map((c) => this.rotated(cx, cy, cz, hx, hy, hz, c, rot));
      for (const idx of TRI) {
        const p = quad[idx];
        this.data.push(
          p[0], p[1], p[2],
          color[0] * shade, color[1] * shade, color[2] * shade,
          shade,
        );
      }
    }
    return this;
  }

  // A four-sided spike: a spear point, a crown horn or a fin. The base is centred
  // at (cx, cy, cz) and the tip at cy + sy.
  pyramid(cx, cy, cz, sx, sy, sz, color, rot = null, jitter = 0.05) {
    const hx = sx / 2, hz = sz / 2;
    const wobble = 1 + (hash3(cx * 37 + this.seed, cy * 53, cz * 71) - 0.5) * jitter * 2;
    const base = [
      [cx - hx, cy, cz - hz],
      [cx + hx, cy, cz - hz],
      [cx + hx, cy, cz + hz],
      [cx - hx, cy, cz + hz],
    ].map((p) => this.spinPoint(p, rot));
    const tip = this.spinPoint([cx, cy + sy, cz], rot);
    const shades = [0.92, 0.72, 0.8, 0.62];
    for (let i = 0; i < 4; i++) {
      const a = base[i], b = base[(i + 1) % 4];
      // Counter-clockwise seen from outside, so culling keeps the visible side.
      this.tri(a, tip, b, color, shades[i] * wobble);
    }
    // Base, facing down.
    this.tri(base[0], base[2], base[1], color, 0.45 * wobble);
    this.tri(base[0], base[3], base[2], color, 0.45 * wobble);
    return this;
  }

  get vertices() { return new Float32Array(this.data); }
  get count() { return this.data.length / 7; }
}

export function meshFrom(builder) {
  return builder.vertices;
}
