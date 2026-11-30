// PULAU PASANG — Isle of the Skull Tide.
// Boots the island, runs the tide clock, input and the game loop.
import {
  SEA_LOW, SEA_HIGH, TIDE_CYCLE, TIDE_CYCLES_TO_WIN, SCORE_TARGET, SCORE,
  SWELL_SECONDS, SWELL_RISE, PLAYER, BLOCKS, HOTBAR, OYSTER, WEED, AIR,
} from './config.js';
import { World, COLORS } from './world.js';
import { Renderer } from './renderer.js';
import { Player } from './player.js';
import { SkullMaidens } from './enemies.js';
import { Particles } from './particles.js';
import { AudioEngine } from './audio.js';
import { HUD } from './hud.js';
import { MeshBuilder } from './model.js';
import { buildChunkMesh } from './mesher.js';
import { perspective, lookAt, multiply, translation, rotationY, rotationX } from './mat4.js';
import { buildMoonpool, stageShot } from './shots.js';

const params = new URLSearchParams(location.search);
const seedParam = Number(params.get('seed'));
const seed = Number.isFinite(seedParam) && seedParam > 0 ? Math.floor(seedParam) : 7;
const shot = params.get('shot');

const canvas = document.getElementById('game');
const world = new World(seed);
const renderer = new Renderer(canvas);
const player = new Player(world);
const maidens = new SkullMaidens(world, seed * 3 + 11);
const particles = new Particles();
const audio = new AudioEngine();
const hud = new HUD();

// The old moonpool: a small worked terrace near the middle of the island that shows
// what a rimmed pool is worth.
const moon = placeMoonpool(world);
if (moon) world.moonpool = moon;

const bestScore = (() => {
  try { return Number(localStorage.getItem('pulau-pasang-best')) || 0; } catch { return 0; }
})();

const state = {
  mode: 'title',
  clock: 0,
  renderTime: 0,
  tide: SEA_LOW,
  tideLabel: 'Slack Low',
  prevPhase: '',
  score: 0,
  pearls: 0,
  kills: 0,
  combo: 1,
  comboTimer: 0,
  best: bestScore,
  selected: HOTBAR[0],
  hit: null,
  hoverEnemy: null,
  camOverride: null,
  swell: false,
  swellProgress: 0,
  paused: false,
  started: false,
  strikeCooldown: 0,
  placeCooldown: 0,
  mining: { key: null, progress: 0 },
  shot,
  frames: 0,
};

const keys = { forward: false, back: false, left: false, right: false, jump: false, sprint: false };
const mouse = [false, false];
let waterDirty = true;
let lastWaterTide = -999;

hud.setBest(state.best);
hud.el.seedLabel.textContent = String(seed);
hud.showHud(false);

// ---------------------------------------------------------------------------
// world setup
// ---------------------------------------------------------------------------
function placeMoonpool(w) {
  // Find a 9x9 patch of low terrace near the south-east of the main island.
  let bestSpot = null, bestDist = Infinity;
  for (let z = 26; z < 74; z += 2) {
    for (let x = 26; x < 74; x += 2) {
      const t = w.top(x, z);
      if (t < 11 || t > 12) continue;
      let ok = true;
      for (let dz = -4; dz <= 4 && ok; dz += 2) {
        for (let dx = -4; dx <= 4 && ok; dx += 2) {
          const tt = w.top(x + dx, z + dz);
          if (tt < 10 || tt > 13) ok = false;
        }
      }
      if (!ok) continue;
      const d = Math.hypot(x - 63, z - 41);
      if (d < bestDist) { bestDist = d; bestSpot = { x, z }; }
    }
  }
  if (bestSpot && buildMoonpool(w, bestSpot.x, bestSpot.z)) return bestSpot;
  return null;
}

function rebuildMeshes() {
  for (const key of world.dirty) {
    const comma = key.indexOf(',');
    const cx = Number(key.slice(0, comma));
    const cz = Number(key.slice(comma + 1));
    const mesh = buildChunkMesh(world, cx, cz, COLORS);
    renderer.uploadChunk(cx, cz, mesh.data);
  }
  world.dirty.clear();
  waterDirty = true;
}

// ---------------------------------------------------------------------------
// tide clock
// ---------------------------------------------------------------------------
function swellStart() { return TIDE_CYCLES_TO_WIN * TIDE_CYCLE; }

function syncTide() {
  const start = swellStart();
  if (state.clock >= start) {
    state.swell = true;
    const t = Math.min(1, (state.clock - start) / SWELL_SECONDS);
    state.swellProgress = t;
    state.tide = SEA_HIGH + SWELL_RISE * t * t;
    state.tideLabel = t >= 1 ? 'The island drowns' : 'The great swell';
    return;
  }
  state.swell = false;
  state.swellProgress = 0;
  state.tide = world.tideLevelAt(state.clock);
  const phase = world.tidePhaseAt(state.clock);
  state.tideLabel = phase.label;
}

function handleTideEvents() {
  if (state.swell) return;
  const label = state.tideLabel;
  if (state.prevPhase && label !== state.prevPhase) {
    if (label === 'Flooding') {
      // Low slack has just passed: the beds are exposed.
      const n = world.spawnOysters(undefined, 110);
      if (n > 0) hud.toast(`Low slack — ${n} pearl oysters bare themselves`, 'pearl');
      audio.ebb();
    } else if (label === 'Ebbing') {
      const n = world.clearOysters();
      if (n > 0) hud.toast('The flood takes the open beds with it', 'danger');
      audio.tideRise();
    } else if (label === 'Slack High') {
      hud.toast('High water — the Srikandi walk', 'danger');
      audio.scream();
      audio.bell();
    }
  }
  state.prevPhase = label;
}

// ---------------------------------------------------------------------------
// scoring & interaction
// ---------------------------------------------------------------------------
function addScore(base, label) {
  state.comboTimer = SCORE.comboWindow;
  const gain = Math.round(base * state.combo);
  state.score += gain;
  if (state.combo < SCORE.comboMax) state.combo = Math.min(SCORE.comboMax, state.combo + SCORE.comboStep);
  if (label) hud.toast(`${label} +${gain}`, 'pearl');
  // Show a new best the moment it happens; it is written to storage at the end
  // of the run so a reload cannot leave a half-run record behind.
  if (state.score > state.best) {
    state.best = state.score;
    hud.setBest(state.best);
  }
  return gain;
}

function breakBlock(hit) {
  const id = world.get(hit.x, hit.y, hit.z);
  if (id === AIR) return;
  const block = BLOCKS[id];
  const color = world.colorOf(id, hit.x, hit.y, hit.z);
  const cx = hit.x + 0.5, cy = hit.y + 0.5, cz = hit.z + 0.5;

  let oyster = null;
  if (id === OYSTER) oyster = world.oysterValue(hit.x, hit.z);

  world.set(hit.x, hit.y, hit.z, AIR);
  particles.spawnBurst(cx, cy, cz, color, id === OYSTER ? 18 : 9, { size: 0.8, spread: 3, up: 3 });
  audio.mine(id);

  if (id === OYSTER) {
    state.pearls++;
    const far = Math.hypot(hit.x - 49, hit.z - 53) > 34 ? 1.6 : 1;
    const base = oyster.value * far;
    const gain = addScore(base, oyster.rims > 0 ? `Rimmed pearl (${oyster.rims} rim${oyster.rims > 1 ? 's' : ''})` : 'Pearl');
    audio.pearl(state.combo);
    if (gain > 150) hud.toast('A fortune from the terraces!', 'pearl');
    // A little extra spray of pearl dust.
    particles.spawnBurst(cx, cy + 0.3, cz, [0.72, 1, 0.95], 10, { spread: 2.2, up: 3.4, particleSize: 0.07 });
  } else if (id === WEED) {
    addScore(SCORE.weed);
    audio.mine(id);
  }
}

function placeBlock() {
  const hit = player.target();
  const target = player.placeTarget(hit);
  if (!target) return;
  const id = state.selected;
  if (!world.set(target.x, target.y, target.z, id)) return;
  const color = world.colorOf(id, target.x, target.y, target.z);
  particles.spawnBurst(target.x + 0.5, target.y + 0.5, target.z + 0.5, color, 5, { size: 0.5, spread: 1.4, up: 1.6 });
  audio.place();
  if (BLOCKS[id].erodes && target.y + 1 <= state.tide) {
    hud.toast('Soft silt under the tide will not last', 'danger');
  }
}

function onEnemyKill(enemy) {
  state.kills++;
  addScore(SCORE.skull, 'Srikandi felled');
  particles.spawnBurst(enemy.pos[0], enemy.pos[1] + 1.1, enemy.pos[2], [0.9, 0.87, 0.76], 26, { spread: 4, up: 4, gravity: 12 });
  particles.spawnBurst(enemy.pos[0], enemy.pos[1] + 1.2, enemy.pos[2], [0.4, 0.9, 0.85], 10, { spread: 3, up: 3 });
  audio.kill();
}

function updateInteraction(dt) {
  state.strikeCooldown = Math.max(0, state.strikeCooldown - dt);
  state.placeCooldown = Math.max(0, state.placeCooldown - dt);
  let enemy = maidens.aimTarget(player);
  // No stabbing through a terrace wall: the same line-of-sight rule the
  // maiden's own swing uses applies to the chisel.
  if (enemy && !maidens.clearSwing(enemy, player)) enemy = null;
  state.hoverEnemy = enemy;
  state.hit = enemy ? null : player.target();

  if (mouse[0]) {
    if (enemy) {
      state.mining.key = null;
      if (state.strikeCooldown <= 0) {
        state.strikeCooldown = 0.36;
        player.swing = 1;
        audio.chisel();
        maidens.strike(enemy, {
          onKill: onEnemyKill,
          onHit: (e) => {
            particles.spawnBurst(e.pos[0], e.pos[1] + 1.3, e.pos[2], [0.95, 0.9, 0.8], 6, { spread: 2, up: 2 });
          },
        });
      }
    } else if (state.hit) {
      const hit = state.hit;
      const key = `${hit.x},${hit.y},${hit.z}`;
      if (state.mining.key !== key) { state.mining.key = key; state.mining.progress = 0; }
      const id = world.get(hit.x, hit.y, hit.z);
      // `hard` is already in seconds: a shell gives in a fifth of a second, a
      // basalt block takes half a second of held chisel. The old 0.55 factor
      // made every block, even basalt, pop almost instantly.
      const hardness = Math.max(0.06, BLOCKS[id]?.hard ?? 0.3);
      state.mining.progress += dt / hardness;
      player.swing = Math.min(1, player.swing + dt * 6);
      if (Math.random() < dt * 16) {
        const color = world.colorOf(id, hit.x, hit.y, hit.z);
        particles.spawnBurst(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5, color, 2, { spread: 1.4, up: 1.4, size: 0.4 });
      }
      if (state.mining.progress >= 1) {
        breakBlock(hit);
        state.mining.progress = 0;
        state.mining.key = null;
      }
    } else {
      state.mining.key = null;
    }
  } else {
    state.mining.key = null;
  }

  if (mouse[1] && state.placeCooldown <= 0) {
    placeBlock();
    state.placeCooldown = 0.17;
    player.swing = 0.45;
  }
}

// ---------------------------------------------------------------------------
// per-frame game logic
// ---------------------------------------------------------------------------
function updatePlaying(dt) {
  state.clock += dt;
  syncTide();
  if (state.swell && !state.swellAnnounced) {
    state.swellAnnounced = true;
    hud.toast(`The great swell — ${SWELL_SECONDS}s to outlast it`, 'danger');
    audio.tideRise();
    audio.scream();
  }
  handleTideEvents();

  const motion = player.update(dt, keys, state.tide, { w: world.w, d: world.d });
  // The simulation's events used to be thrown away: now a step, a wade and a
  // plunge all make the sound and spray the visuals promise.
  if (motion.footstep) audio.step(motion.wading);
  if (motion.waded && Math.random() < 0.45) {
    particles.spawnWake(player.pos[0], player.pos[2], state.tide);
  }
  if (motion.splashed) {
    if (Math.abs(player.vel[1]) > 5) audio.plunge(); else audio.splash();
    particles.spawnSplash(player.pos[0], state.tide, player.pos[2], state.tide, 12);
  }
  if (motion.drowning && state.frames % 30 === 0) hud.toast('Breath failing — climb for the sky', 'danger');
  maidens.update(dt, player, state.tide, {
    onSpawn: () => {},
    onAttack: () => {
      audio.hurt();
      particles.spawnBurst(player.pos[0], player.pos[1] + 1.4, player.pos[2], [0.9, 0.4, 0.4], 7, { spread: 2.4, up: 2 });
    },
    onRecede: () => {},
  });
  updateInteraction(dt);
  particles.update(dt);

  world.update(dt, state.tide, Math.floor(state.clock / TIDE_CYCLE));
  if (world.tideEvents.length) {
    for (const ev of world.tideEvents) {
      if (typeof ev !== 'string') continue;
      const kind = ev.slice(0, ev.indexOf(':'));
      const [x, y, z] = ev.slice(kind.length + 1).split(',').map(Number);
      if (Math.hypot(x - player.pos[0], z - player.pos[2]) > 34) continue;
      if (kind === 'erode') {
        particles.spawnBurst(x + 0.5, y + 0.5, z + 0.5, [0.42, 0.5, 0.37], 12, { spread: 2, up: 2.2 });
      } else if (kind === 'drown' || kind === 'drop') {
        // A bed that the flood reaches, or a shell whose footing is mined out.
        particles.spawnBurst(x + 0.5, y + 0.6, z + 0.5, [0.92, 0.96, 0.9], 7, { spread: 1.4, up: 1.8, particleSize: 0.07 });
      }
    }
    world.tideEvents.length = 0;
  }

  if (state.combo > 1) {
    state.comboTimer -= dt;
    if (state.comboTimer <= 0) state.combo = Math.max(1, state.combo - dt * SCORE.comboDecay);
  }

  // The last swell always resolves the run: crown the tide before it finishes,
  // or the sea takes the island and the attempt ends.
  if (state.score >= SCORE_TARGET) finish(true);
  else if (state.swell && state.swellProgress >= 1) finish(false);
  else if (!player.alive || player.health <= 0) finish(false);
}

function finish(win) {
  if (state.mode !== 'playing') return;
  state.mode = win ? 'won' : 'lost';
  state.clockAtEnd = state.clock;
  document.exitPointerLock?.();
  state.paused = true;
  const tides = Math.min(TIDE_CYCLES_TO_WIN, Math.floor(state.clock / TIDE_CYCLE) + 1);
  if (state.score > state.best) {
    state.best = state.score;
    hud.setBest(state.best);
    try { localStorage.setItem('pulau-pasang-best', String(Math.round(state.best))); } catch { /* private mode */ }
  }
  hud.setHint('', true);
  hud.showResume(false);
  hud.showEndScreen(win, {
    score: state.score,
    pearls: state.pearls,
    kills: state.kills,
    tides,
  }, state.best);
  if (win) audio.win(); else audio.lose();
}

function startGame() {
  audio.init();
  audio.ui();
  state.mode = 'playing';
  state.started = true;
  state.paused = false;
  state.clock = 0;
  state.prevPhase = 'Slack Low';
  state.score = 0;
  state.pearls = 0;
  state.kills = 0;
  state.combo = 1;
  state.comboTimer = 0;
  state.swell = false;
  state.swellAnnounced = false;
  state.swellProgress = 0;
  state.mining.key = null;
  state.mining.progress = 0;
  state.strikeCooldown = 0;
  state.placeCooldown = 0;
  particles.clear();
  maidens.reset();
  hud.setActiveBlock(state.selected);
  hud.showTitle(false);
  hud.showHud(true);
  hud.showEnd(false);
  hud.showResume(false);
  hud.setHint('Click to capture the mouse · LMB mine · RMB place · rim your pools with coral', false);
  setTimeout(() => hud.setHint('', true), 9000);
  syncTide();
  world.spawnOysters(undefined, 110);
  hud.toast('Low water. The pearl beds are yours.', 'pearl');
  canvas.requestPointerLock?.();
}

// ---------------------------------------------------------------------------
// camera & rendering
// ---------------------------------------------------------------------------
function cameraSetup() {
  let pos, target, fov = 1.22;
  const eyeY = player.pos[1] + PLAYER.eye;
  const bob = Math.sin(player.bob * 1.9) * 0.045;
  const base = [player.pos[0], eyeY + bob, player.pos[2]];

  if (state.camOverride) {
    pos = state.camOverride.pos;
    target = state.camOverride.target;
    fov = state.camOverride.fov ?? 1.22;
  } else if (state.mode === 'title') {
    const t = state.renderTime * 0.06;
    pos = [49 + Math.cos(t) * 48, 33 + Math.sin(t * 0.7) * 3, 53 + Math.sin(t) * 48];
    target = [49, 16.5, 53];
    fov = 0.9;
  } else {
    pos = base;
    const f = player.forward();
    target = [pos[0] + f[0], pos[1] + f[1], pos[2] + f[2]];
    fov = 1.22 + (keys.sprint && Math.hypot(player.vel[0], player.vel[2]) > 5 ? 0.05 : 0);
  }
  return { pos, target, fov };
}

function chiselModel() {
  const b = new MeshBuilder();
  const swing = Math.sin(Math.min(1, player.swing) * Math.PI) * 0.55;
  const bob = Math.sin(player.bob * 1.9) * 0.012;
  b.box(0, 0, 0, 0.05, 0.05, 0.46, [0.56, 0.46, 0.34]);
  b.box(0, 0, 0.06, 0.062, 0.062, 0.14, [0.72, 0.58, 0.36]);
  b.box(0, 0, -0.24, 0.075, 0.075, 0.06, [0.92, 0.86, 0.7]);
  b.box(0, 0.11, -0.235, 0.055, 0.16, 0.075, [0.88, 0.47, 0.5]);
  b.box(0, 0.2, -0.235, 0.13, 0.045, 0.09, [0.95, 0.82, 0.58]);
  b.box(0, 0.09, -0.275, 0.05, 0.05, 0.02, [0.55, 0.98, 0.92]);
  const yaw = player.yaw;
  const pitch = -player.pitch;
  const f = player.forward();
  const right = [Math.cos(yaw), 0, -Math.sin(yaw)];
  const pos = [
    player.pos[0] + f[0] * 0.42 + right[0] * 0.26,
    player.pos[1] + PLAYER.eye - 0.24 + bob + Math.sin(Math.min(1, player.swing) * Math.PI) * -0.06,
    player.pos[2] + f[2] * 0.42 + right[2] * 0.26,
  ];
  let m = multiply(translation(pos[0], pos[1], pos[2]), rotationY(yaw));
  m = multiply(m, rotationX(pitch * 0.7 + swing));
  m = multiply(m, translation(0.16, -0.02, -0.3));
  return { vertices: b.vertices, matrix: m };
}

function render(sceneCam) {
  const { pos, target, fov } = sceneCam;
  const view = lookAt(pos, target, [0, 1, 0]);
  const proj = perspective(fov, renderer.aspect, 0.06, 320);
  renderer.begin(view, proj, { pos });

  const mood = Math.max(0, Math.min(1, (state.tide - SEA_LOW) / (SEA_HIGH - SEA_LOW)));
  const scene = {
    camera: { pos },
    time: state.renderTime,
    tide: state.tide,
    mood,
    models: state.mode === 'title' ? [] : maidens.models(state.renderTime),
    particles: particles.renderList(),
  };

  renderer.drawSky(scene);
  renderer.drawTerrain(scene);
  renderer.drawModels(scene);
  renderer.drawWater(scene);
  renderer.drawParticles(scene);
  if (state.mode !== 'title' && !state.camOverride) renderer.drawHand([chiselModel()]);
  if (state.mode === 'playing' && !state.camOverride) renderer.drawHighlight(state.hit);
  if (state.hoverEnemy && state.mode === 'playing') renderer.drawOverlay([0.9, 0.35, 0.35], 0.05);

  const underwater = pos[1] < state.tide - 0.06;
  if (underwater) renderer.drawOverlay([0.06, 0.32, 0.40], 0.5);
  if (player.hurtFlash > 0.01) renderer.drawOverlay([0.55, 0.06, 0.09], player.hurtFlash * 0.45);
  // The surf rises with the tide and muffles when the camera goes under.
  audio.setMood(mood);
  audio.setUnderwater(underwater);
}

// ---------------------------------------------------------------------------
// HUD snapshot
// ---------------------------------------------------------------------------
function hudSnapshot() {
  const cycleT = state.clock % TIDE_CYCLE;
  const eye = [player.pos[0], player.pos[1] + PLAYER.eye, player.pos[2]];
  return {
    score: state.score,
    combo: Math.round(state.combo * 10) / 10,
    tide: state.tide,
    tideLow: SEA_LOW,
    tideHigh: SEA_HIGH,
    tideLabel: state.tideLabel,
    phaseTime: state.swell ? 0 : TIDE_CYCLE - cycleT,
    tideIndex: Math.min(TIDE_CYCLES_TO_WIN, Math.floor(state.clock / TIDE_CYCLE) + 1),
    tideTotal: TIDE_CYCLES_TO_WIN,
    tidesLeft: Math.max(0, TIDE_CYCLES_TO_WIN - Math.floor(state.clock / TIDE_CYCLE)),
    health: player.health,
    breath: player.breath,
    underwater: eye[1] < state.tide - 0.1,
    activeBlock: state.selected,
    swell: state.swell,
    swellProgress: state.swellProgress,
    swellLeft: state.swell ? Math.max(0, (1 - state.swellProgress) * SWELL_SECONDS) : 0,
  };
}

// ---------------------------------------------------------------------------
// loop
// ---------------------------------------------------------------------------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  state.renderTime += dt;
  state.frames++;

  if (state.mode === 'title') {
    state.clock += dt * 0.55;
    syncTide();
    particles.update(dt);
  } else if (state.mode === 'playing' && !state.paused) {
    updatePlaying(dt);
  } else {
    particles.update(dt * 0.6);
  }

  rebuildMeshes();
  if (waterDirty || Math.abs(state.tide - lastWaterTide) > 0.012) {
    renderer.buildWater(world, state.tide);
    lastWaterTide = state.tide;
    waterDirty = false;
  }

  hud.update(hudSnapshot());
  render(cameraSetup());

  if (shot && state.frames === 6) window.__shotReady = true;
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// input
// ---------------------------------------------------------------------------
function selectBlock(index) {
  const id = HOTBAR[index];
  if (id) {
    state.selected = id;
    hud.setActiveBlock(id);
  }
}

document.addEventListener('keydown', (e) => {
  if (e.code === 'Space') e.preventDefault();
  if (e.repeat) return;
  if (state.mode !== 'playing') return;
  switch (e.code) {
    case 'KeyW': case 'ArrowUp': keys.forward = true; break;
    case 'KeyS': case 'ArrowDown': keys.back = true; break;
    case 'KeyA': case 'ArrowLeft': keys.left = true; break;
    case 'KeyD': case 'ArrowRight': keys.right = true; break;
    case 'Space': keys.jump = true; break;
    case 'ShiftLeft': case 'ShiftRight': keys.sprint = true; break;
    case 'Digit1': selectBlock(0); break;
    case 'Digit2': selectBlock(1); break;
    case 'Digit3': selectBlock(2); break;
    case 'Digit4': selectBlock(3); break;
    case 'Digit5': selectBlock(4); break;
    case 'Digit6': selectBlock(5); break;
    default: break;
  }
});

document.addEventListener('keyup', (e) => {
  switch (e.code) {
    case 'KeyW': case 'ArrowUp': keys.forward = false; break;
    case 'KeyS': case 'ArrowDown': keys.back = false; break;
    case 'KeyA': case 'ArrowLeft': keys.left = false; break;
    case 'KeyD': case 'ArrowRight': keys.right = false; break;
    case 'Space': keys.jump = false; break;
    case 'ShiftLeft': case 'ShiftRight': keys.sprint = false; break;
    default: break;
  }
});

document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement !== canvas) return;
  if (state.mode !== 'playing' || state.camOverride) return;
  player.yaw -= e.movementX * 0.0022;
  player.pitch -= e.movementY * 0.0022;
  player.pitch = Math.max(-1.45, Math.min(1.45, player.pitch));
});

canvas.addEventListener('mousedown', (e) => {
  if (state.mode !== 'playing') return;
  if (document.pointerLockElement !== canvas && !shot) {
    canvas.requestPointerLock?.();
    return;
  }
  if (state.paused) return;
  if (e.button === 0) mouse[0] = true;
  if (e.button === 2) mouse[1] = true;
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) mouse[0] = false;
  if (e.button === 2) mouse[1] = false;
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('wheel', (e) => {
  if (state.mode !== 'playing') return;
  e.preventDefault();
  const i = HOTBAR.indexOf(state.selected);
  const next = (i + (e.deltaY > 0 ? 1 : -1) + HOTBAR.length) % HOTBAR.length;
  selectBlock(next);
}, { passive: false });

document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (!locked && state.mode === 'playing' && state.started && !shot) {
    state.paused = true;
    mouse[0] = mouse[1] = false;
    hud.showResume(true);
  } else if (locked) {
    state.paused = false;
    hud.showResume(false);
  }
});

document.getElementById('resume').addEventListener('click', () => {
  canvas.requestPointerLock?.();
  state.paused = false;
  hud.showResume(false);
  audio.init();
  audio.resume();
  audio.ui();
});

document.getElementById('startBtn').addEventListener('click', () => {
  startGame();
});

document.getElementById('againBtn').addEventListener('click', () => {
  const nextSeed = 1 + Math.floor(Math.random() * 9999);
  location.href = `${location.pathname}?seed=${nextSeed}`;
});

// A hidden tab must not keep the tide running (or the soundtrack playing) behind
// another window: pause as if the pointer had been released.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  mouse[0] = mouse[1] = false;
  if (state.mode === 'playing' && !state.paused && !shot) {
    state.paused = true;
    hud.showResume(true);
    audio.suspend();
  }
});

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------
rebuildMeshes();
syncTide();
world.spawnOysters(undefined, 90);
hud.setActiveBlock(state.selected);
if (shot) {
  const cam = stageShot(shot, { world, player, maidens, particles, state, hud });
  if (cam) state.camOverride = cam;
  syncTide();
  state.paused = true;
  hud.setHint('', true);
  hud.el.resume.classList.add('hidden');
}
window.__game = { world, player, maidens, state, renderer, hud };
requestAnimationFrame(frame);
