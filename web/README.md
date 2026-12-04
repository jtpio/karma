# The Douche of Wall Street — web port

A browser version of the Global Game Jam 2014 game, built from the original Unity 4.3 project in `../karma` without Unity.

## How it works

1. `tools/export_unity.py` reads the Unity project directly with [UnityPy](https://github.com/K0lb3/UnityPy) (scenes, prefabs, materials, terrain, import settings) and writes JSON plus web-friendly copies of the assets to `public/data/`. Textures are converted from PSD/TIF to PNG/JPG; FBX models, MP3s and the font are copied as is.
2. `src/engine/` is a small Unity-like runtime on [three.js](https://threejs.org): GameObjects, components, legacy Animation, AudioSource, lights, GUITexture/OnGUI, and the two image effects the game uses (MotionBlur, NoiseEffect). Physics uses [Rapier](https://rapier.rs) and NPC navigation uses [Recast/Detour](https://github.com/isaac-mason/recast-navigation-js); the navmesh is baked at load time with the scene's own settings.
3. `src/scripts/` contains line-by-line ports of the game's C# scripts (and of the Standard Assets FPS controller).

Gameplay code runs in Unity coordinates: the whole scene sits under a root mirrored on Z, so positions, rotations and distances match the original scripts.

## Phones and tablets

On a device without a mouse or trackpad, the game shows touch controls: drag on the left half to walk, drag on the right half to look, and buttons to grab, flip off and jump. It also lowers the rendering cost (pixel density, number of lights, people drawn only within 80 m). `?touch=1` or `?touch=0` forces either mode.

The button at the top right (or the F key on a computer) switches full screen on and off. Phones also go full screen when the game starts; iPhone Safari does not allow full screen for web pages, so the button is hidden there.

## Develop

```bash
npm install
npm run dev
```

## Rebuild the data from the Unity project

```bash
python3 -m venv .venv && .venv/bin/pip install UnityPy
.venv/bin/python tools/export_unity.py
```

## Build

```bash
npm run build
```

The `dist/` folder is a static site (relative paths), ready for GitHub Pages or any static host.

`.github/workflows/deploy-web.yml` builds and publishes it to GitHub Pages on each push to the `web-port` branch.

Some hosts refuse to serve `.fbx` files. For those, build with `VITE_FBX_AS_JSON=1` and replace each `dist/data/fbx/*.fbx` with a `.fbx.json` file that holds the file's bytes as one base64 JSON string.

## Debug hooks

`window.__game` exposes the game state, a teleport, and input injection. `?record=<seconds>` switches to a frame-exact mode where audio renders offline in step with the game clock (used to record the screencast on a machine without a GPU).
