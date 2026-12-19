// The world of SKYWARD: one coastline, one carved river gorge and one alpine massif, all of it a
// pure function of position so nothing has to be stored. Heights are metres above sea level;
// sea level is exactly 0. The same functions answer the renderer (what colour is this quad), the
// flight model (where is the ground under the wheels) and the missions (where do the gates hang).

import { fractalNoise2, ridgedNoise2, createRandomStream, hash2 } from './noise.js';
import { clamp, smoothstep, vec, normalise, cross } from './vectorMath.js';
import { WEATHER } from './config.js';

export const SEA_LEVEL = 0;

/** The shore line: land lies north-east of the line x*0.42 + z*0.91 = SHORE_OFFSET. */
const SHORE_NORMAL_X = 0.42;
const SHORE_NORMAL_Z = 0.91;
const SHORE_OFFSET = -420;

/** The alpine massif that Eagle Shelf Strip is cut into. */
const MASSIF = { x: 2200, z: 6600, innerRadius: 500, outerRadius: 3400, rise: 950 };

/**
 * The Corrider gorge, source to sea: [east, north, bedElevation]. The channel is carved between
 * these points, which also give the ring course its spine and the mission map its river.
 */
const GORGE_PATH = [
  [2520, 5420, 600],
  [2290, 4780, 505],
  [2420, 4120, 430],
  [1980, 3520, 355],
  [1660, 3010, 296],
  [1730, 2400, 238],
  [1290, 1880, 182],
  [1160, 1250, 128],
  [720, 820, 74],
  [330, 300, 26],
  [60, -340, -14],
];

/** The two strips in the world, both drawn and both landable. */
const RUNWAYS = [
  {
    id: 0,
    name: 'HARBOUR POINT',
    designator: '03',
    centreX: -800,
    centreZ: 1050,
    heading: 30 * Math.PI / 180,
    length: 1500,
    width: 46,
    elevation: 14,
    hasPapi: true,
    hasApproachLights: true,
    hasTower: true,
  },
  {
    id: 1,
    name: 'EAGLE SHELF',
    designator: '34',
    centreX: 2300,
    centreZ: 7050,
    heading: 340 * Math.PI / 180,
    length: 920,
    width: 30,
    elevation: 1235,
    hasPapi: true,
    hasApproachLights: false,
    hasTower: false,
  },
];

/**
 * Build the world a mission is flown in: the heightfield seed, the weather, the strips, the ring
 * course, the scenery and the cloud deck. Everything downstream reads this one object.
 */
export function createWorld(mission) {
  const weather = WEATHER[mission.weather] ?? WEATHER.clear;
  const world = {
    seed: 20261219,
    name: mission.world,
    weather,
    sun: sunDirection(weather),
    runways: RUNWAYS.map((r) => prepareRunway(r)),
    gorge: prepareGorgePath(),
  };
  world.rings = buildRingCourse(world, mission.ringCourse);
  world.landmarks = buildLandmarks(world);
  world.clouds = buildCloudField(world, weather);
  return world;
}

/** Unit vector pointing from the ground toward the sun, from a weather preset's sun angles. */
export function sunDirection(weather) {
  const e = weather.sunElevation;
  const a = weather.sunHeading;
  return normalise(vec(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)));
}

function prepareRunway(spec) {
  const sin = Math.sin(spec.heading);
  const cos = Math.cos(spec.heading);
  const forward = vec(sin, 0, cos);
  const right = vec(cos, 0, -sin);
  const half = spec.length / 2;
  return {
    ...spec,
    forward,
    right,
    threshold: vec(spec.centreX - forward.x * half, spec.elevation, spec.centreZ - forward.z * half),
    stopEnd: vec(spec.centreX + forward.x * half, spec.elevation, spec.centreZ + forward.z * half),
    centre: vec(spec.centreX, spec.elevation, spec.centreZ),
  };
}

function prepareGorgePath() {
  const points = GORGE_PATH.map((p) => ({ x: p[0], z: p[1], bed: p[2] }));
  const segments = [];
  let total = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    segments.push({
      a,
      b,
      dx,
      dz,
      lenSquared: dx * dx + dz * dz,
      length: len,
      startDistance: total,
      minX: Math.min(a.x, b.x) - 560,
      maxX: Math.max(a.x, b.x) + 560,
      minZ: Math.min(a.z, b.z) - 560,
      maxZ: Math.max(a.z, b.z) + 560,
    });
    total += len;
  }
  return { points, segments, totalLength: total };
}

/** How far the given spot is from the gorge centreline, plus the bed height and progress there. */
export function gorgeDistance(world, x, z) {
  let best = 1e9;
  let bed = 0;
  let progress = 0;
  const segments = world.gorge.segments;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
    const t = clamp(((x - s.a.x) * s.dx + (z - s.a.z) * s.dz) / s.lenSquared, 0, 1);
    const px = s.a.x + s.dx * t;
    const pz = s.a.z + s.dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best) {
      best = d;
      bed = s.a.bed + (s.b.bed - s.a.bed) * t;
      progress = (s.startDistance + s.length * t) / world.gorge.totalLength;
    }
  }
  return { distance: best, bed, progress };
}

/** Signed distance inland from the shore line: negative over water, positive over land. */
export function inlandDistance(world, x, z) {
  const wobble = (fractalNoise2(x * 0.00022, z * 0.00022, world.seed + 4421, 4) - 0.5) * 1500;
  return x * SHORE_NORMAL_X + z * SHORE_NORMAL_Z - SHORE_OFFSET + wobble;
}

/**
 * Terrain height at a spot. `detail` trims octaves for distant level-of-detail rings, where the
 * fine layers are smaller than a pixel anyway: 2 = full, 1 = medium, 0 = coarse.
 */
export function sampleTerrainHeight(world, x, z, detail = 2) {
  const seed = world.seed;
  const inland = inlandDistance(world, x, z);
  const landness = smoothstep(-620, 980, inland);
  const alpineWeight = smoothstep(1500, 5400, inland);

  const seaFloor = -34 - 180 * smoothstep(0, -4200, inland);
  const rolling = fractalNoise2(x * 0.00042, z * 0.00042, seed + 1337, detail > 0 ? 5 : 3);
  const plain = 12 + rolling * 96;

  const ridge = ridgedNoise2(x * 0.00031, z * 0.00031, seed + 2029, detail > 1 ? 6 : 4);
  const mountains = Math.pow(ridge, 1.2) * (300 + 2100 * alpineWeight) * smoothstep(0.06, 0.55, landness);

  let height = seaFloor + (plain + mountains - seaFloor) * landness;

  const massifDistance = Math.hypot(x - MASSIF.x, z - MASSIF.z);
  height += MASSIF.rise * smoothstep(MASSIF.outerRadius, MASSIF.innerRadius, massifDistance) * landness;

  if (detail > 0) {
    height += (fractalNoise2(x * 0.0021, z * 0.0021, seed + 7741, 4) - 0.5) * 36 * landness;
  }
  if (detail > 1) {
    height += (fractalNoise2(x * 0.0082, z * 0.0082, seed + 9133, 3) - 0.5) * 8 * landness;
  }

  height = carveGorge(world, x, z, height);
  height = flattenRunways(world, x, z, height);
  return height;
}

/** Cut the river channel: a smooth-walled trench down to the bed elevation of the nearest point. */
function carveGorge(world, x, z, height) {
  const g = gorgeDistance(world, x, z);
  if (g.distance > 540) return height;
  const halfWidth = 96 + 64 * (0.5 + 0.5 * Math.sin(g.progress * 11.0));
  const channel = smoothstep(halfWidth + 330, halfWidth, g.distance);
  if (channel <= 0) return height;
  const target = g.bed;
  return target < height ? height + (target - height) * channel : height;
}

/** Level the ground under each strip, blending out over a 240 m apron. */
function flattenRunways(world, x, z, height) {
  let result = height;
  for (const runway of world.runways) {
    const local = runwayLocalCoordinates(runway, x, z);
    const alongPad = runway.length / 2 + 120;
    const acrossPad = runway.width / 2 + 90;
    const blend = Math.min(
      smoothstep(alongPad + 300, alongPad, Math.abs(local.along)),
      smoothstep(acrossPad + 260, acrossPad, Math.abs(local.across)),
    );
    if (blend > 0) result = result + (runway.elevation - result) * blend;
  }
  return result;
}

/** Distance along and across a strip, in metres, from its centre. */
export function runwayLocalCoordinates(runway, x, z) {
  const dx = x - runway.centreX;
  const dz = z - runway.centreZ;
  return {
    along: dx * runway.forward.x + dz * runway.forward.z,
    across: dx * runway.right.x + dz * runway.right.z,
  };
}

/** The strip whose paved surface covers this spot, or null. */
export function runwayAt(world, x, z) {
  for (const runway of world.runways) {
    const local = runwayLocalCoordinates(runway, x, z);
    if (Math.abs(local.along) <= runway.length / 2 + 40 && Math.abs(local.across) <= runway.width / 2 + 6) {
      return { runway, local };
    }
  }
  return null;
}

/** Upward surface normal, from central differences a few metres apart. */
export function sampleTerrainNormal(world, x, z) {
  const step = 5;
  const hL = sampleTerrainHeight(world, x - step, z);
  const hR = sampleTerrainHeight(world, x + step, z);
  const hD = sampleTerrainHeight(world, x, z - step);
  const hU = sampleTerrainHeight(world, x, z + step);
  return normalise(cross(vec(2 * step, hR - hL, 0), vec(0, hU - hD, 2 * step)));
}

/** What the ground is made of here, which decides both its colour and how it takes a landing. */
export function surfaceTypeAt(world, x, z) {
  if (runwayAt(world, x, z)) return 'runway';
  const h = sampleTerrainHeight(world, x, z);
  if (h <= SEA_LEVEL) return 'water';
  if (h < 9) return 'sand';
  if (h > 1480) return 'snow';
  if (h > 760) return 'rock';
  return 'grass';
}

// ---- the gates a mission is flown through ----

/**
 * A ring is a glowing circular gate: world centre, radius, and the unit normal the pilot must
 * cross it along. `course` picks the gorge sprint, the alpine pass or the storm approach.
 */
export function buildRingCourse(world, course) {
  if (course === 'pass') return buildPassGates(world);
  if (course === 'approach') return buildApproachGates(world);
  return buildGorgeGates(world);
}

function gorgePointAt(world, progress) {
  const target = progress * world.gorge.totalLength;
  const segments = world.gorge.segments;
  for (const s of segments) {
    if (target <= s.startDistance + s.length || s === segments[segments.length - 1]) {
      const t = clamp((target - s.startDistance) / s.length, 0, 1);
      return {
        x: s.a.x + s.dx * t,
        z: s.a.z + s.dz * t,
        bed: s.a.bed + (s.b.bed - s.a.bed) * t,
        dirX: s.dx / s.length,
        dirZ: s.dz / s.length,
      };
    }
  }
  return { x: 0, z: 0, bed: 0, dirX: 0, dirZ: 1 };
}

function buildGorgeGates(world) {
  const rings = [];
  const count = 12;
  for (let i = 0; i < count; i++) {
    // The sprint runs downhill, from the source toward the sea.
    const progress = 0.16 + (0.78 * i) / (count - 1);
    const p = gorgePointAt(world, progress);
    const sway = Math.sin(i * 1.7) * 52;
    const x = p.x - p.dirZ * sway;
    const z = p.z + p.dirX * sway;
    rings.push(makeRing(i, x, p.bed + 78 + 26 * Math.sin(i * 2.3), z, -p.dirX, -p.dirZ, 46, i === count - 1));
  }
  return rings;
}

function buildPassGates(world) {
  const strip = world.runways[1];
  const waypoints = [
    [-180, 2100],
    [900, 3900],
    [1700, 5500],
    [2240, 6500],
  ];
  return waypoints.map((w, i) => {
    const ground = sampleTerrainHeight(world, w[0], w[1]);
    const next = waypoints[i + 1] ?? [strip.centreX, strip.centreZ];
    const dx = next[0] - w[0];
    const dz = next[1] - w[1];
    const len = Math.hypot(dx, dz) || 1;
    return makeRing(i, w[0], Math.max(ground + 170, 240), w[1], dx / len, dz / len, 62, i === waypoints.length - 1);
  });
}

function buildApproachGates(world) {
  const strip = world.runways[0];
  const glideslope = Math.tan(3.2 * Math.PI / 180);
  return [5200, 2600].map((range, i) => {
    const x = strip.threshold.x - strip.forward.x * range;
    const z = strip.threshold.z - strip.forward.z * range;
    const y = strip.elevation + range * glideslope;
    return makeRing(i, x, y, z, strip.forward.x, strip.forward.z, 72, false);
  });
}

function makeRing(index, x, y, z, dirX, dirZ, radius, isFinal) {
  const normal = normalise(vec(dirX, 0, dirZ));
  const right = normalise(cross(vec(0, 1, 0), normal));
  return {
    index,
    centre: vec(x, y, z),
    normal,
    right,
    up: vec(0, 1, 0),
    radius,
    isFinal,
    passed: false,
  };
}

// ---- scenery ----

/** Hand-placed structures that give the world scale: tower, hangars, lighthouse, masts. */
function buildLandmarks(world) {
  const strip = world.runways[0];
  const items = [];
  const apronRight = 90;
  items.push({ kind: 'tower', x: strip.centreX + strip.right.x * apronRight - strip.forward.x * 330, z: strip.centreZ + strip.right.z * apronRight - strip.forward.z * 330, height: 26, base: strip.elevation, heading: strip.heading });
  for (let i = 0; i < 3; i++) {
    const back = -120 + i * 150;
    items.push({ kind: 'hangar', x: strip.centreX + strip.right.x * 128 + strip.forward.x * back, z: strip.centreZ + strip.right.z * 128 + strip.forward.z * back, height: 13, base: strip.elevation, heading: strip.heading });
  }
  items.push({ kind: 'lighthouse', x: -2180, z: 60, height: 34, base: Math.max(4, sampleTerrainHeight(world, -2180, 60)), heading: 0 });

  const random = createRandomStream(world.seed + 77);
  for (let i = 0; i < 7; i++) {
    const x = -1500 + random() * 5200;
    const z = 400 + random() * 6600;
    const base = sampleTerrainHeight(world, x, z);
    if (base < 320 || base > 1500) continue;
    const g = gorgeDistance(world, x, z);
    if (g.distance < 420) continue;
    items.push({ kind: 'mast', x, z, height: 42 + random() * 26, base, heading: random() * Math.PI });
  }
  return items;
}

/**
 * The cloud deck: clusters of puffs scattered over the playable box, each a world position and a
 * radius the renderer draws as overlapping soft discs. Cover and base come from the weather.
 */
export function buildCloudField(world, weather) {
  const random = createRandomStream(world.seed + 913);
  const clusters = Math.round(26 + weather.cloudCover * 72);
  const clouds = [];
  for (let i = 0; i < clusters; i++) {
    const x = -7000 + random() * 15000;
    const z = -7500 + random() * 17000;
    const base = weather.cloudBase + (random() - 0.5) * 320;
    const scale = 90 + random() * 190;
    const puffs = [];
    const puffCount = 4 + Math.floor(random() * 5);
    for (let p = 0; p < puffCount; p++) {
      puffs.push({
        dx: (random() - 0.5) * scale * 2.4,
        dy: (random() - 0.5) * scale * 0.55,
        dz: (random() - 0.5) * scale * 2.4,
        radius: scale * (0.45 + random() * 0.7),
        shade: 0.72 + random() * 0.28,
      });
    }
    clouds.push({ x, y: base, z, radius: scale, puffs, drift: 0.4 + random() * 0.6 });
  }
  // A thin high deck, drawn behind the terrain, that gives the sky its depth.
  const cirrus = [];
  for (let i = 0; i < 16; i++) {
    cirrus.push({
      heading: random() * Math.PI * 2,
      elevation: 0.08 + random() * 0.34,
      width: 0.22 + random() * 0.5,
      height: 0.012 + random() * 0.03,
      opacity: 0.12 + random() * 0.26 * (0.4 + weather.cloudCover),
    });
  }
  return { clouds, cirrus };
}

/** A stable per-cell random value, used for rock speckle and water sparkle. */
export function cellJitter(x, z, seed) {
  return hash2(Math.round(x), Math.round(z), seed);
}
