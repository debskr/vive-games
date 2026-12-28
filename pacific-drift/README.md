# Pacific Drift

A 3D coastal hydrofoil racing game built with the [Web3D skill](https://github.com/doedel123/web3d-skill) stack (Three.js r160, WebGL 2 HDR + optional WebGPU WGSL bloom/FXAA/speed-blur optics, fixed 120 Hz simulation loop, and the Pacific Gerstner ocean, sky, and surf audio modules).

- **Play Live:** https://debskr.github.io/vive-games/pacific-drift/

## Controls

| Action | Desktop | Touch / Mobile |
| --- | --- | --- |
| Drive & Carve | `W A S D` or Arrow keys | Drag anywhere on screen |
| Hydro-Boost | `Space` or `Shift` | Hold `BOOST` button |
| Switch Sky (Golden Hour / Sunset / Twilight) | `T` | Sky button |
| Switch Camera (Chase / Hydro-Skim / Bay View) | `C` | Camera button |
| Toggle Audio (Surf + Hydro-Jet Synth) | `M` | Audio button |
| Pause / Resume | `Esc` or `P` | `⏸` button |
| Instant Restart | `R` | Restart button |

## Run Locally

```bash
node server.mjs
```

Append `?debug` for live renderer metrics (`window.web3d.metrics()`) or `?gl&debug` to force the WebGL 2 fallback path.
