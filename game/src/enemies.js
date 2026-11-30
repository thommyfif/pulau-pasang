// The Srikandi Tengkorak: skull shieldmaidens who ride the flood in and
// dissolve back into the sea when it ebbs; they are the island's other tenants.
import { SEA_HIGH, ENEMY } from './config.js';
import { MeshBuilder } from './model.js';
import { makeRng } from './rng.js';

const BONE = [0.88, 0.85, 0.76];
const BONE_DARK = [0.66, 0.63, 0.55];
const CORAL = [0.86, 0.40, 0.48];
const TEAL = [0.20, 0.72, 0.68];
const GOLD = [0.92, 0.74, 0.34];
const EYE = [0.55, 1.0, 0.92];

export class SkullMaidens {
  constructor(world, seed = 11) {
    this.world = world;
    this.list = [];
    this.rng = makeRng(seed || 11);
    this.spawnTimer = 3.5;
    this.nextId = 1;
    this.kills = 0;
    this.lowTideTimer = 0;
  }

  reset() {
    this.list.length = 0;
    this.spawnTimer = 3.5;
    this.kills = 0;
    this.lowTideTimer = 0;
  }

  canSpawn(tide) { return tide > 12.3; }

  spawn(player, tide) {
    const rng = this.rng;
    for (let attempt = 0; attempt < 30; attempt++) {
      const ang = rng() * Math.PI * 2;
      const dist = 13 + rng() * 11;
      const x = Math.round(player.pos[0] + Math.cos(ang) * dist);
      const z = Math.round(player.pos[2] + Math.sin(ang) * dist);
      if (x < 4 || z < 4 || x > this.world.w - 5 || z > this.world.d - 5) continue;
      const ground = this.world.groundTop(x, z);
      if (ground < 7 || ground > 14) continue;
      const foot = ground + 1;
      const wade = tide - foot;
      // They need real water around their shins, but not open ocean.
      if (wade < 0.5 || wade > 3.6) continue;
      if (this.world.solid(x, foot, z) || this.world.solid(x, foot + 1, z)) continue;
      this.list.push({
        id: this.nextId++,
        pos: [x + 0.5, foot, z + 0.5],
        vel: [0, 0, 0],
        yaw: Math.atan2(player.pos[0] - x, player.pos[2] - z),
        // The full flood sends the harder sisters; the early ones go down in
        // three chisel blows.
        health: tide > SEA_HIGH - 0.6 ? ENEMY.healthHigh : ENEMY.health,
        alive: true,
        age: 0,
        fade: 0,
        walk: rng() * 6,
        attackCooldown: 1.1 + rng() * 0.8,
        windup: 0,
        windupHit: false,
        flash: 0,
        stagger: 0,
        scale: 0.94 + rng() * 0.12,
        sinking: 0,
        retreating: false,
      });
      return true;
    }
    return false;
  }

  update(dt, player, tide, cb) {
    this.spawnTimer -= dt;
    const aliveCount = this.list.reduce((n, e) => n + (e.alive ? 1 : 0), 0);
    const maxAlive = tide > SEA_HIGH - 1 ? ENEMY.maxAlive : ENEMY.maxAlive - 2;
    if (this.spawnTimer <= 0 && this.canSpawn(tide) && aliveCount < maxAlive) {
      this.spawnTimer = tide > SEA_HIGH - 1 ? 2.8 : 4.2;
      if (this.spawn(player, tide) && cb.onSpawn) cb.onSpawn();
    }
    if (tide < 11.6) this.lowTideTimer += dt;
    else this.lowTideTimer = 0;

    for (const e of this.list) {
      if (!e.alive) {
        e.fade += dt;
        continue;
      }
      e.age += dt;
      e.flash = Math.max(0, e.flash - dt * 3.5);
      e.stagger = Math.max(0, e.stagger - dt);
      e.attackCooldown = Math.max(0, e.attackCooldown - dt);

      const dx = player.pos[0] - e.pos[0];
      const dz = player.pos[2] - e.pos[2];
      const dist = Math.hypot(dx, dz);
      const waterDepth = Math.max(0, tide - e.pos[1]);

      // The ebb calls them back to the deep. A maiden who has chased you across
      // the whole island, or outstayed her welcome, gives up the same way, so
      // the shallows never fill up with a conga line of stranded skeletons.
      const giveUp = dist > ENEMY.leash || e.age > ENEMY.ageLimit;
      if (this.lowTideTimer > 1.8 || tide < 11.2 || giveUp) {
        e.sinking += dt;
        e.retreating = true;
        e.pos[1] -= dt * 0.7;
        if (e.sinking > 0.8) {
          e.alive = false;
          e.fade = 0;
          if (cb.onRecede) cb.onRecede(e);
        }
        continue;
      }

      const targetYaw = Math.atan2(dx, dz);
      let dy = targetYaw - e.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      e.yaw += dy * Math.min(1, dt * 5);

      const slowed = e.windup > 0 || e.stagger > 0 || e.flash > 0.55;
      const speed = (waterDepth > 0.8 ? ENEMY.wade : ENEMY.walk) * (slowed ? 0.22 : 1);
      let mx = 0, mz = 0;
      if (dist > 1.15) {
        mx = (dx / (dist || 1)) * speed * dt;
        mz = (dz / (dist || 1)) * speed * dt;
      }
      e.walk += Math.hypot(mx, mz) * 3.6;

      const w = 0.34;
      const footY = e.pos[1];
      const blocked = (nx, nz, y = footY) => this.bodyBlocked(nx, y, nz, w);
      const tryMove = (nx, nz) => {
        if (!blocked(nx, nz)) { e.pos[0] = nx; e.pos[2] = nz; return true; }
        // Climb a one-block terrace step.
        if (!blocked(nx, nz, footY + 1.02)) {
          e.pos[1] = footY + 1.02;
          e.pos[0] = nx; e.pos[2] = nz;
          return true;
        }
        return false;
      };
      if (mx || mz) {
        const nx = e.pos[0] + mx, nz = e.pos[2] + mz;
        if (!tryMove(nx, nz)) {
          if (!tryMove(nx, e.pos[2])) {
            // Slide around the obstruction instead of grinding into it.
            const px = -dz / (dist || 1), pz = dx / (dist || 1);
            if (!tryMove(e.pos[0] + px * speed * dt, e.pos[2] + pz * speed * dt)) {
              tryMove(e.pos[0] - px * speed * dt, e.pos[2] - pz * speed * dt);
            }
          }
        }
      }

      // Gravity, with the sea holding them up while they wade (chest deep at most).
      const groundY = this.groundBelow(e.pos[0], e.pos[1], e.pos[2]);
      const waterY = tide - 1.3;
      const floorY = Math.max(groundY, waterY);
      if (e.pos[1] > floorY + 0.01) e.pos[1] = Math.max(floorY, e.pos[1] - dt * 9);
      else e.pos[1] = floorY;

      // Attack: a visible wind-up, then one blow. A wall between them stops it.
      if (e.windup > 0) {
        e.windup -= dt;
        if (e.windup <= 0 && !e.windupHit) {
          e.windupHit = true;
          if (dist < ENEMY.attackRange + 0.25 && Math.abs(player.pos[1] - e.pos[1]) < 2.2 && this.clearSwing(e, player)) {
            player.damage(tide > SEA_HIGH - 1 ? ENEMY.damageHigh : ENEMY.damage);
            if (cb.onAttack) cb.onAttack(e);
          }
        }
      } else if (dist < ENEMY.attackRange && Math.abs(player.pos[1] - e.pos[1]) < 2.1
        && e.attackCooldown <= 0 && this.clearSwing(e, player)) {
        e.windup = ENEMY.attackWindup;
        e.windupHit = false;
        e.attackCooldown = ENEMY.attackCooldown;
      }

      // Keep a little personal space so they never stand inside the camera.
      if (dist < 0.95 && Math.abs(player.pos[1] - e.pos[1]) < 2) {
        const push = 1.4 * dt;
        e.pos[0] -= dx * push; e.pos[2] -= dz * push;
      }
    }

    this.list = this.list.filter((e) => e.alive || e.fade < 0.9);
    if (this.list.length > 24) this.list.splice(0, this.list.length - 24);
  }

  // True when nothing solid sits between the maiden's chest and the player's.
  clearSwing(e, player) {
    const ox = e.pos[0], oy = e.pos[1] + 1.35, oz = e.pos[2];
    const tx = player.pos[0] - ox, ty = (player.pos[1] + 1.1) - oy, tz = player.pos[2] - oz;
    const len = Math.hypot(tx, ty, tz);
    if (len < 0.4) return true;
    const hit = this.world.raycast([ox, oy, oz], [tx / len, ty / len, tz / len], len - 0.2);
    return !hit;
  }

  bodyBlocked(x, y, z, w) {
    const minX = Math.floor(x - w), maxX = Math.floor(x + w);
    const minY = Math.floor(y + 0.1), maxY = Math.floor(y + 1.7);
    const minZ = Math.floor(z - w), maxZ = Math.floor(z + w);
    for (let yy = minY; yy <= maxY; yy++)
      for (let zz = minZ; zz <= maxZ; zz++)
        for (let xx = minX; xx <= maxX; xx++)
          if (this.world.solid(xx, yy, zz)) return true;
    return false;
  }

  groundBelow(x, y, z) {
    const bx = Math.floor(x), bz = Math.floor(z);
    for (let h = Math.floor(y + 0.6); h >= 0; h--) {
      if (this.world.solid(bx, h, bz)) return h + 1;
    }
    return 0;
  }

  // Nearest maiden along the player's aim, for the chisel swing.
  aimTarget(player) {
    const eye = player.eye;
    const f = player.forward();
    let best = null, bestT = 3.7;
    for (const e of this.list) {
      if (!e.alive) continue;
      const ox = e.pos[0] - eye[0], oy = e.pos[1] + 0.95 - eye[1], oz = e.pos[2] - eye[2];
      const t = ox * f[0] + oy * f[1] + oz * f[2];
      if (t < 0.2 || t > bestT) continue;
      const px = ox - f[0] * t, py = oy - f[1] * t, pz = oz - f[2] * t;
      if (Math.hypot(px, py, pz) < 1.0) { best = e; bestT = t; }
    }
    return best;
  }

  strike(enemy, cb) {
    if (!enemy || !enemy.alive) return false;
    enemy.health -= 1;
    enemy.flash = 1;
    enemy.stagger = 0.28;
    enemy.windup = 0;
    if (enemy.health <= 0) {
      enemy.alive = false;
      enemy.fade = 0;
      this.kills++;
      if (cb && cb.onKill) cb.onKill(enemy);
    } else if (cb && cb.onHit) cb.onHit(enemy);
    return true;
  }

  // Fresh vertices for one maiden, posed for this frame.
  buildMesh(e, time) {
    const s = e.scale * 1.14;
    const sway = Math.sin(e.walk) * 0.7;
    const b = new MeshBuilder(e.id * 31);
    const dead = !e.alive ? Math.max(0, 1 - e.fade) : 1;
    const flash = e.flash;
    const tint = (c) => [
      Math.min(1, c[0] * dead + flash * 0.5),
      Math.min(1, c[1] * dead + flash * 0.25),
      Math.min(1, c[2] * dead + flash * 0.2),
    ];
    const hipY = 0.99 * s;
    const legSwing = Math.sin(e.walk * 2.2) * 0.55;
    const attack = e.windup > 0 ? Math.sin((1 - e.windup / 0.45) * Math.PI) : 0;

    // Long bone legs, pivoting at the hips.
    for (const side of [-1, 1]) {
      b.box(side * 0.12 * s, hipY - 0.26 * s, 0, 0.105 * s, 0.52 * s, 0.105 * s, tint(BONE_DARK), {
        axis: 'x', angle: legSwing * side, pivot: [side * 0.12 * s, hipY, 0],
      });
      b.box(side * 0.12 * s, hipY - 0.63 * s, 0.01 * s, 0.09 * s, 0.46 * s, 0.09 * s, tint(BONE), {
        axis: 'x', angle: legSwing * side * 0.7, pivot: [side * 0.12 * s, hipY - 0.5 * s, 0],
      });
      b.box(side * 0.12 * s, hipY - 0.85 * s, 0.045 * s, 0.15 * s, 0.10 * s, 0.26 * s, tint(BONE_DARK), {
        axis: 'x', angle: legSwing * side * 0.4, pivot: [side * 0.12 * s, hipY, 0],
      });
    }
    // Pelvis: the wide hip of a shieldmaiden, ringed with coral plates.
    b.box(0, hipY, 0, 0.34 * s, 0.15 * s, 0.22 * s, tint(BONE));
    b.box(0, hipY + 0.09 * s, 0, 0.24 * s, 0.10 * s, 0.18 * s, tint(BONE_DARK));
    for (const side of [-1, 1]) {
      b.box(side * 0.22 * s, hipY + 0.02 * s, 0, 0.07 * s, 0.22 * s, 0.20 * s, tint(CORAL),
        { axis: 'z', angle: side * 0.18, pivot: [side * 0.17 * s, hipY, 0] });
    }
    // Spine and rib cage.
    b.box(0, hipY + 0.28 * s, -0.01 * s, 0.07 * s, 0.30 * s, 0.07 * s, tint(BONE_DARK));
    for (let r = 0; r < 3; r++) {
      const w = (0.34 - r * 0.035) * s;
      b.box(0, hipY + 0.20 * s + r * 0.11 * s, 0, w, 0.05 * s, 0.20 * s, tint(BONE));
    }
    // Collarbone and shoulders.
    const shoulderY = hipY + 0.56 * s;
    b.box(0, shoulderY, 0, 0.40 * s, 0.055 * s, 0.12 * s, tint(BONE));
    b.box(0, shoulderY + 0.07 * s, 0, 0.07 * s, 0.12 * s, 0.07 * s, tint(BONE_DARK));
    const armSwing = Math.sin(e.walk * 2.2 + Math.PI) * 0.45;
    for (const side of [-1, 1]) {
      // Coral pauldron, then upper arm, forearm and hand.
      b.box(side * 0.24 * s, shoulderY + 0.015 * s, 0, 0.19 * s, 0.11 * s, 0.21 * s, tint(CORAL));
      b.box(side * 0.26 * s, shoulderY - 0.22 * s, 0, 0.075 * s, 0.34 * s, 0.075 * s, tint(BONE),
        { axis: 'x', angle: armSwing * side + (side > 0 ? attack * 0.7 : 0), pivot: [side * 0.24 * s, shoulderY, 0] });
      b.box(side * 0.26 * s, shoulderY - 0.44 * s, 0.01 * s, 0.065 * s, 0.26 * s, 0.065 * s, tint(BONE_DARK),
        { axis: 'x', angle: armSwing * side + (side > 0 ? attack * 0.7 : 0), pivot: [side * 0.24 * s, shoulderY, 0] });
      b.box(side * 0.26 * s, shoulderY - 0.58 * s, 0.02 * s, 0.075 * s, 0.10 * s, 0.09 * s, tint(BONE),
        { axis: 'x', angle: armSwing * side + (side > 0 ? attack * 0.7 : 0), pivot: [side * 0.24 * s, shoulderY, 0] });
    }
    // Round shield on her left arm: teal boss, bone rim.
    b.box(-0.33 * s, shoulderY - 0.34 * s, 0.08 * s, 0.05 * s, 0.38 * s, 0.38 * s, tint(TEAL),
      { axis: 'x', angle: armSwing, pivot: [-0.24 * s, shoulderY, 0] });
    b.box(-0.35 * s, shoulderY - 0.34 * s, 0.08 * s, 0.03 * s, 0.13 * s, 0.13 * s, tint(BONE),
      { axis: 'x', angle: armSwing, pivot: [-0.24 * s, shoulderY, 0] });
    // Skull, jaw and the crown of shells.
    const skullY = shoulderY + 0.20 * s;
    b.box(0, skullY, 0.005 * s, 0.185 * s, 0.19 * s, 0.185 * s, tint(BONE));
    b.box(0, skullY - 0.115 * s, 0.03 * s, 0.14 * s, 0.065 * s, 0.15 * s, tint(BONE_DARK));
    b.box(-0.045 * s, skullY + 0.005 * s, 0.1 * s, 0.055 * s, 0.05 * s, 0.02 * s, [0.02, 0.05, 0.05]);
    b.box(0.045 * s, skullY + 0.005 * s, 0.1 * s, 0.055 * s, 0.05 * s, 0.02 * s, [0.02, 0.05, 0.05]);
    b.box(-0.045 * s, skullY + 0.005 * s, 0.105 * s, 0.028 * s, 0.028 * s, 0.02 * s, EYE);
    b.box(0.045 * s, skullY + 0.005 * s, 0.105 * s, 0.028 * s, 0.028 * s, 0.02 * s, EYE);
    // Three shell horns crown the skull: a gold one and two coloured fins. A
    // tapered spike reads far better in silhouette than three flat blocks.
    for (let i = -1; i <= 1; i++) {
      b.pyramid(i * 0.075 * s, skullY + 0.09 * s, -0.015 * s,
        0.052 * s, (i === 0 ? 0.14 : 0.10) * s, 0.052 * s,
        tint(i === 0 ? GOLD : (i < 0 ? CORAL : TEAL)),
        { axis: 'z', angle: i * 0.28, pivot: [i * 0.075 * s, skullY + 0.09 * s, 0] });
    }
    // Sea-silk sash at her waist, and the veil behind the skull.
    const sashSwing = Math.sin(time * 1.6 + e.id) * 0.14 + sway * 0.05;
    for (let i = 0; i < 3; i++) {
      b.box(-0.12 * s + i * 0.12 * s, hipY - 0.18 * s, 0.10 * s, 0.09 * s, 0.42 * s, 0.03 * s,
        tint(i === 1 ? TEAL : CORAL), { axis: 'x', angle: -0.1 + sashSwing, pivot: [-0.12 * s + i * 0.12 * s, hipY, 0.1 * s] }, 0.02);
    }
    const veilAngle = 0.25 + Math.sin(time * 1.8 + e.id) * 0.18 + sway * 0.1;
    for (let i = 0; i < 3; i++) {
      b.box(0, skullY - 0.14 * s - i * 0.11 * s, -0.12 * s - i * 0.015 * s,
        (0.24 - i * 0.03) * s, 0.12 * s, 0.025 * s, tint(i % 2 ? TEAL : CORAL),
        { axis: 'x', angle: veilAngle, pivot: [0, skullY + 0.06 * s, -0.08 * s] }, 0.02);
    }
    // Her spear, held high, and brought down when she strikes.
    const spearAngle = -0.42 + Math.sin(time * 1.4 + e.id) * 0.04 - attack * 1.15;
    b.box(0.30 * s, shoulderY - 0.52 * s, 0.11 * s, 0.032 * s, 1.85 * s, 0.032 * s, tint(BONE_DARK),
      { axis: 'x', angle: spearAngle, pivot: [0.30 * s, shoulderY - 0.1 * s, 0] });
    b.box(0.30 * s, shoulderY + 0.30 * s, 0.24 * s, 0.035 * s, 0.22 * s, 0.07 * s, tint(BONE),
      { axis: 'x', angle: spearAngle, pivot: [0.30 * s, shoulderY - 0.1 * s, 0] });
    b.box(0.30 * s, shoulderY + 0.18 * s, 0.30 * s, 0.04 * s, 0.10 * s, 0.06 * s, tint(GOLD),
      { axis: 'x', angle: spearAngle, pivot: [0.30 * s, shoulderY - 0.1 * s, 0] });

    return b.vertices;
  }

  models(time) {
    const out = [];
    for (const e of this.list) {
      if (!e.alive && e.fade > 0.9) continue;
      const sink = e.alive ? 0 : e.fade * 0.8;
      const m = new Float32Array(16);
      const c = Math.cos(e.yaw), s = Math.sin(e.yaw);
      m[0] = c; m[2] = -s; m[5] = 1; m[8] = s; m[10] = c;
      m[12] = e.pos[0]; m[13] = e.pos[1] - sink; m[14] = e.pos[2];
      m[15] = 1;
      out.push({ vertices: this.buildMesh(e, time), matrix: m });
    }
    return out;
  }
}

export { BONE as SKULL_BONE, CORAL as SKULL_CORAL };
