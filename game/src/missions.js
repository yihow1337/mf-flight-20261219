// Three sorties, each with a different shape of decision.
//
//   Canyon Ring Sprint          — twelve gates down a gorge against the clock: turn discipline.
//   Alpine Fuel-Limited Delivery— 170 kg of fuel over a 4,000 ft saddle: throttle discipline.
//   Storm Runway Approach       — a hurt airframe, gusts and a PAPI: approach discipline.
//
// A gate counts when the segment the aeroplane flew this step crosses the gate's disc, so taking
// one at 400 kt cannot slip between two frames. Everything the debrief shows is accumulated here.

import { vec, add, scale, subtract, dot, length, clamp, normalise, headingOf } from './vectorMath.js';
import { SCORING, UNITS, AIRCRAFT } from './config.js';
import { buildRingCourse, runwayLocalCoordinates } from './terrain.js';

/** Runtime state for one attempt at one mission. */
export function createMissionRun(mission, world, state) {
  const rings = buildRingCourse(world, mission.ringCourse);
  return {
    mission,
    rings,
    nextRing: 0,
    ringsTaken: 0,
    bestStreak: 0,
    streak: 0,
    elapsed: 0,
    remaining: mission.timeLimit,
    status: 'flying',
    outcome: '',
    landing: null,
    landedOnTarget: false,
    rolloutComplete: false,
    previousPosition: vec(state.position.x, state.position.y, state.position.z),
    notices: [],
    gateTimes: [],
    topSpeed: 0,
    lowestClearance: Infinity,
    score: 0,
  };
}

/** The gate the pilot should be flying at, or null once the course is done. */
export function currentRing(run) {
  return run.nextRing < run.rings.length ? run.rings[run.nextRing] : null;
}

/** Where the pilot should be heading now: the next gate, or the landing threshold. */
export function currentTarget(run, world) {
  const ring = currentRing(run);
  if (ring) return { point: ring.centre, label: `GATE ${ring.index + 1}` };
  if (run.mission.requiresLanding) {
    const runway = world.runways[run.mission.landingRunway];
    return { point: add(runway.threshold, scale(runway.forward, 220)), label: runway.designator };
  }
  return null;
}

/**
 * Did the path from `from` to `to` pass through the gate's disc? Returns the miss distance from
 * the gate centre when it did, so a clean centre punch can be rewarded.
 */
export function crossesRing(ring, from, to) {
  const before = dot(subtract(from, ring.centre), ring.normal);
  const after = dot(subtract(to, ring.centre), ring.normal);
  if (before >= 0 || after < 0) return null;
  const t = before / (before - after);
  const point = add(from, scale(subtract(to, from), t));
  const offset = subtract(point, ring.centre);
  const radial = Math.hypot(dot(offset, ring.right), dot(offset, ring.up));
  if (radial > ring.radius) return null;
  return { radial, accuracy: 1 - radial / ring.radius };
}

/** One step of mission logic. Returns the notices the HUD and the audio engine should react to. */
export function updateMission(run, state, world, dt) {
  const notices = [];
  if (run.status !== 'flying') {
    run.previousPosition = vec(state.position.x, state.position.y, state.position.z);
    return notices;
  }

  run.elapsed += dt;
  run.remaining = Math.max(0, run.mission.timeLimit - run.elapsed);
  run.topSpeed = Math.max(run.topSpeed, state.airspeed);
  if (!state.onGround) run.lowestClearance = Math.min(run.lowestClearance, state.altitudeAgl);

  const ring = currentRing(run);
  if (ring) {
    const hit = crossesRing(ring, run.previousPosition, state.position);
    if (hit) {
      ring.passed = true;
      run.nextRing++;
      run.ringsTaken++;
      run.streak++;
      run.bestStreak = Math.max(run.bestStreak, run.streak);
      run.gateTimes.push(run.elapsed);
      notices.push({ type: 'ring', index: ring.index, accuracy: hit.accuracy, remaining: run.rings.length - run.nextRing });
      if (run.nextRing >= run.rings.length) {
        notices.push({ type: 'course-complete' });
        if (!run.mission.requiresLanding) finishMission(run, state, world, 'complete', 'COURSE COMPLETE');
      }
    } else if (dot(subtract(state.position, ring.centre), ring.normal) > ring.radius * 4) {
      // Flown past the gate's plane outside the disc: the streak breaks but the gate stays open.
      if (run.streak > 0) {
        run.streak = 0;
        notices.push({ type: 'gate-missed', index: ring.index });
      }
    }
  }

  for (const event of state.events) {
    if (event.type === 'touchdown') {
      const target = run.mission.requiresLanding ? world.runways[run.mission.landingRunway] : null;
      const onTarget = Boolean(event.runway && target && event.runway.id === target.id);
      run.landing = {
        sinkRate: event.sinkRate,
        speed: event.speed,
        offCentre: event.offCentre,
        alongRunway: event.alongRunway,
        onTarget,
        gatesDone: run.nextRing >= run.rings.length,
      };
      run.landedOnTarget = onTarget;
      notices.push({ type: 'touchdown', sinkRate: event.sinkRate, onTarget });
    } else if (event.type === 'impact') {
      notices.push({ type: 'impact', speed: event.speed });
    } else if (event.type === 'stall') {
      notices.push({ type: 'stall' });
    } else if (event.type === 'flameout') {
      notices.push({ type: 'flameout' });
    }
  }

  // A landing counts once the aeroplane has stopped on the right strip with the gates behind it.
  if (run.mission.requiresLanding && run.landedOnTarget && state.onGround && !run.rolloutComplete) {
    if (state.groundSpeed < 11 && run.nextRing >= run.rings.length) {
      run.rolloutComplete = true;
      finishMission(run, state, world, 'complete', 'DOWN AND STOPPED');
    }
  }

  if (state.destroyed) finishMission(run, state, world, 'failed', 'AIRFRAME LOST');
  else if (run.remaining <= 0) finishMission(run, state, world, 'failed', 'OUT OF TIME');

  run.previousPosition = vec(state.position.x, state.position.y, state.position.z);
  run.notices = notices;
  return notices;
}

/** Close the run out and compute the score. */
export function finishMission(run, state, world, status, outcome) {
  if (run.status !== 'flying') return;
  run.status = status;
  run.outcome = outcome;
  run.score = scoreMission(run, state);
}

/** The debrief arithmetic, all of it, so the numbers on the card can be explained. */
export function scoreMission(run, state) {
  const lines = [];
  let total = 0;
  const add_ = (label, value) => {
    if (value === 0) return;
    lines.push({ label, value: Math.round(value) });
    total += value;
  };

  add_(`Gates taken ${run.ringsTaken}/${run.rings.length}`, run.ringsTaken * SCORING.ringBonus);
  add_(`Best streak ${run.bestStreak}`, run.bestStreak * SCORING.ringStreakBonus);
  if (run.status === 'complete') {
    add_(`Time remaining ${Math.round(run.remaining)} s`, run.remaining * SCORING.timeBonus);
    add_(`Fuel remaining ${Math.round(state.fuel)} kg`, state.fuel * SCORING.fuelBonus);
    add_(`Hull ${Math.round(state.hull)}%`, state.hull * SCORING.hullBonus);
  }
  if (run.landing && run.landing.onTarget) {
    add_('Landed on the strip', SCORING.landingBonus);
    if (run.landing.sinkRate < 1.2) add_(`Greased it (${run.landing.sinkRate.toFixed(1)} m/s)`, SCORING.greaseLandingBonus);
    if (Math.abs(run.landing.offCentre ?? 99) < 6) add_('On the centreline', SCORING.centrelineBonus);
  }
  if (state.destroyed) add_('Airframe lost', -SCORING.crashPenalty);

  run.scoreLines = lines;
  return Math.max(0, Math.round(total));
}

/** Format the mission clock as m:ss. */
export function formatClock(seconds) {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** Everything the HUD needs about the mission, in the shape hud.js expects. */
export function buildHudScene(run, state, world, extra = {}) {
  const target = currentTarget(run, world);
  const ring = currentRing(run);
  const objective = ring
    ? `GATE ${ring.index + 1} OF ${run.rings.length}`
    : run.mission.requiresLanding
      ? `LAND ${world.runways[run.mission.landingRunway].name} ${world.runways[run.mission.landingRunway].designator}`
      : 'RETURN TO FIELD';
  const bearing = target ? headingOf(normalise(subtract(target.point, state.position))) : null;
  return {
    missionName: run.mission.name,
    objectiveLine: objective,
    clock: formatClock(run.remaining),
    scoreLine: `GATES ${run.ringsTaken}/${run.rings.length}   SCORE ${run.score || estimateScore(run, state)}`,
    targetPoint: target ? target.point : null,
    targetLabel: target ? target.label : 'GATE',
    bearingToTarget: bearing,
    rings: run.rings,
    nextRing: run.nextRing,
    needsGear: run.mission.requiresLanding,
    weatherLine: `${world.weather.name}  ${Math.round(world.weather.windSpeed * UNITS.metresPerSecondToKnots)} KT`,
    time: state.time,
    ...extra,
  };
}

/** A running score shown while flying, so progress is visible before the debrief. */
export function estimateScore(run, state) {
  return Math.round(
    run.ringsTaken * SCORING.ringBonus
    + run.bestStreak * SCORING.ringStreakBonus
    + (run.landedOnTarget ? SCORING.landingBonus : 0),
  );
}

/** A one-line summary of how a mission ended, for the debrief card's headline. */
export function describeOutcome(run, state) {
  if (run.status === 'complete') {
    if (run.landing) {
      const quality = run.landing.sinkRate < 1.2 ? 'greased' : run.landing.sinkRate < 2.2 ? 'firm but fine' : 'hard';
      return `${run.outcome} — touchdown ${quality} at ${Math.round(run.landing.speed * UNITS.metresPerSecondToKnots)} kt`;
    }
    return `${run.outcome} — ${run.ringsTaken} gates in ${formatClock(run.elapsed)}`;
  }
  if (state.destroyed) return `${run.outcome} — ${run.ringsTaken} of ${run.rings.length} gates taken`;
  return run.outcome || 'SORTIE ENDED';
}
