// The eye: camera rigs, the perspective transform, near-plane clipping and the horizon line.
//
// There is no 4x4 matrix here on purpose. The camera carries its three orthonormal world axes, so
// transforming a point is three dot products, and the renderer calls it tens of thousands of times
// a frame. Screen coordinates are pixels with the origin at the top-left corner.

import {
  vec, add, subtract, scale, dot, cross, normalise, length, clamp, lerp,
  quaternionBasis, bodyToWorld,
} from './vectorMath.js';
import { CAMERA } from './config.js';
import { sampleTerrainHeight } from './terrain.js';

export function createCamera() {
  return {
    position: vec(0, 200, -200),
    right: vec(1, 0, 0),
    up: vec(0, 1, 0),
    forward: vec(0, 0, 1),
    width: 1280,
    height: 720,
    centreX: 640,
    centreY: 360,
    focal: 700,
    fieldOfView: CAMERA.chaseFieldOfView,
    nearPlane: CAMERA.nearPlane,
    mode: 'chase',
    shake: 0,
    initialised: false,
  };
}

/** Recompute the pixel geometry after a resize; focal length comes from the vertical field. */
export function updateCameraViewport(camera, width, height, fieldOfView) {
  camera.width = width;
  camera.height = height;
  camera.centreX = width / 2;
  camera.centreY = height / 2;
  camera.fieldOfView = fieldOfView;
  camera.focal = (height / 2) / Math.tan(fieldOfView / 2);
}

function orthonormalise(camera, forward, upHint) {
  const f = normalise(forward);
  let u = subtract(upHint, scale(f, dot(upHint, f)));
  if (length(u) < 1e-4) u = subtract(vec(0, 1, 0), scale(f, dot(vec(0, 1, 0), f)));
  u = normalise(u);
  camera.forward = f;
  camera.up = u;
  camera.right = normalise(cross(u, f));
}

/**
 * Trailing chase rig. The camera takes all of the aeroplane's heading and pitch but only part of
 * its bank, and lags behind its ideal spot, so a hard roll reads as a roll instead of throwing the
 * whole world sideways.
 */
export function setChaseView(camera, state, world, dt) {
  const basis = quaternionBasis(state.orientation);
  const rollBlend = 0.45;
  const blendedUp = normalise(add(scale(vec(0, 1, 0), 1 - rollBlend), scale(basis.up, rollBlend)));
  const speedPull = clamp(state.airspeed / 180, 0, 1.4);
  const distance = CAMERA.chaseDistance * (1 + 0.22 * speedPull);
  const ideal = add(
    add(state.position, scale(basis.forward, -distance)),
    scale(blendedUp, CAMERA.chaseHeight + 1.6 * speedPull),
  );

  if (!camera.initialised) {
    camera.position = ideal;
    camera.initialised = true;
  } else {
    const blend = 1 - Math.exp(-CAMERA.chaseLag * dt);
    camera.position = {
      x: lerp(camera.position.x, ideal.x, blend),
      y: lerp(camera.position.y, ideal.y, blend),
      z: lerp(camera.position.z, ideal.z, blend),
    };
  }

  // Never let the lens dig into the hillside.
  const ground = sampleTerrainHeight(world, camera.position.x, camera.position.z);
  const floor = Math.max(ground, 0) + 3.4;
  if (camera.position.y < floor) camera.position.y = floor;

  const lookAt = add(state.position, scale(basis.forward, 16));
  orthonormalise(camera, subtract(lookAt, camera.position), blendedUp);
  camera.mode = 'chase';
  const stretch = 1 + CAMERA.speedFieldOfViewStretch * clamp(state.airspeed / 220, 0, 1.3);
  updateCameraViewport(camera, camera.width, camera.height, CAMERA.chaseFieldOfView * stretch);
  applyShake(camera, state, dt);
}

/** Cockpit rig: the pilot's eye, rolling with the airframe exactly as the real view would. */
export function setCockpitView(camera, state, world, dt) {
  const basis = quaternionBasis(state.orientation);
  camera.position = add(state.position, bodyToWorld(basis, CAMERA.cockpitEye));
  orthonormalise(camera, basis.forward, basis.up);
  camera.mode = 'cockpit';
  camera.initialised = true;
  updateCameraViewport(camera, camera.width, camera.height, CAMERA.cockpitFieldOfView);
  applyShake(camera, state, dt);
}

/** Buffet near the stall and rumble on the runway, as a small jitter of the eye. */
function applyShake(camera, state, dt) {
  const buffet = state.stalled ? 0.9 : 0;
  const rumble = state.onGround ? clamp(state.groundSpeed / 90, 0, 1) * 0.6 : 0;
  const gust = clamp(state.airspeed / 260, 0, 1) * 0.25;
  const target = Math.max(buffet, rumble, gust);
  camera.shake = lerp(camera.shake, target, Math.min(1, dt * 6));
  if (camera.shake > 0.01) {
    const t = state.time * 37;
    camera.position = add(camera.position, vec(
      Math.sin(t * 1.7) * camera.shake * 0.12,
      Math.sin(t * 2.3 + 1.1) * camera.shake * 0.14,
      Math.sin(t * 1.3 + 2.7) * camera.shake * 0.12,
    ));
  }
}

/** A free camera used by the mission-select backdrop and the debrief orbit. */
export function setOrbitView(camera, centre, radius, angle, elevation) {
  const eye = vec(
    centre.x + Math.sin(angle) * radius,
    centre.y + Math.sin(elevation) * radius,
    centre.z + Math.cos(angle) * radius,
  );
  camera.position = eye;
  orthonormalise(camera, subtract(centre, eye), vec(0, 1, 0));
  camera.mode = 'orbit';
  camera.initialised = true;
}

// ---- the transform ----

/** World point into camera space: x right, y up, z forward (depth). Writes into `out`. */
export function worldToCamera(camera, point, out) {
  const dx = point.x - camera.position.x;
  const dy = point.y - camera.position.y;
  const dz = point.z - camera.position.z;
  out.x = dx * camera.right.x + dy * camera.right.y + dz * camera.right.z;
  out.y = dx * camera.up.x + dy * camera.up.y + dz * camera.up.z;
  out.z = dx * camera.forward.x + dy * camera.forward.y + dz * camera.forward.z;
  return out;
}

const projectScratch = { x: 0, y: 0, z: 0 };

/** A single world point to the screen, or null when it is behind the lens. */
export function projectWorldPoint(camera, point) {
  const c = worldToCamera(camera, point, projectScratch);
  if (c.z <= camera.nearPlane) return null;
  const invert = camera.focal / c.z;
  return {
    x: camera.centreX + c.x * invert,
    y: camera.centreY - c.y * invert,
    depth: c.z,
    scale: invert,
  };
}

/** A direction treated as a point at infinity, for the sun and the horizon. */
export function projectDirection(camera, direction) {
  const z = dot(direction, camera.forward);
  if (z <= 1e-4) return null;
  const invert = camera.focal / z;
  return {
    x: camera.centreX + dot(direction, camera.right) * invert,
    y: camera.centreY - dot(direction, camera.up) * invert,
    depth: Infinity,
    scale: invert,
  };
}

// Scratch buffers so the per-quad path allocates nothing.
const cameraSpaceBuffer = [];
const clippedBuffer = [];
for (let i = 0; i < 16; i++) {
  cameraSpaceBuffer.push({ x: 0, y: 0, z: 0 });
  clippedBuffer.push({ x: 0, y: 0, z: 0 });
}

/**
 * Project a convex world polygon to screen pixels, clipping it against the near plane so geometry
 * that straddles the lens does not fold inside out. Writes x,y pairs into `screenOut` and returns
 * the vertex count, or 0 when nothing is visible. `info` collects the nearest and mean depth.
 */
export function projectConvexPolygon(camera, worldPoints, screenOut, info) {
  const n = worldPoints.length;
  if (n < 3 || n > 16) return 0;
  let behind = 0;
  for (let i = 0; i < n; i++) {
    worldToCamera(camera, worldPoints[i], cameraSpaceBuffer[i]);
    if (cameraSpaceBuffer[i].z <= camera.nearPlane) behind++;
  }
  if (behind === n) return 0;

  let source = cameraSpaceBuffer;
  let count = n;
  if (behind > 0) {
    count = clipAgainstNearPlane(cameraSpaceBuffer, n, camera.nearPlane, clippedBuffer);
    if (count < 3) return 0;
    source = clippedBuffer;
  }

  let minDepth = Infinity;
  let sumDepth = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    const c = source[i];
    const invert = camera.focal / c.z;
    const sx = camera.centreX + c.x * invert;
    const sy = camera.centreY - c.y * invert;
    screenOut[i * 2] = sx;
    screenOut[i * 2 + 1] = sy;
    if (c.z < minDepth) minDepth = c.z;
    sumDepth += c.z;
    if (sx < minX) minX = sx;
    if (sx > maxX) maxX = sx;
    if (sy < minY) minY = sy;
    if (sy > maxY) maxY = sy;
  }
  if (maxX < -8 || minX > camera.width + 8 || maxY < -8 || minY > camera.height + 8) return 0;
  if (info) {
    info.nearDepth = minDepth;
    info.meanDepth = sumDepth / count;
    info.minX = minX;
    info.maxX = maxX;
    info.minY = minY;
    info.maxY = maxY;
  }
  return count;
}

/** Sutherland-Hodgman against the single plane z = near, in camera space. */
function clipAgainstNearPlane(points, count, near, out) {
  let written = 0;
  for (let i = 0; i < count; i++) {
    const current = points[i];
    const next = points[(i + 1) % count];
    const currentInside = current.z > near;
    const nextInside = next.z > near;
    if (currentInside) {
      out[written].x = current.x;
      out[written].y = current.y;
      out[written].z = current.z;
      written++;
    }
    if (currentInside !== nextInside) {
      const t = (near - current.z) / (next.z - current.z);
      out[written].x = current.x + (next.x - current.x) * t;
      out[written].y = current.y + (next.y - current.y) * t;
      out[written].z = near;
      written++;
    }
    if (written >= out.length - 1) break;
  }
  return written;
}

/**
 * Where the horizon crosses the screen, as a point on the line and its unit direction, found by
 * projecting two horizontal directions at infinity. Under bank this line tilts, and every sky,
 * haze and water gradient is laid out along its normal so they tilt with it.
 */
export function horizonScreenLine(camera) {
  let reference = vec(camera.forward.x, 0, camera.forward.z);
  if (length(reference) < 0.08) reference = vec(camera.up.x, 0, camera.up.z);
  if (length(reference) < 1e-4) reference = vec(0, 0, 1);
  reference = normalise(reference);
  const side = vec(reference.z, 0, -reference.x);
  const spread = 0.74;
  const a = projectDirection(camera, normalise(add(reference, scale(side, spread))));
  const b = projectDirection(camera, normalise(subtract(reference, scale(side, spread))));
  if (!a || !b) {
    const sign = camera.forward.y > 0 ? 1 : -1;
    return {
      x: camera.centreX,
      y: camera.centreY + sign * camera.height * 3,
      dirX: 1,
      dirY: 0,
      upX: 0,
      upY: -1,
    };
  }
  let dx = b.x - a.x;
  let dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  dx /= len;
  dy /= len;
  // Screen-space "up" is the horizon normal that points toward the sky.
  let upX = dy;
  let upY = -dx;
  const skyProbe = projectDirection(camera, vec(0, 1, 0));
  if (skyProbe) {
    const towardSky = (skyProbe.x - a.x) * upX + (skyProbe.y - a.y) * upY;
    if (towardSky < 0) {
      upX = -upX;
      upY = -upY;
    }
  } else if (camera.up.y < 0) {
    upX = -upX;
    upY = -upY;
  }
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dirX: dx, dirY: dy, upX, upY };
}

/** Rough screen radius of a sphere of `radius` at `depth`, for cloud and light sprites. */
export function screenRadius(camera, radius, depth) {
  return (radius * camera.focal) / Math.max(depth, camera.nearPlane);
}
