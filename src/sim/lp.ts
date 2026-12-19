/**
 * Exact LP feasibility (`lpFeasible`), box-constrained least squares (`boundedLsq`), and exact-Coulomb
 * multi-contact grasp feasibility (`exactCoulombFeasible`).
 *
 * Uses a 32-edge inscribed Coulomb friction pyramid (0.48% conservative vs the circular cone) solved by
 * phase-1 simplex with Bland's anti-cycling rule — eliminating the +3.7% (up to +15%) optimistic residual
 * slack of FISTA's `0.03 * load + 0.01 N` acceptance rule.
 */
import type { GraspContact, V3 } from './peel_mechanics';

/**
 * Exact LP feasibility of { A x = b, x >= 0 } by phase-1 simplex (dense tableau, Bland's rule).
 * Returns the phase-1 optimum (sum of artificials; 0 when feasible).
 */
export function lpFeasible(A: number[][], b: number[], tol = 1e-9): { feasible: boolean; infeas: number } {
  const m = A.length;
  if (m === 0) return { feasible: true, infeas: 0 };
  const n = A[0].length;
  if (n === 0) {
    let bn = 0;
    for (const v of b) bn += v * v;
    const infeas = Math.sqrt(bn);
    return { feasible: infeas <= 1e-7, infeas };
  }
  const T = A.map((row, i) => {
    const s = b[i] < 0 ? -1 : 1;
    const r = row.map((v) => v * s);
    for (let k = 0; k < m; k++) r.push(k === i ? 1 : 0);
    r.push(b[i] * s);
    return r;
  });
  const W = n + m;
  const basis = Array.from({ length: m }, (_, i) => n + i);
  const obj = new Array<number>(W + 1).fill(0);
  for (let i = 0; i < m; i++) for (let j = 0; j <= W; j++) obj[j] -= T[i][j];
  for (let i = 0; i < m; i++) obj[n + i] += 1;
  for (let it = 0; it < 50 * (W + m); it++) {
    let e = -1;
    for (let j = 0; j < W; j++) if (obj[j] < -tol) { e = j; break; }
    if (e < 0) break;
    let l = -1;
    let best = Infinity;
    for (let i = 0; i < m; i++) {
      if (T[i][e] > tol) {
        const r = T[i][W] / T[i][e];
        if (r < best - 1e-12 || (Math.abs(r - best) <= 1e-12 && l >= 0 && basis[i] < basis[l])) {
          best = r;
          l = i;
        }
      }
    }
    if (l < 0) break;
    const pv = T[l][e];
    for (let j = 0; j <= W; j++) T[l][j] /= pv;
    for (let i = 0; i < m; i++) {
      if (i !== l && T[i][e] !== 0) {
        const f = T[i][e];
        for (let j = 0; j <= W; j++) T[i][j] -= f * T[l][j];
      }
    }
    {
      const f = obj[e];
      for (let j = 0; j <= W; j++) obj[j] -= f * T[l][j];
    }
    basis[l] = e;
  }
  const infeas = Math.max(0, -obj[W]);
  let bn = 0;
  for (const v of b) bn += v * v;
  return { feasible: infeas <= 1e-7 * Math.max(1, Math.sqrt(bn)), infeas };
}

/** Solve the dense SPD system M y = r (Gaussian elimination with partial pivoting); M is n x n. */
function solveDense(M: number[][], r: number[]): number[] {
  const n = r.length;
  const a = M.map((row, i) => [...row, r[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(a[i][c]) > Math.abs(a[p][c])) p = i;
    if (p !== c) { const t = a[p]; a[p] = a[c]; a[c] = t; }
    const d = a[c][c] || 1e-300;
    for (let i = c + 1; i < n; i++) {
      const f = a[i][c] / d;
      if (f !== 0) for (let j = c; j <= n; j++) a[i][j] -= f * a[c][j];
    }
  }
  const y = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = a[i][n];
    for (let j = i + 1; j < n; j++) s -= a[i][j] * y[j];
    y[i] = s / (a[i][i] || 1e-300);
  }
  return y;
}

/**
 * Bounded least squares  min |A x - b|^2 + lambda |x - lo|^2  s.t. lo <= x <= hi.
 * Primal active-set method (BVLS, Stark & Parker 1995).
 */
export function boundedLsq(
  A: number[][], b: number[], lo: number[], hi: number[], lambda = 1e-6, maxIter = 400,
): { x: number[]; residual: number; iters: number } {
  const m = A.length;
  const n = lo.length;
  const H = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => {
      let s = 0;
      for (let k = 0; k < m; k++) s += A[k][i] * A[k][j];
      return s + (i === j ? lambda : 0);
    }),
  );
  const g = Array.from({ length: n }, (_, i) => {
    let s = 0;
    for (let k = 0; k < m; k++) s += A[k][i] * b[k];
    return s + lambda * lo[i];
  });
  const x = lo.slice();
  const st = new Array<number>(n).fill(-1);
  let it = 0;
  const grad = (i: number) => {
    let s = -g[i];
    for (let j = 0; j < n; j++) s += H[i][j] * x[j];
    return s;
  };
  for (; it < maxIter; it++) {
    const F: number[] = [];
    for (let i = 0; i < n; i++) if (st[i] === 0) F.push(i);
    let y: number[] = [];
    if (F.length) {
      const M = F.map((i) => F.map((j) => H[i][j]));
      const r = F.map((i) => {
        let s = g[i];
        for (let j = 0; j < n; j++) if (st[j] !== 0) s -= H[i][j] * x[j];
        return s;
      });
      y = solveDense(M, r);
    }
    let alpha = 1;
    let hit = -1;
    let hitSide = 0;
    F.forEach((i, k) => {
      const d = y[k] - x[i];
      if (d < 0 && y[k] < lo[i] - 1e-15) {
        const a = (lo[i] - x[i]) / d;
        if (a < alpha) { alpha = a; hit = i; hitSide = -1; }
      }
      if (d > 0 && y[k] > hi[i] + 1e-15) {
        const a = (hi[i] - x[i]) / d;
        if (a < alpha) { alpha = a; hit = i; hitSide = 1; }
      }
    });
    alpha = Math.max(0, alpha);
    F.forEach((i, k) => { x[i] += alpha * (y[k] - x[i]); });
    if (hit >= 0) {
      x[hit] = hitSide < 0 ? lo[hit] : hi[hit];
      st[hit] = hitSide;
      continue;
    }
    let worst = -1;
    let wv = 1e-12;
    for (let i = 0; i < n; i++) {
      if (st[i] === 0) continue;
      const gr = grad(i);
      const v = st[i] < 0 ? -gr : gr;
      if (v > wv) { wv = v; worst = i; }
    }
    if (worst < 0) break;
    st[worst] = 0;
  }
  for (let i = 0; i < n; i++) x[i] = Math.min(hi[i], Math.max(lo[i], x[i]));
  let r2 = 0;
  for (let k = 0; k < m; k++) {
    let s = -b[k];
    for (let j = 0; j < n; j++) s += A[k][j] * x[j];
    r2 += s * s;
  }
  return { x, residual: Math.sqrt(r2), iters: it };
}

const TORQUE_LEN_CM = 2.5;
const cross3 = (a: V3, b: V3): V3 => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
const unit3 = (a: V3): V3 => {
  const l = Math.hypot(a.x, a.y, a.z);
  if (!(l > 1e-9)) return { x: 0, y: 1, z: 0 };
  const k = 1 / l;
  return { x: a.x * k, y: a.y * k, z: a.z * k };
};

/**
 * Exact Coulomb grasp feasibility by phase-1 simplex over an inscribed `edges`-sided pyramid per contact
 * (default 32 edges, <= 0.48% conservative vs the circular cone). Free normals in `[0, maxN]`.
 */
export function exactCoulombFeasible(
  contacts: readonly GraspContact[],
  com: V3,
  weightN: number,
  extForce: V3 = { x: 0, y: 0, z: 0 },
  extPoint: V3 = com,
  safety = 1.35,
  edges = 32,
): { feasible: boolean; infeas: number } {
  const C = contacts.length;
  const fExt = { x: extForce.x, y: extForce.y - weightN, z: extForce.z };
  const tExt = cross3({ x: extPoint.x - com.x, y: extPoint.y - com.y, z: extPoint.z - com.z }, extForce);
  const w = [-fExt.x, -fExt.y, -fExt.z, -tExt.x / TORQUE_LEN_CM, -tExt.y / TORQUE_LEN_CM, -tExt.z / TORQUE_LEN_CM];
  if (C === 0) {
    const infeas = Math.hypot(...w);
    return { feasible: infeas <= 1e-7, infeas };
  }
  // Variables: for each contact i, `edges` cone-ray weights alpha_{i,k} >= 0, plus 1 slack s_i >= 0
  // enforcing sum_k alpha_{i,k} + s_i = maxN_i.
  const nVars = C * (edges + 1);
  const nRows = 6 + C;
  const A: number[][] = Array.from({ length: nRows }, () => new Array<number>(nVars).fill(0));
  const b: number[] = new Array<number>(nRows).fill(0);
  for (let r = 0; r < 6; r++) b[r] = w[r];

  for (let i = 0; i < C; i++) {
    const c = contacts[i];
    const n = unit3(c.n);
    const ref = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    const t1 = unit3(cross3(n, ref));
    const t2 = cross3(n, t1);
    const mu = Math.max(0, c.mu / Math.max(1e-6, safety));
    const arm = { x: c.p.x - com.x, y: c.p.y - com.y, z: c.p.z - com.z };
    const baseCol = i * (edges + 1);
    const maxN = Math.max(0, Number.isFinite(c.maxN) ? c.maxN : 100);
    b[6 + i] = maxN;
    for (let k = 0; k < edges; k++) {
      const ang = (2 * Math.PI * k) / edges;
      const ca = Math.cos(ang) * mu;
      const sa = Math.sin(ang) * mu;
      const d = {
        x: n.x + ca * t1.x + sa * t2.x,
        y: n.y + ca * t1.y + sa * t2.y,
        z: n.z + ca * t1.z + sa * t2.z,
      };
      const tq = cross3(arm, d);
      const col = baseCol + k;
      A[0][col] = d.x;
      A[1][col] = d.y;
      A[2][col] = d.z;
      A[3][col] = tq.x / TORQUE_LEN_CM;
      A[4][col] = tq.y / TORQUE_LEN_CM;
      A[5][col] = tq.z / TORQUE_LEN_CM;
      A[6 + i][col] = 1;
    }
    A[6 + i][baseCol + edges] = 1; // cap slack s_i >= 0
  }
  return lpFeasible(A, b);
}
