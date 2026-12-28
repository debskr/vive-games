# Vive Games

A collection of web-based 3D & browser games organized in separate root folders and automatically published to GitHub Pages.

- **Arcade Portal:** https://debskr.github.io/vive-games/

## Games

| Game | Folder | Play Live |
| --- | --- | --- |
| **Roadbender** — 3D Three.js skyway road-bending & convoy chaos | [`roadbender/`](./roadbender/) | https://debskr.github.io/vive-games/roadbender/ |
| **Pacific Drift** — 3D Web3D coastal hydrofoil slalom & wave-rider | [`pacific-drift/`](./pacific-drift/) | https://debskr.github.io/vive-games/pacific-drift/ |
| **Solaris Vanguard** — 3D Three.js hover-interceptor arena action | [`solaris-vanguard/`](./solaris-vanguard/) | https://debskr.github.io/vive-games/solaris-vanguard/ |

## Adding a New Game

1. Create a new folder in the repository root using a URL-friendly slug (for example `neon-drift/` or `game-2/`).
2. Either:
   - Place a Node/Vite project inside that folder (with `base: './'` in `vite.config.ts` and a `build` script in `package.json` outputting to `dist/`), **or**
   - Place static HTML/CSS/JS files with an `index.html` directly inside that folder.
3. Add a card for your new game in the root [`index.html`](./index.html) and push to `main`.

The GitHub Actions workflow [`.github/workflows/deploy-pages.yml`](./.github/workflows/deploy-pages.yml) automatically builds and publishes every game folder to `https://debskr.github.io/vive-games/<folder-name>/`.
