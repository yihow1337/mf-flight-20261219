// The 6-degree-of-freedom flight model for the VIREO SR-2.
//
// Forces and moments are built from aerodynamic coefficients and dynamic pressure, not from
// scripted turn rates, so everything the pilot feels falls out of airspeed: the stick goes soft
// near the stall, a hard pull at 300 kt pulls the wings off, and a downwind turn in the gorge
// costs altitude. Attitude is carried as a quaternion, so the aeroplane can be rolled inverted
// through the vertical without the model tearing.
//
// Rates are stored in the three names a pilot would use — pitchUp, yawRight, rollRight — and only
// converted into the quaternion's own axes at the integration step.

import {
  vec, add, scale, dot, cross, normalise, length, clamp, smoothstep, subtract,
  quaternionIdentity, quaternionBasis, quaternionFromBodyRates, quaternionToEuler,
  quaternionFromAxisAngle, quaternionMultiply, worldToBody, bodyToWorld, headingOf,
} from './vectorMath.js';
import { AIRCRAFT, ATMOSPHERE, UNITS } from './config.js';
import { sampleTerrainHeight, sampleTerrainNormal, runwayAt, SEA_LEVEL } from './terrain.js';
import { fractalNoise1 } from './noise.js';

/** A fresh airframe, parked and cold. */
export function createAircraftState() {
  return {
    position: vec(0, 0, 0),
    velocity: vec(0, 0, 0),
    orientation: quaternionIdentity(),
    rates: { pitchUp: 0, yawRight: 0, rollRight: 0 },
    basis: quaternionBasis(quaternionIdentity()),
    attitude: { heading: 0, pitch: 0, roll: 0 },

    throttle: 0,
    thrustSpool: 0,
    afterburner: false,
    fuel: 400,
    fuelCapacity: 400,
    hull: 100,
    gearDown: true,
    flaps: 0,
    airbrake: 0,

    airspeed: 0,
    indicatedAirspeed: 0,
    groundSpeed: 0,
    verticalSpeed: 0,
    altitudeAgl: 0,
    angleOfAttack: 0,
    sideslip: 0,
    loadFactor: 1,
    stallMargin: 1,
    stalled: false,
    onGround: true,
    destroyed: false,
    flameout: false,
    wind: vec(0, 0, 0),
    gustMagnitude: 0,
    time: 0,
    distanceFlown: 0,
    events: [],
  };
}

/** Place the airframe for a mission start: on a strip, or already airborne and trimmed. */
export function placeAircraft(state, world, mission) {
  const runway = world.runways[mission.startRunway ?? 0];
  Object.assign(state, {
    fuel: mission.fuel,
    fuelCapacity: mission.fuel,
    hull: mission.startHull ?? 100,
    destroyed: false,
    flameout: false,
    onGround: !mission.startAirborne,
    time: 0,
    distanceFlown: 0,
    flaps: mission.startAirborne ? 0 : 1,
    airbrake: 0,
    rates: { pitchUp: 0, yawRight: 0, rollRight: 0 },
  });
  state.events = [];

  if (mission.startAirborne) {
    const range = (mission.startOffsetNauticalMiles ?? 0) * 1852;
    const target = mission.landingRunway !== undefined ? world.runways[mission.landingRunway] : runway;
    const heading = range > 0 ? target.heading : runway.heading;
    const forward = vec(Math.sin(heading), 0, Math.cos(heading));
    const origin = range > 0 ? target.threshold : runway.centre;
    state.position = vec(
      origin.x - forward.x * range,
      (range > 0 ? target.elevation : runway.elevation) + mission.startAltitude,
      origin.z - forward.z * range,
    );
    state.orientation = quaternionFromAxisAngle(vec(0, 1, 0), heading);
    state.velocity = scale(forward, mission.startSpeed);
    state.throttle = 0.62;
    state.thrustSpool = 0.62;
    state.gearDown = false;
  } else {
    const start = add(runway.threshold, scale(runway.forward, 90));
    state.position = vec(start.x, runway.elevation + AIRCRAFT.gearHeight, start.z);
    state.orientation = quaternionFromAxisAngle(vec(0, 1, 0), runway.heading);
    state.velocity = vec(0, 0, 0);
    state.throttle = 0;
    state.thrustSpool = 0;
    state.gearDown = true;
  }
  state.basis = quaternionBasis(state.orientation);
  state.attitude = quaternionToEuler(state.orientation);
  return state;
}

/** Air density from the exponential atmosphere, which also sets engine thrust lapse. */
export function airDensityAt(altitude) {
  return ATMOSPHERE.seaLevelDensity * Math.exp(-Math.max(0, altitude) / ATMOSPHERE.densityScaleHeight);
}

/**
 * Wind at a point: the mission's steady wind plus three decorrelated noise channels, strengthened
 * near the ground where the terrain tears the flow apart. This is the model's only randomness and
 * it is a pure function of position and time, so a replay is a replay.
 */
export function sampleWind(weather, position, time, altitudeAgl) {
  const base = vec(
    Math.sin(weather.windHeading) * weather.windSpeed,
    0,
    Math.cos(weather.windHeading) * weather.windSpeed,
  );
  const t = time * weather.gustScale;
  const px = position.x * 0.0012;
  const pz = position.z * 0.0012;
  const mechanical = 1 + 1.35 * smoothstep(420, 30, altitudeAgl);
  const g = weather.gustStrength * mechanical;
  const gust = vec(
    (fractalNoise1(t + px, 311, 3) - 0.5) * 2 * g,
    (fractalNoise1(t * 1.31 + pz, 733, 3) - 0.5) * 1.3 * g,
    (fractalNoise1(t * 0.87 + px + pz, 1097, 3) - 0.5) * 2 * g,
  );
  return add(base, gust);
}

/** Lift coefficient including the stall break and the recovery past it. */
export function liftCoefficient(alpha, flaps) {
  const linear = AIRCRAFT.liftAtZeroAlpha + AIRCRAFT.liftCurveSlope * alpha + AIRCRAFT.flapLiftDelta * flaps;
  const magnitude = Math.abs(alpha);
  if (magnitude <= AIRCRAFT.stallAlpha) return linear;
  // Past the break the wing keeps a fraction of its lift and sheds the rest as the flow separates.
  const past = smoothstep(AIRCRAFT.stallAlpha, AIRCRAFT.deepStallAlpha, magnitude);
  const peak = AIRCRAFT.liftAtZeroAlpha + AIRCRAFT.liftCurveSlope * AIRCRAFT.stallAlpha + AIRCRAFT.flapLiftDelta * flaps;
  const separated = peak * AIRCRAFT.postStallLiftFloor;
  const sign = alpha < 0 ? -1 : 1;
  return sign * (peak + (separated - peak) * past);
}

/** Drag coefficient from the current lift, configuration and speed brake. */
export function dragCoefficient(cl, state) {
  return AIRCRAFT.parasiteDrag
    + AIRCRAFT.inducedDragFactor * cl * cl
    + (state.gearDown ? AIRCRAFT.gearDragDelta : 0)
    + AIRCRAFT.flapDragDelta * state.flaps
    + AIRCRAFT.airbrakeDragDelta * state.airbrake;
}

/** Available thrust in newtons, after spool-up, altitude lapse and fuel state. */
export function availableThrust(state, density) {
  if (state.flameout || state.fuel <= 0) return 0;
  const lapse = Math.pow(density / ATMOSPHERE.seaLevelDensity, 0.75);
  const dry = AIRCRAFT.militaryThrust * state.thrustSpool;
  const reheat = state.afterburner && state.thrustSpool > 0.82
    ? (AIRCRAFT.afterburnerThrust - AIRCRAFT.militaryThrust) * smoothstep(0.82, 1.0, state.thrustSpool)
    : 0;
  return (dry + reheat) * lapse;
}

/**
 * Advance the airframe one fixed step. `controls` holds normalised stick, pedal and throttle
 * positions; `world` supplies the terrain the wheels and the wreckage meet.
 */
export function stepFlight(state, controls, world, dt) {
  if (state.destroyed) {
    state.events.length = 0;
    return state;
  }
  state.events.length = 0;
  state.time += dt;

  const basis = quaternionBasis(state.orientation);
  state.basis = basis;

  const groundHeight = sampleTerrainHeight(world, state.position.x, state.position.z);
  const wheelClearance = state.gearDown ? AIRCRAFT.gearHeight : 1.05;
  state.altitudeAgl = state.position.y - groundHeight;

  // ---- engine ----
  const targetSpool = clamp(controls.throttle, 0, 1);
  const spoolRate = AIRCRAFT.thrustSpoolRate * (targetSpool > state.thrustSpool ? 1 : 1.5);
  state.thrustSpool += clamp(targetSpool - state.thrustSpool, -spoolRate * dt, spoolRate * dt);
  state.throttle = targetSpool;
  state.afterburner = Boolean(controls.afterburner) && state.fuel > 0;
  state.flaps += clamp((controls.flaps ?? 0) - state.flaps, -dt * 0.6, dt * 0.6);
  state.airbrake += clamp((controls.airbrake ?? 0) - state.airbrake, -dt * 2.4, dt * 2.4);
  if (controls.gearDown !== undefined) state.gearDown = controls.gearDown;

  const burn = (AIRCRAFT.idleFuelFlow + AIRCRAFT.fullFuelFlow * state.thrustSpool)
    * (state.afterburner ? AIRCRAFT.afterburnerFuelMultiplier : 1);
  if (state.fuel > 0) {
    state.fuel = Math.max(0, state.fuel - burn * dt);
    if (state.fuel === 0 && !state.flameout) {
      state.flameout = true;
      state.events.push({ type: 'flameout' });
    }
  }

  // ---- air data ----
  const density = airDensityAt(state.position.y);
  state.wind = sampleWind(world.weather, state.position, state.time, state.altitudeAgl);
  const relative = subtract(state.velocity, state.wind);
  const speed = length(relative);
  state.airspeed = speed;
  state.indicatedAirspeed = speed * Math.sqrt(density / ATMOSPHERE.seaLevelDensity);
  state.groundSpeed = Math.hypot(state.velocity.x, state.velocity.z);
  state.verticalSpeed = state.velocity.y;
  state.gustMagnitude = length(subtract(state.wind, scale(normalise(state.wind), 0)));

  const flow = worldToBody(basis, relative);
  const alpha = speed > 1 ? Math.atan2(-flow.up, Math.max(flow.forward, 0.4)) : 0;
  const beta = speed > 1 ? Math.asin(clamp(flow.right / speed, -1, 1)) : 0;
  state.angleOfAttack = alpha;
  state.sideslip = beta;
  state.stallMargin = clamp(1 - Math.abs(alpha) / AIRCRAFT.stallAlpha, 0, 1);
  const wasStalled = state.stalled;
  state.stalled = Math.abs(alpha) > AIRCRAFT.stallAlpha && speed > 6;
  if (state.stalled && !wasStalled) state.events.push({ type: 'stall' });

  const qbar = 0.5 * density * speed * speed;
  const cl = liftCoefficient(alpha, state.flaps);
  const cd = dragCoefficient(cl, state);

  // ---- forces ----
  const flowDirection = speed > 0.3 ? scale(relative, 1 / speed) : basis.forward;
  const sideAxis = normalise(cross(flowDirection, basis.up));
  const liftAxis = normalise(cross(sideAxis, flowDirection));
  const lift = qbar * AIRCRAFT.wingArea * cl;
  const drag = qbar * AIRCRAFT.wingArea * cd;
  const sideForce = qbar * AIRCRAFT.wingArea * AIRCRAFT.sideForceSlope * beta;
  const thrust = availableThrust(state, density);

  let force = scale(liftAxis, lift);
  force = add(force, scale(flowDirection, -drag));
  force = add(force, scale(basis.right, sideForce));
  force = add(force, scale(basis.forward, thrust));
  const mass = AIRCRAFT.emptyMass + state.fuel;
  let acceleration = scale(force, 1 / mass);
  state.loadFactor = dot(acceleration, basis.up) / ATMOSPHERE.gravity;
  acceleration = add(acceleration, vec(0, -ATMOSPHERE.gravity, 0));

  // ---- moments ----
  const speedForRates = Math.max(speed, 14);
  const span = AIRCRAFT.wingSpan;
  const chord = AIRCRAFT.meanChord;
  const rollHat = (state.rates.rollRight * span) / (2 * speedForRates);
  const pitchHat = (state.rates.pitchUp * chord) / (2 * speedForRates);
  const yawHat = (state.rates.yawRight * span) / (2 * speedForRates);

  const aileron = clamp(controls.roll, -1, 1) * AIRCRAFT.aileronTravel;
  const elevator = -clamp(controls.pitch + (controls.trim ?? 0), -1.2, 1.2) * AIRCRAFT.elevatorTravel;
  const rudder = clamp(controls.yaw, -1, 1) * AIRCRAFT.rudderTravel;

  const rollCoefficient = AIRCRAFT.rollDueToAileron * aileron
    + AIRCRAFT.rollDamping * rollHat
    + AIRCRAFT.rollDueToSideslip * beta;
  const pitchCoefficient = AIRCRAFT.pitchAtZeroAlpha
    + AIRCRAFT.pitchDueToAlpha * alpha
    + AIRCRAFT.pitchDueToElevator * elevator
    + AIRCRAFT.pitchDamping * pitchHat;
  const yawCoefficient = AIRCRAFT.yawDueToSideslip * beta
    + AIRCRAFT.yawDueToRudder * rudder
    + AIRCRAFT.yawDamping * yawHat;

  // A separated wing answers the stick weakly and drops a wing of its own accord.
  const controlAuthority = state.stalled ? 0.35 + 0.65 * state.stallMargin : 1;
  const rollMoment = qbar * AIRCRAFT.wingArea * span * rollCoefficient * controlAuthority;
  const pitchMoment = qbar * AIRCRAFT.wingArea * chord * pitchCoefficient * (state.stalled ? 0.6 : 1);
  const yawMoment = qbar * AIRCRAFT.wingArea * span * yawCoefficient;

  state.rates.rollRight += (rollMoment / AIRCRAFT.inertiaRoll) * dt;
  state.rates.pitchUp += (pitchMoment / AIRCRAFT.inertiaPitch) * dt;
  state.rates.yawRight += (yawMoment / AIRCRAFT.inertiaYaw) * dt;

  if (state.stalled) {
    const dropDirection = Math.sign(Math.sin(state.time * 1.7) + 0.2) || 1;
    state.rates.rollRight += dropDirection * 0.55 * (1 - state.stallMargin) * dt;
  }

  // ---- integrate ----
  state.velocity = add(state.velocity, scale(acceleration, dt));
  const previous = state.position;
  state.position = add(state.position, scale(state.velocity, dt));
  state.distanceFlown += Math.hypot(state.position.x - previous.x, state.position.z - previous.z);

  const omega = vec(-state.rates.pitchUp, state.rates.yawRight, -state.rates.rollRight);
  state.orientation = quaternionFromBodyRates(state.orientation, omega, dt);
  state.basis = quaternionBasis(state.orientation);
  state.attitude = quaternionToEuler(state.orientation);

  applyAirframeLimits(state, dt);
  resolveGroundContact(state, controls, world, wheelClearance, dt);
  return state;
}

/** Overspeed and over-g both eat hull integrity, with a warning before they bite. */
function applyAirframeLimits(state, dt) {
  if (state.airspeed > AIRCRAFT.neverExceedSpeed) {
    const over = (state.airspeed - AIRCRAFT.neverExceedSpeed) / 40;
    damageHull(state, over * 9 * dt, 'overspeed');
  }
  if (Math.abs(state.loadFactor) > AIRCRAFT.structuralLoadLimit) {
    const over = Math.abs(state.loadFactor) - AIRCRAFT.structuralLoadLimit;
    damageHull(state, over * 7 * dt, 'overload');
  }
  if (state.gearDown && state.indicatedAirspeed > AIRCRAFT.gearExtensionSpeed) {
    damageHull(state, 2.5 * dt, 'gear-overspeed');
  }
}

export function damageHull(state, amount, cause) {
  if (amount <= 0) return;
  state.hull = Math.max(0, state.hull - amount);
  state.events.push({ type: 'damage', amount, cause });
  if (state.hull <= 0 && !state.destroyed) {
    state.destroyed = true;
    state.events.push({ type: 'destroyed', cause });
  }
}

/**
 * Wheels, belly and wreckage. A touchdown counts only with the gear down, the wings near level,
 * the nose up a little and a sink rate the oleos can take; anything else is an impact.
 */
function resolveGroundContact(state, controls, world, wheelClearance, dt) {
  const groundHeight = sampleTerrainHeight(world, state.position.x, state.position.z);
  const surface = Math.max(groundHeight, SEA_LEVEL);
  const clearance = state.position.y - surface;
  state.altitudeAgl = clearance;
  if (clearance > wheelClearance) {
    if (state.onGround && clearance > wheelClearance + 0.5) {
      state.onGround = false;
      state.events.push({ type: 'liftoff', speed: state.airspeed });
    }
    return;
  }

  const paved = runwayAt(world, state.position.x, state.position.z);
  const overWater = groundHeight <= SEA_LEVEL;
  const sinkRate = -state.velocity.y;
  const bank = Math.abs(state.attitude.roll);
  const pitch = state.attitude.pitch;
  const slopeNormal = sampleTerrainNormal(world, state.position.x, state.position.z);
  const flatEnough = slopeNormal.y > 0.986;
  const alignment = paved
    ? Math.abs(Math.atan2(
      state.basis.forward.x * paved.runway.right.x + state.basis.forward.z * paved.runway.right.z,
      state.basis.forward.x * paved.runway.forward.x + state.basis.forward.z * paved.runway.forward.z,
    ))
    : 0;

  const survivable = state.gearDown
    && !overWater
    && (paved || flatEnough)
    && sinkRate < AIRCRAFT.touchdownSinkLimit
    && bank < AIRCRAFT.wingStrikeBank
    && pitch > -0.09 && pitch < 0.30
    && (!paved || alignment < 0.42);

  if (!state.onGround) {
    if (survivable) {
      state.events.push({
        type: 'touchdown',
        sinkRate,
        speed: state.airspeed,
        runway: paved ? paved.runway : null,
        offCentre: paved ? paved.local.across : null,
        alongRunway: paved ? paved.local.along : null,
        bank,
      });
      if (sinkRate > 2.2) damageHull(state, (sinkRate - 2.2) * 9, 'hard-landing');
    } else {
      const impact = Math.hypot(state.airspeed, sinkRate * 2.2);
      state.events.push({ type: 'impact', speed: impact, overWater, cause: overWater ? 'ditched' : 'terrain' });
      damageHull(state, 24 + impact * 1.35, overWater ? 'ditched' : 'terrain');
      state.velocity = scale(state.velocity, 0.22);
    }
    state.onGround = true;
  }

  // Sit the wheels on the surface and roll.
  state.position.y = surface + wheelClearance;
  if (state.velocity.y < 0) state.velocity.y = 0;
  state.rates.pitchUp *= 0.1;
  state.rates.rollRight *= 0.02;
  state.rates.yawRight *= 0.5;

  const levelling = quaternionFromAxisAngle(state.basis.forward, -state.attitude.roll * Math.min(1, dt * 7));
  state.orientation = quaternionMultiply(levelling, state.orientation);
  state.basis = quaternionBasis(state.orientation);
  state.attitude = quaternionToEuler(state.orientation);

  const rolling = paved ? 0.016 : 0.085;
  const braking = (controls.brakes ? 0.44 : 0) + state.airbrake * 0.06;
  const decel = (rolling + braking) * ATMOSPHERE.gravity;
  const groundSpeed = Math.hypot(state.velocity.x, state.velocity.z);
  if (groundSpeed > 0.05) {
    const factor = Math.max(0, 1 - (decel * dt) / groundSpeed);
    state.velocity.x *= factor;
    state.velocity.z *= factor;
  } else {
    state.velocity.x = 0;
    state.velocity.z = 0;
  }
  // Steer on the ground with the rudder, and keep the nose pointed where the wheels roll.
  if (groundSpeed > 1.2) {
    const steer = clamp(controls.yaw, -1, 1) * 0.5 * clamp(1 - groundSpeed / 90, 0.15, 1);
    const turn = quaternionFromAxisAngle(vec(0, 1, 0), steer * dt);
    state.orientation = quaternionMultiply(turn, state.orientation);
    state.basis = quaternionBasis(state.orientation);
    state.attitude = quaternionToEuler(state.orientation);
    const heading = vec(state.basis.forward.x, 0, state.basis.forward.z);
    const unit = normalise(heading);
    state.velocity.x = unit.x * groundSpeed;
    state.velocity.z = unit.z * groundSpeed;
  }
}

/** Stall speed in the current configuration, for the HUD's speed bug. */
export function stallSpeed(state) {
  const mass = AIRCRAFT.emptyMass + state.fuel;
  const clMax = AIRCRAFT.liftAtZeroAlpha + AIRCRAFT.liftCurveSlope * AIRCRAFT.stallAlpha
    + AIRCRAFT.flapLiftDelta * state.flaps;
  const density = airDensityAt(state.position.y);
  return Math.sqrt((2 * mass * ATMOSPHERE.gravity) / (density * AIRCRAFT.wingArea * clMax));
}

/** Compass heading of the nose, in degrees, 0 to 360. */
export function headingDegrees(state) {
  const degrees = headingOf(state.basis.forward) * UNITS.radiansToDegrees;
  return (degrees + 360) % 360;
}

/** Where the aeroplane will be in `seconds`, used by the HUD's flight-path marker. */
export function projectedPosition(state, seconds) {
  return add(state.position, scale(state.velocity, seconds));
}

/** The body-frame offset of a point, in world space — wingtips, exhaust, gear. */
export function hardpointPosition(state, offset) {
  return add(state.position, bodyToWorld(state.basis, offset));
}
