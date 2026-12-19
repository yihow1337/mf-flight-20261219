// The cockpit view's own furniture: the canopy bow and side rails, the glareshield, and a lit
// instrument panel with six round gauges and an annunciator row. These are drawn in screen space
// after the world, so the glass is genuinely in front of the terrain.
//
// The gauges read the same state the HUD does, but as needles on a face, because a panel that
// looks flown is worth more than a second set of numbers.

import { clamp, wrapAngle, lerp } from './vectorMath.js';
import { UNITS, AIRCRAFT } from './config.js';
import { stallSpeed, headingDegrees } from './flightPhysics.js';

const PANEL_METAL = '#23272e';
const PANEL_EDGE = '#3b414b';
const FACE = '#0c1014';
const NEEDLE = '#eef2f6';
const LIT = 'rgba(126,255,178,';

function panelFont(ctx, size, weight = 600) {
  ctx.font = `${weight} ${size}px ui-monospace, "DejaVu Sans Mono", Menlo, monospace`;
}

/** The common gauge body: bezel, face, backlight and label. */
function drawGaugeFace(ctx, x, y, radius, label) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius * 1.1, 0, Math.PI * 2);
  ctx.fillStyle = PANEL_EDGE;
  ctx.fill();
  const glass = ctx.createRadialGradient(x - radius * 0.3, y - radius * 0.4, radius * 0.1, x, y, radius);
  glass.addColorStop(0, '#182028');
  glass.addColorStop(1, FACE);
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = glass;
  ctx.fill();
  // Instrument backlighting, which is what makes the panel read as powered.
  const glow = ctx.createRadialGradient(x, y, radius * 0.2, x, y, radius);
  glow.addColorStop(0, `${LIT}0.10)`);
  glow.addColorStop(1, `${LIT}0.015)`);
  ctx.fillStyle = glow;
  ctx.fill();
  if (label) {
    panelFont(ctx, Math.max(7, radius * 0.17));
    ctx.fillStyle = `${LIT}0.7)`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, y + radius * 0.62);
  }
  ctx.restore();
}

function drawNeedle(ctx, x, y, radius, angle, lengthFactor, width, colour) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, radius * 0.12);
  ctx.lineTo(-width, 0);
  ctx.lineTo(0, -radius * lengthFactor);
  ctx.lineTo(width, 0);
  ctx.closePath();
  ctx.fillStyle = colour;
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 3;
  ctx.fill();
  ctx.restore();
}

/**
 * Attitude indicator: a pitch-and-bank ball with a sky half, a ground half, a pitch scale that
 * slides, a bank pointer around the rim and a fixed aeroplane symbol.
 */
export function drawAttitudeIndicator(ctx, x, y, radius, state) {
  drawGaugeFace(ctx, x, y, radius, 'ATTITUDE');
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.88, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(x, y);
  ctx.rotate(-state.attitude.roll);
  const pitchOffset = (state.attitude.pitch * UNITS.radiansToDegrees) * (radius / 32);
  ctx.translate(0, pitchOffset);

  const sky = ctx.createLinearGradient(0, -radius * 3, 0, 0);
  sky.addColorStop(0, '#1d4f8c');
  sky.addColorStop(1, '#67a6d8');
  ctx.fillStyle = sky;
  ctx.fillRect(-radius * 3, -radius * 3, radius * 6, radius * 3);
  const ground = ctx.createLinearGradient(0, 0, 0, radius * 3);
  ground.addColorStop(0, '#8a6134');
  ground.addColorStop(1, '#3c2a16');
  ctx.fillStyle = ground;
  ctx.fillRect(-radius * 3, 0, radius * 6, radius * 3);

  ctx.strokeStyle = '#f4f7fa';
  ctx.lineWidth = Math.max(1, radius * 0.035);
  ctx.beginPath();
  ctx.moveTo(-radius * 1.6, 0);
  ctx.lineTo(radius * 1.6, 0);
  ctx.stroke();

  panelFont(ctx, Math.max(6, radius * 0.14));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let degrees = -30; degrees <= 30; degrees += 10) {
    if (degrees === 0) continue;
    const barY = -degrees * (radius / 32);
    const halfWidth = radius * (Math.abs(degrees) === 10 ? 0.26 : 0.4);
    ctx.lineWidth = Math.max(0.8, radius * 0.022);
    ctx.beginPath();
    ctx.moveTo(-halfWidth, barY);
    ctx.lineTo(halfWidth, barY);
    ctx.stroke();
    ctx.fillStyle = '#e8eef4';
    ctx.fillText(String(Math.abs(degrees)), halfWidth + radius * 0.13, barY);
  }
  ctx.restore();

  // Bank pointer and its scale.
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = `${LIT}0.8)`;
  ctx.lineWidth = Math.max(1, radius * 0.03);
  for (const mark of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const angle = mark * UNITS.degreesToRadians - Math.PI / 2;
    const inner = radius * (mark % 30 === 0 ? 0.76 : 0.82);
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
    ctx.lineTo(Math.cos(angle) * radius * 0.9, Math.sin(angle) * radius * 0.9);
    ctx.stroke();
  }
  ctx.rotate(-state.attitude.roll);
  ctx.fillStyle = '#ffce52';
  ctx.beginPath();
  ctx.moveTo(0, -radius * 0.74);
  ctx.lineTo(-radius * 0.08, -radius * 0.62);
  ctx.lineTo(radius * 0.08, -radius * 0.62);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Fixed aeroplane symbol.
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = '#ffce52';
  ctx.lineWidth = Math.max(1.4, radius * 0.045);
  ctx.beginPath();
  ctx.moveTo(-radius * 0.42, 0);
  ctx.lineTo(-radius * 0.14, 0);
  ctx.lineTo(-radius * 0.08, radius * 0.1);
  ctx.moveTo(radius * 0.42, 0);
  ctx.lineTo(radius * 0.14, 0);
  ctx.lineTo(radius * 0.08, radius * 0.1);
  ctx.stroke();
  ctx.fillStyle = '#ffce52';
  ctx.fillRect(-radius * 0.03, -radius * 0.03, radius * 0.06, radius * 0.06);
  ctx.restore();
}

/** Airspeed indicator in knots, with a green arc and a red radial at never-exceed. */
export function drawAirspeedIndicator(ctx, x, y, radius, state) {
  drawGaugeFace(ctx, x, y, radius, 'KIAS');
  const knots = state.indicatedAirspeed * UNITS.metresPerSecondToKnots;
  const maximum = 400;
  const toAngle = (value) => (-0.75 + (clamp(value, 0, maximum) / maximum) * 1.5) * Math.PI;

  ctx.save();
  ctx.translate(x, y);
  ctx.lineWidth = Math.max(2, radius * 0.09);
  ctx.strokeStyle = 'rgba(96,220,140,0.75)';
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.74, toAngle(stallSpeed(state) * UNITS.metresPerSecondToKnots) - Math.PI / 2, toAngle(260) - Math.PI / 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,92,88,0.85)';
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.74, toAngle(AIRCRAFT.neverExceedSpeed * UNITS.metresPerSecondToKnots) - Math.PI / 2, toAngle(maximum) - Math.PI / 2);
  ctx.stroke();

  panelFont(ctx, Math.max(6, radius * 0.16));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let value = 0; value <= maximum; value += 50) {
    const angle = toAngle(value) - Math.PI / 2;
    ctx.strokeStyle = `${LIT}0.85)`;
    ctx.lineWidth = Math.max(1, radius * 0.03);
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * radius * 0.62, Math.sin(angle) * radius * 0.62);
    ctx.lineTo(Math.cos(angle) * radius * 0.84, Math.sin(angle) * radius * 0.84);
    ctx.stroke();
    ctx.fillStyle = `${LIT}0.85)`;
    ctx.fillText(String(value), Math.cos(angle) * radius * 0.48, Math.sin(angle) * radius * 0.48);
  }
  ctx.restore();
  drawNeedle(ctx, x, y, radius, toAngle(knots) + Math.PI, 0.8, Math.max(1.5, radius * 0.05), NEEDLE);
}

/** Three-pointer altimeter: hundreds of feet on the long needle, thousands on the short one. */
export function drawAltimeter(ctx, x, y, radius, state) {
  drawGaugeFace(ctx, x, y, radius, 'ALT FT');
  const feet = state.position.y * UNITS.metresToFeet;
  ctx.save();
  ctx.translate(x, y);
  panelFont(ctx, Math.max(7, radius * 0.19));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = `${LIT}0.85)`;
    ctx.lineWidth = Math.max(1, radius * 0.035);
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * radius * 0.64, Math.sin(angle) * radius * 0.64);
    ctx.lineTo(Math.cos(angle) * radius * 0.85, Math.sin(angle) * radius * 0.85);
    ctx.stroke();
    ctx.fillStyle = `${LIT}0.85)`;
    ctx.fillText(String(i), Math.cos(angle) * radius * 0.48, Math.sin(angle) * radius * 0.48);
  }
  ctx.restore();
  drawNeedle(ctx, x, y, radius, ((feet % 10000) / 10000) * Math.PI * 2, 0.5, Math.max(2, radius * 0.07), '#cfd8e2');
  drawNeedle(ctx, x, y, radius, ((feet % 1000) / 1000) * Math.PI * 2, 0.86, Math.max(1.4, radius * 0.045), NEEDLE);
  panelFont(ctx, Math.max(7, radius * 0.2), 700);
  ctx.fillStyle = `${LIT}0.9)`;
  ctx.textAlign = 'center';
  ctx.fillText(`${Math.round(feet)}`, x, y - radius * 0.38);
}

/** Vertical speed, in thousands of feet per minute. */
export function drawVerticalSpeedIndicator(ctx, x, y, radius, state) {
  drawGaugeFace(ctx, x, y, radius, 'VS KFPM');
  const kfpm = clamp(state.verticalSpeed * UNITS.metresPerSecondToFeetPerMinute / 1000, -4, 4);
  ctx.save();
  ctx.translate(x, y);
  panelFont(ctx, Math.max(6, radius * 0.17));
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let value = -4; value <= 4; value += 1) {
    const angle = (value / 4) * 2.2 - Math.PI / 2 + Math.PI / 2 - Math.PI / 2;
    const a = -Math.PI / 2 + (value / 4) * 2.2;
    ctx.strokeStyle = `${LIT}0.8)`;
    ctx.lineWidth = Math.max(1, radius * 0.03);
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * radius * 0.66, Math.sin(a) * radius * 0.66);
    ctx.lineTo(Math.cos(a) * radius * 0.85, Math.sin(a) * radius * 0.85);
    ctx.stroke();
    if (value % 2 === 0) {
      ctx.fillStyle = `${LIT}0.8)`;
      ctx.fillText(String(Math.abs(value)), Math.cos(a) * radius * 0.48, Math.sin(a) * radius * 0.48);
    }
  }
  ctx.restore();
  drawNeedle(ctx, x, y, radius, (kfpm / 4) * 2.2 + Math.PI, 0.84, Math.max(1.4, radius * 0.045), NEEDLE);
}

/** Compass card: a rotating rose under a fixed lubber line, plus a sideslip ball. */
export function drawCompassRose(ctx, x, y, radius, state) {
  drawGaugeFace(ctx, x, y, radius, 'HEADING');
  const heading = headingDegrees(state) * UNITS.degreesToRadians;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius * 0.9, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(x, y);
  ctx.rotate(-heading);
  panelFont(ctx, Math.max(7, radius * 0.2), 700);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let degrees = 0; degrees < 360; degrees += 10) {
    const angle = degrees * UNITS.degreesToRadians - Math.PI / 2;
    const major = degrees % 30 === 0;
    ctx.strokeStyle = `${LIT}0.85)`;
    ctx.lineWidth = Math.max(1, radius * (major ? 0.04 : 0.025));
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * radius * (major ? 0.6 : 0.72), Math.sin(angle) * radius * (major ? 0.6 : 0.72));
    ctx.lineTo(Math.cos(angle) * radius * 0.86, Math.sin(angle) * radius * 0.86);
    ctx.stroke();
    if (major) {
      const letters = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' };
      const text = letters[degrees] ?? String(degrees / 10);
      ctx.save();
      ctx.translate(Math.cos(angle) * radius * 0.44, Math.sin(angle) * radius * 0.44);
      ctx.rotate(heading);
      ctx.fillStyle = letters[degrees] ? '#ffce52' : `${LIT}0.9)`;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
  }
  ctx.restore();

  ctx.save();
  ctx.fillStyle = '#ffce52';
  ctx.beginPath();
  ctx.moveTo(x, y - radius * 0.94);
  ctx.lineTo(x - radius * 0.1, y - radius * 0.78);
  ctx.lineTo(x + radius * 0.1, y - radius * 0.78);
  ctx.closePath();
  ctx.fill();
  // Sideslip ball, kept inside the lower third of the card so it never runs past the bezel.
  const ballOffset = clamp(state.sideslip * 6, -1, 1) * radius * 0.3;
  ctx.strokeStyle = `${LIT}0.45)`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x - radius * 0.34, y + radius * 0.5);
  ctx.lineTo(x + radius * 0.34, y + radius * 0.5);
  ctx.stroke();
  ctx.fillStyle = '#dfe6ee';
  ctx.beginPath();
  ctx.arc(x + ballOffset, y + radius * 0.5, radius * 0.08, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * A compact engine strip: three horizontal bars for spool, fuel and hull with digital readouts,
 * laid out between the two placard lines so it fits the shallow space under the round gauges and
 * never clips the panel edge.
 */
export function drawEngineStrip(ctx, x, y, width, state) {
  const bars = [
    { label: 'N1', value: `${Math.round(state.thrustSpool * 100)}%`, fraction: state.thrustSpool, colour: '126,255,178' },
    { label: 'FUEL', value: `${Math.round(state.fuel)} KG`, fraction: state.fuel / Math.max(1, state.fuelCapacity), colour: '255,196,86' },
    { label: 'HULL', value: `${Math.round(state.hull)}%`, fraction: state.hull / 100, colour: '255,120,110' },
  ];
  const rowHeight = 12;
  const barWidth = width;
  ctx.save();
  panelFont(ctx, 9, 600);
  ctx.textBaseline = 'middle';
  bars.forEach((bar, index) => {
    const by = y + index * (rowHeight + 4);
    ctx.strokeStyle = 'rgba(96,110,122,0.8)';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, by, barWidth, rowHeight);
    ctx.fillStyle = `rgba(${bar.colour},0.8)`;
    ctx.fillRect(x + 1.5, by + 1.5, Math.max(0, (barWidth - 3) * clamp(bar.fraction, 0, 1)), rowHeight - 3);
    ctx.fillStyle = `rgba(${bar.colour},1)`;
    ctx.textAlign = 'left';
    ctx.fillText(bar.label, x + 3, by + rowHeight / 2 + 0.5);
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(230,238,246,0.92)';
    ctx.fillText(bar.value, x + barWidth - 3, by + rowHeight / 2 + 0.5);
  });
  ctx.restore();
}

/** Warning and advisory lamps across the glareshield. */
export function drawAnnunciatorPanel(ctx, x, y, width, state, scene) {
  const lamps = [
    { text: 'GEAR', lit: state.gearDown, colour: '90,220,140' },
    { text: 'FLAP', lit: state.flaps > 0.15, colour: '90,220,140' },
    { text: 'A/B', lit: state.afterburner && state.thrustSpool > 0.82, colour: '255,170,70' },
    { text: 'STALL', lit: state.stalled, colour: '255,80,80' },
    { text: 'FUEL', lit: state.fuel / Math.max(1, state.fuelCapacity) < 0.15, colour: '255,170,70' },
    { text: 'HULL', lit: state.hull < 45, colour: '255,80,80' },
    { text: 'BRK', lit: state.airbrake > 0.4, colour: '255,170,70' },
  ];
  const cellWidth = width / lamps.length;
  const blink = Math.floor(state.time * 3) % 2 === 0;
  ctx.save();
  panelFont(ctx, Math.max(7, cellWidth * 0.26), 700);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lamps.forEach((lamp, index) => {
    const cx = x + cellWidth * (index + 0.5);
    const on = lamp.lit && (lamp.colour.startsWith('255,80') ? blink : true);
    ctx.fillStyle = on ? `rgba(${lamp.colour},0.30)` : 'rgba(26,30,36,0.9)';
    ctx.strokeStyle = on ? `rgba(${lamp.colour},0.9)` : 'rgba(70,76,86,0.9)';
    ctx.lineWidth = 1;
    const h = Math.max(13, cellWidth * 0.42);
    ctx.beginPath();
    ctx.rect(cx - cellWidth * 0.42, y - h / 2, cellWidth * 0.84, h);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = on ? `rgba(${lamp.colour},1)` : 'rgba(96,104,114,0.8)';
    ctx.fillText(lamp.text, cx, y + 1);
  });
  ctx.restore();
}

/** Canopy bow, side rails and glareshield: the dark frame around the view. */
export function drawCanopyFrame(ctx, camera) {
  const w = camera.width;
  const h = camera.height;
  const panelTop = h * 0.655;
  ctx.save();

  // Side rails sweeping back from the windscreen.
  ctx.fillStyle = '#1b1f25';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w * 0.1, 0);
  ctx.quadraticCurveTo(w * 0.035, h * 0.34, w * 0.055, panelTop);
  ctx.lineTo(0, panelTop);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w, 0);
  ctx.lineTo(w * 0.9, 0);
  ctx.quadraticCurveTo(w * 0.965, h * 0.34, w * 0.945, panelTop);
  ctx.lineTo(w, panelTop);
  ctx.closePath();
  ctx.fill();

  // The bow across the top of the windscreen.
  const bow = ctx.createLinearGradient(0, 0, 0, h * 0.1);
  bow.addColorStop(0, '#14171c');
  bow.addColorStop(1, '#262b33');
  ctx.fillStyle = bow;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w, 0);
  ctx.lineTo(w, h * 0.028);
  ctx.quadraticCurveTo(w * 0.5, h * 0.085, 0, h * 0.028);
  ctx.closePath();
  ctx.fill();

  // A faint reflection band on the glass.
  const sheen = ctx.createLinearGradient(w * 0.2, h * 0.1, w * 0.75, h * 0.5);
  sheen.addColorStop(0, 'rgba(190,215,240,0.05)');
  sheen.addColorStop(0.5, 'rgba(190,215,240,0.012)');
  sheen.addColorStop(1, 'rgba(190,215,240,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, h * 0.03, w, panelTop - h * 0.03);
  ctx.restore();
}

/** The whole panel: glareshield, six gauges, annunciators and the placard. */
export function drawInstrumentPanel(ctx, camera, state, world, scene) {
  const w = camera.width;
  const h = camera.height;
  const panelTop = h * 0.655;

  ctx.save();
  // Glareshield lip, curving down into the panel.
  const shield = ctx.createLinearGradient(0, panelTop - h * 0.05, 0, panelTop + h * 0.06);
  shield.addColorStop(0, '#0e1115');
  shield.addColorStop(0.55, '#1d222a');
  shield.addColorStop(1, PANEL_METAL);
  ctx.fillStyle = shield;
  ctx.beginPath();
  ctx.moveTo(0, panelTop - h * 0.02);
  ctx.quadraticCurveTo(w * 0.5, panelTop - h * 0.075, w, panelTop - h * 0.02);
  ctx.lineTo(w, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();

  // Panel face with a soft top-down light.
  const face = ctx.createLinearGradient(0, panelTop, 0, h);
  face.addColorStop(0, '#2a2f37');
  face.addColorStop(1, '#171a1f');
  ctx.fillStyle = face;
  ctx.fillRect(0, panelTop + h * 0.012, w, h);
  ctx.restore();

  const radius = Math.min(w * 0.058, h * 0.105);
  const row = panelTop + h * 0.115;
  const centre = w * 0.5;
  const spacing = radius * 2.45;

  drawAttitudeIndicator(ctx, centre, row, radius * 1.28, state);
  drawAirspeedIndicator(ctx, centre - spacing * 1.25, row, radius, state);
  drawAltimeter(ctx, centre + spacing * 1.25, row, radius, state);
  drawCompassRose(ctx, centre - spacing * 2.3, row + radius * 0.25, radius * 0.86, state);
  drawVerticalSpeedIndicator(ctx, centre + spacing * 2.3, row + radius * 0.25, radius * 0.86, state);
  drawEngineStrip(ctx, centre - w * 0.085, row + radius * 1.55, w * 0.17, state);

  drawAnnunciatorPanel(ctx, w * 0.28, panelTop - h * 0.022, w * 0.44, state, scene);

  // Placard with the airframe name and the mission.
  ctx.save();
  panelFont(ctx, Math.max(8, h * 0.016), 700);
  ctx.fillStyle = 'rgba(150,162,176,0.8)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(AIRCRAFT.name, w * 0.035, h * 0.94);
  ctx.fillStyle = 'rgba(126,255,178,0.55)';
  ctx.fillText(scene.missionName ?? '', w * 0.035, h * 0.965);
  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(150,162,176,0.8)';
  ctx.fillText(scene.weatherLine ?? '', w * 0.965, h * 0.94);
  ctx.fillStyle = 'rgba(126,255,178,0.55)';
  ctx.fillText(scene.clock ?? '', w * 0.965, h * 0.965);
  ctx.restore();
}

/** Draw the cockpit: frame first, then the panel over the lower part of the frame. */
export function drawCockpitInterior(ctx, camera, state, world, scene) {
  drawCanopyFrame(ctx, camera);
  drawInstrumentPanel(ctx, camera, state, world, scene);
}
