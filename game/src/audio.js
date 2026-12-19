// Every sound in SKYWARD is synthesised by the Web Audio API at run time. There is not one audio
// file in the entry: the engine is two detuned saws plus filtered noise, the slipstream is noise
// through a sweeping band-pass, the stall warner is a gated square, and a gate chime is a small
// two-operator bell. Browsers will not start an audio context before a gesture, so everything is
// built lazily inside `resumeAudio`.

import { clamp, lerp } from './vectorMath.js';
import { AIRCRAFT } from './config.js';

export function createAudioEngine() {
  return { context: null, nodes: null, muted: false, started: false, stallPhase: 0 };
}

/** Two seconds of white noise, the source for the turbine hiss and the slipstream. */
function createNoiseBuffer(context) {
  const length = context.sampleRate * 2;
  const buffer = context.createBuffer(1, length, context.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // A touch of integration makes it less hissy and more like moving air.
    last = 0.82 * last + 0.18 * white;
    data[i] = last * 1.6;
  }
  return buffer;
}

/**
 * Build the permanent signal graph: engine, slipstream, stall warner and a bus for one-shots.
 * Called on the first user gesture and never again.
 */
export function resumeAudio(audio) {
  if (audio.context) {
    if (audio.context.state === 'suspended') audio.context.resume();
    return audio;
  }
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) return audio;
  const context = new Context();
  const master = context.createGain();
  master.gain.value = audio.muted ? 0 : 0.5;
  master.connect(context.destination);

  // --- engine: a low fundamental, a fifth above it, and turbine hiss ---
  const engineGain = context.createGain();
  engineGain.gain.value = 0;
  const engineFilter = context.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 900;
  engineFilter.Q.value = 0.9;
  engineGain.connect(engineFilter).connect(master);

  const fundamental = context.createOscillator();
  fundamental.type = 'sawtooth';
  fundamental.frequency.value = 70;
  const harmonic = context.createOscillator();
  harmonic.type = 'square';
  harmonic.frequency.value = 105;
  const harmonicGain = context.createGain();
  harmonicGain.gain.value = 0.28;
  fundamental.connect(engineGain);
  harmonic.connect(harmonicGain).connect(engineGain);

  const noiseBuffer = createNoiseBuffer(context);
  const turbine = context.createBufferSource();
  turbine.buffer = noiseBuffer;
  turbine.loop = true;
  const turbineFilter = context.createBiquadFilter();
  turbineFilter.type = 'bandpass';
  turbineFilter.frequency.value = 2400;
  turbineFilter.Q.value = 2.4;
  const turbineGain = context.createGain();
  turbineGain.gain.value = 0;
  turbine.connect(turbineFilter).connect(turbineGain).connect(master);

  // --- slipstream ---
  const windSource = context.createBufferSource();
  windSource.buffer = noiseBuffer;
  windSource.loop = true;
  const windFilter = context.createBiquadFilter();
  windFilter.type = 'bandpass';
  windFilter.frequency.value = 600;
  windFilter.Q.value = 0.7;
  const windGain = context.createGain();
  windGain.gain.value = 0;
  windSource.connect(windFilter).connect(windGain).connect(master);

  // --- stall warner ---
  const stallOscillator = context.createOscillator();
  stallOscillator.type = 'square';
  stallOscillator.frequency.value = 760;
  const stallGain = context.createGain();
  stallGain.gain.value = 0;
  stallOscillator.connect(stallGain).connect(master);

  fundamental.start();
  harmonic.start();
  turbine.start();
  windSource.start();
  stallOscillator.start();

  audio.context = context;
  audio.nodes = {
    master, engineGain, engineFilter, fundamental, harmonic, turbineGain, turbineFilter,
    windGain, windFilter, stallGain, noiseBuffer,
  };
  audio.started = true;
  return audio;
}

export function setAudioMuted(audio, muted) {
  audio.muted = muted;
  if (audio.nodes) audio.nodes.master.gain.value = muted ? 0 : 0.5;
}

/**
 * Follow the airframe: engine pitch and loudness from spool and reheat, slipstream from indicated
 * airspeed, stall warner gated on angle of attack.
 */
export function updateAudio(audio, state, dt) {
  if (!audio.context || audio.muted) return;
  const n = audio.nodes;
  const now = audio.context.currentTime;
  const spool = state.flameout ? 0 : state.thrustSpool;
  const reheat = state.afterburner && spool > 0.82 ? 1 : 0;

  const fundamental = 58 + spool * 118 + reheat * 26;
  n.fundamental.frequency.setTargetAtTime(fundamental, now, 0.08);
  n.harmonic.frequency.setTargetAtTime(fundamental * 1.5, now, 0.08);
  n.engineGain.gain.setTargetAtTime(0.055 + spool * 0.2 + reheat * 0.08, now, 0.1);
  n.engineFilter.frequency.setTargetAtTime(640 + spool * 1500 + reheat * 900, now, 0.12);
  n.turbineFilter.frequency.setTargetAtTime(1500 + spool * 3600, now, 0.1);
  n.turbineGain.gain.setTargetAtTime(0.012 + spool * 0.052 + reheat * 0.05, now, 0.1);

  const dynamic = clamp(state.indicatedAirspeed / 240, 0, 1.3);
  n.windFilter.frequency.setTargetAtTime(380 + dynamic * 1700, now, 0.15);
  n.windGain.gain.setTargetAtTime(0.02 + dynamic * dynamic * 0.16, now, 0.15);

  if (state.stalled && !state.onGround) {
    audio.stallPhase += dt * 5.2;
    const gate = Math.sin(audio.stallPhase) > 0 ? 0.075 : 0;
    n.stallGain.gain.setTargetAtTime(gate, now, 0.02);
  } else {
    n.stallGain.gain.setTargetAtTime(0, now, 0.05);
  }
}

/** A short envelope on a fresh oscillator; the building block of every one-shot. */
function playTone(audio, { type = 'sine', frequency, endFrequency, duration, gain, delay = 0, curve = 'exp' }) {
  if (!audio.context || audio.muted) return;
  const context = audio.context;
  const start = context.currentTime + delay;
  const oscillator = context.createOscillator();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, start);
  if (endFrequency) {
    if (curve === 'exp') oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), start + duration);
    else oscillator.frequency.linearRampToValueAtTime(endFrequency, start + duration);
  }
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(gain, start + 0.012);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  oscillator.connect(envelope).connect(audio.nodes.master);
  oscillator.start(start);
  oscillator.stop(start + duration + 0.05);
}

/** A filtered burst of the noise buffer: thuds, scrapes and impacts. */
function playNoiseBurst(audio, { duration, gain, frequency, Q = 1, type = 'bandpass' }) {
  if (!audio.context || audio.muted) return;
  const context = audio.context;
  const start = context.currentTime;
  const source = context.createBufferSource();
  source.buffer = audio.nodes.noiseBuffer;
  const filter = context.createBiquadFilter();
  filter.type = type;
  filter.frequency.setValueAtTime(frequency, start);
  filter.frequency.exponentialRampToValueAtTime(Math.max(60, frequency * 0.3), start + duration);
  filter.Q.value = Q;
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(gain, start);
  envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  source.connect(filter).connect(envelope).connect(audio.nodes.master);
  source.start(start);
  source.stop(start + duration + 0.05);
}

/** A two-note bell when a gate is taken; the pitch rises with the streak. */
export function playRingChime(audio, streak = 1) {
  const base = 740 * Math.pow(1.0595, Math.min(streak - 1, 12));
  playTone(audio, { type: 'sine', frequency: base, duration: 0.5, gain: 0.16 });
  playTone(audio, { type: 'sine', frequency: base * 2.01, duration: 0.34, gain: 0.07, delay: 0.015 });
  playTone(audio, { type: 'triangle', frequency: base * 3.02, duration: 0.2, gain: 0.035, delay: 0.02 });
}

export function playCourseComplete(audio) {
  [0, 0.13, 0.26, 0.46].forEach((delay, index) => {
    playTone(audio, { type: 'sine', frequency: 523 * [1, 1.26, 1.5, 2][index], duration: 0.55, gain: 0.14, delay });
  });
}

export function playTouchdownThud(audio, sinkRate) {
  playNoiseBurst(audio, { duration: 0.34, gain: clamp(0.06 + sinkRate * 0.05, 0.05, 0.3), frequency: 260, Q: 0.8 });
  playTone(audio, { type: 'sine', frequency: 90, endFrequency: 46, duration: 0.28, gain: 0.12 });
}

export function playCrash(audio) {
  playNoiseBurst(audio, { duration: 1.5, gain: 0.42, frequency: 900, Q: 0.4, type: 'lowpass' });
  playTone(audio, { type: 'sawtooth', frequency: 160, endFrequency: 32, duration: 1.3, gain: 0.22 });
}

export function playWarningBeep(audio) {
  playTone(audio, { type: 'square', frequency: 540, duration: 0.16, gain: 0.08 });
}

export function playUiBlip(audio, up = true) {
  playTone(audio, { type: 'triangle', frequency: up ? 560 : 420, endFrequency: up ? 760 : 320, duration: 0.11, gain: 0.07, curve: 'linear' });
}

export function playGearMotor(audio, down) {
  playNoiseBurst(audio, { duration: 0.8, gain: 0.05, frequency: down ? 420 : 620, Q: 1.6 });
  playTone(audio, { type: 'square', frequency: down ? 120 : 180, endFrequency: down ? 80 : 240, duration: 0.7, gain: 0.03 });
}
