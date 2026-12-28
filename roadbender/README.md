# ROADBENDER — Skyway Whiplash

A 3D WebGL road-bending arcade action game built with Three.js, TypeScript, Vite, and the [threejs-game-skills](https://github.com/majidmanzarpour/threejs-game-skills) AAA workflow.

**Play Live:** https://debskr.github.io/vive-games/roadbender/

## Gameplay

**You are the highway.** Bend, curve, and whip an elevated golden-hour canyon skyway beneath a furious pack of drifting vehicles trying to climb to the front:

- **6 Distinct Vehicle Categories**: **Apex GT Racers**, **V8 Muscle Interceptors**, **Baja Pickups**, **Titan SUVs**, **Express Buses**, and **Iron Rig Semis** — each with unique speed, mass, suspension roll, drift handling, and pack-fighting aggression.
- **Aggressive Pack AI & Car-vs-Car Fighting**: Vehicles read curves ahead, counter-steer into smoky high-angle power-slides, flare their brake lights, shove rivals out of their lane, and fight desperately to stay on the deck.
- **Whip-Snap Shockwave**: Reverse bends rapidly to send S-curve whip waves down the asphalt, or trigger **Whip-Snap** (`Space` / `Click`) to launch a traction-breaking seismic crest that sends stubborn vehicles tumbling into the canyon gorge for multi-layered fireball explosions.
- **Convoy Wipeout**: Destroy every vehicle in the convoy (16 Standard or 24 Mega) to trigger **Game Over** with your Rank (`S` / `A` / `B` / `C`), clear time, combo multiplier, and per-class wreck breakdown.

## Controls

| Action | Desktop | Mobile / Touch |
| --- | --- | --- |
| Bend & Curve Road | `A / D`, `← / →`, or Mouse | Bottom Drag Slider |
| Whip-Snap Shockwave | `Space`, `Shift`, or `Left Click` | `WHIP SNAP` Button |
| Road Pace / G-Force | `W / S` or `↑ / ↓` | Automatic |
| Pause / Mute / Retry | `P` / `M` / `R` | HUD Buttons |

## Development

```bash
npm install
npm run dev
npm run build
npm run verify:visual
```

Append `?debug=1` to the URL to open the live `lil-gui` tuning panel.
