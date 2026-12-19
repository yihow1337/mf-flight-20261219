// Keyboard and mouse. Keys set a target stick position and the stick travels toward it at a fixed
// rate, which is why a tap is a nudge and a hold is a full deflection; the mouse adds a fine
// offset on top, so the same airframe can be flown with either hand.
//
// One-shot commands (gear, flaps, view, pause, restart) are queued as actions and drained by
// main.js once per frame, so a key press can never be missed between two simulation steps.

import { clamp } from './vectorMath.js';
import { CONTROL_FEEL } from './config.js';

const KEY_ALIASES = {
  KeyW: 'pitchDown',
  ArrowUp: 'pitchDown',
  KeyS: 'pitchUp',
  ArrowDown: 'pitchUp',
  KeyA: 'rollLeft',
  ArrowLeft: 'rollLeft',
  KeyD: 'rollRight',
  ArrowRight: 'rollRight',
  KeyQ: 'yawLeft',
  KeyE: 'yawRight',
  ShiftLeft: 'throttleUp',
  ShiftRight: 'throttleUp',
  ControlLeft: 'throttleDown',
  ControlRight: 'throttleDown',
  Space: 'afterburner',
  KeyB: 'brake',
};

const ACTION_KEYS = {
  KeyG: 'toggle-gear',
  KeyF: 'cycle-flaps',
  KeyC: 'toggle-view',
  KeyP: 'toggle-pause',
  Escape: 'toggle-pause',
  KeyR: 'restart',
  KeyM: 'toggle-mute',
  Enter: 'confirm',
  NumpadEnter: 'confirm',
  Digit1: 'select-1',
  Digit2: 'select-2',
  Digit3: 'select-3',
  KeyH: 'toggle-help',
};

export function createInputState() {
  return {
    held: new Set(),
    actions: [],
    axes: { pitch: 0, roll: 0, yaw: 0 },
    throttle: 0,
    flapDetent: 0,
    gearDown: true,
    mouse: { x: 0, y: 0, active: false, inside: false },
    mouseSteering: true,
    pointerLocked: false,
  };
}

/** Wire the listeners. Arrow keys and space are swallowed so the page never scrolls under a dive. */
export function attachInputHandlers(input, canvas, window_ = window) {
  window_.addEventListener('keydown', (event) => {
    if (event.repeat) {
      if (KEY_ALIASES[event.code]) event.preventDefault();
      return;
    }
    const alias = KEY_ALIASES[event.code];
    if (alias) {
      input.held.add(alias);
      event.preventDefault();
    }
    const action = ACTION_KEYS[event.code];
    if (action) {
      input.actions.push(action);
      if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
    }
  });

  window_.addEventListener('keyup', (event) => {
    const alias = KEY_ALIASES[event.code];
    if (alias) {
      input.held.delete(alias);
      event.preventDefault();
    }
  });

  window_.addEventListener('blur', () => {
    input.held.clear();
  });

  canvas.addEventListener('mousemove', (event) => {
    const bounds = canvas.getBoundingClientRect();
    input.mouse.x = ((event.clientX - bounds.left) / bounds.width) * 2 - 1;
    input.mouse.y = ((event.clientY - bounds.top) / bounds.height) * 2 - 1;
    input.mouse.active = true;
    input.mouse.inside = true;
  });

  canvas.addEventListener('mouseleave', () => {
    input.mouse.inside = false;
  });

  canvas.addEventListener('mousedown', (event) => {
    input.actions.push(event.button === 2 ? 'toggle-view' : 'confirm');
  });

  canvas.addEventListener('contextmenu', (event) => event.preventDefault());
  return input;
}

/** Take the queued one-shot actions, leaving the queue empty. */
export function drainActions(input) {
  const actions = input.actions.slice();
  input.actions.length = 0;
  return actions;
}

/** Apply a mouse offset with a dead zone at the centre so a resting pointer flies straight. */
function mouseAxis(value) {
  const magnitude = Math.abs(value);
  if (magnitude < CONTROL_FEEL.mouseDeadzone) return 0;
  const scaled = (magnitude - CONTROL_FEEL.mouseDeadzone) / (1 - CONTROL_FEEL.mouseDeadzone);
  return Math.sign(value) * clamp(scaled * CONTROL_FEEL.mouseGain, 0, 1);
}

function moveAxis(current, target, rate, dt) {
  const limit = (target === 0 ? CONTROL_FEEL.centringRate : rate) * dt;
  return current + clamp(target - current, -limit, limit);
}

/**
 * Turn the current key and mouse state into the control object the flight model expects.
 * Called once per simulation step with that step's dt.
 */
export function readFlightControls(input, dt) {
  const held = input.held;
  const keyPitch = (held.has('pitchUp') ? 1 : 0) - (held.has('pitchDown') ? 1 : 0);
  const keyRoll = (held.has('rollRight') ? 1 : 0) - (held.has('rollLeft') ? 1 : 0);
  const keyYaw = (held.has('yawRight') ? 1 : 0) - (held.has('yawLeft') ? 1 : 0);

  let mousePitch = 0;
  let mouseRoll = 0;
  if (input.mouseSteering && input.mouse.active && input.mouse.inside) {
    mousePitch = -mouseAxis(input.mouse.y);
    mouseRoll = mouseAxis(input.mouse.x);
  }

  input.axes.pitch = moveAxis(input.axes.pitch, clamp(keyPitch + mousePitch, -1, 1), CONTROL_FEEL.pitchRate, dt);
  input.axes.roll = moveAxis(input.axes.roll, clamp(keyRoll + mouseRoll, -1, 1), CONTROL_FEEL.rollRate, dt);
  input.axes.yaw = moveAxis(input.axes.yaw, clamp(keyYaw, -1, 1), CONTROL_FEEL.yawRate, dt);

  const throttleDelta = (held.has('throttleUp') ? 1 : 0) - (held.has('throttleDown') ? 1 : 0);
  input.throttle = clamp(input.throttle + throttleDelta * CONTROL_FEEL.throttleRate * dt, 0, 1);

  return {
    pitch: input.axes.pitch,
    roll: input.axes.roll,
    yaw: input.axes.yaw,
    throttle: input.throttle,
    afterburner: held.has('afterburner'),
    brakes: held.has('brake'),
    airbrake: held.has('brake') ? 1 : 0,
    flaps: input.flapDetent,
    gearDown: input.gearDown,
    trim: 0,
  };
}

/** Flaps step up through three detents and wrap back to clean. */
export function cycleFlaps(input) {
  input.flapDetent = input.flapDetent === 0 ? 0.5 : input.flapDetent === 0.5 ? 1 : 0;
  return input.flapDetent;
}

export function toggleGear(input) {
  input.gearDown = !input.gearDown;
  return input.gearDown;
}

/** Sync the virtual controls to an airframe placed by a mission or a screenshot mode. */
export function syncControlsToAircraft(input, state) {
  input.throttle = state.throttle;
  input.gearDown = state.gearDown;
  input.flapDetent = state.flaps;
  input.axes.pitch = 0;
  input.axes.roll = 0;
  input.axes.yaw = 0;
}

/** A readable name for the current flap detent, for the briefing card. */
export function flapLabel(detent) {
  return detent === 0 ? 'UP' : detent === 0.5 ? 'TAKE-OFF' : 'LANDING';
}
