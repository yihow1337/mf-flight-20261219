// Turning the heightfield into pixels.
//
// Five concentric grids follow the camera, each with twice the spacing and twice the reach of the
// one inside it, so a quad covers about the same number of pixels whether it is 20 m away or 6 km.
// The grids are snapped to a world lattice, which keeps vertices still while the aeroplane moves.
//
// Painter's algorithm without a sort: a camera-centred square grid is already ordered by distance
// if its cells are walked from the outermost square ring inward, so each level needs one pass and
// the levels themselves go coarse-to-fine. That is the whole depth solution.

import { clamp, smoothstep, vec } from './vectorMath.js';
import { sampleTerrainHeight, runwayAt, SEA_LEVEL, cellJitter } from './terrain.js';
import { PALETTE } from './config.js';
import { projectConvexPolygon } from './camera.js';
import { valueNoise2 } from './noise.js';

/** Level of detail rings: spacing in metres, grid size in cells, and heightfield detail. */
const LEVELS = [
  { step: 20, cells: 28, detail: 2 },
  { step: 44, cells: 28, detail: 2 },
  { step: 96, cells: 28, detail: 1 },
  { step: 210, cells: 28, detail: 0 },
  { step: 460, cells: 28, detail: 0 },
];

/** Allocate the grids and the fixed outward-ring walk order once. */
export function createTerrainMesh() {
  const levels = LEVELS.map((spec, index) => {
    const side = spec.cells + 1;
    const extent = (spec.cells / 2) * spec.step;
    const previous = index === 0 ? null : LEVELS[index - 1];
    const holeExtent = previous ? (previous.cells / 2) * previous.step - spec.step : 0;
    return {
      ...spec,
      index,
      side,
      extent,
      holeExtent,
      heights: new Float64Array(side * side),
      order: buildOutwardRingOrder(spec.cells),
      originX: 0,
      originZ: 0,
    };
  });
  return {
    levels,
    corners: [vec(), vec(), vec(), vec()],
    screen: new Float64Array(32),
    info: { nearDepth: 0, meanDepth: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 },
    quadsDrawn: 0,
  };
}

/** Cell indices sorted so the outermost square ring is first and the centre cell is last. */
function buildOutwardRingOrder(cells) {
  const centre = (cells - 1) / 2;
  const order = [];
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      order.push({ i, j, ring: Math.max(Math.abs(i - centre), Math.abs(j - centre)) });
    }
  }
  order.sort((a, b) => b.ring - a.ring);
  const flat = new Int32Array(order.length * 2);
  order.forEach((cell, n) => {
    flat[n * 2] = cell.i;
    flat[n * 2 + 1] = cell.j;
  });
  return flat;
}

/** Sample one level's vertex heights around a snapped origin. */
function fillLevelHeights(level, world, centreX, centreZ) {
  const snap = level.step * 2;
  level.originX = Math.round(centreX / snap) * snap - level.extent;
  level.originZ = Math.round(centreZ / snap) * snap - level.extent;
  const { side, step, detail, heights } = level;
  for (let j = 0; j < side; j++) {
    const z = level.originZ + j * step;
    const row = j * side;
    for (let i = 0; i < side; i++) {
      heights[row + i] = sampleTerrainHeight(world, level.originX + i * step, z, detail);
    }
  }
}

/**
 * Draw the whole heightfield. `fog` blends distant ground into the horizon haze; `light` carries
 * the sun direction and how much of the illumination is direct.
 */
export function drawTerrainMesh(ctx, camera, world, light, fog) {
  const mesh = world.mesh ?? (world.mesh = createTerrainMesh());
  mesh.quadsDrawn = 0;
  const { corners, screen, info } = mesh;
  const sun = light.sun;
  const haze = fog.colour;

  for (const level of mesh.levels) {
    fillLevelHeights(level, world, camera.position.x, camera.position.z);
    const { side, step, order, heights, holeExtent, originX, originZ } = level;
    const half = step / 2;
    for (let n = 0; n < order.length; n += 2) {
      const i = order[n];
      const j = order[n + 1];
      const x0 = originX + i * step;
      const z0 = originZ + j * step;
      const x1 = x0 + step;
      const z1 = z0 + step;

      if (holeExtent > 0) {
        const cx = Math.abs(x0 + half - camera.position.x);
        const cz = Math.abs(z0 + half - camera.position.z);
        if (cx <= holeExtent && cz <= holeExtent) continue;
      }

      const row = j * side;
      const nextRow = row + side;
      const h00 = heights[row + i];
      const h10 = heights[row + i + 1];
      const h01 = heights[nextRow + i];
      const h11 = heights[nextRow + i + 1];

      const lowest = Math.min(h00, h10, h01, h11);
      const highest = Math.max(h00, h10, h01, h11);
      const submerged = highest <= SEA_LEVEL;
      const shoreline = lowest < SEA_LEVEL && highest > SEA_LEVEL;

      corners[0].x = x0; corners[0].y = Math.max(h00, SEA_LEVEL); corners[0].z = z0;
      corners[1].x = x1; corners[1].y = Math.max(h10, SEA_LEVEL); corners[1].z = z0;
      corners[2].x = x1; corners[2].y = Math.max(h11, SEA_LEVEL); corners[2].z = z1;
      corners[3].x = x0; corners[3].y = Math.max(h01, SEA_LEVEL); corners[3].z = z1;

      const count = projectConvexPolygon(camera, corners, screen, info);
      if (count < 3) continue;

      const colour = submerged
        ? shadeWater(camera, world, x0 + half, z0 + half, lowest, sun, light, info.meanDepth, fog)
        : shadeGround(world, x0 + half, z0 + half, h00, h10, h01, h11, step, sun, light, shoreline, level.index);

      const fogAmount = fogBlend(info.meanDepth, fog);
      ctx.fillStyle = mixToString(colour, haze, fogAmount);
      ctx.beginPath();
      ctx.moveTo(screen[0], screen[1]);
      for (let k = 1; k < count; k++) ctx.lineTo(screen[k * 2], screen[k * 2 + 1]);
      ctx.closePath();
      ctx.fill();
      mesh.quadsDrawn++;
    }
  }
  return mesh.quadsDrawn;
}

/** How much of the horizon haze has swallowed something at this depth. */
export function fogBlend(depth, fog) {
  const t = clamp(depth / fog.visibility, 0, 1);
  return clamp(1 - Math.exp(-3.1 * t * t) + fog.floor, 0, 1);
}

const scratchColour = [0, 0, 0];

/** Ground colour: rock type by height and slope, lit by sun and sky. */
function shadeGround(world, x, z, h00, h10, h01, h11, step, sun, light, shoreline, levelIndex) {
  // Face normal of the quad from its two diagonals.
  const nx = (h00 + h01 - h10 - h11) * step;
  const nz = (h00 + h10 - h01 - h11) * step;
  const ny = 2 * step * step;
  const inverseLength = 1 / Math.hypot(nx, ny, nz);
  const normalX = nx * inverseLength;
  const normalY = ny * inverseLength;
  const normalZ = nz * inverseLength;

  const height = (h00 + h10 + h01 + h11) * 0.25;
  const steepness = 1 - normalY;

  let r;
  let g;
  let b;
  const sandMix = smoothstep(14, 2, height);
  const grassMix = smoothstep(2, 30, height) * smoothstep(760, 460, height);
  const highMix = smoothstep(420, 820, height) * smoothstep(1520, 1180, height);
  const snowMix = smoothstep(1180, 1520, height) * smoothstep(0.52, 0.16, steepness);
  const rockMix = clamp(smoothstep(0.17, 0.42, steepness) + smoothstep(760, 1280, height) * 0.5, 0, 1);

  const grain = valueNoise2(x * 0.004, z * 0.004, world.seed + 611) - 0.5;
  r = PALETTE.lowland[0] * grassMix + PALETTE.sand[0] * sandMix + PALETTE.highland[0] * highMix;
  g = PALETTE.lowland[1] * grassMix + PALETTE.sand[1] * sandMix + PALETTE.highland[1] * highMix;
  b = PALETTE.lowland[2] * grassMix + PALETTE.sand[2] * sandMix + PALETTE.highland[2] * highMix;
  const weight = Math.max(0.0001, grassMix + sandMix + highMix);
  r /= weight;
  g /= weight;
  b /= weight;

  const cliff = steepness > 0.3 ? PALETTE.cliff : PALETTE.rock;
  r = r + (cliff[0] - r) * rockMix;
  g = g + (cliff[1] - g) * rockMix;
  b = b + (cliff[2] - b) * rockMix;
  r = r + (PALETTE.snow[0] - r) * snowMix;
  g = g + (PALETTE.snow[1] - g) * snowMix;
  b = b + (PALETTE.snow[2] - b) * snowMix;

  if (shoreline) {
    r = r + (PALETTE.surf[0] - r) * 0.55;
    g = g + (PALETTE.surf[1] - g) * 0.55;
    b = b + (PALETTE.surf[2] - b) * 0.55;
  }

  // Sky fill plus a weak ground bounce keeps slopes that face away from the sun readable instead
  // of crushing them to black, which is what a thin mountain atmosphere actually does.
  const lambert = Math.max(0, normalX * sun.x + normalY * sun.y + normalZ * sun.z);
  const skyLight = 0.62 + 0.38 * clamp(normalY, 0, 1);
  const bounce = 0.1 * clamp(1 - normalY, 0, 1);
  const shade = light.ambient * skyLight + bounce + light.direct * Math.pow(lambert, 0.85);
  const texture = 1 + grain * (levelIndex < 2 ? 0.1 : 0.05);

  scratchColour[0] = clamp(r * shade * texture + light.warm[0] * lambert, 0, 255);
  scratchColour[1] = clamp(g * shade * texture + light.warm[1] * lambert, 0, 255);
  scratchColour[2] = clamp(b * shade * texture + light.warm[2] * lambert, 0, 255);
  return scratchColour;
}

/** Sea colour: depth tint plus a specular glitter path toward the sun. */
function shadeWater(camera, world, x, z, floorHeight, sun, light, depth, fog) {
  const shallow = smoothstep(-48, -2, floorHeight);
  let r = PALETTE.deepWater[0] + (PALETTE.shallowWater[0] - PALETTE.deepWater[0]) * shallow;
  let g = PALETTE.deepWater[1] + (PALETTE.shallowWater[1] - PALETTE.deepWater[1]) * shallow;
  let b = PALETTE.deepWater[2] + (PALETTE.shallowWater[2] - PALETTE.deepWater[2]) * shallow;

  // Ripple the surface normal a little so the glitter breaks into a path instead of a disc.
  const wobbleX = (valueNoise2(x * 0.02, z * 0.02, world.seed + 991) - 0.5) * 0.22;
  const wobbleZ = (valueNoise2(x * 0.02 + 40, z * 0.02 - 70, world.seed + 992) - 0.5) * 0.22;
  const viewX = camera.position.x - x;
  const viewY = camera.position.y;
  const viewZ = camera.position.z - z;
  const viewLength = Math.hypot(viewX, viewY, viewZ) || 1;
  const halfX = sun.x + viewX / viewLength;
  const halfY = sun.y + viewY / viewLength;
  const halfZ = sun.z + viewZ / viewLength;
  const halfLength = Math.hypot(halfX, halfY, halfZ) || 1;
  const alignment = clamp((halfX * wobbleX + halfY + halfZ * wobbleZ) / halfLength, 0, 1);
  const glitter = Math.pow(alignment, 48) * light.direct * 320;
  const sheen = Math.pow(clamp(1 - viewY / (viewLength + 1), 0, 1), 3) * 26;

  const facing = light.ambient * 0.9 + light.direct * Math.max(0, sun.y) * 0.5;
  scratchColour[0] = clamp(r * facing + glitter + sheen + light.warm[0] * 0.5, 0, 255);
  scratchColour[1] = clamp(g * facing + glitter + sheen + light.warm[1] * 0.5, 0, 255);
  scratchColour[2] = clamp(b * facing + glitter * 0.92 + sheen + light.warm[2] * 0.5, 0, 255);
  return scratchColour;
}

/** Blend a colour toward the haze and format it once, which is the only string we build per quad. */
export function mixToString(colour, haze, amount) {
  const r = Math.round(colour[0] + (haze[0] - colour[0]) * amount);
  const g = Math.round(colour[1] + (haze[1] - colour[1]) * amount);
  const b = Math.round(colour[2] + (haze[2] - colour[2]) * amount);
  return `rgb(${r},${g},${b})`;
}

/** Shade a flat, unfogged surface the same way the terrain is shaded: used by runways and buildings. */
export function shadeFlatSurface(baseColour, normal, light) {
  const lambert = Math.max(0, normal.x * light.sun.x + normal.y * light.sun.y + normal.z * light.sun.z);
  const skyLight = 0.42 + 0.58 * clamp(normal.y, 0, 1);
  const shade = light.ambient * skyLight + light.direct * Math.pow(lambert, 0.85);
  return [
    clamp(baseColour[0] * shade + light.warm[0] * lambert, 0, 255),
    clamp(baseColour[1] * shade + light.warm[1] * lambert, 0, 255),
    clamp(baseColour[2] * shade + light.warm[2] * lambert, 0, 255),
  ];
}

/** True when a spot is paved, so the ground model can use runway friction. */
export function isPaved(world, x, z) {
  return runwayAt(world, x, z) !== null;
}

/** A stable speckle value for scattering detail without storing anything. */
export function speckle(x, z, seed) {
  return cellJitter(x, z, seed);
}
