// The head-up display: the numbers a pilot flies by, drawn in screen space over the world.
// Airspeed on the left, altitude on the right, heading across the top, a pitch ladder and flight
// path marker in the middle, engine and airframe state along the bottom, and a course map in the
// corner. Everything is stroked in one phosphor green with amber cautions and red warnings.

import { clamp, normalise, vec, add, scale, wrapAngle, length, subtract, dot } from './vectorMath.js';
import { UNITS, AIRCRAFT, PALETTE } from './config.js';
import { projectDirection, projectWorldPoint, horizonScreenLine } from './camera.js';
import { stallSpeed, headingDegrees } from './flightPhysics.js';

const GREEN = `rgb(${PALETTE.hudGreen.join(',')})`;
const AMBER = `rgb(${PALETTE.hudAmber.join(',')})`;
const RED = `rgb(${PALETTE.hudRed.join(',')})`;

function hudFont(ctx, size, weight = 500) {
  ctx.font = `${weight} ${size}px ui-monospace, "DejaVu Sans Mono", Menlo, monospace`;
}

function beginHudLayer(ctx, intensity) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(80,255,160,0.55)';
  ctx.shadowBlur = 6;
  ctx.globalAlpha = intensity;
  ctx.strokeStyle = GREEN;
  ctx.fillStyle = GREEN;
  ctx.lineWidth = 1.5;
}

/** A boxed readout: the frame, then the value, used by both tapes. */
function drawReadoutBox(ctx, x, y, width, height, text, size, align) {
  ctx.beginPath();
  ctx.rect(x, y - height / 2, width, height);
  ctx.fillStyle = 'rgba(2,14,8,0.62)';
  ctx.fill();
  ctx.strokeStyle = GREEN;
  ctx.stroke();
  hudFont(ctx, size, 600);
  ctx.fillStyle = GREEN;
  ctx.textBaseline = 'middle';
  ctx.textAlign = align;
  ctx.fillText(text, align === 'right' ? x + width - 7 : x + 7, y + 1);
}

/** Vertical airspeed tape in knots, with the stall bug and the never-exceed bar. */
export function drawAirspeedTape(ctx, camera, state) {
  const knots = state.indicatedAirspeed * UNITS.metresPerSecondToKnots;
  const x = Math.round(camera.width * 0.085);
  const centreY = camera.height * 0.5;
  const halfHeight = camera.height * 0.21;
  const pixelsPerKnot = halfHeight / 110;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 4, centreY - halfHeight, 74, halfHeight * 2);
  ctx.clip();
  hudFont(ctx, 12);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const first = Math.floor((knots - 110) / 10) * 10;
  for (let value = first; value <= knots + 115; value += 10) {
    if (value < 0) continue;
    const y = centreY - (value - knots) * pixelsPerKnot;
    const major = value % 20 === 0;
    ctx.beginPath();
    ctx.moveTo(x + 44, y);
    ctx.lineTo(x + 44 + (major ? 12 : 7), y);
    ctx.stroke();
    if (major) ctx.fillText(String(value), x + 2, y);
  }
  // Stall bug and Vne bar run alongside the tape.
  const stall = stallSpeed(state) * UNITS.metresPerSecondToKnots;
  const vne = AIRCRAFT.neverExceedSpeed * UNITS.metresPerSecondToKnots;
  ctx.strokeStyle = RED;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x + 60, centreY - (stall - knots) * pixelsPerKnot);
  ctx.lineTo(x + 60, centreY + halfHeight);
  ctx.moveTo(x + 60, centreY - (vne - knots) * pixelsPerKnot);
  ctx.lineTo(x + 60, centreY - halfHeight);
  ctx.stroke();
  ctx.restore();

  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 1.5;
  drawReadoutBox(ctx, x - 2, centreY, 62, 26, String(Math.round(knots)).padStart(3, ' '), 18, 'right');
  hudFont(ctx, 10);
  ctx.textAlign = 'left';
  ctx.fillText('KIAS', x - 2, centreY - 24);
  ctx.fillText(`M ${(state.airspeed / 320).toFixed(2)}`, x - 2, centreY + 26);
}

/** Vertical altitude tape in feet, with radar height and a vertical-speed needle. */
export function drawAltitudeTape(ctx, camera, state) {
  const feet = state.position.y * UNITS.metresToFeet;
  const x = Math.round(camera.width * 0.915) - 62;
  const centreY = camera.height * 0.5;
  const halfHeight = camera.height * 0.21;
  const pixelsPerFoot = halfHeight / 1100;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x - 16, centreY - halfHeight, 92, halfHeight * 2);
  ctx.clip();
  hudFont(ctx, 12);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  const first = Math.floor((feet - 1100) / 100) * 100;
  for (let value = first; value <= feet + 1150; value += 100) {
    const y = centreY - (value - feet) * pixelsPerFoot;
    const major = value % 500 === 0;
    ctx.beginPath();
    ctx.moveTo(x - 12, y);
    ctx.lineTo(x - 12 - (major ? 12 : 7), y);
    ctx.stroke();
    if (major) ctx.fillText(String(value), x + 62, y);
  }
  ctx.restore();

  drawReadoutBox(ctx, x, centreY, 64, 26, String(Math.round(feet)), 18, 'right');
  hudFont(ctx, 10);
  ctx.textAlign = 'right';
  ctx.fillText('FT MSL', x + 64, centreY - 24);
  const radar = Math.max(0, state.altitudeAgl * UNITS.metresToFeet);
  ctx.fillStyle = radar < 300 ? AMBER : GREEN;
  ctx.fillText(`R ${Math.round(radar)}`, x + 64, centreY + 26);
  ctx.fillStyle = GREEN;

  // Vertical speed, as a needle on a short scale.
  const vsi = state.verticalSpeed * UNITS.metresPerSecondToFeetPerMinute;
  const scaleX = x + 78;
  ctx.beginPath();
  ctx.moveTo(scaleX, centreY - halfHeight * 0.6);
  ctx.lineTo(scaleX, centreY + halfHeight * 0.6);
  ctx.stroke();
  const needleY = centreY - clamp(vsi / 4000, -1, 1) * halfHeight * 0.6;
  ctx.beginPath();
  ctx.moveTo(scaleX, needleY);
  ctx.lineTo(scaleX + 11, needleY - 4);
  ctx.lineTo(scaleX + 11, needleY + 4);
  ctx.closePath();
  ctx.fillStyle = Math.abs(vsi) > 3000 ? AMBER : GREEN;
  ctx.fill();
  ctx.fillStyle = GREEN;
  hudFont(ctx, 10);
  ctx.textAlign = 'left';
  ctx.fillText(`${vsi >= 0 ? '+' : ''}${Math.round(vsi / 10) * 10}`, scaleX - 2, centreY + halfHeight * 0.6 + 12);
}

/** Heading tape across the top, with cardinal letters and a bug on the next objective. */
export function drawHeadingTape(ctx, camera, state, bearingToTarget) {
  const heading = headingDegrees(state);
  const centreX = camera.width / 2;
  const y = Math.round(camera.height * 0.085);
  const halfWidth = camera.width * 0.21;
  const pixelsPerDegree = halfWidth / 45;

  ctx.save();
  ctx.beginPath();
  ctx.rect(centreX - halfWidth, y - 16, halfWidth * 2, 44);
  ctx.clip();
  hudFont(ctx, 12);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const start = Math.floor((heading - 46) / 5) * 5;
  for (let value = start; value <= heading + 46; value += 5) {
    const delta = wrapAngle((value - heading) * UNITS.degreesToRadians) * UNITS.radiansToDegrees;
    const x = centreX + delta * pixelsPerDegree;
    const normalised = ((value % 360) + 360) % 360;
    const major = normalised % 10 === 0;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + (major ? 11 : 6));
    ctx.stroke();
    if (major) {
      const cardinal = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[normalised];
      ctx.fillText(cardinal ?? String(normalised / 10).padStart(2, '0'), x, y + 13);
    }
  }
  if (bearingToTarget !== null && bearingToTarget !== undefined) {
    const delta = wrapAngle(bearingToTarget - heading * UNITS.degreesToRadians) * UNITS.radiansToDegrees;
    const x = centreX + clamp(delta, -46, 46) * pixelsPerDegree;
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    ctx.moveTo(x, y - 2);
    ctx.lineTo(x - 6, y - 12);
    ctx.lineTo(x + 6, y - 12);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = GREEN;
  }
  ctx.restore();

  drawReadoutBox(ctx, centreX - 30, y - 18, 60, 22, `${String(Math.round(heading) % 360).padStart(3, '0')}`, 15, 'center');
  ctx.textAlign = 'center';
  ctx.beginPath();
  ctx.moveTo(centreX, y - 4);
  ctx.lineTo(centreX - 5, y - 12);
  ctx.lineTo(centreX + 5, y - 12);
  ctx.closePath();
  ctx.fill();
}

/**
 * The pitch ladder. Each bar is placed by projecting a direction at that pitch angle along the
 * nose azimuth, which makes it correct under any bank instead of merely rotated.
 */
export function drawPitchLadder(ctx, camera, state) {
  let azimuth = vec(camera.forward.x, 0, camera.forward.z);
  if (length(azimuth) < 0.05) azimuth = vec(state.basis.forward.x, 0, state.basis.forward.z);
  azimuth = normalise(azimuth);
  const horizon = horizonScreenLine(camera);
  const rightX = horizon.dirX;
  const rightY = horizon.dirY;

  const draw = (degrees) => {
    const radians = degrees * UNITS.degreesToRadians;
    const direction = normalise(add(scale(azimuth, Math.cos(radians)), vec(0, Math.sin(radians), 0)));
    const projected = projectDirection(camera, direction);
    if (!projected) return;
    if (projected.y < -200 || projected.y > camera.height + 200) return;
    const halfBar = degrees === 0 ? camera.width * 0.19 : camera.width * 0.085;
    const gap = camera.width * 0.022;
    const tick = degrees === 0 ? 0 : (degrees > 0 ? 9 : -9);
    ctx.strokeStyle = degrees === 0 ? GREEN : `rgba(${PALETTE.hudGreen.join(',')},0.8)`;
    ctx.lineWidth = degrees === 0 ? 2 : 1.4;
    for (const side of [-1, 1]) {
      const innerX = projected.x + rightX * gap * side;
      const innerY = projected.y + rightY * gap * side;
      const outerX = projected.x + rightX * halfBar * side;
      const outerY = projected.y + rightY * halfBar * side;
      ctx.beginPath();
      if (degrees < 0) ctx.setLineDash([7, 5]);
      ctx.moveTo(innerX, innerY);
      ctx.lineTo(outerX, outerY);
      if (tick !== 0) {
        ctx.lineTo(outerX - horizon.upX * tick, outerY - horizon.upY * tick);
      }
      ctx.stroke();
      ctx.setLineDash([]);
      if (degrees !== 0) {
        hudFont(ctx, 11);
        ctx.textAlign = side > 0 ? 'left' : 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(Math.abs(degrees)), outerX + rightX * 6 * side, outerY + rightY * 6 * side);
      }
    }
  };

  const pitchDegrees = state.attitude.pitch * UNITS.radiansToDegrees;
  const base = Math.round(pitchDegrees / 5) * 5;
  for (let d = base - 25; d <= base + 25; d += 5) {
    if (d < -90 || d > 90) continue;
    draw(d);
  }
  if (Math.abs(base) > 25) draw(0);
}

/** Flight path marker: where the aeroplane is actually going, not where its nose points. */
export function drawFlightPathMarker(ctx, camera, state) {
  if (state.airspeed < 8) return;
  const projected = projectDirection(camera, normalise(state.velocity));
  if (!projected) return;
  const radius = 9;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.arc(projected.x, projected.y, radius, 0, Math.PI * 2);
  ctx.moveTo(projected.x - radius, projected.y);
  ctx.lineTo(projected.x - radius - 11, projected.y);
  ctx.moveTo(projected.x + radius, projected.y);
  ctx.lineTo(projected.x + radius + 11, projected.y);
  ctx.moveTo(projected.x, projected.y - radius);
  ctx.lineTo(projected.x, projected.y - radius - 8);
  ctx.stroke();
}

/** The fixed boresight, so the nose can be told from the flight path at a glance. */
export function drawBoresight(ctx, camera) {
  const x = camera.centreX;
  const y = camera.centreY;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x - 26, y);
  ctx.lineTo(x - 9, y);
  ctx.moveTo(x + 9, y);
  ctx.lineTo(x + 26, y);
  ctx.moveTo(x, y - 7);
  ctx.lineTo(x, y + 7);
  ctx.stroke();
}

/** A labelled horizontal bar, used for throttle, fuel and hull. */
function drawBar(ctx, x, y, width, height, fraction, label, value, colour) {
  ctx.strokeStyle = colour;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.stroke();
  ctx.fillStyle = colour;
  ctx.globalAlpha *= 0.75;
  ctx.fillRect(x + 1.5, y + 1.5, Math.max(0, (width - 3) * clamp(fraction, 0, 1)), height - 3);
  ctx.globalAlpha /= 0.75;
  hudFont(ctx, 10, 600);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = colour;
  ctx.fillText(label, x, y - 3);
  ctx.textAlign = 'right';
  ctx.fillText(value, x + width, y - 3);
}

/** Throttle, reheat, fuel, hull, load factor and the configuration line. */
export function drawEngineAndAirframeBlock(ctx, camera, state) {
  const x = Math.round(camera.width * 0.085);
  const bottom = Math.round(camera.height * 0.92);
  const width = Math.round(camera.width * 0.14);

  drawBar(ctx, x, bottom - 52, width, 11, state.thrustSpool,
    state.afterburner && state.thrustSpool > 0.82 ? 'THR  REHEAT' : 'THR',
    `${Math.round(state.throttle * 100)}%`,
    state.afterburner && state.thrustSpool > 0.82 ? AMBER : GREEN);
  const fuelFraction = state.fuel / Math.max(1, state.fuelCapacity);
  drawBar(ctx, x, bottom - 26, width, 11, fuelFraction, 'FUEL',
    `${Math.round(state.fuel)} KG`, fuelFraction < 0.18 ? (fuelFraction < 0.08 ? RED : AMBER) : GREEN);
  drawBar(ctx, x, bottom, width, 11, state.hull / 100, 'HULL',
    `${Math.round(state.hull)}%`, state.hull < 45 ? (state.hull < 20 ? RED : AMBER) : GREEN);

  hudFont(ctx, 11, 600);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const configuration = [
    state.gearDown ? 'GEAR DN' : 'GEAR UP',
    state.flaps > 0.6 ? 'FLAP FULL' : state.flaps > 0.15 ? 'FLAP 1' : 'FLAP UP',
    state.airbrake > 0.4 ? 'BRAKE' : '',
  ].filter(Boolean).join('   ');
  ctx.fillStyle = GREEN;
  ctx.fillText(configuration, x, bottom + 16);
  ctx.fillText(`G ${state.loadFactor.toFixed(1)}    AOA ${(state.angleOfAttack * UNITS.radiansToDegrees).toFixed(0)}`, x, bottom + 31);
}

/** Mission name, objective, clock, score and the gate tally. */
export function drawMissionBlock(ctx, camera, scene) {
  const x = Math.round(camera.width * 0.915);
  const bottom = Math.round(camera.height * 0.92);
  hudFont(ctx, 12, 700);
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = GREEN;
  ctx.fillText(scene.missionName ?? '', x, bottom - 46);
  hudFont(ctx, 11, 500);
  ctx.fillStyle = AMBER;
  ctx.fillText(scene.objectiveLine ?? '', x, bottom - 30);
  ctx.fillStyle = GREEN;
  hudFont(ctx, 16, 700);
  ctx.fillText(scene.clock ?? '', x, bottom - 8);
  hudFont(ctx, 11, 500);
  ctx.fillText(scene.scoreLine ?? '', x, bottom + 8);
  if (scene.targetLine) {
    ctx.fillStyle = AMBER;
    ctx.fillText(scene.targetLine, x, bottom + 23);
  }
}

/**
 * The locator for the next gate or the runway: a diamond when it is in the windscreen, an arrow
 * pinned to the edge of the frame when it is not.
 */
export function drawTargetVector(ctx, camera, state, target, label) {
  if (!target) return;
  const projected = projectWorldPoint(camera, target);
  const toTarget = subtract(target, camera.position);
  const range = length(toTarget);
  const ahead = dot(normalise(toTarget), camera.forward) > 0;
  ctx.save();
  ctx.strokeStyle = AMBER;
  ctx.fillStyle = AMBER;
  if (projected && ahead && projected.x > 20 && projected.x < camera.width - 20 && projected.y > 20 && projected.y < camera.height - 20) {
    const size = 11;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(projected.x, projected.y - size);
    ctx.lineTo(projected.x + size, projected.y);
    ctx.lineTo(projected.x, projected.y + size);
    ctx.lineTo(projected.x - size, projected.y);
    ctx.closePath();
    ctx.stroke();
    hudFont(ctx, 11, 600);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${label} ${(range / 1852).toFixed(1)} NM`, projected.x, projected.y + size + 5);
  } else {
    const rightOffset = dot(toTarget, camera.right);
    const upOffset = dot(toTarget, camera.up);
    const angle = Math.atan2(ahead ? upOffset : -upOffset, rightOffset);
    const radius = Math.min(camera.width, camera.height) * 0.34;
    const px = camera.centreX + Math.cos(angle) * radius;
    const py = camera.centreY - Math.sin(angle) * radius;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-angle);
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(-6, 9);
    ctx.lineTo(-6, -9);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    hudFont(ctx, 11, 600);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${label} ${(range / 1852).toFixed(1)} NM`, px, py + 22);
  }
  ctx.restore();
}

/** Flashing annunciators for the things that will end the sortie. */
export function drawWarningAnnunciators(ctx, camera, state, scene) {
  const warnings = [];
  if (state.stalled) warnings.push(['STALL', RED]);
  if (state.altitudeAgl < 110 && state.verticalSpeed < -9 && !state.onGround) warnings.push(['PULL UP', RED]);
  if (state.airspeed > AIRCRAFT.neverExceedSpeed * 0.94) warnings.push(['OVERSPEED', RED]);
  if (state.hull < 35) warnings.push(['HULL', AMBER]);
  if (state.fuel / Math.max(1, state.fuelCapacity) < 0.12) warnings.push(['FUEL LOW', AMBER]);
  if (state.flameout) warnings.push(['FLAMEOUT', RED]);
  if (!state.gearDown && state.altitudeAgl < 180 && state.verticalSpeed < 0 && scene.needsGear) warnings.push(['GEAR', AMBER]);
  if (warnings.length === 0) return;

  const blink = Math.floor(state.time * 3.2) % 2 === 0;
  const y = Math.round(camera.height * 0.21);
  hudFont(ctx, 17, 800);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  warnings.slice(0, 4).forEach((entry, index) => {
    const [text, colour] = entry;
    const row = y + index * 26;
    ctx.globalAlpha = blink || colour === AMBER ? 1 : 0.28;
    ctx.fillStyle = 'rgba(14,4,4,0.6)';
    const width = ctx.measureText(text).width + 22;
    ctx.fillRect(camera.centreX - width / 2, row - 12, width, 24);
    ctx.strokeStyle = colour;
    ctx.lineWidth = 1.4;
    ctx.strokeRect(camera.centreX - width / 2, row - 12, width, 24);
    ctx.fillStyle = colour;
    ctx.fillText(text, camera.centreX, row + 1);
  });
  ctx.globalAlpha = 1;
}

/**
 * A plan view in the corner: the river, both strips, every gate and the aeroplane, rotated so the
 * nose always points up the map.
 */
export function drawCourseMap(ctx, camera, world, state, scene) {
  const size = Math.round(Math.min(camera.width, camera.height) * 0.17);
  const cx = Math.round(camera.width * 0.915) - size / 2;
  const cy = Math.round(camera.height * 0.085) + size / 2;
  const span = 5200;
  const heading = Math.atan2(state.basis.forward.x, state.basis.forward.z);
  const sin = Math.sin(-heading);
  const cos = Math.cos(-heading);
  const toMap = (x, z) => {
    const dx = (x - state.position.x) / span * size;
    const dz = (z - state.position.z) / span * size;
    return [cx + dx * cos - dz * sin, cy - (dx * sin + dz * cos)];
  };

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(4,16,12,0.55)';
  ctx.fill();
  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.clip();

  ctx.strokeStyle = `rgba(${PALETTE.hudGreen.join(',')},0.45)`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  world.gorge.points.forEach((point, index) => {
    const [mx, my] = toMap(point.x, point.z);
    if (index === 0) ctx.moveTo(mx, my);
    else ctx.lineTo(mx, my);
  });
  ctx.stroke();

  ctx.strokeStyle = GREEN;
  ctx.lineWidth = 2.4;
  for (const runway of world.runways) {
    const [ax, ay] = toMap(runway.threshold.x, runway.threshold.z);
    const [bx, by] = toMap(runway.stopEnd.x, runway.stopEnd.z);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }

  for (const ring of scene.rings ?? []) {
    const [mx, my] = toMap(ring.centre.x, ring.centre.z);
    ctx.fillStyle = ring.passed ? 'rgba(90,210,140,0.75)' : ring.index === scene.nextRing ? AMBER : 'rgba(110,220,255,0.8)';
    ctx.beginPath();
    ctx.arc(mx, my, ring.index === scene.nextRing ? 3.8 : 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // The aeroplane sits at the centre, pointing up.
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = AMBER;
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(4.5, 5);
  ctx.lineTo(0, 2.5);
  ctx.lineTo(-4.5, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  hudFont(ctx, 9, 600);
  ctx.fillStyle = GREEN;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(`${Math.round(span / 1852)} NM`, cx, cy + size / 2 + 4);
}

/** Draw the whole display for one frame. */
export function drawHud(ctx, camera, world, state, scene) {
  beginHudLayer(ctx, scene.hudIntensity ?? 1);
  drawPitchLadder(ctx, camera, state);
  drawBoresight(ctx, camera);
  drawFlightPathMarker(ctx, camera, state);
  drawAirspeedTape(ctx, camera, state);
  drawAltitudeTape(ctx, camera, state);
  drawHeadingTape(ctx, camera, state, scene.bearingToTarget);
  // In the cockpit the lit panel already carries engine, fuel, hull and the mission line, so the
  // HUD's bottom-corner blocks — which would sit over the panel — are left out there.
  if (!scene.compact) {
    drawEngineAndAirframeBlock(ctx, camera, state);
    drawMissionBlock(ctx, camera, scene);
  }
  drawCourseMap(ctx, camera, world, state, scene);
  drawTargetVector(ctx, camera, state, scene.targetPoint, scene.targetLabel ?? 'GATE');
  drawWarningAnnunciators(ctx, camera, state, scene);
  ctx.restore();
}
