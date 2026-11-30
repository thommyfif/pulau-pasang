// PULAU PASANG — tuning, block palette and the tide clock.
//
// The island is a voxel terrace garden. The sea climbs about five blocks
// between low and high water, so everything built below the high-water mark
// gets reconfigured twice per cycle. Pearl beds sit on the 10–13 terraces:
// dry at slack low, drowned at slack high. Silt placed under the tide is eaten
// within seconds; coral, shell, bone, basalt and glaze hold forever. That
// contrast is the whole building puzzle.

export const WORLD_W = 96;
export const WORLD_D = 96;
export const WORLD_H = 48;
export const CHUNK = 16;

// The tide is a slow cosine swell. A full cycle lasts 70 s: long enough to
// mine a few beds and raise a rim, short enough that the water never sits still.
export const SEA_LOW = 9.8;
export const SEA_HIGH = 15.2;
export const TIDE_CYCLE = 70;
export const TIDE_CYCLES_TO_WIN = 8;
export const SCORE_TARGET = 1500;
export const SWELL_SECONDS = 26; // length of the final drowning swell
// The last swell climbs this far above high water by its end, so the whole
// island goes under and every run resolves instead of stranding you on a peak.
export const SWELL_RISE = 16;

// Phase windows as fractions of the cycle. p = 0 is low water, p = 0.5 high.
// The slack windows hug the two turning points; flood and ebb fill the rest.
export const TIDE_PHASES = {
  slackLowEnd: 0.10,
  highStart: 0.50,
  slackHighEnd: 0.60,
  ebbEnd: 0.90,
};

// Silt gives way after this many seconds underwater. Deliberately short: a wall
// of silt cannot survive one flood, while the permanent blocks can hold a rim
// for the whole run.
export const SOAK_SECONDS = 4.2;
export const SOAK_STEP = 0.25;

export const PLAYER = {
  width: 0.6,
  height: 1.78,
  eye: 1.62,
  walk: 4.6,
  sprint: 6.9,
  swim: 3.2,
  jump: 8.0,
  gravity: 25,
  maxHealth: 100,
  maxBreath: 100,
  reach: 5.2,
  wade: 3.2,          // speed through water shallower than the waist
  wadeDepth: 1.1,     // deeper than this and you swim instead of wade
  regen: 1.1,
  stepHeight: 1.02,   // a one-block terrace lip is climbed automatically
  fallSafe: 13,       // impact speed below which a landing costs nothing
  fallDamage: 5.5,    // health per m/s of impact past fallSafe
};

export const SCORE = {
  oysterBase: 30,
  oysterRim: 18,
  oysterDeep: 8,      // bonus per block of water that will cover the bed
  comboWindow: 6,
  comboStep: 0.4,
  comboDecay: 0.55,   // combo levels lost per second once the window closes
  comboMax: 3,
  skull: 60,
  weed: 2,
};

// Block ids, in the order the BLOCKS table below expects (0 is air).
export const AIR = 0;
export const CORAL = 1;    // pink reef rock: the builder's block, never erodes
export const SHELL = 2;    // pale shell sand: pearl beds settle on it
export const SILT = 3;     // soft green mud: the sea eats it every high tide
export const BASALT = 4;   // dark cliff rock
export const BONE = 5;     // ivory bone of the old maidens
export const GLAZE = 6;    // turquoise glazed terrace tile
export const OYSTER = 7;   // pearl oyster: break it for score
export const WEED = 8;     // sea grass

// name, face colour, hardness (seconds to chisel), erodes, placeable, hotbar key
export const BLOCKS = [
  null,
  { id: CORAL,  name: 'Coral Stone',  color: [0.86, 0.44, 0.47], hard: 0.34, erodes: false, placeable: true, key: '1' },
  { id: SHELL,  name: 'Shell Sand',   color: [0.90, 0.83, 0.68], hard: 0.24, erodes: false, placeable: true, key: '2' },
  { id: SILT,   name: 'Soft Silt',    color: [0.40, 0.48, 0.35], hard: 0.16, erodes: true,  placeable: true, key: '3' },
  { id: BASALT, name: 'Basalt',       color: [0.31, 0.35, 0.44], hard: 0.52, erodes: false, placeable: true, key: '4' },
  { id: BONE,   name: 'Bone Brick',   color: [0.85, 0.82, 0.72], hard: 0.30, erodes: false, placeable: true, key: '5' },
  { id: GLAZE,  name: 'Glaze Tile',   color: [0.26, 0.68, 0.66], hard: 0.26, erodes: false, placeable: true, key: '6' },
  { id: OYSTER, name: 'Pearl Oyster', color: [0.93, 0.89, 0.78], hard: 0.18, erodes: false, placeable: false, key: null },
  { id: WEED,   name: 'Sea Grass',    color: [0.30, 0.62, 0.40], hard: 0.10, erodes: false, placeable: false, key: null },
];

export const HOTBAR = [CORAL, SHELL, SILT, BASALT, BONE, GLAZE];

// The Srikandi's numbers, shared by enemies.js and the HUD's danger cues.
export const ENEMY = {
  health: 3,
  healthHigh: 4,        // a maiden who walks in on the full flood is tougher
  damage: 8,
  damageHigh: 11,
  walk: 2.35,
  wade: 1.35,
  attackRange: 1.9,
  attackWindup: 0.45,
  attackCooldown: 1.6,
  maxAlive: 6,
  leash: 38,            // distance from the player past which she gives up
  ageLimit: 52,         // seconds before the ebb is assumed to call her home
};

export function blockName(id) {
  return id > 0 && BLOCKS[id] ? BLOCKS[id].name : 'Air';
}

export function isSolid(id) {
  return id !== AIR;
}

// True when the cell occupying y .. y+1 is under the given water surface.
export function flooded(y, tide) {
  return y + 1 <= tide;
}

// How many blocks of water cover a cell (0 when dry).
export function depthAt(y, tide) {
  return Math.max(0, tide - (y + 1));
}

// A deterministic 0..1 hash for colours and tiny pose offsets. It lives here so
// world, mesher and enemies share one palette without an import cycle.
export function jitter(seed, x, y, z) {
  let h = Math.imul((x | 0) + 11, 374761393) ^ Math.imul((y | 0) + 7, 668265263) ^ Math.imul((z | 0) + seed, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
