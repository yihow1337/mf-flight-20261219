// Screenshot modes. Opening the game with ?shot=cover, ?shot=cockpit, ?shot=landing or
// ?shot=missions puts the aeroplane at one exact, authored place in one exact attitude, freezes
// the clock at a chosen phase so the strobes and the gate pulse are where they should be, and
// renders a single frame. Nothing here is a mock-up: the frame comes out of the same world,
// physics state, renderer and HUD the game plays with, which is what makes the captures real.
//
// Each mode is deterministic. The airframe is posed, the model is run for a twentieth of a second
// so every derived reading (indicated airspeed, angle of attack, load factor, radar height) is the
// model's own number, and the camera is snapped to its ideal spot rather than lagged into it.

import { vec, add, scale, subtract, normalise, orientationFromEuler, quaternionBasis, quaternionToEuler, headingOf } from './vectorMath.js';
import { stepFlight } from './flightPhysics.js';
import { setChaseView, setCockpitView, setOrbitView } from './camera.js';
import { UNITS } from './config.js';
import { syncControlsToAircraft } from './input.js';

/** Which shot was asked for on the query string, or null for an ordinary play session. */
export function readShotMode(search = typeof location === 'undefined' ? '' : location.search) {
  const mode = new URLSearchParams(search).get('shot');
  return mode && Object.prototype.hasOwnProperty.call(SHOT_MODES, mode) ? mode : null;
}

/** Pose the airframe on a straight-in approach to a strip at a given range and slope. */
function poseOnApproach(game, runwayIndex, range, slopeDegrees, speed, options = {}) {
  const runway = game.world.runways[runwayIndex];
  const state = game.state;
  const slope = slopeDegrees * UNITS.degreesToRadians;
  const across = options.across ?? 0;
  state.position = vec(
    runway.threshold.x - runway.forward.x * range + runway.right.x * across,
    runway.elevation + Math.tan(slope) * range + (options.above ?? 0),
    runway.threshold.z - runway.forward.z * range + runway.right.z * across,
  );
  const pitch = options.pitch ?? 0.045;
  state.orientation = orientationFromEuler(runway.heading + (options.headingOffset ?? 0), pitch, options.bank ?? 0);
  state.basis = quaternionBasis(state.orientation);
  const path = normalise(add(scale(runway.forward, Math.cos(slope)), vec(0, -Math.sin(slope), 0)));
  state.velocity = scale(path, speed);
  state.gearDown = options.gear ?? true;
  state.flaps = options.flaps ?? 1;
  state.throttle = options.throttle ?? 0.38;
  state.thrustSpool = state.throttle;
  state.afterburner = false;
  return runway;
}

/** Pose the airframe short of a gate, banking onto it. */
function poseBeforeGate(game, ringIndex, options = {}) {
  const ring = game.run.rings[ringIndex];
  const state = game.state;
  const offset = add(
    add(scale(ring.normal, -(options.range ?? 170)), scale(ring.right, options.across ?? 0)),
    vec(0, options.above ?? 0, 0),
  );
  state.position = add(ring.centre, offset);
  const toGate = normalise(subtract(ring.centre, state.position));
  const heading = headingOf(toGate) + (options.headingOffset ?? 0);
  const pitch = Math.asin(Math.max(-1, Math.min(1, toGate.y))) + (options.pitchOffset ?? 0);
  state.orientation = orientationFromEuler(heading, pitch, options.bank ?? 0);
  state.basis = quaternionBasis(state.orientation);
  state.velocity = scale(quaternionBasis(state.orientation).forward, options.speed ?? 160);
  state.gearDown = options.gear ?? false;
  state.flaps = options.flaps ?? 0;
  state.throttle = options.throttle ?? 0.95;
  state.thrustSpool = state.throttle;
  state.afterburner = options.afterburner ?? true;
  return ring;
}

/** Mark the first `count` gates as already taken, so the course reads as a sortie in progress. */
function markGatesTaken(game, count) {
  game.run.rings.forEach((ring, index) => {
    ring.passed = index < count;
  });
  game.run.nextRing = count;
  game.run.ringsTaken = count;
  game.run.streak = count;
  game.run.bestStreak = count;
  game.run.score = 0;
}

/**
 * Let the flight model fill in every derived reading without letting the pose drift: twenty steps
 * of a four-hundredth of a second is one twentieth of a second of flight.
 */
function settleAirData(game, elapsedClock) {
  const controls = {
    pitch: 0, roll: 0, yaw: 0,
    throttle: game.state.throttle,
    afterburner: game.state.afterburner,
    brakes: false,
    airbrake: 0,
    flaps: game.state.flaps,
    gearDown: game.state.gearDown,
    trim: 0,
  };
  for (let i = 0; i < 20; i++) stepFlight(game.state, controls, game.world, 1 / 400);
  game.state.time = elapsedClock;
  game.run.elapsed = elapsedClock;
  game.run.remaining = Math.max(0, game.run.mission.timeLimit - elapsedClock);
  game.run.previousPosition = vec(game.state.position.x, game.state.position.y, game.state.position.z);
  game.state.attitude = quaternionToEuler(game.state.orientation);
  syncControlsToAircraft(game.input, game.state);
}

/** The four authored frames. `view` picks the camera rig, `overlay` the cards main.js shows. */
export const SHOT_MODES = {
  /** COVER: banking hard onto gate five, deep in the Corrider gorge, reheat lit. */
  cover: {
    mission: 0,
    view: 'chase',
    overlay: 'none',
    compose(game) {
      markGatesTaken(game, 4);
      poseBeforeGate(game, 4, {
        range: 215,
        across: 86,
        above: -10,
        bank: 0.58,
        pitchOffset: 0.17,
        headingOffset: -0.12,
        speed: 152,
        throttle: 1,
        afterburner: true,
        gear: false,
      });
      settleAirData(game, 48.02);
      game.camera.initialised = false;
      setChaseView(game.camera, game.state, game.world, 1 / 60);
      setChaseView(game.camera, game.state, game.world, 1 / 60);
    },
  },

  /** COCKPIT: on the slope into Eagle Shelf Strip, 4,000 ft up the north massif. */
  cockpit: {
    mission: 1,
    view: 'cockpit',
    overlay: 'none',
    compose(game) {
      markGatesTaken(game, game.run.rings.length);
      poseOnApproach(game, 1, 1450, 3.4, 61, {
        gear: true,
        flaps: 1,
        throttle: 0.46,
        pitch: 0.055,
        bank: -0.06,
        headingOffset: 0.035,
        across: 26,
      });
      settleAirData(game, 196.4);
      setCockpitView(game.camera, game.state, game.world, 1 / 60);
    },
  },

  /** LANDING: short final onto Harbour Point 03 out of the squall, over the water. */
  landing: {
    mission: 2,
    view: 'chase',
    overlay: 'none',
    compose(game) {
      markGatesTaken(game, game.run.rings.length);
      poseOnApproach(game, 0, 540, 3.1, 57, {
        gear: true,
        flaps: 1,
        throttle: 0.42,
        pitch: 0.10,
        bank: 0.05,
        across: -4,
      });
      settleAirData(game, 214.8);
      game.camera.initialised = false;
      setChaseView(game.camera, game.state, game.world, 1 / 60);
      setChaseView(game.camera, game.state, game.world, 1 / 60);
    },
  },

  /** MISSIONS: the briefing cards over a slow orbit of the parked aeroplane at Harbour Point. */
  missions: {
    mission: 0,
    view: 'orbit',
    overlay: 'title',
    compose(game) {
      const runway = game.world.runways[0];
      const state = game.state;
      state.position = vec(
        runway.threshold.x + runway.forward.x * 170 + runway.right.x * 2,
        runway.elevation + 2.1,
        runway.threshold.z + runway.forward.z * 170 + runway.right.z * 2,
      );
      state.orientation = orientationFromEuler(runway.heading, 0, 0);
      state.basis = quaternionBasis(state.orientation);
      state.velocity = vec(0, 0, 0);
      state.gearDown = true;
      state.flaps = 0.5;
      state.throttle = 0.18;
      state.thrustSpool = 0.18;
      state.onGround = true;
      settleAirData(game, 12.0);
      setOrbitView(
        game.camera,
        add(state.position, vec(0, 3.4, 0)),
        34,
        runway.heading + 2.5,
        0.30,
      );
    },
  },
};

/**
 * Set a shot up on a freshly booted game. Returns the overlay the page should show, so main.js
 * can put the briefing cards on screen for the mission-select capture and nothing for the rest.
 */
export function applyShotMode(mode, game) {
  const setup = SHOT_MODES[mode];
  if (!setup) return null;
  game.startMission(setup.mission, { silent: true });
  game.viewMode = setup.view === 'cockpit' ? 'cockpit' : 'chase';
  setup.compose(game);
  game.frozen = true;
  game.shotMode = mode;
  return setup.overlay;
}

/** A caption the capture harness can read back out of the page to confirm what it photographed. */
export function describeShot(game) {
  const state = game.state;
  return [
    game.shotMode ?? 'play',
    `${Math.round(state.indicatedAirspeed * UNITS.metresPerSecondToKnots)} kt`,
    `${Math.round(state.position.y * UNITS.metresToFeet)} ft`,
    `${Math.round(((headingOf(state.basis.forward) * UNITS.radiansToDegrees) + 360) % 360)} deg`,
  ].join(' / ');
}
