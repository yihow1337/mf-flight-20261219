// The VIREO SR-2 as geometry: a faceted hull, swept wings, a bubble canopy, a fin, a nozzle and
// three legs of gear, all in body coordinates (+x starboard, +y up, +z nose). The shape is built
// once at load and then only transformed, so drawing it costs projection and nothing else.
//
// Every facet stores its own outward normal. That makes the painter pass robust: back faces are
// rejected by the stored normal rather than by polygon winding, so no quad can end up lit from the
// wrong side because its corners were typed in the wrong order.

import { vec, add, scale, dot, normalise, clamp, bodyToWorld } from './vectorMath.js';
import { projectConvexPolygon, projectWorldPoint, screenRadius } from './camera.js';
import { sampleTerrainHeight, SEA_LEVEL } from './terrain.js';

const LIVERY = {
  upper: [86, 100, 122],
  lower: [152, 164, 178],
  nose: [40, 47, 58],
  accent: [226, 150, 54],
  canopyGlass: [26, 58, 82],
  canopyFrame: [62, 70, 84],
  metal: [120, 126, 136],
  intake: [20, 23, 29],
  nozzle: [46, 44, 48],
  gear: [78, 82, 90],
  tyre: [26, 26, 30],
};

/** An octagonal fuselage station: half width, half height, and how high its centre sits. */
function fuselageStation(z, halfWidth, halfHeight, centreY) {
  const w = halfWidth;
  const h = halfHeight;
  return {
    z,
    ring: [
      [0, centreY + h],
      [w * 0.70, centreY + h * 0.72],
      [w, centreY + h * 0.08],
      [w * 0.66, centreY - h * 0.80],
      [0, centreY - h],
      [-w * 0.66, centreY - h * 0.80],
      [-w, centreY + h * 0.08],
      [-w * 0.70, centreY + h * 0.72],
    ],
  };
}

const FUSELAGE_STATIONS = [
  fuselageStation(6.25, 0.05, 0.05, 0.02),
  fuselageStation(5.30, 0.30, 0.27, 0.00),
  fuselageStation(4.10, 0.60, 0.54, 0.00),
  fuselageStation(2.60, 0.84, 0.74, 0.02),
  fuselageStation(0.60, 0.92, 0.80, 0.02),
  fuselageStation(-2.00, 0.86, 0.76, 0.00),
  fuselageStation(-4.00, 0.74, 0.68, 0.02),
  fuselageStation(-5.45, 0.63, 0.60, 0.02),
];

/** Faceted upper canopy, built from elliptical arcs over the forward fuselage. */
const CANOPY_STATIONS = [
  { z: 3.85, halfWidth: 0.26, height: 0.16, base: 0.70 },
  { z: 3.05, halfWidth: 0.52, height: 0.46, base: 0.72 },
  { z: 2.10, halfWidth: 0.58, height: 0.52, base: 0.74 },
  { z: 1.30, halfWidth: 0.50, height: 0.30, base: 0.74 },
];

function facet(points, colour, options = {}) {
  const a = points[0];
  const b = points[1];
  const c = points[2];
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  let normal = normalise(vec(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx));
  if (options.outwardFrom) {
    const o = options.outwardFrom;
    const cx = (a[0] + b[0] + c[0]) / 3 - o[0];
    const cy = (a[1] + b[1] + c[1]) / 3 - o[1];
    const cz = (a[2] + b[2] + c[2]) / 3 - o[2];
    if (normal.x * cx + normal.y * cy + normal.z * cz < 0) normal = scale(normal, -1);
  }
  if (options.normal) normal = normalise(vec(options.normal[0], options.normal[1], options.normal[2]));
  return {
    points,
    normal,
    colour,
    gloss: options.gloss ?? 0,
    emissive: options.emissive ?? 0,
    group: options.group ?? 'airframe',
  };
}

/** Stitch consecutive stations into a closed tube of quads. */
function skinStations(stations, colourFor) {
  const parts = [];
  for (let s = 0; s < stations.length - 1; s++) {
    const front = stations[s];
    const back = stations[s + 1];
    const n = front.ring.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const quad = [
        [front.ring[i][0], front.ring[i][1], front.z],
        [back.ring[i][0], back.ring[i][1], back.z],
        [back.ring[j][0], back.ring[j][1], back.z],
        [front.ring[j][0], front.ring[j][1], front.z],
      ];
      const meanY = (front.ring[i][1] + back.ring[j][1]) / 2;
      const axis = [0, (front.ring[0][1] + front.ring[4][1]) / 2, (front.z + back.z) / 2];
      parts.push(facet(quad, colourFor(front.z, meanY, i), { outwardFrom: axis }));
    }
  }
  return parts;
}

function buildCanopy() {
  const parts = [];
  const segments = 7;
  for (let s = 0; s < CANOPY_STATIONS.length - 1; s++) {
    const a = CANOPY_STATIONS[s];
    const b = CANOPY_STATIONS[s + 1];
    for (let i = 0; i < segments; i++) {
      const t0 = (i / segments) * Math.PI;
      const t1 = ((i + 1) / segments) * Math.PI;
      const quad = [
        [Math.cos(t0) * a.halfWidth, a.base + Math.sin(t0) * a.height, a.z],
        [Math.cos(t0) * b.halfWidth, b.base + Math.sin(t0) * b.height, b.z],
        [Math.cos(t1) * b.halfWidth, b.base + Math.sin(t1) * b.height, b.z],
        [Math.cos(t1) * a.halfWidth, a.base + Math.sin(t1) * a.height, a.z],
      ];
      parts.push(facet(quad, LIVERY.canopyGlass, {
        outwardFrom: [0, a.base - 0.3, (a.z + b.z) / 2],
        gloss: 0.85,
        group: 'canopy',
      }));
    }
  }
  return parts;
}

/** A flat lifting surface drawn as two facets so it is lit correctly from above and below. */
function buildPlate(corners, upperColour, lowerColour, thickness, group) {
  const upper = corners.map((p) => [p[0], p[1] + thickness, p[2]]);
  const lower = corners.map((p) => [p[0], p[1] - thickness, p[2]]);
  return [
    facet(upper, upperColour, { normal: [0, 1, 0], group }),
    facet([...lower].reverse(), lowerColour, { normal: [0, -1, 0], group }),
  ];
}

function buildVerticalPlate(corners, colour, thickness, group) {
  const left = corners.map((p) => [p[0] - thickness, p[1], p[2]]);
  const right = corners.map((p) => [p[0] + thickness, p[1], p[2]]);
  return [
    facet(right, colour, { normal: [1, 0, 0], group }),
    facet([...left].reverse(), colour, { normal: [-1, 0, 0], group }),
  ];
}

/** The complete airframe, assembled once. */
export function buildAirframeGeometry() {
  const parts = [];

  parts.push(...skinStations(FUSELAGE_STATIONS, (z, y, index) => {
    if (z > 4.6) return LIVERY.nose;
    const underside = index >= 3 && index <= 5;
    return underside ? LIVERY.lower : LIVERY.upper;
  }));

  // Wings, with dihedral and an amber chevron along the leading edge.
  const wing = [
    [0.88, 0.02, 1.70],
    [5.40, 0.58, -0.50],
    [5.40, 0.58, -2.00],
    [0.88, 0.02, -2.40],
  ];
  parts.push(...buildPlate(wing, LIVERY.upper, LIVERY.lower, 0.1, 'wing'));
  parts.push(...buildPlate(wing.map((p) => [-p[0], p[1], p[2]]), LIVERY.upper, LIVERY.lower, 0.1, 'wing'));
  const chevron = [
    [1.60, 0.14, 1.34],
    [5.30, 0.68, -0.52],
    [5.30, 0.68, -0.96],
    [1.60, 0.14, 0.80],
  ];
  parts.push(facet(chevron, LIVERY.accent, { normal: [0, 1, 0], group: 'markings' }));
  parts.push(facet(chevron.map((p) => [-p[0], p[1], p[2]]), LIVERY.accent, { normal: [0, 1, 0], group: 'markings' }));

  // Tailplane.
  const tail = [
    [0.70, 0.30, -3.40],
    [2.50, 0.46, -4.20],
    [2.50, 0.46, -5.15],
    [0.70, 0.30, -5.10],
  ];
  parts.push(...buildPlate(tail, LIVERY.upper, LIVERY.lower, 0.07, 'tail'));
  parts.push(...buildPlate(tail.map((p) => [-p[0], p[1], p[2]]), LIVERY.upper, LIVERY.lower, 0.07, 'tail'));

  // Fin with its amber flash.
  parts.push(...buildVerticalPlate([
    [0, 0.70, -2.90],
    [0, 3.15, -4.25],
    [0, 3.15, -5.15],
    [0, 0.70, -5.30],
  ], LIVERY.upper, 0.07, 'fin'));
  parts.push(...buildVerticalPlate([
    [0, 2.10, -3.72],
    [0, 3.05, -4.26],
    [0, 3.05, -4.86],
    [0, 2.10, -4.52],
  ], LIVERY.accent, 0.1, 'markings'));

  parts.push(...buildCanopy());

  // Side intakes.
  for (const side of [1, -1]) {
    parts.push(facet([
      [side * 0.95, 0.42, 2.55],
      [side * 0.95, -0.30, 2.40],
      [side * 0.95, -0.30, 1.10],
      [side * 0.95, 0.42, 1.20],
    ], LIVERY.intake, { normal: [side, 0, 0], group: 'intake' }));
  }

  // Exhaust nozzle ring.
  const nozzleSegments = 10;
  for (let i = 0; i < nozzleSegments; i++) {
    const t0 = (i / nozzleSegments) * Math.PI * 2;
    const t1 = ((i + 1) / nozzleSegments) * Math.PI * 2;
    parts.push(facet([
      [Math.cos(t0) * 0.63, 0.02 + Math.sin(t0) * 0.60, -5.45],
      [Math.cos(t0) * 0.50, 0.02 + Math.sin(t0) * 0.48, -5.95],
      [Math.cos(t1) * 0.50, 0.02 + Math.sin(t1) * 0.48, -5.95],
      [Math.cos(t1) * 0.63, 0.02 + Math.sin(t1) * 0.60, -5.45],
    ], LIVERY.nozzle, { outwardFrom: [0, 0.02, -5.7], group: 'nozzle' }));
  }

  return parts;
}

/** The three legs, kept separate so they can be hidden when the gear is up. */
export function buildLandingGearGeometry() {
  const legs = [];
  const struts = [
    { x: 0, z: 3.10, drop: 1.95, wheel: 0.34 },
    { x: 1.75, z: -1.05, drop: 2.05, wheel: 0.42 },
    { x: -1.75, z: -1.05, drop: 2.05, wheel: 0.42 },
  ];
  for (const strut of struts) {
    legs.push({
      strut: facet([
        [strut.x - 0.09, -0.35, strut.z + 0.09],
        [strut.x + 0.09, -0.35, strut.z + 0.09],
        [strut.x + 0.09, -0.35 - strut.drop, strut.z - 0.02],
        [strut.x - 0.09, -0.35 - strut.drop, strut.z - 0.02],
      ], LIVERY.gear, { normal: [0, 0, 1], group: 'gear' }),
      hub: [strut.x, -0.35 - strut.drop, strut.z - 0.02],
      radius: strut.wheel,
    });
  }
  return legs;
}

const AIRFRAME = buildAirframeGeometry();
const GEAR = buildLandingGearGeometry();

/** Navigation and anti-collision lights, in body coordinates. */
const LIGHTS = [
  { offset: [-5.45, 0.62, -1.25], colour: '255,70,70', radius: 0.9, strobe: false, name: 'port' },
  { offset: [5.45, 0.62, -1.25], colour: '110,255,140', radius: 0.9, strobe: false, name: 'starboard' },
  { offset: [0, 3.25, -5.0], colour: '255,255,255', radius: 1.0, strobe: true, name: 'tail-strobe' },
  { offset: [0, -0.88, 0.6], colour: '255,90,70', radius: 0.8, strobe: true, name: 'beacon' },
  { offset: [-5.1, 0.35, -0.9], colour: '255,255,255', radius: 1.1, strobe: true, name: 'port-strobe' },
  { offset: [5.1, 0.35, -0.9], colour: '255,255,255', radius: 1.1, strobe: true, name: 'starboard-strobe' },
];

const screenBuffer = new Float64Array(32);
const polygonInfo = { nearDepth: 0, meanDepth: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };
const worldPoints = [vec(), vec(), vec(), vec()];
const drawList = [];

/**
 * Draw the aeroplane in the chase view: hull, gear, strobes and afterburner, depth-sorted and
 * back-face culled against the stored facet normals.
 */
export function drawAircraft(ctx, camera, state, light) {
  const basis = state.basis;
  drawList.length = 0;

  const collect = (part) => {
    const worldNormal = bodyToWorld(basis, [part.normal.x, part.normal.y, part.normal.z]);
    const centre = bodyToWorld(basis, [
      (part.points[0][0] + part.points[2][0]) / 2,
      (part.points[0][1] + part.points[2][1]) / 2,
      (part.points[0][2] + part.points[2][2]) / 2,
    ]);
    const toCamera = {
      x: camera.position.x - (state.position.x + centre.x),
      y: camera.position.y - (state.position.y + centre.y),
      z: camera.position.z - (state.position.z + centre.z),
    };
    if (dot(worldNormal, toCamera) <= 0) return;
    const depth = Math.hypot(toCamera.x, toCamera.y, toCamera.z);
    drawList.push({ part, worldNormal, depth });
  };

  for (const part of AIRFRAME) collect(part);
  if (state.gearDown) for (const leg of GEAR) collect(leg.strut);
  drawList.sort((a, b) => b.depth - a.depth);

  for (const entry of drawList) {
    const part = entry.part;
    const n = part.points.length;
    for (let i = 0; i < n; i++) {
      const p = bodyToWorld(basis, part.points[i]);
      worldPoints[i] = add(state.position, p);
    }
    const count = projectConvexPolygon(camera, worldPoints.slice(0, n), screenBuffer, polygonInfo);
    if (count < 3) continue;
    ctx.fillStyle = shadeFacet(part, entry.worldNormal, camera, light);
    ctx.beginPath();
    ctx.moveTo(screenBuffer[0], screenBuffer[1]);
    for (let k = 1; k < count; k++) ctx.lineTo(screenBuffer[k * 2], screenBuffer[k * 2 + 1]);
    ctx.closePath();
    ctx.fill();
  }

  if (state.gearDown) drawWheels(ctx, camera, state, light);
  drawAfterburner(ctx, camera, state);
  drawNavigationLights(ctx, camera, state);
}

function shadeFacet(part, worldNormal, camera, light) {
  const sun = light.sun;
  const lambert = Math.max(0, dot(worldNormal, sun));
  const skyLight = 0.4 + 0.6 * clamp(worldNormal.y, 0, 1);
  let shade = light.ambient * skyLight + light.direct * lambert;
  let r = part.colour[0] * shade + light.warm[0] * lambert * 1.2;
  let g = part.colour[1] * shade + light.warm[1] * lambert * 1.2;
  let b = part.colour[2] * shade + light.warm[2] * lambert * 1.2;
  if (part.gloss > 0) {
    // A tight highlight on glass, strongest when the sun is mirrored at the eye.
    const view = normalise({
      x: camera.position.x - camera.forward.x,
      y: camera.position.y - camera.forward.y,
      z: camera.position.z - camera.forward.z,
    });
    const half = normalise(add(sun, scale(camera.forward, -1)));
    const highlight = Math.pow(Math.max(0, dot(worldNormal, half)), 24) * part.gloss * 230;
    r += highlight;
    g += highlight;
    b += highlight;
  }
  return `rgb(${Math.round(clamp(r, 0, 255))},${Math.round(clamp(g, 0, 255))},${Math.round(clamp(b, 0, 255))})`;
}

function drawWheels(ctx, camera, state, light) {
  for (const leg of GEAR) {
    const hub = add(state.position, bodyToWorld(state.basis, leg.hub));
    const projected = projectWorldPoint(camera, hub);
    if (!projected) continue;
    const radius = screenRadius(camera, leg.radius, projected.depth);
    if (radius < 0.6) continue;
    ctx.fillStyle = `rgb(${Math.round(LIVERY.tyre[0] * light.ambient + 24)},${Math.round(LIVERY.tyre[1] * light.ambient + 24)},${Math.round(LIVERY.tyre[2] * light.ambient + 28)})`;
    ctx.beginPath();
    ctx.arc(projected.x, projected.y, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** The exhaust plume: a stack of additive cones that grows with throttle and reheat. */
function drawAfterburner(ctx, camera, state) {
  const power = state.flameout ? 0 : clamp(state.thrustSpool - 0.18, 0, 1);
  if (power <= 0.02) return;
  const reheat = state.afterburner && state.thrustSpool > 0.82 ? 1 : 0;
  const nozzle = add(state.position, bodyToWorld(state.basis, [0, 0.02, -5.95]));
  const tipLength = 2.0 + power * 3.4 + reheat * 7.5;
  const tip = add(state.position, bodyToWorld(state.basis, [0, 0.02, -5.95 - tipLength]));
  const a = projectWorldPoint(camera, nozzle);
  const b = projectWorldPoint(camera, tip);
  if (!a || !b) return;
  const mouth = screenRadius(camera, 0.52, a.depth);
  const flicker = 0.82 + 0.18 * Math.sin(state.time * 47);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const layers = reheat ? 3 : 2;
  for (let i = layers; i >= 1; i--) {
    const spread = (i / layers);
    const grd = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
    const core = reheat ? '255,232,190' : '180,206,255';
    const edge = reheat ? '255,120,40' : '90,140,235';
    grd.addColorStop(0, `rgba(${core},${0.5 * flicker * (1.1 - spread * 0.5)})`);
    grd.addColorStop(0.35, `rgba(${edge},${0.34 * flicker * (1.1 - spread * 0.5)})`);
    grd.addColorStop(1, 'rgba(60,70,120,0)');
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.moveTo(a.x - (-(b.y - a.y) / (Math.hypot(b.x - a.x, b.y - a.y) || 1)) * mouth * spread,
      a.y - ((b.x - a.x) / (Math.hypot(b.x - a.x, b.y - a.y) || 1)) * mouth * spread);
    ctx.lineTo(a.x + (-(b.y - a.y) / (Math.hypot(b.x - a.x, b.y - a.y) || 1)) * mouth * spread,
      a.y + ((b.x - a.x) / (Math.hypot(b.x - a.x, b.y - a.y) || 1)) * mouth * spread);
    ctx.lineTo(b.x, b.y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Wingtip navigation lights and the anti-collision strobes, as small additive blooms. */
function drawNavigationLights(ctx, camera, state) {
  const strobePhase = (state.time % 1.1) / 1.1;
  const strobeOn = strobePhase < 0.08 || (strobePhase > 0.14 && strobePhase < 0.2);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const lamp of LIGHTS) {
    if (lamp.strobe && !strobeOn) continue;
    const position = add(state.position, bodyToWorld(state.basis, lamp.offset));
    const projected = projectWorldPoint(camera, position);
    if (!projected) continue;
    const radius = Math.max(1.6, screenRadius(camera, lamp.radius, projected.depth));
    const grd = ctx.createRadialGradient(projected.x, projected.y, 0, projected.x, projected.y, radius * 3.4);
    grd.addColorStop(0, `rgba(${lamp.colour},0.95)`);
    grd.addColorStop(0.3, `rgba(${lamp.colour},0.45)`);
    grd.addColorStop(1, `rgba(${lamp.colour},0)`);
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(projected.x, projected.y, radius * 3.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** A soft silhouette dropped onto the terrain under the aeroplane, which sells its altitude. */
export function drawAircraftShadow(ctx, camera, world, state, light) {
  if (state.altitudeAgl > 420 || light.direct < 0.12) return;
  const silhouette = [
    [0, 0, 6.0],
    [5.4, 0, -0.6],
    [2.4, 0, -4.6],
    [0, 0, -5.6],
    [-2.4, 0, -4.6],
    [-5.4, 0, -0.6],
  ];
  const points = [];
  for (const offset of silhouette) {
    const world3 = add(state.position, bodyToWorld(state.basis, offset));
    const ground = sampleTerrainHeight(world, world3.x, world3.z);
    points.push(vec(world3.x, Math.max(ground, SEA_LEVEL) + 0.45, world3.z));
  }
  const count = projectConvexPolygon(camera, points, screenBuffer, polygonInfo);
  if (count < 3) return;
  const fade = 0.34 * (1 - clamp(state.altitudeAgl / 420, 0, 1));
  ctx.save();
  ctx.globalAlpha = fade;
  ctx.fillStyle = 'rgb(18,24,34)';
  ctx.beginPath();
  ctx.moveTo(screenBuffer[0], screenBuffer[1]);
  for (let k = 1; k < count; k++) ctx.lineTo(screenBuffer[k * 2], screenBuffer[k * 2 + 1]);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
