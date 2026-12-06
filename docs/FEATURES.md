# Feature register and known limitations

Status key: **Works** (built, and exercised by a test or a browser run), **Partial** (usable but simplified), **Not built**.

## Driving and physics
| Feature | Status | Notes |
|---|---|---|
| 6-degree-of-freedom chassis, four wheels, 480 Hz substeps | Works | Wheels are massless: there is no unsprung mass. |
| Tyres: combined slip, load sensitivity, temperature, wear, five compounds | Works | Simplified Magic Formula. Constants are tuned estimates, not measured tyre data. |
| Aerodynamics: ride height, yaw, floor stall, straight mode, slipstream | Works | Coefficient formulas, not aero maps. |
| Engine, 8-speed gearbox, differential, energy store, boost, overtake mode | Works | The clutch is automatic; the manual clutch key only disconnects drive. |
| Brake temperature and fade, brake-by-wire recovery | Works | |
| Damage to wings, floor, suspension, engine; punctures | Partial | Changes performance. No debris, and only the front wing changes visually. |
| Assists and three presets | Works | |
| Setup: 13 adjustments per circuit | Works | |

## Racing
| Feature | Status | Notes |
|---|---|---|
| Grand Prix, sprint, practice, Q1–Q3 qualifying, time trial with ghost | Works | |
| 22-car computer field with driver ratings, passing, mistakes | Partial | Too much side-by-side contact in corners. In the 90-race stress run about 1 car in 9 (214 of 1,980 starts) failed to finish: 115 accident damage, 82 stranded. |
| Flags, virtual safety car, safety car, red flag restart | Partial | No unlapping procedure or safety car restart rules. |
| Penalties: jump start, track limits, collisions, pit speed, one-compound | Partial | No unsafe release, impeding or stewards' review. |
| Pit stops with per-operation timing and errors | Partial | The car drives itself through the pit lane. No crew animation. |
| Changing weather and track water, forecast radio | Works | Water level is the same around the whole lap; no drying line physics. |
| Race engineer | Works | Rule-based messages; optional on-device voice. |

## Presentation
| Feature | Status | Notes |
|---|---|---|
| Six cameras, replay with scrubbing, telemetry graphs, minimap, HUD | Works | Replays last for the current session only. |
| Car models, 11 liveries and team garages in the pit lane | Partial | Low-polygon, flat-colour models with 2026-style nose, wings, sidepods, halo and diffuser. No logos, textures, driver portraits or garage interiors. |
| Lighting and effects | Partial | One sun, fog, rain, spray, blob shadows. No shadow mapping, reflections or post-processing. |
| Sound | Works | Fully synthesised. |
| Circuit editor | Partial | Layout and width only. One custom circuit is saved. |

## Career
| Feature | Status | Notes |
|---|---|---|
| Championship, driver, team principal and full careers; multiple seasons | Works | 10 rounds, two with sprints. |
| Development projects, facilities, staff, finances, cost cap | Partial | Staff are ratings, not people. No sponsor negotiation. |
| Rival development, season-end driver offers | Partial | No driver market between computer teams. Accepting an offer takes that team's first seat. |

## Online
| Feature | Status | Notes |
|---|---|---|
| Private rooms with codes and invite links, up to 8 players, computer fill | Works | Races only. Everyone runs the default car setup. |
| Server-authoritative simulation, prediction, interpolation, 60 s rejoin | Works | Tested on one machine only, not over real network latency. Contact is not predicted. |
| Accounts, matchmaking, ranking, persistence | Not built | Rooms live in server memory. No public server is provided. |

## Also not built
Portal SDK integration (Poki, CrazyGames), localisation, offline install, screen-reader support during driving, an asset pipeline.

## Differences from the planned architecture
This version was written without third-party libraries other than the TypeScript compiler and the esbuild bundler: a custom WebGL 2 renderer instead of Three.js, `node:test` instead of Vitest, a small WebSocket endpoint instead of Colyseus, and custom physics and collision instead of Rapier. The simulation runs on the browser's main thread rather than in a Web Worker. Code is organised as folders under `src`, not separate packages.

## Verification
- Automated: physics acceptance checks on a reference car (static loads, downforce, top speed, braking, two skidpads, combined slip, anti-roll balance, slope hold, save/load), every circuit lapped by the computer driver, full races, qualifying knockout, pit stops, determinism within one runtime, career seasons, cost cap and debt handling, rejection of damaged save files, escaping gravel in reverse, the computer driver getting round stopped cars, and a two-client server session with rejoin.
- Keyboard: a scripted driver using only on/off keys laps all 10 circuits with the casual and advanced presets. The professional preset (manual gears, no assists) has not been driven this way.
- Stress: 90 full computer-only races across every circuit, three weather types and three strengths all finished with no invalid values.
- Browser: menus, races, all cameras, replay, telemetry, career, editor, saves, a simulated gamepad, two-player room and a phone-sized viewport were run in headless Chromium with no page errors.
- **Not verified:** frame rate on real graphics hardware (the headless run used software rendering), Firefox, Safari, real phones, physical gamepads, audible sound quality, identical results across different JavaScript engines, and how the handling feels to a human driver.
- No lock file is committed; the first `npm install` creates one.

## Rules data
Energy deployment, recharge and cost cap figures come from secondary reporting on the 2026 regulations and have not been checked against the official FIA documents. Treat them as game values.
