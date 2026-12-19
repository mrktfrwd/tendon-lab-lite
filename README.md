# Tendon Lab Lite

A robotic hand driven by cable tendons, running live in the browser. It pinches an egg, catches a brass ball, writes with a fountain pen, assembles small parts and, with a second hand, peels a hard-boiled egg.

Built with TypeScript, Three.js and WebGL2. Everything is at real scale: 1 unit = 1 cm.

![Two robotic hands peel an egg: crack, crown, half shells, base, bare egg](docs/img/egg_peel.jpg)

**[Try it in your browser](https://mrktfrwd.github.io/tendon-lab-lite/)** (about 30 MB, best on a computer).

**Here for the egg peeler?** Read [How the egg peel works](docs/EGG_PEELING.md): what is simulated, what is authored, and the force solver behind it.

## Run it

You need Node 20.19 or newer and a browser with WebGL2.

```bash
git clone https://github.com/mrktfrwd/tendon-lab-lite.git
cd tendon-lab-lite
npm install
npm run dev
```

Then open http://localhost:5390.

## Scenes

![The nine other scenes](docs/img/scenes.jpg)

| Key | Scene |
|---|---|
| `1` | **A1** The hand at rest over the bench |
| `2` | **B1** The forearm: motors, pulleys and 32 tendons, each finger moving alone |
| `3` | **C1** Egg pinch. Press `F` to squeeze past 18 N and crack it |
| `4` | **D1** Catching a 220 g brass ball |
| `5` | **E1** Writing with a fountain pen |
| `6` | **F1** Handling a 16 mm gear |
| `7` `8` `9` `0` | **P1–P4** The egg peel, joined at the start, the crown, the half shells and the final lift |
| `Q` `W` `E` | **G1** gear train, **S1** thumbscrew, **N1** threading a needle |

Drag the timeline to scrub any scene. `Space` pauses, `[` and `]` step one frame, `V` shows fingertip pressure, `G` shows contact forces and friction cones, and `?` lists every control. Drag to orbit, scroll to zoom.

## What is simulated

| | |
|---|---|
| **Hand motion** | Authored takes. Each scene is a function of time, built from grips solved against the real hand geometry and held to speed limits for every joint and wrist mount. Some single-hand poses are also solved live by inverse kinematics. |
| **Fingertip contact** | Computed. Soft pads follow a Hertz-style force law with damping, stepped at 240 Hz, with a friction limit. |
| **Tendon tension** | Estimated from pad force, cable travel and pulley friction. It is a readout: the cables do not drive the fingers. |
| **Clipping** | Measured. The audits check both hands against themselves, each other and the props. |
| **Egg peel** | Authored in the scene. The force-driven peel solver ships as separate, tested code. [Details](docs/EGG_PEELING.md). |

## Find your way around

| Path | What is there |
|---|---|
| `src/sim/peel_mechanics.ts` | Peel-force and grasp-force solver. No dependency on Three.js |
| `src/sim/peel_take.ts` | The egg peel as a timeline |
| `src/sim/egg_peel_sim.ts` | The egg: 120 shell pieces, membrane and egg white |
| `src/sim/hand.ts`, `tendons.ts`, `physics.ts` | The hand, its cables and fingertip contact |
| `src/sim/finger_ik.ts`, `collision.ts` | Finger solving and clipping checks |
| `src/assembly/` | Gear train, thumbscrew and needle |
| `src/core/render.ts` | Renderer: ambient occlusion, bloom, depth of field, film grade |
| `tools/blender/` | Blender 4.2 scripts that generated the models and their textures, included for reference |

## Tests

```bash
npm run test:mechanics    # the peel and grasp solver, no browser needed
npm run build             # needed before the checks below
npm run verify            # every scene: errors, frame time, contact and joint limits
npm run audit:takes       # plays A1–F1 frame by frame
npm run audit:cycle       # plays the whole egg peel
npm run audit:assembly    # plays G1, S1 and N1
```

The last four drive Google Chrome on the Metal GPU and have only been run on an Apple M4. Set `CHROME` if yours is not in `/Applications`.

## What "lite" means

This is the working lab and the parts around it. Experiments still in progress, including the interactive force-driven peel, are developed separately and are not in this repository.

## License

[MIT](LICENSE). The workshop wall, drawers and walnut behind the bench are cut from an AI-generated image made for this project. Icons are from [Lucide](https://lucide.dev), under their [own license](src/ui/LUCIDE_LICENSE.txt).
