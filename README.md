# hex-tactics 3D

A 3D front-end for [hex-tactics](https://github.com/ValerioDolci/hex-tactics): three.js r187 on WebGPU,
lit by [noctil](https://github.com/lupodevelop/noctil). The game rules, characters and AI come from the
hex-tactics core and are imported as they are; this repo only adds graphics and input.

- Play: https://valeriodolci.github.io/hex-tactics-3d-play/ (1v1 against the basic AI)
- Demo 01, free movement: https://valeriodolci.github.io/hex-tactics-3d-play/demo-01.html

## Build

Needs a checkout of `hex-tactics` next to this folder (`../hex-tactics`, branch `feat/skirmish`):
`vite.config.ts` and `tsconfig.json` alias `@core`, `@data`, `@ai`… to `../hex-tactics/src`.

```sh
npm install
npm run dev            # or: npx vite build
./scripts/deploy_pages.sh "message"   # publishes the build to hex-tactics-3d-play
```

Main files: `src/scena.ts` (scene, board, effects hooks), `src/personaggi.ts` (characters and poses),
`src/effetti.ts` (particles, projectiles, flashes), `src/partita.ts` (match loop and command tray),
`src/demo01.ts`, `src/bug-instanced.ts` (repro for noctil issue #1).
