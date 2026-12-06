# APEX Grand Prix

A browser-based open-wheel racing simulator with 2026-style energy deployment and active aerodynamics, 11 teams, 22 drivers, 10 original circuits, a career mode and online rooms.

This is an early version. What works, what is simplified and what is not built yet is listed in [docs/FEATURES.md](docs/FEATURES.md).

## Run it

Needs Node 22.18 or newer.

```bash
npm install     # build tools only; the game has no runtime dependencies
npm start       # builds, then serves the game and multiplayer on http://localhost:8080
```

`npm run build` writes a static copy to `dist/`. It can be hosted anywhere for single-player; online rooms need the Node server (`npm start`). Set `PORT` to change the port.

```bash
npm test            # physics, race, career and server tests
npm run typecheck   # all source and tests
```

## Controls

| Action | Keyboard | Gamepad |
|---|---|---|
| Steer, throttle, brake | Arrow keys | Left stick, triggers |
| Shift up / down (manual) | E / Q | Right / left bumper |
| Boost | Space | A |
| Straight mode (if not automatic) | F | |
| Energy deploy mode | M | B |
| Request pit stop / choose tyres | B / V | X |
| Camera | C | Y |
| Recover to track | R | |
| Reverse (stationary) / forward again | Q / E | Left / right bumper |
| Pause | Esc | Start |
| Physics readout | F3 | |

Keys and gamepad axes can be remapped in Settings. Touch controls appear on touch screens.

## Layout

| Folder | Contents |
|---|---|
| `src/sim` | Vehicle physics, tracks, AI drivers, weather, race rules. No browser or Node APIs. |
| `src/career` | Championship, team management, development |
| `src/net`, `src/server` | Binary protocol and the authoritative race server |
| `src/client` | WebGL 2 renderer, HUD, menus, input, audio |
| `test` | `node:test` suites |

Team and driver data lives in one file, `src/sim/teams.ts`. Circuits are control points in `src/sim/tracks.ts`.

All circuits, car models, liveries and sounds are generated from code in this repository. Drivers are fictional. This project is not affiliated with any racing series, team or governing body.
