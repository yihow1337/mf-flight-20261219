# SKYWARD: CANYON CORRIDOR

[![make.fun](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/yihow1337/mf-flight-20261219/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/yihow1337/mf-flight-20261219/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)


An original 3D flight game for the desktop browser, built for make.fun's *best flight game*
bounty. You fly the **VIREO SR-2**, a single-seat canyon-running jet, through three sorties over
one procedurally carved coast — a river gorge strung with light gates, a fuel-starved climb to a
shelf strip at 4,050 ft, and a hurt airframe coming home through a squall. Keyboard and mouse, one
`index.html`, **no build step and no network request**: every polygon, instrument, cloud and sound
is generated at run time from the files in `game/`.

![cover](screenshots/1-chase-canyon.jpg)

## Play it

```sh
node serve.ts            # serves game/ at http://localhost:8080
```

Open <http://localhost:8080> in desktop Chrome. Append `?shot=cover`, `?shot=cockpit`,
`?shot=landing` or `?shot=missions` to see the exact frames the screenshots were captured from.

## Controls

| Keys | Action |
| --- | --- |
| `W` / `S` or `↑` / `↓` | Pitch nose down / up |
| `A` / `D` or `←` / `→` | Roll left / right |
| `Q` / `E` | Rudder left / right |
| `Shift` / `Ctrl` | Throttle up / down |
| `Space` | Afterburner |
| Mouse | Fine pitch and roll |
| `G` · `F` · `B` | Gear · flaps · airbrake / wheel brakes |
| `C` | Cockpit / chase view |
| `P` or `Esc` · `R` | Pause · restart sortie |

## The three sorties

1. **Canyon Ring Sprint** — twelve light gates down the Corrider gorge against the clock. The
   gorge turns hard at gate six; bleed speed with the airbrake or wear the wall.
2. **Alpine Fuel-Limited Delivery** — launch on 170 kg of fuel, cross four marker gates over the
   saddle, and land long and gentle on Eagle Shelf Strip. Throttle discipline, not speed.
3. **Storm Runway Approach** — 9 km out over the water with a cracked airframe and gusts to 30 kt.
   Two red, two white on the PAPI means you are on the slope. Put her down on Harbour Point 03.

Gates, time, fuel, hull integrity and the quality of the landing all feed one score shown on the
debrief, so a sortie is a run of decisions rather than a single trick.

## How it is built

A from-scratch software renderer draws the whole world on a 2D canvas — there is no engine and no
library vendored, which keeps the code the judge reads entirely the game's own. The flight model is
a genuine coefficient-based 6-DOF simulation, so control authority falls off at low airspeed, the
wing stalls and drops, and an overspeed or an over-g costs hull integrity.

### `game/src/` — one job per file

| File | Responsibility |
| --- | --- |
| `config.js` | Aircraft aerodynamics, camera rigs, palette, weather and mission tables |
| `vectorMath.js` | Vectors, quaternions and the attitude maths |
| `noise.js` | Deterministic value / ridged noise for terrain, cloud and gust |
| `terrain.js` | Procedural heightfield: coast, carved gorge, alpine massif, runways, gate courses, scenery |
| `flightPhysics.js` | 6-DOF model: lift, drag, stall, moments, fuel, damage, wind, gear and ground contact |
| `camera.js` | Chase / cockpit / orbit rigs, the perspective transform, near-plane clipping, the horizon line |
| `terrainMesh.js` | Level-of-detail rasteriser that shades and paints the heightfield |
| `aircraftModel.js` | The faceted VIREO SR-2: hull, wings, canopy, gear, strobes and afterburner |
| `renderer.js` | Scene composition: sky, sun, clouds, runways, PAPI, landmarks, glowing gates, weather |
| `hud.js` | Avionics HUD: airspeed / altitude / heading tapes, pitch ladder, bars, course map, warnings |
| `cockpit.js` | Cockpit furniture and the six lit round instruments |
| `missions.js` | The three missions, gate-crossing detection, scoring and the debrief |
| `audio.js` | Web Audio synthesis: engine, slipstream, stall warner, gate chime — no audio files |
| `input.js` | Keyboard and mouse, with a stick that travels toward its target position |
| `shots.js` | Deterministic `?shot=` screenshot modes |
| `main.js` | Game loop, fixed-step simulation, title / mission select / pause / debrief |

### Repository root

- `main.ts` — the hand-in program: copies `game/` and `screenshots/` to `/output` and writes
  `dossier.json` with the vendored make.fun library.
- `serve.ts` — a standard-library static server for local play.
- `vendor/makefun-game.ts` — the kit's dossier library, unchanged.
- `tools/` — the screenshot capture harness (not part of the served game).

## Screenshots

The four images in `screenshots/` are real single frames of the game's own renderer and HUD,
captured at 1280×720 in headless Chrome from the `?shot=` modes and re-encoded as JPEG. Nothing is
edited, composited or borrowed.

## License

MIT — see [LICENSE](LICENSE).
