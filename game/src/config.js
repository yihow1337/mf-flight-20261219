// SKYWARD: CANYON CORRIDOR — tuning tables.
// Every number the simulation, world and look depend on lives here so the flight model can be
// re-balanced without touching the code that uses it. SI units throughout: metres, seconds,
// kilograms, newtons, radians. Airspeed is shown to the pilot in knots, altitude in feet.

/** Conversions between simulation units (SI) and the units an avionics panel shows. */
export const UNITS = {
  metresToFeet: 3.280839895,
  metresPerSecondToKnots: 1.943844492,
  metresPerSecondToFeetPerMinute: 196.850393701,
  radiansToDegrees: 180 / Math.PI,
  degreesToRadians: Math.PI / 180,
};

/** Standard-atmosphere constants used for dynamic pressure and engine lapse. */
export const ATMOSPHERE = {
  seaLevelDensity: 1.225,
  densityScaleHeight: 8500,
  gravity: 9.80665,
};

/**
 * The VIREO SR-2: a single-seat canyon-running jet trainer drawn and flown only here.
 * Aerodynamic derivatives are per radian; control inputs are normalised to -1..1 and scaled by
 * the surface's maximum deflection before they enter the moment equations.
 */
export const AIRCRAFT = {
  name: 'VIREO SR-2',
  emptyMass: 4200,
  wingArea: 22,
  wingSpan: 11,
  meanChord: 2.0,
  inertiaRoll: 7000,
  inertiaPitch: 24000,
  inertiaYaw: 28000,

  // Lift and drag.
  liftAtZeroAlpha: 0.12,
  liftCurveSlope: 5.0,
  stallAlpha: 0.285,
  deepStallAlpha: 0.62,
  postStallLiftFloor: 0.34,
  parasiteDrag: 0.022,
  inducedDragFactor: 0.0724,
  gearDragDelta: 0.020,
  flapDragDelta: 0.030,
  flapLiftDelta: 0.38,
  airbrakeDragDelta: 0.055,
  sideForceSlope: -1.1,

  // Moment derivatives: roll (l), pitch (m), yaw (n).
  rollDueToAileron: 0.14,
  rollDamping: -0.45,
  rollDueToSideslip: -0.085,
  pitchAtZeroAlpha: 0.02,
  pitchDueToAlpha: -0.60,
  pitchDueToElevator: -0.50,
  pitchDamping: -12.0,
  yawDueToSideslip: 0.120,
  yawDueToRudder: -0.080,
  yawDamping: -0.185,

  // Maximum surface deflections, radians, reached at full stick.
  aileronTravel: 0.35,
  elevatorTravel: 0.35,
  rudderTravel: 0.30,

  // Powerplant.
  militaryThrust: 22000,
  afterburnerThrust: 34000,
  thrustSpoolRate: 0.9,
  idleFuelFlow: 0.055,
  fullFuelFlow: 0.55,
  afterburnerFuelMultiplier: 3.0,

  // Airframe limits; exceeding them costs hull integrity.
  neverExceedSpeed: 290,
  structuralLoadLimit: 9.0,
  gearExtensionSpeed: 115,
  gearHeight: 2.1,
  touchdownSinkLimit: 3.6,
  wingStrikeBank: 0.22,
};

/** How quickly a held key or mouse offset moves a control surface, and how fast it self-centres. */
export const CONTROL_FEEL = {
  pitchRate: 2.8,
  rollRate: 3.6,
  yawRate: 3.0,
  centringRate: 3.2,
  mouseGain: 2.2,
  mouseDeadzone: 0.04,
  throttleRate: 0.55,
  trimRate: 0.22,
};

/** Camera rigs. The chase rig trails the airframe; the cockpit rig sits at the pilot's eye. */
export const CAMERA = {
  chaseDistance: 23,
  chaseHeight: 6.0,
  chaseLag: 5.5,
  chaseFieldOfView: 1.02,
  cockpitFieldOfView: 1.22,
  cockpitEye: [0, 1.25, 3.1],
  nearPlane: 0.45,
  viewDistance: 7200,
  speedFieldOfViewStretch: 0.14,
};

/** The look: one palette shared by sky, terrain, water and panel so the world reads as one place. */
export const PALETTE = {
  zenith: [24, 52, 112],
  skyMid: [74, 134, 198],
  horizonHaze: [196, 214, 230],
  groundHaze: [150, 166, 178],
  sunCore: [255, 248, 222],
  sunGlow: [255, 206, 136],
  deepWater: [12, 48, 72],
  shallowWater: [44, 122, 142],
  surf: [226, 240, 244],
  sand: [198, 176, 132],
  lowland: [86, 112, 68],
  highland: [112, 104, 74],
  rock: [104, 98, 96],
  cliff: [78, 72, 72],
  snow: [238, 242, 248],
  asphalt: [52, 54, 60],
  marking: [226, 228, 232],
  hudGreen: [126, 255, 178],
  hudAmber: [255, 188, 86],
  hudRed: [255, 96, 96],
};

/** Weather presets a mission picks from; gusts are sampled from value noise in flightPhysics. */
export const WEATHER = {
  clear: { name: 'CLEAR', windSpeed: 4, windHeading: 2.2, gustStrength: 1.5, gustScale: 0.09, cloudCover: 0.35, cloudBase: 760, visibility: 7200, sunElevation: 0.42, sunHeading: 2.5, overcast: 0.0 },
  alpine: { name: 'ALPINE BREEZE', windSpeed: 9, windHeading: 1.1, gustStrength: 4.0, gustScale: 0.16, cloudCover: 0.55, cloudBase: 1250, visibility: 6200, sunElevation: 0.30, sunHeading: 1.1, overcast: 0.12 },
  storm: { name: 'SQUALL LINE', windSpeed: 17, windHeading: 4.1, gustStrength: 11.0, gustScale: 0.34, cloudCover: 0.92, cloudBase: 420, visibility: 3600, sunElevation: 0.14, sunHeading: 4.4, overcast: 0.55 },
};

/** Scoring weights shared by every mission debrief. */
export const SCORING = {
  ringBonus: 450,
  ringStreakBonus: 90,
  timeBonus: 24,
  fuelBonus: 6,
  hullBonus: 11,
  landingBonus: 1600,
  greaseLandingBonus: 900,
  centrelineBonus: 420,
  crashPenalty: 1200,
};

/** Mission definitions. `world` names the terrain seed and layout terrain.js builds. */
export const MISSIONS = [
  {
    id: 'ring-sprint',
    name: 'CANYON RING SPRINT',
    subtitle: 'Thread twelve gates down the Corrider river gorge',
    brief: 'Twelve light gates hang between the walls of the Corrider gorge. Take them in order. '
      + 'The gorge turns hard left at gate six, so bleed speed with the airbrake or you will wear the wall.',
    objective: 'Fly all 12 gates in order before the clock runs out.',
    weather: 'clear',
    world: 'corrider',
    timeLimit: 240,
    fuel: 520,
    startRunway: 0,
    startAirborne: true,
    startAltitude: 420,
    startSpeed: 128,
    requiresLanding: false,
    ringCourse: 'gorge',
    par: 150,
  },
  {
    id: 'alpine-delivery',
    name: 'ALPINE FUEL-LIMITED DELIVERY',
    subtitle: 'Carry the shelf camp its load on a half tank',
    brief: 'Eagle Shelf Strip sits at 4,050 ft on the north massif with one way in. You launch with '
      + '170 kg of fuel and a cargo pod. Climb on partial power, cross the saddle, then land long and gentle.',
    objective: 'Cross the 4 marker gates, then land on Eagle Shelf Strip with fuel remaining.',
    weather: 'alpine',
    world: 'corrider',
    timeLimit: 420,
    fuel: 170,
    startRunway: 0,
    startAirborne: false,
    startAltitude: 0,
    startSpeed: 0,
    requiresLanding: true,
    landingRunway: 1,
    ringCourse: 'pass',
    par: 120,
  },
  {
    id: 'storm-approach',
    name: 'STORM RUNWAY APPROACH',
    subtitle: 'Bring a hurt airframe home through the squall',
    brief: 'You are 9 km out over the water with 62% hull, a squall on the field and gusts to 30 kt. '
      + 'Harbour Point runway 03 has its PAPI lit: two red, two white and you are on the slope.',
    objective: 'Fly the two approach gates and put her down on Harbour Point 03.',
    weather: 'storm',
    world: 'corrider',
    timeLimit: 300,
    fuel: 260,
    startRunway: 0,
    startAirborne: true,
    startAltitude: 980,
    startSpeed: 118,
    startHull: 62,
    startOffsetNauticalMiles: 5.0,
    requiresLanding: true,
    landingRunway: 0,
    ringCourse: 'approach',
    par: 110,
  },
];

/** Keyboard legend, shown on the title card and the pause card; input.js owns the bindings. */
export const CONTROL_LEGEND = [
  ['W / S  or  ↑ ↓', 'Pitch nose down / up'],
  ['A / D  or  ← →', 'Roll left / right'],
  ['Q / E', 'Rudder left / right'],
  ['Shift / Ctrl', 'Throttle up / down'],
  ['Space', 'Afterburner'],
  ['Mouse', 'Fine pitch and roll'],
  ['G', 'Landing gear'],
  ['F', 'Flaps'],
  ['B', 'Airbrake / wheel brakes'],
  ['C', 'Cockpit / chase view'],
  ['P  or  Esc', 'Pause'],
  ['R', 'Restart mission'],
];
