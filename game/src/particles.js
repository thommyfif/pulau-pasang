// Loose bits of the island: chips when a block breaks, spray at the waterline,
// bone dust when a maiden falls, and pearl dust that drifts on the tide.
export class Particles {
  constructor(max = 1100) {
    this.list = [];
    this.max = max;
    // Renderer-facing objects are pooled: a busy mining frame should not
    // allocate a thousand objects just to hand them to the GPU.
    this.pool = [];
    this.output = [];
  }

  push(p) {
    if (this.list.length >= this.max) this.list.shift();
    this.list.push(p);
  }

  spawnBurst(x, y, z, color, count = 10, opts = {}) {
    const spread = opts.spread ?? 2.6;
    const up = opts.up ?? 2.4;
    const size = opts.size ?? 0.7;
    for (let i = 0; i < count; i++) {
      const life = 0.35 + Math.random() * (opts.life ?? 0.7);
      this.push({
        x: x + (Math.random() - 0.5) * size,
        y: y + Math.random() * size,
        z: z + (Math.random() - 0.5) * size,
        vx: (Math.random() - 0.5) * spread,
        vy: Math.random() * up + 0.4,
        vz: (Math.random() - 0.5) * spread,
        r: color[0], g: color[1], b: color[2],
        size: opts.particleSize ?? 0.11,
        life, maxLife: life,
        gravity: opts.gravity ?? 16,
        drag: opts.drag ?? 0.6,
        kind: opts.kind ?? 'chip',
      });
    }
  }

  // Ring of droplets where a body breaks the tide.
  spawnSplash(x, y, z, tide, count = 14) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const r = 0.25 + Math.random() * 0.6;
      const life = 0.4 + Math.random() * 0.5;
      this.push({
        x: x + Math.cos(ang) * r,
        y: tide + 0.04,
        z: z + Math.sin(ang) * r,
        vx: Math.cos(ang) * (1.2 + Math.random() * 2.2),
        vy: 1.6 + Math.random() * 2.6,
        vz: Math.sin(ang) * (1.2 + Math.random() * 2.2),
        r: 0.86, g: 0.96, b: 0.94,
        size: 0.07 + Math.random() * 0.05,
        life, maxLife: life,
        gravity: 15,
        drag: 0.5,
        kind: 'spray',
      });
    }
    // A few bubbles that rise and pop at the surface.
    for (let i = 0; i < Math.ceil(count / 3); i++) {
      const life = 0.9 + Math.random() * 1.2;
      this.push({
        x: x + (Math.random() - 0.5) * 0.9,
        y: y + 0.1,
        z: z + (Math.random() - 0.5) * 0.9,
        vx: (Math.random() - 0.5) * 0.25,
        vy: 0.6 + Math.random() * 0.6,
        vz: (Math.random() - 0.5) * 0.25,
        r: 0.66, g: 0.90, b: 0.92,
        size: 0.06 + Math.random() * 0.05,
        life, maxLife: life,
        gravity: -0.4,
        drag: 0.9,
        kind: 'bubble',
      });
    }
  }

  // Waterline foam when the player wades.
  spawnWake(x, z, tide) {
    if (this.list.length >= this.max) return;
    const life = 0.35 + Math.random() * 0.3;
    this.push({
      x: x + (Math.random() - 0.5) * 0.5,
      y: tide + 0.02,
      z: z + (Math.random() - 0.5) * 0.5,
      vx: (Math.random() - 0.5) * 0.5,
      vy: 0.2,
      vz: (Math.random() - 0.5) * 0.5,
      r: 0.92, g: 0.98, b: 0.95,
      size: 0.05,
      life, maxLife: life,
      gravity: 0,
      drag: 0.4,
      kind: 'spray',
    });
  }

  update(dt, tide = -999) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.life -= dt;
      if (p.life <= 0) { this.list.splice(i, 1); continue; }
      p.vy -= p.gravity * dt;
      p.vx *= Math.pow(p.drag, dt);
      p.vz *= Math.pow(p.drag, dt);
      // A faint onshore drift keeps spray and pearl dust alive instead of
      // falling perfectly straight.
      p.vx += Math.sin(p.life * 2.3 + p.z * 0.4) * 0.12 * dt;
      p.vz += Math.cos(p.life * 1.7 + p.x * 0.35) * 0.10 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      if (p.kind === 'bubble' && p.y > tide) { this.list.splice(i, 1); continue; }
      if (p.kind !== 'bubble' && p.kind !== 'spray' && tide > -900 && p.y < tide - 0.02) {
        // A chip that falls in the sea disappears with a tiny plip.
        this.list.splice(i, 1);
      }
    }
  }

  clear() {
    this.list.length = 0;
    this.output.length = 0;
  }

  // Renderer wants a flat list with a size that shrinks as the bit fades. The
  // objects are reused in place; only the visible prefix of the pool is returned.
  renderList() {
    const out = this.output;
    for (let i = 0; i < this.list.length; i++) {
      const p = this.list[i];
      let o = this.pool[i];
      if (!o) { o = {}; this.pool[i] = o; }
      o.x = p.x; o.y = p.y; o.z = p.z;
      o.r = p.r; o.g = p.g; o.b = p.b;
      o.size = p.size * (0.45 + 0.55 * (p.life / p.maxLife));
      out[i] = o;
    }
    out.length = this.list.length;
    return out;
  }
}
