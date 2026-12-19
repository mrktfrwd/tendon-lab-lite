# How the egg peel works

![The peel from cracked egg to bare egg](img/egg_peel.jpg)

## The short answer

There are two separate things here:

1. **The peel you watch (scenes P1–P4) is authored.** It is a 35-second timeline that ends with a bare egg every time. No solver decides what happens next.
2. **The force solver is real and tested, and it is in this repository.** Given how hard the shell is pulled and at what angle, it works out whether the shell comes away and how fast. It also works out whether the other hand can hold on. The P1–P4 scene does not call it.

An interactive version, where the solver drives the shell live, is in development and is not included. It does not yet finish a whole egg.

## What you see on screen

The timeline is in [`peel_take.ts`](../src/sim/peel_take.ts). The left hand taps the egg on the granite until the shell is cracked all over. The hands then take the shell off in four pieces: crown, right half, left half and base.

- **The hands** use five grips solved offline against the real hand geometry. While a hand holds the egg or a piece of shell, the two move as one, so pads never slide on what they hold. Joints and wrist mounts stay inside fixed speed limits.
- **The shell** is 120 solid pieces, 0.34 mm thick. Each of the four large pieces is a few cracked plates on one membrane. Plates under the fingertips follow the hand, the others sag, some tear off, and the rest break apart on landing.
- **Falling shell** drops under gravity. How it slides and settles afterwards is styled.
- **The numbers in the corner** come from the contact model. The peel force is calculated for the pose on screen; it does not move the shell.

`npm run audit:cycle` plays all 35 seconds and checks that the egg ends 100% bare and back in its cradle, that nothing moves unless it is held or falling, and that nothing clips.

## The force solver

The code is [`peel_mechanics.ts`](../src/sim/peel_mechanics.ts). It answers two questions.

### 1. Does the shell come away, and how fast?

Peeling shell is like peeling tape. What matters is the pull, the angle and how sticky the bond is. This is Kendall's peel law, with stickiness that rises with speed:

```
(F − F_bend) · (1 − cos θ) / b  =  G₀(pH) · (1 + (v / v_ref)ⁿ)
```

| Symbol | Meaning | Value used |
|---|---|---|
| `F` | Pull in the strip of shell and membrane | calculated |
| `F_bend` | Force spent bending the strip | 0.14 N |
| `θ` | Angle between the strip and the egg | from the geometry |
| `b` | Width of the strip | 1.6 cm |
| `G₀` | Stickiness of the membrane on the egg white | 3.0 to 21.5 J/m² |
| `v` | Speed of the peel | the answer |
| `v_ref`, `n` | How stickiness grows with speed | 2.2 cm/s, 0.35 |

Below a threshold pull nothing moves. Above it, the equation gives the speed.

**Old eggs peel more easily.** As an egg ages its white becomes more alkaline and the membrane lets go. Pull needed to start the peel:

| Egg | 90° | 118° | 150° |
|---|---|---|---|
| Aged, pH 9.2 | 0.19 N | 0.17 N | 0.17 N |
| Fresh, pH 7.6 | 0.48 N | 0.37 N | 0.32 N |

Folding the shell back over the part already peeled takes less force than pulling straight off.

**The pull has a limit too.** It comes from stretching the membrane (6 N per cm) and cannot exceed what the pinch can hold by friction: `2 × 0.60 × pinch force`. Pinch too lightly and the shell slips out of the fingers.

### 2. Can the other hand hold the egg?

Each fingertip can only push, can only resist sliding up to its friction limit, and must not press hard enough to crack the shell or bruise the white. The solver looks for the lightest set of fingertip forces that balances the egg's weight and the peeling hand's pull. If there is none, it reports that the grip fails.

The method is accelerated projected gradient (FISTA), projecting each contact onto its friction cone at every step. A stricter linear-program check is in [`lp.ts`](../src/sim/lp.ts); set `SOLVER.exactCoulomb = true` to use it.

### How a live step fits together

1. Measure how far the pinch has stretched the membrane. That gives the pull, capped by friction.
2. Reduce the pull if the holding hand could not balance it.
3. Find the peel angle at each piece of shell on the edge.
4. Solve for the speed and advance the edge by that much.
5. Solve the holding hand's grip for the new pull.

Every step is built on functions in this repository. The loop that connects them to the hands belongs to the interactive version.

## Why a robot finds this hard

A bare boiled egg is slippery. The model uses a friction coefficient of 0.85 for a dry shell and 0.22 for wet egg white.

| Two fingertips holding a 58 g egg | Grip needed per finger |
|---|---|
| Dry shell | 0.45 N |
| Wet egg white | 1.75 N |

The model puts the bruising limit at 1.85 N per fingertip, so a wet two-finger grip has almost nothing to spare. It can resist a sideways pull of about **0.2 N**, and starting the peel on an aged egg takes about **0.17 N**. On a fresh egg it takes more than the grip can resist.

That leaves three choices: use more fingers, change the direction of pull, or let go and grip somewhere else. The fingers holding the egg also cover shell that still has to come off. Deciding where to hold, and when to move, is the unsolved part.

## Try the solver

`peel_mechanics.ts` uses plain numbers and has no dependency on Three.js. Units are cm, N and radians.

```ts
import { adhesionGc0, kendallFrontSpeedCmS, solveGraspForces, tabPull } from './src/sim/peel_mechanics';

// Pinch with 0.5 N and stretch the membrane by 0.35 mm.
const tab = tabPull(0.035, 0.5);                       // 0.21 N, not slipping
const angle = (118 * Math.PI) / 180;
kendallFrontSpeedCmS(tab.tensionN, adhesionGc0(9.2), angle);   // aged egg: 3.2 cm/s
kendallFrontSpeedCmS(tab.tensionN, adhesionGc0(7.6), angle);   // fresh egg: 0, it stays stuck

// Can two wet fingertips hold the egg against a 0.5 N pull?
const R = 2.15;
const pads = [
  { name: 'thumb', p: { x: -R, y: 0, z: 0 }, n: { x: 1, y: 0, z: 0 }, mu: 0.22, maxN: 1.85 },
  { name: 'index', p: { x: R, y: 0, z: 0 }, n: { x: -1, y: 0, z: 0 }, mu: 0.22, maxN: 1.85 },
];
const centre = { x: 0, y: 0, z: 0 };
solveGraspForces(pads, centre, 0.57, { x: 0, y: 0, z: 0.5 }, { x: 0, y: 0, z: R }).feasible;   // false
```

`npm run test:mechanics` checks the solver against values worked out by hand.

## Limits

- The constants (stickiness, friction, bruising limit, membrane stiffness) are modelling choices. They were not measured on real eggs, so read the results as behaviour, not as predictions.
- The peel law assumes a steady peel along a strip of fixed width. Real shell breaks into irregular pieces.
- The membrane is drawn as ribbons. There is no cloth or fracture simulation.
- The solver has not been tested on a physical robot.
