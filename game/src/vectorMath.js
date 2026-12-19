// Small 3-vector and quaternion toolkit for the flight model and the renderer.
// Vectors are plain {x, y, z} objects and quaternions are {w, x, y, z}; the few hot paths that
// cannot afford allocation take an `out` object to write into. World axes: +x east, +y up,
// +z north, which makes compass heading atan2(east, north).

export function vec(x = 0, y = 0, z = 0) {
  return { x, y, z };
}

export function copyInto(out, a) {
  out.x = a.x;
  out.y = a.y;
  out.z = a.z;
  return out;
}

export function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function subtract(a, b) {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function scale(a, k) {
  return { x: a.x * k, y: a.y * k, z: a.z * k };
}

export function addScaledInto(out, a, b, k) {
  out.x = a.x + b.x * k;
  out.y = a.y + b.y * k;
  out.z = a.z + b.z * k;
  return out;
}

export function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a, b) {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function length(a) {
  return Math.hypot(a.x, a.y, a.z);
}

export function normalise(a) {
  const n = Math.hypot(a.x, a.y, a.z);
  if (n < 1e-9) return { x: 0, y: 0, z: 0 };
  return { x: a.x / n, y: a.y / n, z: a.z / n };
}

export function horizontalLength(a) {
  return Math.hypot(a.x, a.z);
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function lerpVec(a, b, t) {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-9), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Shortest signed difference between two angles, wrapped to (-pi, pi]. */
export function wrapAngle(a) {
  let v = a;
  while (v <= -Math.PI) v += Math.PI * 2;
  while (v > Math.PI) v -= Math.PI * 2;
  return v;
}

/** Compass heading in radians, 0 = north, increasing clockwise, from a direction vector. */
export function headingOf(direction) {
  return Math.atan2(direction.x, direction.z);
}

// ---- quaternions: the airframe's attitude ----

export function quaternionIdentity() {
  return { w: 1, x: 0, y: 0, z: 0 };
}

export function quaternionMultiply(a, b) {
  return {
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
  };
}

export function quaternionNormalise(q) {
  const n = Math.hypot(q.w, q.x, q.y, q.z) || 1;
  return { w: q.w / n, x: q.x / n, y: q.y / n, z: q.z / n };
}

/** Attitude from an angular-rate vector in body axes applied for `dt` seconds. */
export function quaternionFromBodyRates(q, rates, dt) {
  const half = dt * 0.5;
  const delta = {
    w: -(rates.x * q.x + rates.y * q.y + rates.z * q.z) * half,
    x: (rates.x * q.w + rates.y * q.z - rates.z * q.y) * half,
    y: (-rates.x * q.z + rates.y * q.w + rates.z * q.x) * half,
    z: (rates.x * q.y - rates.y * q.x + rates.z * q.w) * half,
  };
  return quaternionNormalise({ w: q.w + delta.w, x: q.x + delta.x, y: q.y + delta.y, z: q.z + delta.z });
}

export function quaternionFromAxisAngle(axis, angle) {
  const a = normalise(axis);
  const s = Math.sin(angle * 0.5);
  return { w: Math.cos(angle * 0.5), x: a.x * s, y: a.y * s, z: a.z * s };
}

/**
 * Build an attitude from compass heading, pitch and bank, in that order of application: bank about
 * the nose, then pitch about the wing line, then heading about world up. Positive pitch is nose up
 * and positive bank drops the right wing, which is the opposite sense to the raw rotation about
 * each local axis — hence the negated angles.
 */
export function orientationFromEuler(heading, pitch, bank) {
  const yaw = quaternionFromAxisAngle({ x: 0, y: 1, z: 0 }, heading);
  const nose = quaternionFromAxisAngle({ x: 1, y: 0, z: 0 }, -pitch);
  const wings = quaternionFromAxisAngle({ x: 0, y: 0, z: 1 }, -bank);
  return quaternionNormalise(quaternionMultiply(quaternionMultiply(yaw, nose), wings));
}

/** Heading, pitch and roll (radians) that a quaternion puts the airframe at. */
export function quaternionToEuler(q) {
  const basis = quaternionBasis(q);
  const heading = Math.atan2(basis.forward.x, basis.forward.z);
  const pitch = Math.asin(clamp(basis.forward.y, -1, 1));
  // Roll is measured between the wing line and the horizontal plane that contains the nose.
  const levelRight = normalise(cross({ x: 0, y: 1, z: 0 }, basis.forward));
  const sinRoll = clamp(dot(cross(levelRight, basis.right), basis.forward), -1, 1);
  const cosRoll = clamp(dot(levelRight, basis.right), -1, 1);
  const roll = Math.atan2(sinRoll, cosRoll);
  return { heading, pitch, roll };
}

/** The three body axes of a quaternion as world vectors: right (starboard), up, forward (nose). */
export function quaternionBasis(q) {
  const { w, x, y, z } = q;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  return {
    right: { x: 1 - 2 * (yy + zz), y: 2 * (x * y + z * w), z: 2 * (x * z - y * w) },
    up: { x: 2 * (x * y - z * w), y: 1 - 2 * (xx + zz), z: 2 * (y * z + x * w) },
    forward: { x: 2 * (x * z + y * w), y: 2 * (y * z - x * w), z: 1 - 2 * (xx + yy) },
  };
}

/** Rotate a body-frame offset into world space using a precomputed basis. */
export function bodyToWorld(basis, offset) {
  return {
    x: basis.right.x * offset[0] + basis.up.x * offset[1] + basis.forward.x * offset[2],
    y: basis.right.y * offset[0] + basis.up.y * offset[1] + basis.forward.y * offset[2],
    z: basis.right.z * offset[0] + basis.up.z * offset[1] + basis.forward.z * offset[2],
  };
}

/** Project a world vector onto the body axes, giving {right, up, forward} components. */
export function worldToBody(basis, v) {
  return {
    right: dot(v, basis.right),
    up: dot(v, basis.up),
    forward: dot(v, basis.forward),
  };
}
