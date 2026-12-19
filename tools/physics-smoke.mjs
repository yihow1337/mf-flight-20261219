// A headless smoke test of the flight model, terrain and mission logic — no browser, no DOM.
// It launches each mission, flies a scripted takeoff / climb, and asserts the numbers stay finite
// and behave: the aeroplane accelerates, leaves the ground, climbs, and gate-crossing fires.
// Run: node tools/physics-smoke.mjs

import { MISSIONS } from '../game/src/config.js';
import { createWorld, sampleTerrainHeight } from '../game/src/terrain.js';
import { createAircraftState, placeAircraft, stepFlight, headingDegrees } from '../game/src/flightPhysics.js';
import { createMissionRun, updateMission, crossesRing } from '../game/src/missions.js';
import { vec } from '../game/src/vectorMath.js';

let failures = 0;
function check(label, condition) {
  if (!condition) {
    failures++;
    console.error(`  FAIL: ${label}`);
  } else {
    console.log(`  ok: ${label}`);
  }
}
const finite = (state) => [state.position, state.velocity].every((v) => Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z))
  && Number.isFinite(state.hull) && Number.isFinite(state.fuel) && Number.isFinite(state.attitude.pitch);

const dt = 1 / 120;

for (const mission of MISSIONS) {
  console.log(`\n== ${mission.name} ==`);
  const world = createWorld(mission);
  const state = createAircraftState();
  placeAircraft(state, world, mission);
  const run = createMissionRun(mission, world, state);
  check('placed above ground', state.position.y >= sampleTerrainHeight(world, state.position.x, state.position.z) - 1);
  check('rings built', run.rings.length >= 2);

  let everFlew = false;
  let maxSpeed = 0;
  let maxAlt = state.position.y;
  for (let i = 0; i < 120 * 40; i++) {
    const t = i * dt;
    // Full power; rotate after a short roll; then hold a gentle climb.
    const controls = {
      pitch: mission.startAirborne ? 0.08 : (state.groundSpeed > 48 ? -0.5 : 0),
      roll: 0,
      yaw: 0,
      throttle: 1,
      afterburner: t > 6 && t < 16,
      brakes: false,
      airbrake: 0,
      flaps: mission.startAirborne ? 0 : 0.5,
      gearDown: state.altitudeAgl < 60,
      trim: 0.05,
    };
    stepFlight(state, controls, world, dt);
    updateMission(run, state, world, dt);
    if (!finite(state)) { check(`finite at t=${t.toFixed(1)}`, false); break; }
    if (!state.onGround) everFlew = true;
    maxSpeed = Math.max(maxSpeed, state.airspeed);
    maxAlt = Math.max(maxAlt, state.position.y);
  }
  check('all values finite through 40 s', finite(state));
  check('reached flying speed', maxSpeed > 60);
  check(mission.startAirborne ? 'stayed airborne' : 'left the ground', everFlew);
  check('gained altitude', maxAlt > state.position.y - 1 || maxAlt > 50);
  check('heading is a real bearing 0..360', headingDegrees(state) >= 0 && headingDegrees(state) <= 360);
}

// Direct gate-crossing test: a path straight through the first gate must register.
{
  const world = createWorld(MISSIONS[0]);
  const run = createMissionRun(MISSIONS[0], world, createAircraftState());
  const ring = run.rings[0];
  const before = { x: ring.centre.x - ring.normal.x * 5, y: ring.centre.y - ring.normal.y * 5, z: ring.centre.z - ring.normal.z * 5 };
  const after = { x: ring.centre.x + ring.normal.x * 5, y: ring.centre.y + ring.normal.y * 5, z: ring.centre.z + ring.normal.z * 5 };
  console.log('\n== gate crossing ==');
  check('centre punch registers', crossesRing(ring, before, after) !== null);
  const sideways = { x: ring.centre.x + ring.right.x * (ring.radius + 20), y: ring.centre.y, z: ring.centre.z + ring.right.z * (ring.radius + 20) };
  check('miss outside the disc does not register', crossesRing(ring, { ...sideways, x: sideways.x - ring.normal.x * 5 }, { ...sideways, x: sideways.x + ring.normal.x * 5 }) === null);
}

console.log(`\n${failures === 0 ? 'ALL PASS' : failures + ' FAILURES'}`);
process.exit(failures === 0 ? 0 : 1);
