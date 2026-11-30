// The island itself: terraced voxel terrain, pearl beds, eroding silt and the
// tide clock. Nothing in here knows about WebGL — main.js only asks for meshes.
import {
  WORLD_W, WORLD_D, WORLD_H, AIR, CORAL, SHELL, SILT, BASALT, BONE, GLAZE, OYSTER, WEED,
  SEA_LOW, SEA_HIGH, TIDE_CYCLE, CHUNK, SCORE, TIDE_PHASES, SOAK_SECONDS, SOAK_STEP,
} from './config.js';
import { makeRng, fbm2, hash2, weightedPick, chance } from './rng.js';

const OYSTER_VALUE = SCORE.oysterBase;
const RIM_VALUE = SCORE.oysterRim;

// Face colours by block id. index 0 is air and never drawn.
const TERRAIN_COLORS = [
  [0.10, 0.24, 0.34], // air (unused)
  [0.86, 0.44, 0.47], // coral
  [0.90, 0.83, 0.68], // shell sand
  [0.40, 0.48, 0.35], // silt
  [0.31, 0.35, 0.44], // basalt
  [0.85, 0.82, 0.72], // bone
  [0.26, 0.68, 0.66], // glaze
  [0.93, 0.89, 0.78], // oyster
  [0.30, 0.62, 0.40], // weed
];

export class World {
  constructor(seed = 7) {
    this.seed = seed >>> 0;
    this.w = WORLD_W; this.d = WORLD_D; this.h = WORLD_H;
    this.blocks = new Uint8Array(this.w * this.d * this.h);
    this.heights = new Int16Array(this.w * this.d);
    this.chunksX = Math.ceil(this.w / CHUNK);
    this.chunksZ = Math.ceil(this.d / CHUNK);
    this.dirty = new Set();
    this.silt = new Set();
    this.oysters = new Set();
    this.tide = SEA_LOW;
    this.soak = new Map();
    this.erodeTimer = 0;
    this.cycle = -1;
    this.tideEvents = [];
    this.generate();
  }

  idx(x, y, z) { return x + this.w * (z + this.d * y); }
  inside(x, y, z) { return x >= 0 && y >= 0 && z >= 0 && x < this.w && y < this.h && z < this.d; }

  // Decode a flat index back to its cell; the silt and oyster sets store these.
  cellOf(i) {
    const y = Math.floor(i / (this.w * this.d));
    const rest = i - y * this.w * this.d;
    const z = Math.floor(rest / this.w);
    return { x: rest - z * this.w, y, z };
  }

  get(x, y, z) {
    if (x < 0 || y < 0 || z < 0 || x >= this.w || y >= this.h || z >= this.d) return BASALT;
    return this.blocks[x + this.w * (z + this.d * y)];
  }

  solid(x, y, z) {
    if (y < 0) return true;
    if (!this.inside(x, y, z)) return false;
    return this.blocks[this.idx(x, y, z)] !== AIR;
  }

  set(x, y, z, id, opts = {}) {
    if (!this.inside(x, y, z)) return false;
    const i = this.idx(x, y, z);
    const old = this.blocks[i];
    if (old === id) return false;
    this.blocks[i] = id;
    this.markDirtyAround(x, z);
    if (old === SILT) { this.silt.delete(i); this.soak.delete(i); }
    if (old === OYSTER) this.oysters.delete(i);
    if (id === SILT) this.silt.add(i);
    if (id === OYSTER) this.oysters.add(i);
    // A shell or a blade stands on the block below it. Mine that block and the
    // prop must come down with it, or a pearl could be picked out of thin air.
    if (id === AIR && old !== AIR && y + 1 < this.h) {
      const above = this.idx(x, y + 1, z);
      const prop = this.blocks[above];
      if (prop === OYSTER || prop === WEED) {
        this.blocks[above] = AIR;
        if (prop === OYSTER) this.oysters.delete(above);
        this.markDirtyAround(x, z);
        this.tideEvents.push((prop === OYSTER ? 'drop:' : 'cut:') + x + ',' + (y + 1) + ',' + z);
      }
    }
    if (!opts.keepHeight) this.refreshHeight(x, z);
    return true;
  }

  // Every chunk whose mesh can see this cell: its own plus border neighbours.
  markDirtyAround(x, z) {
    const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
    this.dirty.add(cx + ',' + cz);
    const lx = x % CHUNK, lz = z % CHUNK;
    if (lx === 0 && cx > 0) this.dirty.add((cx - 1) + ',' + cz);
    if (lx === CHUNK - 1 && cx < this.chunksX - 1) this.dirty.add((cx + 1) + ',' + cz);
    if (lz === 0 && cz > 0) this.dirty.add(cx + ',' + (cz - 1));
    if (lz === CHUNK - 1 && cz < this.chunksZ - 1) this.dirty.add(cx + ',' + (cz + 1));
  }

  refreshHeight(x, z) {
    for (let y = this.h - 1; y >= 0; y--) {
      if (this.blocks[this.idx(x, y, z)] !== AIR) { this.heights[x + this.w * z] = y; return; }
    }
    this.heights[x + this.w * z] = -1;
  }

  top(x, z) {
    if (x < 0 || z < 0 || x >= this.w || z >= this.d) return -1;
    return this.heights[x + this.w * z];
  }

  // ---- generation ------------------------------------------------------
  generate() {
    const rng = makeRng(this.seed * 2654435761);
    const shore = fbm2(rng, 32, 4);
    const rough = fbm2(rng, 64, 2);
    this.blocks.fill(AIR);

    const islands = [
      { cx: 49, cz: 53, r: 33, crest: 23, main: true },
      { cx: 15, cz: 20, r: 11, crest: 15, main: false },
      { cx: 80, cz: 76, r: 12, crest: 16, main: false },
      { cx: 78, cz: 18, r: 9, crest: 14, main: false },
    ];

    for (let z = 0; z < this.d; z++) {
      for (let x = 0; x < this.w; x++) {
        const col = this.buildColumn(x, z, islands, shore, rough, rng);
        for (let y = 0; y <= col.top; y++) this.blocks[this.idx(x, y, z)] = col.at(y);
        this.heights[x + this.w * z] = col.top;
      }
    }
    this.scatterSeaPlants(rng);
    this.raiseSkullShrines(islands);
    this.raiseTideCrown();
    this.scatterProps(rng);
    for (let x = 0; x < this.w; x++) for (let z = 0; z < this.d; z++) this.refreshHeight(x, z);
    for (let cx = 0; cx < this.chunksX; cx++) for (let cz = 0; cz < this.chunksZ; cz++) this.dirty.add(cx + ',' + cz);
  }

  buildColumn(x, z, islands, shore, rough, rng) {
    // Nearest island wins, with a wobbly edge so the coast is not a circle.
    let best = null, bestT = 2;
    for (const isle of islands) {
      const dx = (x - isle.cx) / isle.r, dz = (z - isle.cz) / (isle.r * 0.92);
      const dist = Math.hypot(dx, dz);
      const wobble = 0.80 + shore(x * 0.09, z * 0.09) * 0.42;
      const t = dist / wobble;
      if (t < bestT) { bestT = t; best = isle; }
    }
    const grain = rough(x * 0.33, z * 0.33);

    if (!best || bestT > 1.22) {
      // Open sea floor.
      const depth = 4 + Math.floor(grain * 3);
      return this.columnFromProfile(x, z, depth, 'seabed', rng, grain);
    }

    const t = bestT;
    let level;
    if (t < 0.14) level = best.crest;
    else if (t < 0.30) level = best.crest - 3;
    else if (t < 0.48) level = best.crest - 6;
    else if (t < 0.68) level = best.main ? 14 : Math.max(11, best.crest - 5);
    else if (t < 0.90) level = 11;
    else level = 10;
    // Ragged edges and a little relief inside each terrace.
    if (grain > 0.72 && t > 0.2) level += 1;
    if (grain < 0.28 && t > 0.5) level -= 1;

    let kind;
    if (level >= best.crest - 1) kind = 'crest';
    else if (level >= 19) kind = 'upper';
    else if (level >= 16) kind = 'coral';
    else if (level >= 13) kind = 'beds';
    else kind = 'low';
    return this.columnFromProfile(x, z, level, kind, rng, grain);
  }

  columnFromProfile(x, z, top, kind, rng, grain) {
    const heightsArr = [];
    const at = (y) => heightsArr[y] ?? AIR;
    for (let y = 0; y <= top; y++) heightsArr[y] = BASALT;
    const under = Math.max(0, top - 2);
    heightsArr[under] = kind === 'seabed' ? CORAL : BASALT;
    if (kind === 'seabed') heightsArr[top] = grain > 0.62 ? CORAL : SHELL;
    else if (kind === 'low') heightsArr[top] = grain > 0.80 ? SILT : (grain > 0.55 ? CORAL : SHELL);
    else if (kind === 'beds') heightsArr[top] = grain > 0.74 ? CORAL : SHELL;
    else if (kind === 'coral') heightsArr[top] = grain > 0.86 ? BONE : CORAL;
    else if (kind === 'upper') heightsArr[top] = grain > 0.55 ? CORAL : BASALT;
    else heightsArr[top] = grain > 0.45 ? BASALT : BONE;
    // Every terrace edge gets a coral lip so the pools read clearly.
    if (top >= 11 && top <= 21) heightsArr[top - 1] = CORAL;
    return { top, at: (y) => heightsArr[y] ?? AIR };
  }

  scatterSeaPlants(rng) {
    for (let z = 0; z < this.d; z++) {
      for (let x = 0; x < this.w; x++) {
        const t = this.heights[x + this.w * z];
        if (t < 4 || t > 9) continue;
        if (!chance(rng, 0.11)) continue;
        if (this.get(x, t, z) === AIR) continue;
        this.set(x, t + 1, z, WEED);
      }
    }
  }

  // The summit: a stepped bone crown, the thing you build toward.
  raiseTideCrown() {
    const cx = 49, cz = 53;
    let top = 0;
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) top = Math.max(top, this.top(cx + dx, cz + dz));
    for (let dz = -3; dz <= 3; dz++) {
      for (let dx = -3; dx <= 3; dx++) {
        const x = cx + dx, z = cz + dz;
        const ring = Math.max(Math.abs(dx), Math.abs(dz));
        const ground = this.top(x, z);
        for (let y = ground + 1; y <= top; y++) this.set(x, y, z, BASALT, { keepHeight: true });
        for (let y = top + 1; y <= top + 4; y++) this.set(x, y, z, AIR, { keepHeight: true });
        this.set(x, top, z, ring <= 1 ? GLAZE : BONE, { keepHeight: true });
        if (ring === 2) this.set(x, top, z, CORAL, { keepHeight: true });
        if (ring === 3) this.set(x, top, z, BASALT, { keepHeight: true });
      }
    }
    // Four bone fins around the crown.
    for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
      this.set(cx + dx, top + 1, cz + dz, BONE, { keepHeight: true });
    }
    this.set(cx, top + 1, cz, GLAZE, { keepHeight: true });
    for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) this.refreshHeight(cx + dx, cz + dz);
  }

  // Sparse reef props so the terraces never read as bare plateaus.
  scatterProps(rng) {
    for (let z = 2; z < this.d - 2; z++) {
      for (let x = 2; x < this.w - 2; x++) {
        const top = this.top(x, z);
        if (top < 10 || top > 22) continue;
        if (this.get(x, top + 1, z) !== AIR) continue;
        const roll = rng();
        if (roll < 0.010) this.set(x, top + 1, z, BONE);
        else if (roll < 0.030) this.set(x, top + 1, z, CORAL);
        else if (roll < 0.038) this.set(x, top + 1, z, WEED);
      }
    }
  }

  raiseSkullShrines(islands) {
    for (const isle of islands) {
      if (isle.main) continue;
      const { cx, cz } = isle;
      const top = this.top(cx, cz);
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          this.set(cx + dx, top + 1, cz + dz, BONE, { keepHeight: true });
        }
      }
      this.set(cx, top + 2, cz, GLAZE, { keepHeight: true });
      this.refreshHeight(cx, cz);
    }
  }

  // ---- tide ------------------------------------------------------------
  tideLevelAt(time) {
    const p = ((time % TIDE_CYCLE) + TIDE_CYCLE) % TIDE_CYCLE / TIDE_CYCLE;
    return SEA_LOW + (SEA_HIGH - SEA_LOW) * (0.5 - 0.5 * Math.cos(p * Math.PI * 2));
  }

  // The tide's four moods. The windows hug the cosine's turning points, so
  // "Slack Low" really is the flat water where the beds bare themselves and not
  // just the first quarter of a rising tide.
  tidePhaseAt(time) {
    const p = ((time % TIDE_CYCLE) + TIDE_CYCLE) % TIDE_CYCLE / TIDE_CYCLE;
    const rising = p < TIDE_PHASES.highStart;
    const next = rising ? 'high' : 'low';
    if (p < TIDE_PHASES.slackLowEnd || p >= TIDE_PHASES.ebbEnd) {
      return { label: 'Slack Low', rising, next, p };
    }
    if (p < TIDE_PHASES.highStart) return { label: 'Flooding', rising: true, next, p };
    if (p < TIDE_PHASES.slackHighEnd) return { label: 'Slack High', rising: false, next, p };
    return { label: 'Ebbing', rising: false, next, p };
  }

  // How far through the current cycle the clock is, 0..1.
  cycleFraction(time) {
    return ((time % TIDE_CYCLE) + TIDE_CYCLE) % TIDE_CYCLE / TIDE_CYCLE;
  }

  // Called every frame: the silt clock, the oysters' drowning, the bookkeeping.
  update(dt, tide, cycle = this.cycle) {
    this.tide = tide;
    // A fresh tide starts with fresh silt: last cycle's soaking should not count
    // toward the next flood, or a wall rebuilt at slack low would crumble early.
    if (cycle !== this.cycle) {
      this.cycle = cycle;
      this.soak.clear();
    }
    this.drownOysters(tide);
    this.erodeTimer += dt;
    if (this.erodeTimer >= SOAK_STEP) {
      const step = this.erodeTimer;
      this.erodeTimer = 0;
      this.erodeSilt(step);
    }
  }

  // A pearl bed is only worth something while it is bare. Once the flood covers
  // an oyster it is gone for that tide, so the clock decides when to harvest.
  drownOysters(tide) {
    let drowned = 0;
    for (const i of Array.from(this.oysters)) {
      const { x, y, z } = this.cellOf(i);
      if (y + 1 > tide + 0.001) continue;
      this.set(x, y, z, AIR);
      this.tideEvents.push('drown:' + x + ',' + y + ',' + z);
      drowned++;
    }
    return drowned;
  }

  erodeSilt(step = SOAK_STEP) {
    const tide = this.tide;
    const collapsed = [];
    for (const i of Array.from(this.silt)) {
      const { x, y, z } = this.cellOf(i);
      // Dry silt is safe: the sea only eats what it can reach.
      if (y + 1 > tide) { this.soak.delete(i); continue; }
      const soak = (this.soak.get(i) ?? 0) + step;
      this.soak.set(i, soak);
      if (soak > SOAK_SECONDS) collapsed.push({ x, y, z });
    }
    for (const c of collapsed) {
      // Whatever sits directly on a collapsing block loses its footing too.
      let y = c.y;
      for (let n = 0; n < 3; n++) {
        if (this.get(c.x, y, c.z) !== SILT) break;
        this.set(c.x, y, c.z, AIR);
        this.tideEvents.push('erode:' + c.x + ',' + y + ',' + c.z);
        y++;
      }
    }
    return collapsed.length;
  }

  // Depth of the sea over a column. Props (oysters, grass) do not count as
  // ground, so wading through a bed is as deep as the sand beneath it.
  waterDepth(x, z, tide = this.tide) {
    const bx = Math.floor(x), bz = Math.floor(z);
    const top = this.groundTop(bx, bz);
    if (top < 0) return Math.max(0, tide);
    return Math.max(0, tide - (top + 1));
  }

  // Pearl beds surface on the drained flats. A cell only qualifies if it is dry
  // at this level and will be covered again at high water — that is the loop.
  // Rims (a neighbour one block higher) make it richer.
  spawnOysters(level = this.tide, limit = 90) {
    const candidates = [];
    for (let z = 2; z < this.d - 2; z++) {
      for (let x = 2; x < this.w - 2; x++) {
        const top = this.heights[x + this.w * z];
        if (top < 10 || top > 14) continue;
        if (top + 1 <= level + 0.001) continue;       // still under water
        if (top + 1 > SEA_HIGH + 0.6) continue;       // never floods: not a bed
        if (this.get(x, top, z) !== SHELL) continue;
        if (this.get(x, top + 1, z) !== AIR) continue;
        const rims = this.rimsAt(x, z, top);
        const deep = Math.max(0, Math.round(SEA_HIGH - (top + 1)));
        candidates.push({ x, z, top, weight: 1 + rims * 1.5 + deep * 0.35 });
      }
    }
    if (candidates.length === 0) return 0;

    const rng = makeRng((this.seed + Math.floor(level * 100) + candidates.length * 7) >>> 0);
    let picked = 0;
    for (let n = 0; n < limit && candidates.length > 0; n++) {
      const k = weightedPick(rng, candidates, (c) => c.weight);
      if (k < 0) break;
      const c = candidates.splice(k, 1)[0];
      if (this.set(c.x, c.top + 1, c.z, OYSTER)) picked++;
    }
    return picked;
  }

  // Solid ground of a column, ignoring oysters and grass standing on it.
  groundTop(x, z) {
    let y = this.top(x, z);
    while (y > 0) {
      const id = this.get(x, y, z);
      if (id !== OYSTER && id !== WEED) break;
      y--;
    }
    return y;
  }

  // How many sides of a pool cell are walled one block higher than its floor.
  // This is what makes a terraced pool worth more: the rim holds the pearl
  // water in while the tide drains.
  rimsAt(x, z, floorY) {
    let rims = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      if (this.groundTop(x + dx, z + dz) >= floorY + 1) rims++;
    }
    return rims;
  }

  oysterValue(x, z) {
    const floor = this.groundTop(x, z);
    const rims = this.rimsAt(x, z, floor);
    // Beds that sit deeper under the coming high water pay a little more.
    const deep = Math.max(0, Math.round(SEA_HIGH - (floor + 1)));
    return { value: OYSTER_VALUE + RIM_VALUE * rims + SCORE.oysterDeep * deep, rims, deep };
  }

  // Used when the ebb clears every open bed, or when the island is rebuilt.
  clearOysters() {
    let count = 0;
    for (const i of Array.from(this.oysters)) {
      const { x, y, z } = this.cellOf(i);
      this.blocks[i] = AIR;
      this.oysters.delete(i);
      this.markDirtyAround(x, z);
      this.refreshHeight(x, z);
      count++;
    }
    return count;
  }

  oysterCount() { return this.oysters.size; }

  // ---- queries ---------------------------------------------------------
  raycast(origin, dir, maxDist) {
    let x = Math.floor(origin[0]), y = Math.floor(origin[1]), z = Math.floor(origin[2]);
    const stepX = Math.sign(dir[0]), stepY = Math.sign(dir[1]), stepZ = Math.sign(dir[2]);
    const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / dir[0]);
    const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / dir[1]);
    const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / dir[2]);
    let tMaxX = stepX === 0 ? Infinity : ((stepX > 0 ? x + 1 - origin[0] : origin[0] - x) * tDeltaX);
    let tMaxY = stepY === 0 ? Infinity : ((stepY > 0 ? y + 1 - origin[1] : origin[1] - y) * tDeltaY);
    let tMaxZ = stepZ === 0 ? Infinity : ((stepZ > 0 ? z + 1 - origin[2] : origin[2] - z) * tDeltaZ);
    let t = 0, nx = 0, ny = 0, nz = 0;
    for (let guard = 0; guard < 256; guard++) {
      // In-range cells only: a "solid" y < 0 is a wall, not a block to hit.
      if (y >= 0 && y < this.h && this.solid(x, y, z)) return { x, y, z, normal: [nx, ny, nz], dist: t };
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        x += stepX; t = tMaxX; tMaxX += tDeltaX; nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY < tMaxZ) {
        y += stepY; t = tMaxY; tMaxY += tDeltaY; nx = 0; ny = -stepY; nz = 0;
      } else {
        z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; nx = 0; ny = 0; nz = -stepZ;
      }
      if (t > maxDist) break;
      if (y > this.h + 2) break;
      if (x < -2 || z < -2 || x > this.w + 2 || z > this.d + 2) break;
    }
    return null;
  }

  findSpawn() {
    for (let r = 0; r < 30; r++) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const x = Math.round(49 + Math.cos(ang) * r * 0.9);
        const z = Math.round(53 + Math.sin(ang) * r * 0.9);
        const top = this.top(x, z);
        if (top >= 17 && top <= 22) {
          // Prefer ground that is neither a prop nor a pool edge.
          if (this.get(x, top + 1, z) !== AIR || this.get(x, top + 2, z) !== AIR) continue;
          return { x: x + 0.5, y: top + 1.02, z: z + 0.5 };
        }
      }
    }
    return { x: 49.5, y: 24, z: 53.5 };
  }

  colorOf(id, x, y, z) {
    const base = TERRAIN_COLORS[id] ?? [1, 0, 1];
    const n = hash2(x * 31 + y * 7, z * 17 + y * 3);
    const v = 0.92 + n * 0.16;
    return [base[0] * v, base[1] * v, base[2] * v];
  }
}

export const COLORS = TERRAIN_COLORS;
