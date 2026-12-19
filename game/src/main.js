// SKYWARD: CANYON CORRIDOR — entry point: the game loop and the states around it.
//
//   menu    title card, three mission briefings, a slow orbit of the parked aeroplane
//   flying   fixed-step simulation at 120 Hz, one render per animation frame
//   paused   simulation held, controls legend shown
//   debrief  the sortie scored line by line, restart or back to the field
//
// The simulation runs on its own fixed clock so the flight model behaves identically on a 60 Hz
// and a 144 Hz screen; rendering simply draws whatever the model last produced.

import { MISSIONS, CONTROL_LEGEND, AIRCRAFT, UNITS } from './config.js';
import { createWorld } from './terrain.js';
import { createAircraftState, placeAircraft, stepFlight } from './flightPhysics.js';
import { createCamera, updateCameraViewport, setChaseView, setCockpitView, setOrbitView } from './camera.js';
import { createRenderer, renderWorld } from './renderer.js';
import { drawHud } from './hud.js';
import { drawCockpitInterior } from './cockpit.js';
import {
  createMissionRun, updateMission, buildHudScene, describeOutcome, formatClock, estimateScore,
} from './missions.js';
import {
  createAudioEngine, resumeAudio, updateAudio, setAudioMuted,
  playRingChime, playCourseComplete, playTouchdownThud, playCrash, playUiBlip, playGearMotor,
} from './audio.js';
import {
  createInputState, attachInputHandlers, drainActions, readFlightControls,
  cycleFlaps, toggleGear, syncControlsToAircraft,
} from './input.js';
import { readShotMode, applyShotMode } from './shots.js';
import { vec, add, clamp } from './vectorMath.js';

const SIMULATION_STEP = 1 / 120;
const MAX_STEPS_PER_FRAME = 8;

/** Build the whole game: canvas, world, airframe, camera, audio and input. */
export function bootGame() {
  const canvas = document.getElementById('view');
  const game = {
    canvas,
    renderer: createRenderer(canvas),
    camera: createCamera(),
    input: attachInputHandlers(createInputState(), canvas),
    audio: createAudioEngine(),
    state: createAircraftState(),
    world: null,
    run: null,
    mission: MISSIONS[0],
    missionIndex: 0,
    selectedMission: 0,
    mode: 'menu',
    viewMode: 'chase',
    frozen: false,
    shotMode: null,
    orbitAngle: 0,
    accumulator: 0,
    lastFrame: 0,
    toasts: [],
    muted: false,
    elements: collectOverlayElements(),
  };

  game.startMission = (index, options) => startMission(game, index, options);
  game.returnToMenu = () => returnToMenu(game);

  resizeCanvas(game);
  window.addEventListener('resize', () => resizeCanvas(game));
  buildMissionCards(game);
  buildControlLegend(game);
  enterMenu(game);

  const shot = readShotMode();
  if (shot) {
    // A screenshot mode paints one authored frame and then stops: no animation loop runs, so a
    // headless capture is both instant and byte-stable, and nothing can drift between captures.
    const overlay = applyShotMode(shot, game);
    game.mode = overlay === 'title' ? 'menu' : 'flying';
    showCard(game, overlay === 'title' ? 'title' : null);
    setHint(game, '');
    renderFrame(game, 0);
    document.title = `SKYWARD · ${shot} · ready`;
    return game;
  }

  requestAnimationFrame((timestamp) => {
    game.lastFrame = timestamp;
    requestAnimationFrame((next) => gameLoop(game, next));
  });
  return game;
}

function collectOverlayElements() {
  const byId = (id) => document.getElementById(id);
  return {
    cards: byId('cards'),
    title: byId('titleCard'),
    pause: byId('pauseCard'),
    debrief: byId('debriefCard'),
    missionList: byId('missionList'),
    controlList: byId('controlList'),
    pauseControls: byId('pauseControls'),
    debriefTitle: byId('debriefTitle'),
    debriefLines: byId('debriefLines'),
    debriefTotal: byId('debriefTotal'),
    debriefStats: byId('debriefStats'),
    hint: byId('hint'),
  };
}

/**
 * Match the backing store to the window so one canvas pixel is one screen pixel. Setting
 * canvas.width clears the bitmap, so a screenshot frame — which has no animation loop behind it
 * to redraw — is repainted here. The camera's position and axes do not depend on the viewport, so
 * only the focal length has to be recomputed.
 */
function resizeCanvas(game) {
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.max(640, Math.round(window.innerWidth * ratio));
  const height = Math.max(360, Math.round(window.innerHeight * ratio));
  if (game.canvas.width === width && game.canvas.height === height) return;
  game.canvas.width = width;
  game.canvas.height = height;
  game.canvas.style.width = '100%';
  game.canvas.style.height = '100%';
  updateCameraViewport(game.camera, width, height, game.camera.fieldOfView);
  if (game.shotMode) renderFrame(game, 0);
}

// ---- state transitions ----

/** The menu flies nothing: it parks the aeroplane at Harbour Point and orbits it. */
function enterMenu(game) {
  game.mode = 'menu';
  game.world = createWorld(MISSIONS[0]);
  game.state = createAircraftState();
  placeAircraft(game.state, game.world, { ...MISSIONS[0], startAirborne: false, startRunway: 0, fuel: 520 });
  game.state.flaps = 0.5;
  game.run = createMissionRun(MISSIONS[0], game.world, game.state);
  game.orbitAngle = game.world.runways[0].heading + 2.3;
  syncControlsToAircraft(game.input, game.state);
  showCard(game, 'title');
  setHint(game, 'Pick a sortie with 1, 2 or 3 — then press Enter to launch.');
}

function returnToMenu(game) {
  playUiBlip(game.audio, false);
  enterMenu(game);
}

/** Build the world and the run for a mission and put the pilot in it. */
function startMission(game, index, options = {}) {
  const mission = MISSIONS[clamp(index, 0, MISSIONS.length - 1)];
  game.missionIndex = index;
  game.mission = mission;
  game.world = createWorld(mission);
  game.state = createAircraftState();
  placeAircraft(game.state, game.world, mission);
  game.run = createMissionRun(mission, game.world, game.state);
  game.camera.initialised = false;
  game.accumulator = 0;
  game.toasts.length = 0;
  game.frozen = false;
  game.shotMode = null;
  syncControlsToAircraft(game.input, game.state);
  game.mode = 'flying';
  showCard(game, null);
  if (!options.silent) {
    playUiBlip(game.audio, true);
    showToast(game, mission.name, 3.4, 'amber');
    showToast(game, mission.objective, 5.0, 'green');
    setHint(game, mission.startAirborne
      ? 'Shift for power, S or ↓ to pull. C swaps cockpit and chase.'
      : 'Shift to full power, hold S past 90 kt to rotate, G for gear.');
  }
  return game;
}

function togglePause(game) {
  if (game.mode === 'flying') {
    game.mode = 'paused';
    showCard(game, 'pause');
  } else if (game.mode === 'paused') {
    game.mode = 'flying';
    showCard(game, null);
  } else if (game.mode === 'debrief' || game.mode === 'menu') {
    returnToMenu(game);
  }
  playUiBlip(game.audio, game.mode === 'flying');
}

function toggleView(game) {
  game.viewMode = game.viewMode === 'chase' ? 'cockpit' : 'chase';
  game.camera.initialised = false;
  showToast(game, game.viewMode === 'cockpit' ? 'COCKPIT' : 'CHASE', 1.2, 'green');
}

function enterDebrief(game) {
  game.mode = 'debrief';
  const run = game.run;
  const elements = game.elements;
  elements.debriefTitle.textContent = describeOutcome(run, game.state);
  elements.debriefTitle.className = run.status === 'complete' ? 'outcome good' : 'outcome bad';
  elements.debriefLines.innerHTML = '';
  for (const line of run.scoreLines ?? []) {
    const row = document.createElement('div');
    row.className = 'scoreRow';
    const label = document.createElement('span');
    label.textContent = line.label;
    const value = document.createElement('b');
    value.textContent = (line.value > 0 ? '+' : '') + line.value;
    row.append(label, value);
    elements.debriefLines.append(row);
  }
  elements.debriefTotal.textContent = String(run.score);
  elements.debriefStats.textContent = [
    `${run.ringsTaken}/${run.rings.length} gates`,
    `${formatClock(run.elapsed)} airborne`,
    `${Math.round(run.topSpeed * UNITS.metresPerSecondToKnots)} kt top`,
    `${Math.round(game.state.fuel)} kg fuel left`,
    `hull ${Math.round(game.state.hull)}%`,
  ].join('  ·  ');
  showCard(game, 'debrief');
  if (run.status === 'complete') playCourseComplete(game.audio);
}

// ---- overlay plumbing ----

function showCard(game, which) {
  const { title, pause, debrief, cards } = game.elements;
  for (const [name, element] of [['title', title], ['pause', pause], ['debrief', debrief]]) {
    element.classList.toggle('hidden', name !== which);
  }
  cards.classList.toggle('hidden', which === null);
}

function setHint(game, text) {
  game.elements.hint.textContent = text;
}

/** Render the three mission briefings into the title card. */
function buildMissionCards(game) {
  const list = game.elements.missionList;
  list.innerHTML = '';
  MISSIONS.forEach((mission, index) => {
    const item = document.createElement('button');
    item.className = 'mission';
    item.type = 'button';
    item.dataset.index = String(index);
    item.innerHTML = `
      <span class="key">${index + 1}</span>
      <span class="body">
        <b>${mission.name}</b>
        <i>${mission.subtitle}</i>
        <p>${mission.brief}</p>
        <u>${mission.objective}</u>
        <em>${mission.timeLimit / 60 | 0}:${String(mission.timeLimit % 60).padStart(2, '0')} limit · ${mission.fuel} kg fuel · ${mission.weather.toUpperCase()}</em>
      </span>`;
    item.addEventListener('click', () => {
      selectMission(game, index);
      startMission(game, index);
    });
    item.addEventListener('mouseenter', () => selectMission(game, index));
    list.append(item);
  });
  selectMission(game, 0);
}

function selectMission(game, index) {
  game.selectedMission = clamp(index, 0, MISSIONS.length - 1);
  for (const item of game.elements.missionList.children) {
    item.classList.toggle('selected', Number(item.dataset.index) === game.selectedMission);
  }
}

function buildControlLegend(game) {
  for (const host of [game.elements.controlList, game.elements.pauseControls]) {
    host.innerHTML = '';
    for (const [keys, description] of CONTROL_LEGEND) {
      const row = document.createElement('div');
      row.className = 'controlRow';
      row.innerHTML = `<kbd>${keys}</kbd><span>${description}</span>`;
      host.append(row);
    }
  }
}

/** A short line of text over the world; used for gates, warnings and mode changes. */
function showToast(game, text, seconds, tone = 'green') {
  game.toasts.push({ text, expires: performance.now() / 1000 + seconds, tone });
  if (game.toasts.length > 5) game.toasts.shift();
}

function drawToasts(game, ctx) {
  const now = performance.now() / 1000;
  game.toasts = game.toasts.filter((toast) => toast.expires > now);
  if (game.toasts.length === 0) return;
  const camera = game.camera;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  game.toasts.forEach((toast, index) => {
    const remaining = toast.expires - now;
    const alpha = clamp(remaining * 1.6, 0, 1);
    const y = camera.height * 0.73 + index * camera.height * 0.035;
    ctx.globalAlpha = alpha;
    ctx.font = `700 ${Math.round(camera.height * 0.026)}px ui-monospace, "DejaVu Sans Mono", monospace`;
    ctx.fillStyle = toast.tone === 'amber' ? 'rgba(255,196,86,0.95)'
      : toast.tone === 'red' ? 'rgba(255,110,104,0.95)' : 'rgba(150,255,196,0.9)';
    ctx.shadowColor = 'rgba(0,0,0,0.75)';
    ctx.shadowBlur = 8;
    ctx.fillText(toast.text, camera.centreX, y);
  });
  ctx.restore();
}

// ---- the loop ----

/** Turn mission notices into toasts and sounds. */
function handleMissionNotices(game, notices) {
  for (const notice of notices) {
    if (notice.type === 'ring') {
      playRingChime(game.audio, game.run.streak);
      const quality = notice.accuracy > 0.72 ? 'DEAD CENTRE' : notice.accuracy > 0.4 ? 'CLEAN' : 'EDGE';
      showToast(game, `GATE ${notice.index + 1} — ${quality}   ${notice.remaining} TO RUN`, 2.0, 'green');
    } else if (notice.type === 'gate-missed') {
      showToast(game, `GATE ${notice.index + 1} MISSED — COME ABOUT`, 2.4, 'amber');
    } else if (notice.type === 'course-complete') {
      showToast(game, 'COURSE COMPLETE', 3.0, 'amber');
    } else if (notice.type === 'touchdown') {
      playTouchdownThud(game.audio, notice.sinkRate);
      showToast(game, notice.sinkRate < 1.2 ? 'GREASED IT' : `TOUCHDOWN ${notice.sinkRate.toFixed(1)} M/S`, 2.4,
        notice.sinkRate < 2.2 ? 'green' : 'amber');
    } else if (notice.type === 'impact') {
      playCrash(game.audio);
      showToast(game, 'IMPACT', 2.6, 'red');
    } else if (notice.type === 'flameout') {
      showToast(game, 'FLAMEOUT — DEAD STICK', 3.4, 'red');
    }
  }
}

/** One fixed simulation step: controls, flight model, mission logic. */
function stepSimulation(game, dt) {
  const controls = readFlightControls(game.input, dt);
  stepFlight(game.state, controls, game.world, dt);
  const notices = updateMission(game.run, game.state, game.world, dt);
  if (notices.length > 0) handleMissionNotices(game, notices);
}

/** Position the camera for this frame according to the current view mode. */
function updateCameraForFrame(game, dt) {
  if (game.mode === 'menu' && !game.shotMode) {
    game.orbitAngle += dt * 0.16;
    setOrbitView(game.camera, add(game.state.position, vec(0, 3.2, 0)), 34, game.orbitAngle, 0.3);
  } else if (game.viewMode === 'cockpit') {
    setCockpitView(game.camera, game.state, game.world, dt);
  } else {
    setChaseView(game.camera, game.state, game.world, dt);
  }
}

/** Draw the world, then the cockpit furniture, then the HUD, then the toasts. */
export function renderFrame(game, dt) {
  const ctx = game.renderer.ctx;
  const scene = buildHudScene(game.run, game.state, game.world, {
    hudIntensity: game.mode === 'menu' ? 0 : 1,
    compact: game.camera.mode === 'cockpit',
  });
  renderWorld(game.renderer, game.camera, game.world, game.state, scene);
  if (game.camera.mode === 'cockpit') drawCockpitInterior(ctx, game.camera, game.state, game.world, scene);
  if (game.mode !== 'menu') {
    drawHud(ctx, game.camera, game.world, game.state, scene);
    drawToasts(game, ctx);
  }
}

/** Handle the one-shot keys that are valid in whatever state the game is in. */
function applyActions(game, actions) {
  for (const action of actions) {
    resumeAudio(game.audio);
    if (action === 'toggle-mute') {
      game.muted = !game.muted;
      setAudioMuted(game.audio, game.muted);
      showToast(game, game.muted ? 'SOUND OFF' : 'SOUND ON', 1.2, 'green');
      continue;
    }
    if (action === 'toggle-pause') {
      togglePause(game);
      continue;
    }
    if (game.mode === 'menu') {
      if (action.startsWith('select-')) {
        selectMission(game, Number(action.slice(7)) - 1);
        playUiBlip(game.audio, true);
      } else if (action === 'confirm') {
        startMission(game, game.selectedMission);
      }
      continue;
    }
    if (game.mode === 'debrief') {
      if (action === 'restart') startMission(game, game.missionIndex);
      else if (action === 'confirm') returnToMenu(game);
      continue;
    }
    if (action === 'restart') startMission(game, game.missionIndex);
    else if (action === 'toggle-view') toggleView(game);
    else if (action === 'toggle-gear') {
      const down = toggleGear(game.input);
      playGearMotor(game.audio, down);
      showToast(game, down ? 'GEAR DOWN' : 'GEAR UP', 1.4, 'green');
    } else if (action === 'cycle-flaps') {
      const detent = cycleFlaps(game.input);
      showToast(game, `FLAPS ${detent === 0 ? 'UP' : detent === 0.5 ? 'TAKE-OFF' : 'LANDING'}`, 1.4, 'green');
    }
  }
}

/** The animation frame: drain input, advance the fixed clock, render once. */
export function gameLoop(game, timestamp) {
  const elapsed = Math.min(0.1, Math.max(0, (timestamp - game.lastFrame) / 1000));
  game.lastFrame = timestamp;

  applyActions(game, drainActions(game.input));

  if (game.mode === 'flying' && !game.frozen) {
    game.accumulator += elapsed;
    let steps = 0;
    while (game.accumulator >= SIMULATION_STEP && steps < MAX_STEPS_PER_FRAME) {
      stepSimulation(game, SIMULATION_STEP);
      game.accumulator -= SIMULATION_STEP;
      steps++;
    }
    if (steps === MAX_STEPS_PER_FRAME) game.accumulator = 0;
    updateAudio(game.audio, game.state, elapsed);
    if (game.run.status !== 'flying') enterDebrief(game);
  }

  updateCameraForFrame(game, elapsed);
  renderFrame(game, elapsed);
  requestAnimationFrame((next) => gameLoop(game, next));
}

if (typeof document !== 'undefined') {
  const start = () => bootGame();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}
