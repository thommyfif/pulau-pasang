// Turns the voxel grid into chunk meshes with baked per-corner ambient
// occlusion. Oysters are squat shells inset into their cell; sea grass is two
// crossed blades instead of a cube, so the flats read as beds, not terraces.
import { CHUNK, WORLD_H, AIR, GLAZE, OYSTER, WEED } from './config.js';
import { hash2 } from './rng.js';

const FACES = [
  { n: [1, 0, 0], corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], shade: 0.84 },
  { n: [-1, 0, 0], corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], shade: 0.76 },
  { n: [0, 1, 0], corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], shade: 1.0 },
  { n: [0, -1, 0], corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], shade: 0.5 },
  { n: [0, 0, 1], corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], shade: 0.7 },
  { n: [0, 0, -1], corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], shade: 0.64 },
];

// The inset and height of a shell inside its cell. The mesher and the player's
// crosshair both rely on these staying in one place.
const OYSTER_INSET = 0.2;
const OYSTER_HEIGHT = 0.34;
const WEED_INSET = 0.3;
const WEED_HEIGHT = 0.72;

function occluder(world, x, y, z) {
  return world.solid(x, y, z) ? 1 : 0;
}

// One crossed grass blade: four corners of a vertical plane. `diagonal` picks
// which way the plane runs, so the two planes cross in the middle of the cell.
function grassQuad(x, y, z, diagonal) {
  const a = WEED_INSET, b = 1 - WEED_INSET;
  const h = WEED_HEIGHT * (0.82 + hash2(x * 7 + y, z * 5) * 0.36);
  return diagonal
    ? [[x + a, y, z + a], [x + b, y, z + b], [x + b, y + h, z + b], [x + a, y + h, z + a]]
    : [[x + a, y, z + b], [x + b, y, z + a], [x + b, y + h, z + a], [x + a, y + h, z + b]];
}

function pushQuad(verts, quad, color, light, glow) {
  for (const p of quad) verts.push(p[0], p[1], p[2], color[0], color[1], color[2], light, glow);
}

function ambientOcclusion(world, x, y, z, face, corner) {
  const n = face.n;
  const axes = [];
  for (let a = 0; a < 3; a++) if (n[a] === 0) axes.push(a);
  const dirs = axes.map((a) => (corner[a] === 1 ? 1 : -1));
  const bx = x + n[0], by = y + n[1], bz = z + n[2];
  const off = (a, d) => {
    const o = [bx, by, bz];
    o[a] += d;
    return occluder(world, o[0], o[1], o[2]);
  };
  const s1 = off(axes[0], dirs[0]);
  const s2 = off(axes[1], dirs[1]);
  const cx = [bx, by, bz];
  cx[axes[0]] += dirs[0];
  cx[axes[1]] += dirs[1];
  const cornerSolid = occluder(world, cx[0], cx[1], cx[2]);
  // A corner between two solid sides is fully dark, whatever its diagonal is.
  if (s1 && s2) return 0;
  return 3 - (s1 + s2 + cornerSolid);
}

export function buildChunkMesh(world, cx, cz, colors) {
  const verts = [];
  const x0 = cx * CHUNK, z0 = cz * CHUNK;
  const x1 = Math.min(x0 + CHUNK, world.w), z1 = Math.min(z0 + CHUNK, world.d);

  for (let z = z0; z < z1; z++) {
    for (let x = x0; x < x1; x++) {
      for (let y = 0; y < WORLD_H; y++) {
        const id = world.get(x, y, z);
        if (id === AIR) continue;
        const base = colors[id] ?? [1, 0, 1];
        const tint = 0.93 + hash2(x * 3 + y, z * 5 + y * 2) * 0.14;

        // Sea grass: two crossed planes, both sides visible, no AO — a blade is
        // too thin to shade like a cube. The wind lives in the water shader.
        if (id === WEED) {
          const color = [base[0] * tint, base[1] * tint, base[2] * tint];
          for (const diagonal of [0, 1]) {
            const quad = grassQuad(x, y, z, diagonal);
            const light = 0.72 + hash2(x + diagonal * 13, z * 3 + y) * 0.2;
            pushQuad(verts, quad, color, light, 0);
            pushQuad(verts, [quad[0], quad[3], quad[2], quad[1]], color, light * 0.86, 0);
          }
          continue;
        }

        const isGlow = id === OYSTER || id === GLAZE;
        const glow = id === OYSTER ? 1 : (id === GLAZE ? 0.22 : 0);
        const prop = id === OYSTER;
        // A cell buried on all six sides emits no face at all. Skipping those is
        // most of the meshing cost for the island's solid interior.
        if (!prop && world.solid(x + 1, y, z) && world.solid(x - 1, y, z)
          && world.solid(x, y + 1, z) && world.solid(x, y - 1, z)
          && world.solid(x, y, z + 1) && world.solid(x, y, z - 1)) continue;

        for (const face of FACES) {
          if (world.solid(x + face.n[0], y + face.n[1], z + face.n[2])) continue;
          // A shell does not need its buried underside.
          if (prop && face.n[1] === -1) continue;
          for (let c = 0; c < 4; c++) {
            const corner = face.corners[c];
            const ao = prop ? 3 : ambientOcclusion(world, x, y, z, face, corner);
            const light = face.shade * (0.62 + 0.38 * (ao / 3));
            let r = base[0] * tint * light;
            let g = base[1] * tint * light;
            let b = base[2] * tint * light;
            if (isGlow) {
              r = Math.min(1, r * 1.12 + 0.05);
              g = Math.min(1, g * 1.12 + 0.06);
              b = Math.min(1, b * 1.12 + 0.06);
            }
            if (prop) {
              // Shell: squat, inset, with a slightly narrower domed top.
              const isTop = corner[1] === 1;
              const insetTop = isTop ? OYSTER_INSET - 0.06 : OYSTER_INSET;
              const span = 1 - insetTop * 2;
              const sy = isTop ? OYSTER_HEIGHT : 0.015;
              verts.push(
                x + insetTop + corner[0] * span, y + sy, z + insetTop + corner[2] * span,
                r, g, b, light, glow,
              );
            } else {
              verts.push(x + corner[0], y + corner[1], z + corner[2], r, g, b, light, glow);
            }
          }
        }
      }
    }
  }

  return { data: new Float32Array(verts), quads: verts.length / 32 };
}

// The renderer uploads triangles, so expand each quad into two. Eight floats per
// vertex: position, colour, light, glow.
export function expandQuads(quadVerts) {
  const stride = 8;
  const perQuad = 4 * stride;
  const quads = quadVerts.length / perQuad;
  const out = new Float32Array(quads * 6 * stride);
  let o = 0;
  for (let q = 0; q < quads; q++) {
    const b = q * perQuad;
    for (const v of [0, 1, 2, 0, 2, 3]) {
      for (let k = 0; k < stride; k++) out[o++] = quadVerts[b + v * stride + k];
    }
  }
  return out;
}
