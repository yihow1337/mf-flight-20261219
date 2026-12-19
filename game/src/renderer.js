// Scene composition: everything the pilot sees out of the window, in the order it must be painted.
//
//   sky gradient laid out along the horizon normal (so it banks with the aeroplane)
//   -> sun and its bloom -> high cirrus -> far cloud banks
//   -> the heightfield (terrainMesh.js) -> runways, markings and lights -> landmarks
//   -> target gates -> the aeroplane and its shadow -> near cloud puffs -> weather
//
// Clouds are split at a distance threshold: banks beyond it are painted before the terrain so the
// mountains stand in front of them, and the puffs the aeroplane is actually flying among are
// painted after, so they pass over the wing.

import {
  vec, add, scale, dot, cross, normalise, clamp, smoothstep, lerp, subtract,
} from './vectorMath.js';
import { PALETTE, UNITS, AIRCRAFT } from './config.js';
import {
  projectWorldPoint, projectDirection, projectConvexPolygon, horizonScreenLine, screenRadius,
} from './camera.js';
import { drawTerrainMesh, fogBlend, shadeFlatSurface, mixToString } from './terrainMesh.js';
import { drawAircraft, drawAircraftShadow } from './aircraftModel.js';
import { sampleTerrainHeight, SEA_LEVEL } from './terrain.js';
import { hash2 } from './noise.js';

const NEAR_CLOUD_DISTANCE = 2200;

const screenBuffer = new Float64Array(96);
const polygonInfo = { nearDepth: 0, meanDepth: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };

export function createRenderer(canvas) {
  const ctx = canvas.getContext('2d', { alpha: false });
  return {
    canvas,
    ctx,
    cloudSprites: null,
    cloudSpriteKey: '',
    frame: 0,
  };
}

/** Sun direction, how much light is direct and how warm it is, all from the mission's weather. */
export function computeLighting(world) {
  const weather = world.weather;
  const sun = world.sun;
  const elevation = Math.max(0.02, sun.y);
  const direct = (1 - weather.overcast) * clamp(0.3 + elevation * 1.2, 0, 1.12);
  const ambient = 0.56 + weather.overcast * 0.26 + elevation * 0.06;
  const warmth = clamp(1 - elevation * 1.5, 0, 1);
  return {
    sun,
    direct,
    ambient,
    overcast: weather.overcast,
    warm: [36 * warmth * direct, 15 * warmth * direct, -10 * warmth * direct],
  };
}

/** Haze colour and reach; the storm shortens visibility and greys the horizon. */
export function computeFog(world) {
  const weather = world.weather;
  const colour = [
    lerp(PALETTE.horizonHaze[0], PALETTE.groundHaze[0], weather.overcast),
    lerp(PALETTE.horizonHaze[1], PALETTE.groundHaze[1], weather.overcast),
    lerp(PALETTE.horizonHaze[2], PALETTE.groundHaze[2], weather.overcast),
  ];
  return { colour, visibility: weather.visibility, floor: weather.overcast * 0.07 };
}

// ---- sky ----

/**
 * Fill the frame with the sky. The gradient axis is the horizon's normal rather than the screen's
 * vertical, so in a 70-degree bank the sky really does come down the side of the canvas.
 */
export function drawSky(ctx, camera, world, light, fog) {
  const horizon = horizonScreenLine(camera);
  let highest = -Infinity;
  let lowest = Infinity;
  const corners = [[0, 0], [camera.width, 0], [0, camera.height], [camera.width, camera.height]];
  for (const [cx, cy] of corners) {
    const d = (cx - horizon.x) * horizon.upX + (cy - horizon.y) * horizon.upY;
    if (d > highest) highest = d;
    if (d < lowest) lowest = d;
  }
  highest += 4;
  lowest -= 4;
  const span = Math.max(1, highest - lowest);
  const gradient = ctx.createLinearGradient(
    horizon.x + horizon.upX * highest, horizon.y + horizon.upY * highest,
    horizon.x + horizon.upX * lowest, horizon.y + horizon.upY * lowest,
  );
  const horizonStop = clamp(highest / span, 0, 1);
  const overcast = world.weather.overcast;
  const zenith = mixRgb(PALETTE.zenith, PALETTE.groundHaze, overcast * 0.8);
  const middle = mixRgb(PALETTE.skyMid, PALETTE.groundHaze, overcast * 0.75);
  const rim = mixRgb(PALETTE.horizonHaze, PALETTE.groundHaze, overcast * 0.6);

  addStop(gradient, 0, zenith);
  addStop(gradient, horizonStop * 0.42, middle);
  addStop(gradient, Math.max(0, horizonStop - 0.015), rim);
  addStop(gradient, horizonStop, fog.colour);
  addStop(gradient, Math.min(1, horizonStop + 0.05), mixRgb(fog.colour, PALETTE.groundHaze, 0.8));
  addStop(gradient, 1, mixRgb(PALETTE.groundHaze, [60, 68, 74], 0.45));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, camera.width, camera.height);
  return horizon;
}

function addStop(gradient, position, colour) {
  gradient.addColorStop(clamp(position, 0, 1), `rgb(${Math.round(colour[0])},${Math.round(colour[1])},${Math.round(colour[2])})`);
}

function mixRgb(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/** The sun: a hard core inside two soft blooms, dimmed by overcast. */
export function drawSunDisc(ctx, camera, world, light) {
  const projected = projectDirection(camera, world.sun);
  if (!projected) return;
  const strength = clamp(1 - world.weather.overcast * 0.85, 0.08, 1);
  const bloom = camera.height * 0.46;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const wide = ctx.createRadialGradient(projected.x, projected.y, 0, projected.x, projected.y, bloom);
  wide.addColorStop(0, `rgba(${PALETTE.sunGlow.join(',')},${0.42 * strength})`);
  wide.addColorStop(0.28, `rgba(${PALETTE.sunGlow.join(',')},${0.14 * strength})`);
  wide.addColorStop(1, 'rgba(255,200,130,0)');
  ctx.fillStyle = wide;
  ctx.beginPath();
  ctx.arc(projected.x, projected.y, bloom, 0, Math.PI * 2);
  ctx.fill();

  const coreRadius = camera.height * 0.032;
  const core = ctx.createRadialGradient(projected.x, projected.y, 0, projected.x, projected.y, coreRadius * 2.6);
  core.addColorStop(0, `rgba(${PALETTE.sunCore.join(',')},${0.98 * strength})`);
  core.addColorStop(0.42, `rgba(${PALETTE.sunGlow.join(',')},${0.6 * strength})`);
  core.addColorStop(1, 'rgba(255,190,120,0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(projected.x, projected.y, coreRadius * 2.6, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/** Thin high cloud, placed by angle rather than position because it is effectively at infinity. */
export function drawCirrusDeck(ctx, camera, world) {
  ctx.save();
  for (const streak of world.clouds.cirrus) {
    const direction = vec(
      Math.sin(streak.heading) * Math.cos(streak.elevation),
      Math.sin(streak.elevation),
      Math.cos(streak.heading) * Math.cos(streak.elevation),
    );
    const projected = projectDirection(camera, direction);
    if (!projected) continue;
    const width = streak.width * camera.focal;
    const height = streak.height * camera.focal;
    if (projected.x < -width || projected.x > camera.width + width) continue;
    const gradient = ctx.createRadialGradient(projected.x, projected.y, 0, projected.x, projected.y, width);
    gradient.addColorStop(0, `rgba(255,255,255,${streak.opacity})`);
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.save();
    ctx.translate(projected.x, projected.y);
    ctx.scale(1, Math.max(0.02, height / width));
    ctx.beginPath();
    ctx.arc(0, 0, width, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

/**
 * Pre-render three shades of cloud puff once per weather, so a frame with six hundred puffs costs
 * six hundred drawImage calls instead of six hundred radial gradients.
 */
function ensureCloudSprites(renderer, world) {
  const key = world.weather.name;
  if (renderer.cloudSpriteKey === key && renderer.cloudSprites) return renderer.cloudSprites;
  const shades = [
    [255, 255, 255],
    mixRgb([235, 240, 248], [150, 162, 176], world.weather.overcast),
    mixRgb([186, 196, 212], [96, 104, 116], world.weather.overcast),
  ];
  renderer.cloudSprites = shades.map((shade) => {
    const size = 128;
    const sprite = document.createElement('canvas');
    sprite.width = size;
    sprite.height = size;
    const c = sprite.getContext('2d');
    const gradient = c.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, `rgba(${shade.map(Math.round).join(',')},0.95)`);
    gradient.addColorStop(0.42, `rgba(${shade.map(Math.round).join(',')},0.6)`);
    gradient.addColorStop(0.78, `rgba(${shade.map(Math.round).join(',')},0.16)`);
    gradient.addColorStop(1, `rgba(${shade.map(Math.round).join(',')},0)`);
    c.fillStyle = gradient;
    c.fillRect(0, 0, size, size);
    return sprite;
  });
  renderer.cloudSpriteKey = key;
  return renderer.cloudSprites;
}

/**
 * Draw the cumulus deck. `band` selects the far banks (painted under the terrain) or the near
 * puffs (painted over it).
 */
export function drawCloudPuffs(renderer, ctx, camera, world, light, fog, band, time) {
  const sprites = ensureCloudSprites(renderer, world);
  const visible = [];
  for (const cloud of world.clouds.clouds) {
    const driftX = Math.sin(world.weather.windHeading) * world.weather.windSpeed * cloud.drift * time * 0.35;
    const driftZ = Math.cos(world.weather.windHeading) * world.weather.windSpeed * cloud.drift * time * 0.35;
    const dx = cloud.x + driftX - camera.position.x;
    const dy = cloud.y - camera.position.y;
    const dz = cloud.z + driftZ - camera.position.z;
    const depth = dx * camera.forward.x + dy * camera.forward.y + dz * camera.forward.z;
    if (depth <= 40) continue;
    const distance = Math.hypot(dx, dy, dz);
    if (distance > fog.visibility * 1.05) continue;
    const isNear = distance < NEAR_CLOUD_DISTANCE;
    if ((band === 'near') !== isNear) continue;
    visible.push({ cloud, distance, driftX, driftZ });
  }
  visible.sort((a, b) => b.distance - a.distance);

  ctx.save();
  for (const entry of visible) {
    const { cloud, driftX, driftZ } = entry;
    const fade = 1 - fogBlend(entry.distance, fog) * 0.75;
    for (const puff of cloud.puffs) {
      const position = vec(cloud.x + driftX + puff.dx, cloud.y + puff.dy, cloud.z + driftZ + puff.dz);
      const projected = projectWorldPoint(camera, position);
      if (!projected) continue;
      const radius = screenRadius(camera, puff.radius, projected.depth);
      if (radius < 1.5 || radius > camera.width * 4) continue;
      if (projected.x + radius < 0 || projected.x - radius > camera.width) continue;
      if (projected.y + radius < 0 || projected.y - radius > camera.height) continue;
      // The underside of a puff is darker; pick the sprite by how far below the cloud top it sits.
      const lit = clamp(puff.shade - (puff.dy < 0 ? 0.22 : 0) + light.sun.y * 0.12, 0, 1);
      const sprite = sprites[lit > 0.82 ? 0 : lit > 0.6 ? 1 : 2];
      ctx.globalAlpha = clamp(fade * (0.5 + 0.5 * cloud.puffs.length / 8), 0, 1) * 0.92;
      ctx.drawImage(sprite, projected.x - radius, projected.y - radius, radius * 2, radius * 2);
    }
  }
  ctx.restore();
}

// ---- ground structures ----

function fillProjected(ctx, camera, points, colour, fog, alpha = 1) {
  const count = projectConvexPolygon(camera, points, screenBuffer, polygonInfo);
  if (count < 3) return false;
  const haze = fogBlend(polygonInfo.meanDepth, fog);
  ctx.globalAlpha = alpha;
  ctx.fillStyle = mixToString(colour, fog.colour, haze);
  ctx.beginPath();
  ctx.moveTo(screenBuffer[0], screenBuffer[1]);
  for (let k = 1; k < count; k++) ctx.lineTo(screenBuffer[k * 2], screenBuffer[k * 2 + 1]);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  return true;
}

/** A rectangle lying on the strip, given in along/across metres from its centre. */
function runwayRectangle(runway, alongCentre, acrossCentre, alongSize, acrossSize, lift = 0.06) {
  const f = runway.forward;
  const r = runway.right;
  const y = runway.elevation + lift;
  const a0 = alongCentre - alongSize / 2;
  const a1 = alongCentre + alongSize / 2;
  const c0 = acrossCentre - acrossSize / 2;
  const c1 = acrossCentre + acrossSize / 2;
  const corner = (along, across) => vec(
    runway.centreX + f.x * along + r.x * across,
    y,
    runway.centreZ + f.z * along + r.z * across,
  );
  return [corner(a0, c0), corner(a1, c0), corner(a1, c1), corner(a0, c1)];
}

/**
 * A full strip: apron, pavement, threshold piano keys, touchdown-zone bars, aiming point,
 * centreline, edge lines, edge and threshold lights, approach lights and the PAPI.
 */
export function drawRunway(ctx, camera, runway, light, fog, time) {
  const distance = Math.hypot(runway.centreX - camera.position.x, runway.centreZ - camera.position.z);
  if (distance > fog.visibility * 1.1) return;
  const up = vec(0, 1, 0);
  const pavement = shadeFlatSurface(PALETTE.asphalt, up, light);
  const marking = shadeFlatSurface(PALETTE.marking, up, light);
  const apron = shadeFlatSurface([74, 76, 72], up, light);

  fillProjected(ctx, camera, runwayRectangle(runway, 0, 0, runway.length + 150, runway.width + 90, 0.02), apron, fog);
  fillProjected(ctx, camera, runwayRectangle(runway, 0, 0, runway.length, runway.width, 0.05), pavement, fog);

  const half = runway.length / 2;
  // Piano keys at both thresholds.
  for (const end of [-1, 1]) {
    for (let i = 0; i < 8; i++) {
      const across = (i - 3.5) * (runway.width / 9);
      fillProjected(ctx, camera, runwayRectangle(runway, end * (half - 24), across, 30, runway.width / 16, 0.08), marking, fog);
    }
  }
  // Aiming point blocks and touchdown-zone bars, 300 m and beyond from each threshold.
  for (const end of [-1, 1]) {
    for (const side of [-1, 1]) {
      fillProjected(ctx, camera, runwayRectangle(runway, end * (half - 320), side * runway.width * 0.2, 46, 5.2, 0.08), marking, fog);
      for (let z = 0; z < 3; z++) {
        const along = end * (half - 150 - z * 150);
        fillProjected(ctx, camera, runwayRectangle(runway, along, side * runway.width * 0.32, 20, 2.6, 0.08), marking, fog);
      }
    }
  }
  // Centreline dashes and edge lines.
  const dashes = Math.round(runway.length / 60);
  for (let i = 0; i < dashes; i++) {
    const along = -half + 40 + i * ((runway.length - 80) / (dashes - 1 || 1));
    fillProjected(ctx, camera, runwayRectangle(runway, along, 0, 26, 1.1, 0.08), marking, fog);
  }
  for (const side of [-1, 1]) {
    fillProjected(ctx, camera, runwayRectangle(runway, 0, side * (runway.width / 2 - 1.4), runway.length - 10, 1.0, 0.08), marking, fog);
  }

  drawRunwayLights(ctx, camera, runway, light, fog, time);
  if (runway.hasApproachLights) drawApproachLights(ctx, camera, runway, light, fog, time);
  if (runway.hasPapi) drawPapi(ctx, camera, runway, fog);
}

function drawLightBloom(ctx, camera, position, colour, radius, intensity, fog) {
  const projected = projectWorldPoint(camera, position);
  if (!projected) return;
  const distance = projected.depth;
  if (distance > fog.visibility) return;
  const size = Math.max(1.3, screenRadius(camera, radius, distance));
  if (projected.x < -40 || projected.x > camera.width + 40 || projected.y < -40 || projected.y > camera.height + 40) return;
  const alpha = clamp(intensity * (1 - fogBlend(distance, fog) * 0.55), 0, 1);
  const gradient = ctx.createRadialGradient(projected.x, projected.y, 0, projected.x, projected.y, size * 3.2);
  gradient.addColorStop(0, `rgba(${colour},${alpha})`);
  gradient.addColorStop(0.35, `rgba(${colour},${alpha * 0.4})`);
  gradient.addColorStop(1, `rgba(${colour},0)`);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(projected.x, projected.y, size * 3.2, 0, Math.PI * 2);
  ctx.fill();
}

function drawRunwayLights(ctx, camera, runway, light, fog, time) {
  const glow = clamp(1.25 - light.direct, 0.35, 1);
  const f = runway.forward;
  const r = runway.right;
  const half = runway.length / 2;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let along = -half; along <= half; along += 60) {
    for (const side of [-1, 1]) {
      const position = vec(
        runway.centreX + f.x * along + r.x * side * (runway.width / 2 + 3),
        runway.elevation + 0.7,
        runway.centreZ + f.z * along + r.z * side * (runway.width / 2 + 3),
      );
      drawLightBloom(ctx, camera, position, '255,238,196', 1.0, 0.72 * glow, fog);
    }
  }
  for (let i = 0; i < 9; i++) {
    const across = (i - 4) * (runway.width / 8.5);
    const green = vec(
      runway.centreX - f.x * half + r.x * across,
      runway.elevation + 0.7,
      runway.centreZ - f.z * half + r.z * across,
    );
    drawLightBloom(ctx, camera, green, '90,255,150', 1.0, 0.9 * glow, fog);
    const red = vec(
      runway.centreX + f.x * half + r.x * across,
      runway.elevation + 0.7,
      runway.centreZ + f.z * half + r.z * across,
    );
    drawLightBloom(ctx, camera, red, '255,90,90', 1.0, 0.8 * glow, fog);
  }
  ctx.restore();
}

/** The lead-in bars and the 300 m crossbar that make a runway findable in weather. */
function drawApproachLights(ctx, camera, runway, light, fog, time) {
  const glow = clamp(1.3 - light.direct, 0.4, 1.1);
  const f = runway.forward;
  const r = runway.right;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const strobeStep = Math.floor((time * 6) % 8);
  for (let i = 1; i <= 8; i++) {
    const range = i * 60;
    const base = vec(
      runway.threshold.x - f.x * range,
      runway.elevation + 1.4,
      runway.threshold.z - f.z * range,
    );
    const flash = i === 8 - strobeStep ? 1.6 : 1;
    for (let k = -1; k <= 1; k++) {
      drawLightBloom(ctx, camera, add(base, scale(r, k * 4)), '255,250,230', 1.1, 0.8 * glow * flash, fog);
    }
    if (i === 5) {
      for (let k = -5; k <= 5; k++) {
        if (Math.abs(k) <= 1) continue;
        drawLightBloom(ctx, camera, add(base, scale(r, k * 4)), '255,250,230', 1.1, 0.7 * glow, fog);
      }
    }
  }
  ctx.restore();
}

/**
 * Precision approach path indicator. Each of the four boxes shows white above its own slope angle
 * and red below it, so two red and two white means the eye is on the 3.2 degree path.
 */
function drawPapi(ctx, camera, runway, fog) {
  const f = runway.forward;
  const r = runway.right;
  const base = vec(
    runway.threshold.x + f.x * 60 + r.x * -(runway.width / 2 + 22),
    runway.elevation + 1.1,
    runway.threshold.z + f.z * 60 + r.z * -(runway.width / 2 + 22),
  );
  const toEye = subtract(camera.position, base);
  const range = Math.hypot(toEye.x, toEye.z);
  const angle = Math.atan2(toEye.y, Math.max(range, 1)) * UNITS.radiansToDegrees;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 4; i++) {
    const threshold = 2.6 + i * 0.4;
    const white = angle > threshold;
    const position = add(base, scale(r, -i * 9));
    drawLightBloom(ctx, camera, position, white ? '255,252,240' : '255,72,62', 1.5, 1.0, fog);
  }
  ctx.restore();
}

/** A rectangular block standing on the ground: towers, hangars and lighthouse shafts. */
function drawBox(ctx, camera, cx, cz, baseY, width, depth, height, heading, colour, light, fog) {
  const sin = Math.sin(heading);
  const cos = Math.cos(heading);
  const f = vec(sin, 0, cos);
  const r = vec(cos, 0, -sin);
  const corner = (along, across, y) => vec(
    cx + f.x * along + r.x * across,
    baseY + y,
    cz + f.z * along + r.z * across,
  );
  const hw = width / 2;
  const hd = depth / 2;
  const faces = [
    { points: [corner(hd, -hw, 0), corner(hd, hw, 0), corner(hd, hw, height), corner(hd, -hw, height)], normal: f },
    { points: [corner(-hd, hw, 0), corner(-hd, -hw, 0), corner(-hd, -hw, height), corner(-hd, hw, height)], normal: scale(f, -1) },
    { points: [corner(hd, hw, 0), corner(-hd, hw, 0), corner(-hd, hw, height), corner(hd, hw, height)], normal: r },
    { points: [corner(-hd, -hw, 0), corner(hd, -hw, 0), corner(hd, -hw, height), corner(-hd, -hw, height)], normal: scale(r, -1) },
    { points: [corner(-hd, -hw, height), corner(hd, -hw, height), corner(hd, hw, height), corner(-hd, hw, height)], normal: vec(0, 1, 0) },
  ];
  for (const face of faces) {
    const toCamera = subtract(camera.position, face.points[0]);
    if (dot(face.normal, toCamera) <= 0) continue;
    fillProjected(ctx, camera, face.points, shadeFlatSurface(colour, face.normal, light), fog);
  }
}

/** Towers, hangars, the lighthouse and the ridge masts, back to front. */
export function drawLandmarks(ctx, camera, world, light, fog, time) {
  const sorted = world.landmarks
    .map((item) => ({ item, distance: Math.hypot(item.x - camera.position.x, item.z - camera.position.z) }))
    .filter((entry) => entry.distance < fog.visibility)
    .sort((a, b) => b.distance - a.distance);

  for (const { item } of sorted) {
    if (item.kind === 'tower') {
      drawBox(ctx, camera, item.x, item.z, item.base, 9, 9, item.height, item.heading, [168, 164, 152], light, fog);
      drawBox(ctx, camera, item.x, item.z, item.base + item.height, 13, 13, 5.5, item.heading, [52, 66, 82], light, fog);
    } else if (item.kind === 'hangar') {
      drawBox(ctx, camera, item.x, item.z, item.base, 34, 26, item.height, item.heading, [128, 134, 140], light, fog);
      drawBox(ctx, camera, item.x, item.z, item.base + item.height, 30, 26, 3.2, item.heading, [92, 100, 110], light, fog);
    } else if (item.kind === 'lighthouse') {
      drawBox(ctx, camera, item.x, item.z, item.base, 7, 7, item.height, 0, [226, 228, 230], light, fog);
      drawBox(ctx, camera, item.x, item.z, item.base + item.height, 5, 5, 4, 0, [60, 54, 58], light, fog);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const sweep = 0.4 + 0.6 * Math.pow(Math.max(0, Math.sin(time * 0.9)), 6);
      drawLightBloom(ctx, camera, vec(item.x, item.base + item.height + 2, item.z), '255,240,180', 2.6, sweep, fog);
      ctx.restore();
    } else if (item.kind === 'mast') {
      drawBox(ctx, camera, item.x, item.z, item.base, 2.2, 2.2, item.height, item.heading, [122, 118, 112], light, fog);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const blink = (time * 0.8 + item.x * 0.001) % 1 < 0.5 ? 1 : 0.18;
      drawLightBloom(ctx, camera, vec(item.x, item.base + item.height + 1.5, item.z), '255,80,70', 1.4, blink, fog);
      ctx.restore();
    }
  }
}

// ---- target gates ----

/**
 * A gate is a glowing ring in space: a bright rim, a faint membrane across the opening, eight
 * radial struts and a number. The next gate is amber, later ones cyan, and taken ones go dim.
 */
export function drawTargetRings(ctx, camera, world, rings, nextIndex, light, fog, time) {
  const sorted = rings
    .map((ring) => ({ ring, distance: Math.hypot(ring.centre.x - camera.position.x, ring.centre.y - camera.position.y, ring.centre.z - camera.position.z) }))
    .filter((entry) => entry.distance < fog.visibility * 1.1)
    .sort((a, b) => b.distance - a.distance);

  for (const { ring, distance } of sorted) {
    const isNext = ring.index === nextIndex;
    const colour = ring.passed ? '90,210,140' : isNext ? '255,196,86' : '110,220,255';
    const segments = 44;
    const points = [];
    for (let i = 0; i < segments; i++) {
      const angle = (i / segments) * Math.PI * 2;
      const offset = add(scale(ring.right, Math.cos(angle) * ring.radius), scale(ring.up, Math.sin(angle) * ring.radius));
      const projected = projectWorldPoint(camera, add(ring.centre, offset));
      if (!projected) {
        points.length = 0;
        break;
      }
      points.push(projected);
    }
    if (points.length < 8) continue;

    const fade = clamp(1 - fogBlend(distance, fog) * 0.8, 0.08, 1);
    const pulse = ring.passed ? 0.35 : 0.72 + 0.28 * Math.sin(time * (isNext ? 4.2 : 1.9));
    const rimWidth = Math.max(1.4, screenRadius(camera, ring.radius * 0.055, distance));

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();

    // Membrane.
    ctx.fillStyle = `rgba(${colour},${0.07 * fade * pulse})`;
    ctx.fill();
    // Outer halo, then the hard rim.
    ctx.strokeStyle = `rgba(${colour},${0.22 * fade * pulse})`;
    ctx.lineWidth = rimWidth * 4.5;
    ctx.stroke();
    ctx.strokeStyle = `rgba(${colour},${0.85 * fade * pulse})`;
    ctx.lineWidth = rimWidth;
    ctx.stroke();

    // Radial struts.
    const centreProjected = projectWorldPoint(camera, ring.centre);
    if (centreProjected) {
      ctx.strokeStyle = `rgba(${colour},${0.3 * fade * pulse})`;
      ctx.lineWidth = Math.max(0.8, rimWidth * 0.4);
      ctx.beginPath();
      for (let i = 0; i < segments; i += segments / 8) {
        const p = points[Math.round(i) % points.length];
        ctx.moveTo(centreProjected.x, centreProjected.y);
        ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
    ctx.restore();

    // The gate number, upright on screen so it is readable from any attitude.
    if (centreProjected && !ring.passed) {
      const size = clamp(screenRadius(camera, ring.radius * 0.42, distance), 8, 52);
      ctx.save();
      ctx.font = `600 ${size}px ui-monospace, "DejaVu Sans Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = `rgba(${colour},${0.5 * fade})`;
      ctx.fillText(String(ring.index + 1), centreProjected.x, centreProjected.y);
      ctx.restore();
    }
  }
}

/** Driving rain, drawn as short screen-space streaks seeded so a captured frame is repeatable. */
export function drawWeatherOverlay(ctx, camera, world, state, frame) {
  const intensity = world.weather.overcast;
  if (intensity < 0.3) return;
  const count = Math.round(220 * intensity);
  const speedTilt = clamp(state.airspeed / 160, 0.2, 1.4);
  ctx.save();
  ctx.strokeStyle = `rgba(206,224,238,${0.26 * intensity})`;
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (let i = 0; i < count; i++) {
    const seedX = hash2(i, frame >> 1, 4242);
    const seedY = hash2(i + 977, frame >> 1, 8181);
    const x = seedX * camera.width;
    const y = seedY * camera.height;
    const length = 16 + seedY * 26 * speedTilt;
    ctx.moveTo(x, y);
    ctx.lineTo(x - 5 * speedTilt, y + length);
  }
  ctx.stroke();
  ctx.restore();
}

/** A vignette and a touch of lens warmth, which pulls the whole frame together. */
export function drawAtmosphericPolish(ctx, camera, light) {
  const gradient = ctx.createRadialGradient(
    camera.centreX, camera.centreY, camera.height * 0.34,
    camera.centreX, camera.centreY, camera.height * 0.95,
  );
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, 'rgba(8,14,26,0.20)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, camera.width, camera.height);
}

/**
 * One frame of the world. The HUD and the cockpit interior are drawn by their own modules after
 * this returns, so this function never touches two-dimensional instrument space.
 */
export function renderWorld(renderer, camera, world, state, scene) {
  const ctx = renderer.ctx;
  const light = computeLighting(world);
  const fog = computeFog(world);
  renderer.frame++;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  drawSky(ctx, camera, world, light, fog);
  drawSunDisc(ctx, camera, world, light);
  drawCirrusDeck(ctx, camera, world);
  drawCloudPuffs(renderer, ctx, camera, world, light, fog, 'far', scene.time);

  drawTerrainMesh(ctx, camera, world, light, fog);

  for (const runway of world.runways) drawRunway(ctx, camera, runway, light, fog, scene.time);
  drawLandmarks(ctx, camera, world, light, fog, scene.time);
  if (scene.rings) drawTargetRings(ctx, camera, world, scene.rings, scene.nextRing, light, fog, scene.time);

  if (camera.mode !== 'cockpit') {
    drawAircraftShadow(ctx, camera, world, state, light);
    drawAircraft(ctx, camera, state, light);
  }

  drawCloudPuffs(renderer, ctx, camera, world, light, fog, 'near', scene.time);
  drawWeatherOverlay(ctx, camera, world, state, renderer.frame);
  drawAtmosphericPolish(ctx, camera, light);
  return { light, fog };
}
