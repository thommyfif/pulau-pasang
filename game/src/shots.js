// ?shot=... stages a scene for the screenshots: real renders of the real game,
// never mock-ups.
import { OYSTER, CORAL, SHELL, GLAZE, BONE, TIDE_CYCLE, SEA_HIGH } from './config.js';

// A little stepped garden near the spawn terrace, so the tide pools always have
// an example of what a rimmed terrace looks like.
export function buildMoonpool(world, cx, cz) {
  const clearAbove = (x, z) => {
    const top = world.top(x, z);
    for (let y = top + 1; y < top + 8; y++) if (world.get(x, y, z) !== 0) world.set(x, y, z, 0);
  };
  let base = 99;
  for (let dz = -4; dz <= 4; dz++) {
    for (let dx = -4; dx <= 4; dx++) {
      const top = world.top(cx + dx, cz + dz);
      if (top < 9 || top > 13) return false;
      base = Math.min(base, top);
    }
  }
  for (let dz = -4; dz <= 4; dz++) {
    for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, z = cz + dz;
      const ring = Math.max(Math.abs(dx), Math.abs(dz));
      // Flatten the patch to one terrace level, then cut a shallow pool into it.
      for (let y = base + 1; y <= base + 5; y++) world.set(x, y, z, 0);
      world.set(x, base, z, ring <= 2 ? SHELL : world.get(x, base, z) || SHELL);
      if (ring <= 2) world.set(x, base - 1, z, SHELL);
      if (ring === 3) world.set(x, base + 1, z, Math.abs(dx) === 3 && Math.abs(dz) === 3 ? GLAZE : CORAL);
      if (ring === 4 && Math.abs(dx) === 4 && Math.abs(dz) === 4) {
        world.set(x, base + 1, z, BONE);
      }
    }
  }
  return true;
}

// Fill the moonpool with oysters right away (used by the staged scenes).
export function seedMoonpool(world, cx, cz) {
  for (let dz = -2; dz <= 2; dz++) {
    for (let dx = -2; dx <= 2; dx++) {
      const x = cx + dx, z = cz + dz;
      const top = world.top(x, z);
      if (world.get(x, top + 1, z) === 0) world.set(x, top + 1, z, OYSTER);
    }
  }
}

export function stageShot(name, ctx) {
  // shots.json names the three scenes by their role in the dossier; the scene
  // functions themselves are named for what they show. Accept both, so a
  // regenerated screenshot set never silently falls back to the title screen.
  const alias = { start: 'title', play: 'collect', end: 'lost' };
  const scene = alias[name] ?? name;
  const { world, player, maidens, state, particles, hud } = ctx;
  const center = { x: 49, z: 53 };
  const moon = findMoonpool(world);

  hud.showTitle(false);
  hud.showHud(true);
  hud.showEnd(false);
  hud.showResume(false);
  hud.setHint('', true);
  state.mode = 'playing';
  state.shot = scene;

  if (scene === 'title') {
    state.mode = 'title';
    state.clock = TIDE_CYCLE * 0.30;
    hud.showTitle(true);
    hud.showHud(false);
    // The island sits to the right of the title panel.
    return { pos: [center.x + 52, 33, center.z + 46], target: [center.x - 6, 18, center.z + 2], fov: 0.92 };
  }

  if (scene === 'collect') {
    state.clock = 4;
    state.score = 620;
    state.combo = 2.5;
    state.comboTimer = 4;
    state.pearls = 11;
    world.spawnOysters(undefined, 140);
    const m = moon || { x: 63, z: 41 };
    seedMoonpool(world, m.x, m.z);
    // Stand on the terrace above the beds: a wide view of the rims and pearls.
    const spot = flatNear(world, m.x + 3, m.z + 3, 11, 4);
    player.pos = [spot.x + 0.5, spot.y + 1.02, spot.z + 0.5];
    player.yaw = Math.PI * 0.72;
    player.pitch = -0.3;
    const top = world.top(m.x, m.z);
    return {
      pos: [m.x + 15, top + 7.5, m.z - 14],
      target: [m.x - 7, top + 3.5, m.z + 3],
      fov: 0.95,
    };
  }

  if (scene === 'flood') {
    state.clock = TIDE_CYCLE * 0.55; // just past high water
    state.score = 1180;
    state.combo = 3.0;
    state.comboTimer = 5;
    state.pearls = 21;
    state.kills = 2;
    const tide = SEA_HIGH;
    world.tide = tide;
    const m = moon || { x: 63, z: 41 };
    const top = world.top(m.x, m.z);
    const high = flatNear(world, m.x + 5, m.z + 8, 17, 3);
    const spot = { x: m.x + 3, z: m.z - 5 };
    player.pos = [spot.x + 0.5, Math.max(world.top(spot.x, spot.z) + 1, 16), spot.z + 0.5];
    player.yaw = Math.PI * 0.9;
    player.pitch = -0.16;
    // Skull maidens wading in the flooded terrace below.
    for (let i = 0; i < 5; i++) {
      const ang = -0.5 + i * 0.36;
      const x = Math.round(m.x + Math.sin(ang) * (3 + i * 0.9));
      const z = Math.round(m.z + Math.cos(ang) * (4 + i * 1.2));
      const y = Math.max(world.top(x, z) + 1, 13.9);
      maidens.list.push({
        id: 900 + i, pos: [x + 0.5, y, z + 0.5], vel: [0, 0, 0],
        yaw: Math.atan2(player.pos[0] - x, player.pos[2] - z),
        health: 3, alive: true, age: 2 + i, fade: 0, walk: i * 1.7,
        attackCooldown: 2, flash: 0, scale: 0.96 + i * 0.02, sinking: 0,
      });
      particles.spawnBurst(x + 0.5, y + 0.3, z + 0.5, [0.7, 0.92, 0.9], 8, { up: 1.6 });
    }
    const shoreward = { x: m.x - 2, z: m.z - 3 };
    return {
      pos: [high.x + 0.5, high.y + 2.2, high.z + 0.5],
      target: [shoreward.x, top + 4.4, shoreward.z],
      fov: 0.9,
    };
  }

  if (scene === 'lost') {
    state.clock = TIDE_CYCLE * 2.1;
    state.score = 1180;
    state.pearls = 19;
    state.kills = 3;
    state.mode = 'lost';
    hud.showEndScreen(false, { score: 1180, pearls: 19, kills: 3, tides: 2 }, state.best);
    const eye = [center.x + 10, 27, center.z + 14];
    return { pos: eye, target: [center.x, 14, center.z], fov: 0.95 };
  }

  // Unknown shot: just play.
  return null;
}

function flatNear(world, cx, cz, y, radius) {
  for (let r = 0; r < 24; r++) {
    for (let a = 0; a < 10; a++) {
      const ang = (a / 10) * Math.PI * 2;
      const x = Math.round(cx + Math.cos(ang) * r);
      const z = Math.round(cz + Math.sin(ang) * r);
      if (x < 3 || z < 3 || x > world.w - 4 || z > world.d - 4) continue;
      if (world.top(x, z) === y) return { x, z, y };
    }
  }
  return { x: cx, z: cz, y };
}

function findMoonpool(world) {
  if (world.moonpool) return world.moonpool;
  return { x: 63, z: 41 };
}
