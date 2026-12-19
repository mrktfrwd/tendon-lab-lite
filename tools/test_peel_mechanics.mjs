/**
 * TENDON LAB — peel mechanics tests (`npm run test:mechanics`), no browser needed.
 * Expected values in the comments were worked out by hand from the equations before the code was run.
 */
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const load = async (rel) => {
  const res = esbuild.buildSync({ entryPoints: [join(ROOT, rel)], bundle: true, format: 'esm', platform: 'node', write: false });
  const f = join(mkdtempSync(join(tmpdir(), 'pm-')), 'm.mjs'); writeFileSync(f, res.outputFiles[0].text); return import(pathToFileURL(f).href);
};
const M = await load('src/sim/peel_mechanics.ts');
const S = await load('src/sim/pose_slew.ts');

let pass = true;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ': ' + detail : ''}`); if (!ok) pass = false; };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const deg = (d) => (d * Math.PI) / 180;

// ---- 1. Peel front -------------------------------------------------------------------------------------------
{
  check('adhesion energy spans aged to fresh egg', near(M.adhesionGc0(9.2), 3.0, 1e-9) && near(M.adhesionGc0(7.6), 21.5, 1e-9), `pH 9.2 -> ${M.adhesionGc0(9.2)} J/m², pH 7.6 -> ${M.adhesionGc0(7.6)} J/m²`);
  // b*Gc/(1-cos 118°) + 0.14 = 0.016*3/1.4695 + 0.14 = 0.1727 N ; fresh: 0.016*21.5/1.4695 + 0.14 = 0.3741 N
  const tA = M.kendallThresholdN(3.0, deg(118)), tF = M.kendallThresholdN(21.5, deg(118));
  check('Kendall threshold matches the hand calculation', near(tA, 0.1727, 0.001) && near(tF, 0.3741, 0.001), `aged ${tA.toFixed(4)} N (0.1727) · fresh ${tF.toFixed(4)} N (0.3741)`);
  // 60°: 0.048/0.5 + 0.14 = 0.236 ; 150°: 0.048/1.866 + 0.14 = 0.1657
  const t60 = M.kendallThresholdN(3.0, deg(60)), t150 = M.kendallThresholdN(3.0, deg(150));
  check('steeper peel angle needs less force', t60 > tA && tA > t150 && near(t60, 0.236, 0.001) && near(t150, 0.1657, 0.001), `60° ${t60.toFixed(3)} N > 118° ${tA.toFixed(3)} N > 150° ${t150.toFixed(3)} N`);
  const below = M.kendallFrontSpeedCmS(tA - 0.005, 3.0, deg(118));
  const at019 = M.kendallFrontSpeedCmS(0.19, 3.0, deg(118));   // G = 0.05*1.4695/0.016 = 4.592 ; ratio 0.531 ; v = 2.2*0.531^2.857 = 0.36
  const at021 = M.kendallFrontSpeedCmS(0.21, 3.0, deg(118));   // G = 6.429 ; ratio 1.143 ; v = 2.2*1.143^2.857 = 3.22
  const capped = M.kendallFrontSpeedCmS(0.6, 3.0, deg(118));
  check('front is still below threshold and speeds up with tension', below === 0 && near(at019, 0.36, 0.03) && near(at021, 3.22, 0.1) && capped === M.PEEL.maxFrontCmS,
    `just below -> ${below} · 0.19 N -> ${at019.toFixed(2)} cm/s (0.36) · 0.21 N -> ${at021.toFixed(2)} cm/s (3.22) · 0.6 N -> ${capped} cm/s (cap)`);
  const fresh = M.kendallFrontSpeedCmS(0.21, 21.5, deg(118)), fresh05 = M.kendallFrontSpeedCmS(0.5, 21.5, deg(118)); // 0.5 N: G=33.06, ratio 0.538, v=0.37
  check('a fresh egg does not peel at a force that strips an aged one', fresh === 0 && near(fresh05, 0.37, 0.04), `0.21 N on fresh -> ${fresh} cm/s · 0.50 N -> ${fresh05.toFixed(2)} cm/s (0.37)`);

  const n = { x: 0, y: 1, z: 0 }, u = { x: 1, y: 0, z: 0 };
  const a90 = M.peelAngleRad(n, n, u);
  const back = M.peelAngleRad({ x: -Math.SQRT1_2, y: Math.SQRT1_2, z: 0 }, n, u);
  const push = M.peelAngleRad({ x: 0, y: -1, z: 0 }, n, u);
  check('peel angle: straight off = 90°, folded back = 135°, pushing in cannot peel', near(a90, deg(90), 1e-6) && near(back, deg(135), 1e-6) && push === 0 && M.kendallFrontSpeedCmS(5, 3.0, push) === 0,
    `${(a90 * 180 / Math.PI).toFixed(0)}° · ${(back * 180 / Math.PI).toFixed(0)}° · push -> ${push} rad, speed ${M.kendallFrontSpeedCmS(5, 3.0, push)}`);

  // Front geometry on a curved egg (R = 2.15 cm). Shard at the top pole, normal +y; peeled shell lies toward -x.
  const top = { x: 0, y: 2.15, z: 0 }, cen = { x: -1.2, y: 1.8, z: 0 };
  const fa = (tip) => M.frontPeelAngleRad(top, n, tip, cen) * 180 / Math.PI;
  const straight = fa({ x: 0, y: 3.0, z: 0 });                 // directly above: 90
  const lifted = fa({ x: -1.0, y: 3.15, z: 0 });               // back over the peeled side and above: atan2(1, -1) = 135
  const wrapped = fa({ x: -1.5, y: 1.55, z: 0 });              // 1.6 cm back along the surface: below the tangent plane -> wraps
  const wrongSide = fa({ x: 1.5, y: 1.55, z: 0 });             // same, but over the bonded side
  const dragged = fa({ x: 1.0, y: 3.15, z: 0 });               // above, leaning toward the bonded side: 45
  check('front angle on a curved shell: a tip past the horizon over the peeled side wraps back, it is not "pushing in"',
    near(straight, 90, 0.01) && near(lifted, 135, 0.01) && near(wrapped, 165, 0.01) && wrongSide === 0 && near(dragged, 45, 0.01) && M.frontPeelAngleRad(top, n, { x: 0, y: 1.0, z: 0 }, null) === 0,
    `above ${straight.toFixed(0)}° · back and up ${lifted.toFixed(0)}° · back along the surface ${wrapped.toFixed(0)}° · over bonded side ${wrongSide}° · leaning to bonded ${dragged.toFixed(0)}°`);

  const light = M.tabPull(0.10, 0.3), firm = M.tabPull(0.10, 1.0);   // demand 0.6 N ; limits 0.36 N and 1.2 N
  check('a light pinch lets the tab slip, a firm one transmits the stretch tension', light.slipping && near(light.tensionN, 0.36, 1e-9) && !firm.slipping && near(firm.tensionN, 0.6, 1e-9),
    `0.3 N pinch: ${light.tensionN.toFixed(2)} of ${light.demandN.toFixed(2)} N (slipping=${light.slipping}) · 1.0 N pinch: ${firm.tensionN.toFixed(2)} N (slipping=${firm.slipping})`);
}

// ---- 2. Grasp forces -----------------------------------------------------------------------------------------
{
  const R = 2.15, com = { x: 0, y: 0, z: 0 }, W = 0.57;         // 58 g egg
  const side = (mu, maxN) => [
    { name: 'thumb', p: { x: -R, y: 0, z: 0 }, n: { x: 1, y: 0, z: 0 }, mu, maxN },
    { name: 'index', p: { x: R, y: 0, z: 0 }, n: { x: -1, y: 0, z: 0 }, mu, maxN },
  ];
  // Dry: 2 * (0.85/1.35) * N >= 0.57  ->  N = 0.4526 N each ; cone use = 1/1.35 = 0.741
  const dry = M.solveGraspForces(side(0.85, 17), com, W);
  check('dry two-finger hold: lightest grip that carries the egg', dry.feasible && near(dry.normalN[0], 0.4526, 0.02) && near(dry.normalN[1], 0.4526, 0.02) && near(dry.coneUse[0], 0.741, 0.02),
    `N = ${dry.normalN.map((v) => v.toFixed(3)).join(' / ')} N (0.453 each) · cone use ${dry.coneUse[0].toFixed(2)} (0.74) · residual ${dry.residualN.toFixed(4)} N`);
  // Wet: 2 * (0.22/1.35) * N >= 0.57  ->  N = 1.749 N each, just inside the 1.85 N bruise ceiling
  const wet = M.solveGraspForces(side(0.22, 1.85), com, W);
  check('wet albumen needs ~4x the grip for the same egg', wet.feasible && near(wet.normalN[0], 1.749, 0.04) && wet.ceilingUse[0] < 1,
    `N = ${wet.normalN.map((v) => v.toFixed(3)).join(' / ')} N (1.749 each) · ceiling use ${(wet.ceilingUse[0] * 100).toFixed(0)}%`);
  // Ceiling 1.5 N: friction can carry 2*0.163*1.5 = 0.489 N of 0.57 N -> 0.081 N unbalanced, downward
  const drop = M.solveGraspForces(side(0.22, 1.5), com, W);
  check('below the needed grip the solver reports a failing grasp, not closure', !drop.feasible && near(drop.residualForce.y, -0.081, 0.01) && near(drop.normalN[0], 1.5, 0.01),
    `feasible=${drop.feasible} · unbalanced ${drop.residualForce.y.toFixed(3)} N vertical (-0.081) · both pads at their ${drop.normalN[0].toFixed(2)} N ceiling`);
  // The peeler pulls 1.0 N toward +z. Two wet side pads can supply only 2 * 0.163 * 1.85 = 0.60 N in z.
  const four = (maxN) => [...side(0.22, maxN),
    { name: 'middle', p: { x: 0, y: 0, z: R }, n: { x: 0, y: 0, z: -1 }, mu: 0.22, maxN },     // on the side being pulled toward
    { name: 'ring', p: { x: 0, y: -R, z: 0 }, n: { x: 0, y: 1, z: 0 }, mu: 0.22, maxN }];       // under the egg
  const pull = { x: 0, y: 0, z: 1.0 };
  const inLine = { x: 0, y: 0.4, z: R };            // pull line passes close to the centre of mass
  const two = M.solveGraspForces(side(0.22, 1.85), com, W, pull, inLine);
  const rec = M.solveGraspForces(four(1.85), com, W, pull, inLine);
  check('the peeling hand\'s pull breaks a wet two-finger hold; recruiting two more fingers restores it', !two.feasible && rec.feasible && Math.max(...rec.ceilingUse) <= 1 + 1e-9,
    `2 pads: ${two.residualN.toFixed(2)} N unbalanced · 4 pads: balanced (residual ${rec.residualN.toFixed(3)} N) with N = ${rec.normalN.map((v) => v.toFixed(2)).join(' / ')} N`);
  // Same pull applied off-centre at the equator: torque about the vertical axis is 2.15 * 1.0 = 2.15 N*cm.
  // Wet pads can give at most 0.163 * 1.85 = 0.30 N of friction each: thumb + index at a 2.15 cm lever = 1.30,
  // middle = 0.65, the pad underneath has no lever about that axis. 1.95 < 2.15, so no admissible forces exist.
  const offCentre = M.solveGraspForces(four(1.85), com, W, pull, { x: R, y: 0.5, z: 0 });
  check('an off-centre 1 N pull on a wet egg cannot be held without bruising, however the four pads share it', !offCentre.feasible && offCentre.residualTorqueNcm > 0.15,
    `feasible=${offCentre.feasible} · ${offCentre.residualTorqueNcm.toFixed(2)} N·cm of spin left unbalanced (budget 1.95 of 2.15 N·cm needed) · pads at ${offCentre.ceilingUse.map((v) => Math.round(v * 100) + '%').join(' / ')} of ceiling`);
  const gentler = M.solveGraspForces(four(1.85), com, W, { x: 0, y: 0, z: 0.5 }, { x: R, y: 0.5, z: 0 });
  check('halving that pull makes it holdable', gentler.feasible, `0.5 N off-centre: residual ${gentler.residualN.toFixed(3)} N, ${gentler.residualTorqueNcm.toFixed(3)} N·cm`);
  // Torque about the thumb-index axis: 0.3 N in z applied at the top pole -> 0.645 N*cm about x. Two point
  // contacts on that axis cannot resist it at all; a third pad off the axis can.
  const tq = M.solveGraspForces(side(0.85, 17), com, W, { x: 0, y: 0, z: 0.3 }, { x: 0, y: R, z: 0 });
  const tq3 = M.solveGraspForces([...side(0.85, 17), { name: 'middle', p: { x: 0, y: R, z: 0 }, n: { x: 0, y: -1, z: 0 }, mu: 0.85, maxN: 17 }], com, W, { x: 0, y: 0, z: 0.3 }, { x: 0, y: R, z: 0 });
  check('two opposed fingertips cannot stop the egg spinning about their own axis; a third can', !tq.feasible && near(tq.residualTorqueNcm, 0.645, 0.05) && tq3.feasible,
    `2 pads: ${tq.residualTorqueNcm.toFixed(3)} N·cm unbalanced (0.645) · 3 pads: ${tq3.residualTorqueNcm.toFixed(4)} N·cm`);
  const idle = M.solveGraspForces(side(0.85, 17), com, 0);
  check('no load, no squeeze', idle.feasible && idle.totalSqueezeN < 0.02, `total ${idle.totalSqueezeN.toFixed(4)} N`);
}

// ---- 3. Slew limiter -----------------------------------------------------------------------------------------
{
  const prev = { pos: [0, 0, 0], quat: [0, 0, 0, 1], joints: [0, 0, 0] };
  const half = Math.sin(0.5), tgt = { pos: [3, 4, 0], quat: [0, half, 0, Math.cos(0.5)], joints: [1, -1, 0.01] };  // 5 cm away, 1 rad turn
  const lim = { jointRadPerS: 4.5, rootCmPerS: 22, rootRadPerS: 2.2 };
  const r = S.slewToward(prev, tgt, 1 / 60, lim);
  const moved = Math.hypot(...r.state.pos), turned = 2 * Math.acos(Math.min(1, r.state.quat[3]));
  check('slew limiter caps joint, root and rotation steps', r.limited && near(r.state.joints[0], 0.075, 1e-9) && near(r.state.joints[1], -0.075, 1e-9) && r.state.joints[2] === 0.01 && near(moved, 22 / 60, 1e-9) && near(turned, 2.2 / 60, 1e-6),
    `joints ${r.state.joints.map((v) => v.toFixed(3)).join(' / ')} · root ${moved.toFixed(4)} cm (0.3667) · turn ${turned.toFixed(4)} rad (0.0367)`);
  let s = prev, steps = 0; while (steps < 500) { const q = S.slewToward(s, tgt, 1 / 60, lim); s = q.state; steps++; if (!q.limited) break; }
  check('and arrives exactly', steps < 500 && s.joints[0] === 1 && s.pos[0] === 3 && near(s.quat[1], half, 1e-9), `${steps} frames (${(steps / 60).toFixed(2)} s) for a 5 cm, 1 rad, 1 rad-per-joint move`);
}

console.log(pass ? 'PEEL MECHANICS ALL PASS' : 'PEEL MECHANICS FAILED');
process.exitCode = pass ? 0 : 1;
