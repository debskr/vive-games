# Solaris Vanguard

A 3D WebGL hover-interceptor arena action game built with Three.js, TypeScript, Vite, and the [threejs-game-skills](https://github.com/majidmanzarpour/threejs-game-skills) workflow.

**Play Live:** https://debskr.github.io/vive-games/solaris-vanguard/

## Gameplay

Pilot a solar-armored hover-interceptor across an elevated sunset citadel deck against five escalating sentinel waves culminating in the **Solaris Dreadnought** boss:

- **Twin Solar Plasma Cannons**: Aim with the mouse (or automatic threat lock on touch/keyboard) and chain rapid-fire plasma volleys.
- **Thruster Dash**: Burst across the arena with brief invulnerability frames, FOV punch, and plasma ribbon wakes.
- **Solar Nova Pulse**: Build charge from hits, kills, and magnetized **Solar Cores**, then unleash a 5-beat shockwave that vaporizes enemy projectiles and shatters nearby hostiles.
- **Tactical Arena**: Use the four sculpted capacitor pylons as cover against direct fire while dodging telegraphed mortar blast rings.

## Controls

| Action | Desktop | Mobile / Touch |
| --- | --- | --- |
| Move | `W A S D` or Arrow Keys | Left Virtual Joystick |
| Aim & Fire | Mouse + `Left Click` or `Space` | `FIRE` button (auto-aims nearest threat) |
| Thruster Dash | `Shift` | `DASH` button |
| Solar Nova Pulse | `Q`, `E`, or `Right Click` | `NOVA` button |
| Pause / Mute / Retry | `P` / `M` / `R` | HUD buttons |

## Development

```bash
npm install
npm run dev
npm run build
npm run verify:visual
```

Append `?debug=1` to the URL to open the live `lil-gui` tuning panel.
