// First-person movement, collision, breath, fall damage and the chisel's
// mining reach.
import { PLAYER, AIR } from './config.js';

export class Player {
  constructor(world) {
    const spawn = world.findSpawn();
    this.world = world;
    this.pos = [spawn.x, spawn.y, spawn.z];
    this.vel = [0, 0, 0];
    this.yaw = Math.PI * 0.25;
    this.pitch = -0.12;
    this.health = PLAYER.maxHealth;
    this.breath = PLAYER.maxBreath;
    this.onGround = false;
    this.inWater = false;
    this.wading = false;
    this.headUnder = false;
    this.bob = 0;
    this.swing = 0;
    this.hurtFlash = 0;
    this.alive = true;
    this.stepDistance = 0;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.stepCooldown = 0;
    this.wasOnGround = true;
    this.prevJump = false;
    this.sprinting = false;
    this.lastImpact = 0;
  }

  get eye() {
    return [this.pos[0], this.pos[1] + PLAYER.eye, this.pos[2]];
  }

  forward() {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    return [sy * cp, sp, cy * cp];
  }

  // Does the player's box overlap a solid cell with the feet at (nx, ny, nz)?
  // Cells are half-open [y, y+1), so standing exactly on a block is not a hit.
  collide(nx, ny, nz) {
    const w = PLAYER.width / 2;
    const minX = Math.floor(nx - w), maxX = Math.floor(nx + w);
    const minY = Math.floor(ny + 1e-5), maxY = Math.floor(ny + PLAYER.height - 1e-5);
    const minZ = Math.floor(nz - w), maxZ = Math.floor(nz + w);
    for (let y = minY; y <= maxY; y++) {
      for (let z = minZ; z <= maxZ; z++) {
        for (let x = minX; x <= maxX; x++) {
          if (this.world.solid(x, y, z)) return true;
        }
      }
    }
    return false;
  }

  update(dt, input, tide, bounds) {
    if (!this.alive) return {};
    // Water is a property of the column, not just its height: a dry cave under
    // the island stays dry even at high tide.
    const depth = this.world.waterDepth(this.pos[0], this.pos[2], tide);
    const feetInWater = depth > 0.03 && this.pos[1] < tide - 0.03;
    const wasWater = this.inWater;
    const wasWading = this.wading;
    const wasOnGround = this.onGround;
    // Ankle-to-waist water is waded (you keep your footing and your jump); only
    // knee-deep water is swum. This keeps the shallow shelves playable instead
    // of turning them into a slow-motion trap.
    this.inWater = feetInWater && depth > PLAYER.wadeDepth;
    this.wading = feetInWater && !this.inWater;
    this.headUnder = feetInWater && tide - (this.pos[1] + PLAYER.eye) > 0.12;

    let fwd = (input.forward ? 1 : 0) - (input.back ? 1 : 0);
    let strafe = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    const len = Math.hypot(fwd, strafe) || 1;
    fwd /= len; strafe /= len;

    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const dirX = fwd * sy + strafe * cy;
    const dirZ = fwd * cy - strafe * sy;

    this.sprinting = !!input.sprint && !this.inWater && !this.wading && (fwd !== 0 || strafe !== 0);
    const speed = this.inWater ? PLAYER.swim
      : this.wading ? PLAYER.wade
        : (input.sprint ? PLAYER.sprint : PLAYER.walk);
    const accel = this.inWater ? 8 : (this.wading ? 11 : (this.onGround ? 16 : 6));
    this.vel[0] += (dirX * speed - this.vel[0]) * Math.min(1, accel * dt);
    this.vel[2] += (dirZ * speed - this.vel[2]) * Math.min(1, accel * dt);
    if (this.wading) {
      // The water drags at every step but keeps the current you came in with.
      const drag = Math.pow(0.55, dt);
      this.vel[0] *= drag;
      this.vel[2] *= drag;
    }

    // Jump buffering: a press just before landing still jumps. The buffer ticks
    // down even after the key is released, so a quick tap is never erased.
    if (input.jump && !this.prevJump) this.jumpBuffer = 0.14;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    this.prevJump = !!input.jump;
    this.coyote = this.onGround ? 0.11 : Math.max(0, this.coyote - dt);
    this.stepCooldown = Math.max(0, this.stepCooldown - dt);

    if (this.inWater) {
      // Swimming: gentle buoyancy, strong drag and a deliberate push upward.
      this.vel[1] += (input.jump || this.headUnder ? 7.4 : -1.6) * dt;
      this.vel[1] *= Math.pow(0.16, dt);
      this.vel[0] *= Math.pow(0.62, dt);
      this.vel[2] *= Math.pow(0.62, dt);
      this.vel[1] = Math.max(-5.2, Math.min(4.4, this.vel[1]));
    } else {
      this.vel[1] -= PLAYER.gravity * dt;
      if (this.jumpBuffer > 0 && (this.onGround || this.coyote > 0)) {
        this.vel[1] = PLAYER.jump;
        this.jumpBuffer = 0;
        this.coyote = 0;
        this.onGround = false;
      }
      if (this.vel[1] < -28) this.vel[1] = -28;
    }

    // Move one axis at a time so a blocked step never eats the other axis. A
    // one-block ledge is climbed automatically while walking.
    let stepped = false;
    const moveAxis = (dx, dz) => {
      const nx = this.pos[0] + dx, nz = this.pos[2] + dz;
      if (!this.collide(nx, this.pos[1], nz)) {
        this.pos[0] = nx; this.pos[2] = nz;
        return true;
      }
      // Never climb with the head against a ceiling: that wedges the body.
      if (this.stepCooldown <= 0 && (this.onGround || this.inWater || this.wading)) {
        const sy = this.pos[1] + PLAYER.stepHeight;
        if (!this.collide(nx, sy, nz) && !this.collide(nx, sy + 0.02, nz)) {
          this.pos[1] = sy;
          this.pos[0] = nx; this.pos[2] = nz;
          this.stepCooldown = 0.16;
          stepped = true;
          return true;
        }
      }
      return false;
    };
    if (!moveAxis(this.vel[0] * dt, 0)) this.vel[0] = 0;
    if (!moveAxis(0, this.vel[2] * dt)) this.vel[2] = 0;

    // Vertical move and ground/ceiling resolution.
    const ny = this.pos[1] + this.vel[1] * dt;
    const falling = this.vel[1] < 0;
    let justLanded = false;
    if (!this.collide(this.pos[0], ny, this.pos[2])) {
      this.pos[1] = ny;
      this.onGround = false;
    } else {
      if (falling) {
        this.pos[1] = Math.floor(ny + 1e-4) + 1;
        this.onGround = true;
        justLanded = true;
        this.lastImpact = -this.vel[1];
      } else if (this.vel[1] > 0) {
        // Head room: stop the rise but keep the feet where they are.
        this.pos[1] = Math.floor(ny + PLAYER.height) - PLAYER.height - 1e-4;
      }
      this.vel[1] = 0;
    }
    if (!this.onGround && this.vel[1] <= 0 && this.collide(this.pos[0], this.pos[1] - 0.03, this.pos[2])) {
      this.onGround = true;
    }

    // A hard landing hurts; a plunge into the sea does not.
    if (justLanded && !this.inWater && this.lastImpact > PLAYER.fallSafe) {
      this.damage((this.lastImpact - PLAYER.fallSafe) * PLAYER.fallDamage);
    }
    if (justLanded) this.lastImpact = 0;

    if (this.pos[1] < -8) { this.health = 0; this.alive = false; }
    this.pos[0] = Math.max(1, Math.min(bounds.w - 1, this.pos[0]));
    this.pos[2] = Math.max(1, Math.min(bounds.d - 1, this.pos[2]));

    // Breath, and a calm heart above the waterline.
    let drowning = false;
    if (this.headUnder) {
      this.breath = Math.max(0, this.breath - 13 * dt);
      if (this.breath <= 0) { this.damage(10 * dt); drowning = true; }
    } else {
      this.breath = Math.min(PLAYER.maxBreath, this.breath + 28 * dt);
    }
    if (!this.headUnder && this.health > 0) this.health = Math.min(PLAYER.maxHealth, this.health + PLAYER.regen * dt);
    this.hurtFlash = Math.max(0, this.hurtFlash - dt * 2.4);

    const hspeed = Math.hypot(this.vel[0], this.vel[2]);
    let footstep = false;
    if (this.onGround && hspeed > 0.3) {
      this.bob += dt * hspeed * 1.85;
      this.stepDistance += hspeed * dt;
      if (this.stepDistance > (this.sprinting ? 2.6 : 2.1)) { this.stepDistance = 0; footstep = true; }
    } else {
      this.bob += dt * 0.7;
    }
    this.swing = Math.max(0, this.swing - dt * 4.5);

    const result = {
      footstep,
      stepped,
      landed: justLanded && !wasOnGround,
      // Entering water, a hard plunge, or simply walking a shallow shelf all
      // throw spray; main.js turns each into particles and a sound.
      splashed: (this.inWater && !wasWater) || (this.inWater && Math.abs(this.vel[1]) > 4),
      waded: this.wading && (!wasWading || footstep),
      wading: this.wading,
      drowning,
      health: this.health,
    };
    this.wasOnGround = this.onGround;
    return result;
  }

  damage(amount) {
    if (!this.alive || amount <= 0) return false;
    this.health = Math.max(0, this.health - amount);
    this.hurtFlash = Math.max(this.hurtFlash, Math.min(1, amount / 12));
    if (this.health <= 0) this.alive = false;
    return true;
  }

  // Block under the crosshair, or null.
  target() {
    const eye = this.eye;
    const f = this.forward();
    return this.world.raycast(eye, [f[0], f[1], f[2]], PLAYER.reach);
  }

  placeTarget(hit) {
    if (!hit) return null;
    const x = hit.x + hit.normal[0], y = hit.y + hit.normal[1], z = hit.z + hit.normal[2];
    if (y < 0 || y >= this.world.h) return null;
    if (!this.world.inside(x, y, z)) return null;
    if (this.world.get(x, y, z) !== AIR) return null;
    // Never place a block inside the player's own body.
    const w = PLAYER.width / 2 + 0.02;
    const px = this.pos[0], py = this.pos[1], pz = this.pos[2];
    const overlaps = px + w > x && px - w < x + 1 && pz + w > z && pz - w < z + 1
      && py + PLAYER.height > y && py < y + 1;
    return overlaps ? null : { x, y, z };
  }
}
