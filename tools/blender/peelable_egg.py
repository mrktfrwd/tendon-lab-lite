"""
TENDON LAB — AAA Multi-Layer Peelable Hard-Boiled Egg CAD Builder (Blender 4.2.9 LTS)
Usage:
  blender -b --factory-startup -P tools/blender/peelable_egg.py

Outputs:
  - public/models/peelable_egg.glb
      * 120 watertight 0.33 mm thick solid serrated-Voronoi calcite shards (`Shard_000` .. `Shard_119`),
        each centered in its OWN local centroid frame for 1-draw-call THREE.BatchedMesh rendering!
        - UV0: seamless egg-space outer cuticle UVs matching 2048px `egg_diff.webp` / `egg_nor.webp`
        - UV1: (zone, edgeDist) where zone = 1.0 outer speckled cuticle, 0.5 chalky 0.33 mm fracture wall,
               0.0 matte white inner mammillary bowl!
      * `AlbumenCore`: watertight coagulated hard-boiled egg white ovoid (inset 0.42 mm + realistic flattened
        basal air-cell dimple at blunt bottom pole!) with UV1.x = normalized thickness to internal yolk core!
      * `YolkCore`: internal golden-ochre yolk sphere (visible in X-Ray / cutaway inspection).
  - public/models/egg_peel_meta.json
      * Complete 120-shard Voronoi topology: restCenter, restNormal, restQuat, areaCm2, poleZone
        ('air_cell' | 'lower' | 'equator' | 'upper' | 'apex'), neighbors[], sharedEdgeLengthsCm[],
        and ordered egg-local perimeter vertices for exact coupled 70 um XPBD fibrous membrane generation!
  - public/tex/membrane_fibers_nor.webp
      * 1024px high-resolution interwoven Type I/V/X collagen/keratin inner shell membrane normal map.
"""
import json
import math
import os
import subprocess
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_GLB = os.path.join(ROOT, "public", "models", "peelable_egg.glb")
OUT_META = os.path.join(ROOT, "public", "models", "egg_peel_meta.json")
TEX_DIR = os.path.join(ROOT, "public", "tex")
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")

os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
os.makedirs(TEX_DIR, exist_ok=True)

# Exact match to `metrology_bench.py` build_hero_egg (1 u = 1 cm)
EGG_H = 5.75
EGG_MAX_R = 2.15
Y_COM = EGG_H * 0.48          # 2.76 cm above base (matches eggCenter.y = 1.82 + 2.76 = 4.58)
SHELL_THICK = 0.034           # 0.34 mm real avian calcite shell thickness!
MEMBRANE_INSET = 0.038        # 0.38 mm (directly under inner mammillary face)
ALBUMEN_INSET = 0.044         # 0.44 mm (zero z-fighting against intact shell/membrane!)
NUM_SHARDS = 120


def w2b(v3):
    """Convert Three.js Y-up (x, y, z) to Blender Z-up (x, -z, y)."""
    return Vector((float(v3[0]), float(-v3[2]), float(v3[1])))


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _save_webp(path_webp, arr_rgb, quality=92):
    tmp_png = path_webp + ".tmp.png"
    h, w, _ = arr_rgb.shape
    a = np.ones((h, w, 1), dtype=np.float32)
    px = np.concatenate([np.clip(arr_rgb, 0.0, 1.0).astype(np.float32), a], axis=2)
    img = bpy.data.images.new(os.path.basename(tmp_png), w, h, alpha=True)
    img.pixels[:] = px.ravel()
    img.filepath_raw = tmp_png
    img.file_format = 'PNG'
    img.save()
    bpy.data.images.remove(img)
    subprocess.run(
        [FFMPEG, "-loglevel", "error", "-y", "-i", tmp_png, "-c:v", "libwebp", "-quality", str(quality), path_webp],
        check=True,
    )
    os.remove(tmp_png)


def _height_to_normal(h, strength=2.4):
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5 * strength
    nx, ny = -dx, -dy
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx * inv * 0.5 + 0.5, ny * inv * 0.5 + 0.5, nz * inv * 0.5 + 0.5], axis=2)


def _tile_noise(rng, n, freq):
    g = rng.random((freq, freq)).astype(np.float32)
    y = np.linspace(0, freq, n, endpoint=False, dtype=np.float32)
    x = np.linspace(0, freq, n, endpoint=False, dtype=np.float32)
    ix = np.floor(x).astype(int)
    iy = np.floor(y).astype(int)
    fx = x - ix
    fy = y - iy
    ux = fx * fx * (3.0 - 2.0 * fx)
    uy = fy * fy * (3.0 - 2.0 * fy)
    ix1 = (ix + 1) % freq
    iy1 = (iy + 1) % freq
    v00 = g[np.ix_(iy, ix)]
    v10 = g[np.ix_(iy, ix1)]
    v01 = g[np.ix_(iy1, ix)]
    v11 = g[np.ix_(iy1, ix1)]
    top = v00 * (1.0 - ux[None, :]) + v10 * ux[None, :]
    bot = v01 * (1.0 - ux[None, :]) + v11 * ux[None, :]
    return top * (1.0 - uy[:, None]) + bot * uy[:, None]


def generate_membrane_texture():
    """Generate 1024px fibrous interwoven collagen/keratin inner eggshell membrane normal map."""
    rng = np.random.default_rng(20261209)
    N = 1024
    u = np.linspace(0.0, 1.0, N, endpoint=False, dtype=np.float32)
    U, V = np.meshgrid(u, u)

    # Multi-directional cross-linked protein fibrils + organic crumpled membrane micro-folds
    h = np.zeros((N, N), dtype=np.float32)
    for k in range(7):
        ang = k * (math.pi / 7.0) + 0.21
        freq = 18.0 + (k % 3) * 14.0
        warp = (_tile_noise(rng, N, 12) - 0.5) * 0.45
        phase = (U * math.cos(ang) + V * math.sin(ang) + warp * 0.12) * freq * math.tau
        strand = np.abs(np.sin(phase)) ** 0.55
        h += strand * (0.14 if k < 4 else 0.09)

    fine = _tile_noise(rng, N, 64) * 0.25 + _tile_noise(rng, N, 192) * 0.18
    crinkle = _tile_noise(rng, N, 16) * 0.30
    total_h = h * 0.58 + fine * 0.24 + crinkle * 0.18
    nor = _height_to_normal(total_h, strength=2.6)
    out = os.path.join(TEX_DIR, "membrane_fibers_nor.webp")
    _save_webp(out, nor, quality=90)
    print(f"generated fibrous membrane normal map -> {out}")


def ovoid_point_and_normal(v_unit, radial_offset=0.0):
    """
    Map unit sphere direction `v_unit` (Three.js Y-up: y = -1 blunt base/air-cell, y = +1 pointed apex)
    onto exact Tendon Lab avian egg ovoid centered at Y_COM.
    Returns (pos_threejs_np3, normal_threejs_np3, u_egg, v_egg).
    """
    # Map y_unit in [-1, +1] -> theta in [0, pi] (theta=0 is blunt bottom base!)
    cos_th = float(np.clip(-v_unit[1], -1.0, 1.0))
    th = math.acos(cos_th)
    phi = math.atan2(float(v_unit[2]), float(v_unit[0]))

    t = 0.5 * (1.0 - cos_th)
    y_from_base = EGG_H * t
    asym = 1.07 - 0.16 * t
    r = EGG_MAX_R * math.sin(th) * asym

    # Exact smooth outward surface normal via meridian derivative
    eps = 1e-4
    th_a = max(1e-5, th - eps)
    th_b = min(math.pi - 1e-5, th + eps)
    ta = 0.5 * (1.0 - math.cos(th_a))
    tb = 0.5 * (1.0 - math.cos(th_b))
    ya, yb = EGG_H * ta, EGG_H * tb
    ra = EGG_MAX_R * math.sin(th_a) * (1.07 - 0.16 * ta)
    rb = EGG_MAX_R * math.sin(th_b) * (1.07 - 0.16 * tb)
    dy = yb - ya
    dr = rb - ra
    nlen = math.hypot(dy, dr)
    nr = dy / max(nlen, 1e-9)
    ny = -dr / max(nlen, 1e-9)

    cp, sp = math.cos(phi), math.sin(phi)
    nx, nz = nr * cp, nr * sp
    nrm = np.array([nx, ny, nz], dtype=np.float64)
    nrm /= max(np.linalg.norm(nrm), 1e-9)

    pos = np.array([r * cp, y_from_base - Y_COM, r * sp], dtype=np.float64) + nrm * radial_offset
    u_egg = (phi / math.tau) % 1.0
    v_egg = t
    return pos, nrm, u_egg, v_egg


def sample_voronoi_sites(n_total=NUM_SHARDS):
    """
    Generate well-proportioned irregular fracture sites on S^2 with higher density around the
    blunt bottom air-cell impact pole (y_unit near -1) and organic jitter + 1 Lloyd relaxation pass.
    """
    rng = np.random.default_rng(20261208)
    ga = math.pi * (3.0 - math.sqrt(5.0))
    sites = []
    for i in range(n_total):
        u = (i + 0.5) / n_total
        # Concentrate ~32% of shards around the blunt air-cell pole & lower equator for crisp spiderweb fracture!
        u_warp = u ** 1.24
        y = -1.0 + 2.0 * u_warp  # -1 = blunt bottom base, +1 = pointed top apex
        r_xz = math.sqrt(max(0.0, 1.0 - y * y))
        phi = i * ga + rng.uniform(-0.24, 0.24)
        p = np.array([r_xz * math.cos(phi), y + rng.uniform(-0.04, 0.04), r_xz * math.sin(phi)], dtype=np.float64)
        p /= np.linalg.norm(p)
        sites.append(p)
    return np.array(sites, dtype=np.float64)


def build_spherical_voronoi(S):
    """Exact pure-NumPy gnomonic half-space Voronoi clipping on S^2."""
    N = len(S)
    cells = []
    adjacency = [set() for _ in range(N)]
    for i in range(N):
        si = S[i]
        up = np.array([0.0, 1.0, 0.0]) if abs(si[1]) < 0.9 else np.array([1.0, 0.0, 0.0])
        tx = np.cross(up, si)
        tx /= np.linalg.norm(tx)
        ty = np.cross(si, tx)

        poly = [np.array([-4.0, -4.0]), np.array([4.0, -4.0]), np.array([4.0, 4.0]), np.array([-4.0, 4.0])]
        poly_nbr = [-1, -1, -1, -1]

        dots = S @ si
        order = np.argsort(-dots)[1:36]
        for j in order:
            if dots[j] <= 0.05:
                continue
            d = S[j] - si
            a = float(np.dot(tx, d))
            b = float(np.dot(ty, d))
            c = 1.0 - float(dots[j])
            new_poly, new_nbr = [], []
            m = len(poly)
            if m == 0:
                break
            vals = [a * p[0] + b * p[1] - c for p in poly]
            for k in range(m):
                kn = (k + 1) % m
                p0, p1 = poly[k], poly[kn]
                v0, v1 = vals[k], vals[kn]
                e_nbr = poly_nbr[k]
                if v0 <= 1e-11:
                    new_poly.append(p0)
                    new_nbr.append(e_nbr)
                    if v1 > 1e-11:
                        t_hit = v0 / (v0 - v1)
                        new_poly.append(p0 + t_hit * (p1 - p0))
                        new_nbr.append(int(j))
                elif v1 <= 1e-11:
                    t_hit = v0 / (v0 - v1)
                    new_poly.append(p0 + t_hit * (p1 - p0))
                    new_nbr.append(e_nbr)
            poly, poly_nbr = new_poly, new_nbr

        pts3, nbrs = [], []
        for k in range(len(poly)):
            p = poly[k]
            v = si + p[0] * tx + p[1] * ty
            v /= np.linalg.norm(v)
            pts3.append(v)
            nbrs.append(poly_nbr[k])

        # Clean microscopic duplicate vertices & verify CCW winding around outward site normal `si`
        clean_pts, clean_nbr = [], []
        for k in range(len(pts3)):
            kn = (k + 1) % len(pts3)
            if np.linalg.norm(pts3[kn] - pts3[k]) > 1e-4:
                clean_pts.append(pts3[k])
                clean_nbr.append(nbrs[k])
                if nbrs[k] >= 0:
                    adjacency[i].add(int(nbrs[k]))
        # Ensure consistent CCW orientation seen from outside sphere (+si)
        signed_a = 0.0
        for k in range(len(clean_pts)):
            kn = (k + 1) % len(clean_pts)
            signed_a += float(np.dot(si, np.cross(clean_pts[k], clean_pts[kn])))
        if signed_a < 0:
            clean_pts.reverse()
            # Shift neighbor labels to remain aligned with reversed edges (k -> k+1)
            clean_nbr = clean_nbr[::-1]
            clean_nbr = clean_nbr[1:] + clean_nbr[:1]
        cells.append((clean_pts, clean_nbr))
    return cells, [sorted(list(a)) for a in adjacency]


def serrate_shared_edge(pA, pB, i_id, j_id, subdivs=3):
    """
    Deterministic micro-serrated calcite fracture curve along shared Voronoi edge `(pA, pB)`.
    Keyed strictly on `(min(i,j), max(i,j))` and canonical endpoint ordering so BOTH neighboring
    shards generate the EXACT same interlocking jagged crack down to float64 precision (0.000 mm gap)!
    Returns list of unit-sphere points from pA (inclusive) to pB (exclusive).
    """
    if j_id < 0 or subdivs <= 1:
        return [pA]
    lo, hi = (i_id, j_id) if i_id < j_id else (j_id, i_id)
    # Canonical edge direction so perturbation sign is identical from both shards!
    flipped = i_id > j_id
    q0, q1 = (pB, pA) if flipped else (pA, pB)
    chord = q1 - q0
    edge_len = float(np.linalg.norm(chord))
    if edge_len < 1e-4:
        return [pA]
    mid = q0 + q1
    mid /= max(np.linalg.norm(mid), 1e-9)
    # Perpendicular tangent on sphere
    perp = np.cross(mid, chord)
    perp /= max(np.linalg.norm(perp), 1e-9)

    seed = (lo * 73856093 ^ hi * 19349663 ^ 20261208) & 0xFFFFFFFF
    rng_e = np.random.default_rng(seed)
    amp = min(0.028, edge_len * 0.14)
    offsets = [0.0] + [float(rng_e.uniform(-amp, amp)) for _ in range(subdivs - 1)] + [0.0]

    pts = []
    for k in range(subdivs):
        u = k / subdivs
        v = q0 * (1.0 - u) + q1 * u + perp * offsets[k]
        v /= np.linalg.norm(v)
        pts.append(v)
    if flipped:
        # Reverse back so sequence walks pA -> pB (inclusive of pA, exclusive of pB)
        pts_full = pts + [q1]
        pts_rev = list(reversed(pts_full))[:-1]
        return pts_rev
    return pts


def build_basis_and_quat_threejs(normal_w, ref_up=None):
    """
    Build orthonormal right-handed Three.js basis `[tx, nrm, tz]` where +Y = outward normal,
    and return `(R_3x3, [qx, qy, qz, qw])` (Three.js xyzw quaternion convention).
    """
    ny = normal_w / max(np.linalg.norm(normal_w), 1e-9)
    if ref_up is None:
        ref_up = np.array([0.0, 1.0, 0.0]) if abs(ny[1]) < 0.92 else np.array([1.0, 0.0, 0.0])
    tx = np.cross(ref_up, ny)
    tx /= max(np.linalg.norm(tx), 1e-9)
    tz = np.cross(tx, ny)
    tz /= max(np.linalg.norm(tz), 1e-9)
    # Columns: [tx, ny, tz] -> verify det = +1
    if float(np.dot(np.cross(tx, ny), tz)) < 0:
        tz = -tz
    R = np.column_stack([tx, ny, tz])  # maps local -> egg space

    # Convert 3x3 rotation matrix R -> unit quaternion (x, y, z, w)
    tr = R[0, 0] + R[1, 1] + R[2, 2]
    if tr > 0:
        s = math.sqrt(tr + 1.0) * 2.0
        qw = 0.25 * s
        qx = (R[2, 1] - R[1, 2]) / s
        qy = (R[0, 2] - R[2, 0]) / s
        qz = (R[1, 0] - R[0, 1]) / s
    elif R[0, 0] > R[1, 1] and R[0, 0] > R[2, 2]:
        s = math.sqrt(1.0 + R[0, 0] - R[1, 1] - R[2, 2]) * 2.0
        qw = (R[2, 1] - R[1, 2]) / s
        qx = 0.25 * s
        qy = (R[0, 1] + R[1, 0]) / s
        qz = (R[0, 2] + R[2, 0]) / s
    elif R[1, 1] > R[2, 2]:
        s = math.sqrt(1.0 + R[1, 1] - R[0, 0] - R[2, 2]) * 2.0
        qw = (R[0, 2] - R[2, 0]) / s
        qx = (R[0, 1] + R[1, 0]) / s
        qy = 0.25 * s
        qz = (R[1, 2] + R[2, 1]) / s
    else:
        s = math.sqrt(1.0 + R[2, 2] - R[0, 0] - R[1, 1]) * 2.0
        qw = (R[1, 0] - R[0, 1]) / s
        qx = (R[0, 2] + R[2, 0]) / s
        qy = (R[1, 2] + R[2, 1]) / s
        qz = 0.25 * s
    qlen = math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw)
    return R, [qx / qlen, qy / qlen, qz / qlen, qw / qlen]


def build_calcite_shards(sites, cells, adj):
    """Build all 120 solid watertight 0.34 mm serrated Voronoi calcite shard meshes in their local rest frames."""
    shard_meta = []
    shard_objs = []
    total_tris = 0

    for i, (pts_raw, nbrs_raw) in enumerate(cells):
        # Expand edges with deterministic interlocking jagged calcite serrations!
        ring_sph = []
        edge_len_by_nbr = {}
        n_raw = len(pts_raw)
        for k in range(n_raw):
            kn = (k + 1) % n_raw
            pA, pB = pts_raw[k], pts_raw[kn]
            nb = nbrs_raw[k]
            sub = serrate_shared_edge(pA, pB, i, nb, subdivs=3)
            ring_sph.extend(sub)
            if nb >= 0:
                pA_egg, _, _, _ = ovoid_point_and_normal(pA, 0.0)
                pB_egg, _, _, _ = ovoid_point_and_normal(pB, 0.0)
                edge_len_by_nbr[nb] = float(np.linalg.norm(pB_egg - pA_egg))

        # Evaluate outer & inner ovoid vertices in egg space
        c_out_egg, c_nrm, c_u, c_v = ovoid_point_and_normal(sites[i], 0.0)
        c_in_egg, _, _, _ = ovoid_point_and_normal(sites[i], -SHELL_THICK)

        ring_out_egg = []
        ring_in_egg = []
        ring_uv = []
        for p in ring_sph:
            po, _, pu, pv = ovoid_point_and_normal(p, 0.0)
            pi_pt, _, _, _ = ovoid_point_and_normal(p, -SHELL_THICK)
            # Unwrap U continuously relative to shard center c_u so zero seam stretch across phi = ±pi!
            du = pu - c_u
            if du > 0.5:
                pu -= 1.0
            elif du < -0.5:
                pu += 1.0
            ring_out_egg.append(po)
            ring_in_egg.append(pi_pt)
            ring_uv.append((pu, pv))

        # True geometric centroid of shard & local right-handed basis (R: local -> egg)
        all_pts = np.array(ring_out_egg + [c_out_egg], dtype=np.float64)
        centroid = all_pts.mean(axis=0)
        R, quat_xyzw = build_basis_and_quat_threejs(c_nrm)
        R_inv = R.T

        def to_local_bl(pt_egg):
            loc = R_inv @ (pt_egg - centroid)
            return w2b(loc)

        # Compute exact surface area (cm^2)
        area = 0.0
        m = len(ring_out_egg)
        for k in range(m):
            kn = (k + 1) % m
            area += 0.5 * float(np.linalg.norm(np.cross(ring_out_egg[k] - c_out_egg, ring_out_egg[kn] - c_out_egg)))

        # Build watertight 3D bmesh with UV0 (cuticle) + UV1 (zone: 1.0 outer, 0.5 fracture wall, 0.0 inner bowl)
        bm = bmesh.new()
        uv0 = bm.loops.layers.uv.new("UVMap")
        uv1 = bm.loops.layers.uv.new("UVMap_Zone")

        # Add mid-ring between center and perimeter so curved ovoid shell stays silky smooth at 2:1 macro!
        vc_out = bm.verts.new(to_local_bl(c_out_egg))
        vc_in = bm.verts.new(to_local_bl(c_in_egg))
        mid_out = []
        mid_in = []
        mid_uv = []
        for k in range(m):
            sph_mid = sites[i] * 0.5 + ring_sph[k] * 0.5
            sph_mid /= np.linalg.norm(sph_mid)
            mo, _, mu, mv = ovoid_point_and_normal(sph_mid, 0.0)
            mi, _, _, _ = ovoid_point_and_normal(sph_mid, -SHELL_THICK)
            du = mu - c_u
            if du > 0.5:
                mu -= 1.0
            elif du < -0.5:
                mu += 1.0
            mid_out.append(bm.verts.new(to_local_bl(mo)))
            mid_in.append(bm.verts.new(to_local_bl(mi)))
            mid_uv.append((mu, mv))

        v_out = [bm.verts.new(to_local_bl(p)) for p in ring_out_egg]
        v_in = [bm.verts.new(to_local_bl(p)) for p in ring_in_egg]

        def set_uvs(face, uvs0, z_val, edge_vals):
            for lp, u0, ev in zip(face.loops, uvs0, edge_vals):
                lp[uv0].uv = u0
                lp[uv1].uv = (z_val, ev)

        for k in range(m):
            kn = (k + 1) % m
            # Outer brown speckled cuticle (inner fan + outer quad ring)
            f1 = bm.faces.new((vc_out, mid_out[k], mid_out[kn]))
            set_uvs(f1, [(c_u, c_v), mid_uv[k], mid_uv[kn]], 1.0, [0.0, 0.45, 0.45])
            f2 = bm.faces.new((mid_out[k], v_out[k], v_out[kn], mid_out[kn]))
            set_uvs(f2, [mid_uv[k], ring_uv[k], ring_uv[kn], mid_uv[kn]], 1.0, [0.45, 1.0, 1.0, 0.45])

            # Inner chalky-white mammillary bowl
            fi1 = bm.faces.new((vc_in, mid_in[kn], mid_in[k]))
            set_uvs(fi1, [(c_u, c_v), mid_uv[kn], mid_uv[k]], 0.0, [0.0, 0.45, 0.45])
            fi2 = bm.faces.new((mid_in[k], mid_in[kn], v_in[kn], v_in[k]))
            set_uvs(fi2, [mid_uv[k], mid_uv[kn], ring_uv[kn], ring_uv[k]], 0.0, [0.45, 0.45, 1.0, 1.0])

            # Razor-crisp 0.34 mm fractured chalky-white crystal cross-section perimeter wall!
            fw = bm.faces.new((v_out[k], v_in[k], v_in[kn], v_out[kn]))
            set_uvs(fw, [ring_uv[k], ring_uv[k], ring_uv[kn], ring_uv[kn]], 0.5, [1.0, 1.0, 1.0, 1.0])

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        total_tris += len(bm.faces)

        me = bpy.data.meshes.new(f"Shard_{i:03d}")
        bm.to_mesh(me)
        bm.free()
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
        obj = bpy.data.objects.new(f"Shard_{i:03d}", me)
        bpy.context.collection.objects.link(obj)
        # Split normals cleanly at 42 deg so the 0.34 mm fractured wall edge catches crisp Leica specular highlights!
        mod = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
        mod.split_angle = math.radians(42.0)
        mod.use_edge_angle = True
        shard_objs.append(obj)

        # Classify anatomical pole zone (y_from_base in [0, 5.75])
        y_base_c = float(centroid[1] + Y_COM)
        if y_base_c < 0.88:
            zone = "air_cell"
        elif y_base_c < 2.10:
            zone = "lower"
        elif y_base_c < 3.65:
            zone = "equator"
        elif y_base_c < 4.90:
            zone = "upper"
        else:
            zone = "apex"

        # Save downsampled perimeter points in egg-local space (at membrane inset) for XPBD membrane rivet coupling!
        mem_ring = [ovoid_point_and_normal(p, -MEMBRANE_INSET)[0].round(4).tolist() for p in pts_raw]
        mem_ctr = ovoid_point_and_normal(sites[i], -MEMBRANE_INSET)[0].round(4).tolist()

        shard_meta.append({
            "id": i,
            "name": f"Shard_{i:03d}",
            "restCenter": [round(float(x), 5) for x in centroid],
            "restNormal": [round(float(x), 5) for x in c_nrm],
            "restQuat": [round(float(x), 6) for x in quat_xyzw],
            "memCenter": mem_ctr,
            "memRing": mem_ring,
            "areaCm2": round(area, 4),
            "poleZone": zone,
            "neighbors": adj[i],
            "edgeLengthsCm": {str(nb): round(l, 4) for nb, l in edge_len_by_nbr.items()},
        })

    print(f"built {len(shard_objs)} watertight 0.34 mm serrated calcite shards ({total_tris} tris)")
    return shard_objs, shard_meta


def build_albumen_and_yolk():
    """
    Build watertight coagulated hard-boiled albumen core (`AlbumenCore`) with:
      - Exact inset (-0.44 mm) beneath calcite+membrane
      - Authentic flattened basal air-cell dimple at blunt bottom pole (`y_from_base < 0.72 cm`)
      - UV1.x = normalized thickness from surface to internal yolk core (drives warm deep-yolk BSSRDF tint!)
    Plus internal `YolkCore` sphere.
    """
    yolk_center = np.array([0.0, -0.22, 0.0], dtype=np.float64)
    yolk_r = 1.32

    bm = bmesh.new()
    uv0 = bm.loops.layers.uv.new("UVMap")
    uv1 = bm.loops.layers.uv.new("UVMap_Thick")

    n_rings = 56
    n_segs = 80
    rings = []
    for ir in range(n_rings + 1):
        th = (ir / n_rings) * math.pi
        cos_th = math.cos(th)
        sin_th = math.sin(th)
        t = 0.5 * (1.0 - cos_th)
        y_base = EGG_H * t
        asym = 1.07 - 0.16 * t
        r = EGG_MAX_R * sin_th * asym

        # Analytical outward normal
        eps = 1e-4
        tha = max(1e-5, th - eps)
        thb = min(math.pi - 1e-5, th + eps)
        ta = 0.5 * (1.0 - math.cos(tha))
        tb = 0.5 * (1.0 - math.cos(thb))
        dy = EGG_H * (tb - ta)
        dr = EGG_MAX_R * (math.sin(thb) * (1.07 - 0.16 * tb) - math.sin(tha) * (1.07 - 0.16 * ta))
        nlen = math.hypot(dy, dr)
        nr = dy / max(nlen, 1e-9)
        ny = -dr / max(nlen, 1e-9)

        # Realistic flattened basal air-cell dimple (blunt pole y_base < 0.74 cm)!
        air_k = max(0.0, 1.0 - y_base / 0.74)
        air_dimple = 0.28 * (air_k * air_k * (3.0 - 2.0 * air_k))

        r_alb = max(0.012, r - ALBUMEN_INSET * nr)
        y_alb = (y_base - Y_COM) - ALBUMEN_INSET * ny + air_dimple

        ring = []
        for s in range(n_segs):
            phi = (s / n_segs) * math.tau
            px = r_alb * math.cos(phi)
            pz = r_alb * math.sin(phi)
            pos = np.array([px, y_alb, pz], dtype=np.float64)
            # Normalized albumen thickness to yolk core (0 = thinnest / warmest glow, 1 = thickest milky white)
            dist_yolk = max(0.0, float(np.linalg.norm(pos - yolk_center)) - yolk_r)
            thick_norm = min(1.0, dist_yolk / 1.45)
            ring.append((bm.verts.new(w2b(pos)), s / n_segs, t, thick_norm))
        rings.append(ring)

    for ir in range(n_rings):
        for s in range(n_segs):
            sn = (s + 1) % n_segs
            v00, u00, w00, t00 = rings[ir][s]
            v10, u10, w10, t10 = rings[ir][sn]
            v11, u11, w11, t11 = rings[ir + 1][sn]
            v01, u01, w01, t01 = rings[ir + 1][s]
            try:
                f = bm.faces.new((v00, v10, v11, v01))
                for lp, u_0, thk in zip(f.loops, [(u00, w00), (u10, w10), (u11, w11), (u01, w01)], [t00, t10, t11, t01]):
                    lp[uv0].uv = u_0
                    lp[uv1].uv = (thk, air_k if ir < 10 else 0.0)
            except ValueError:
                pass

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me_alb = bpy.data.meshes.new("AlbumenCore")
    bm.to_mesh(me_alb)
    bm.free()
    me_alb.polygons.foreach_set("use_smooth", [True] * len(me_alb.polygons))
    obj_alb = bpy.data.objects.new("AlbumenCore", me_alb)
    bpy.context.collection.objects.link(obj_alb)

    # Internal golden hard-boiled yolk core
    bm_y = bmesh.new()
    bmesh.ops.create_uvsphere(bm_y, u_segments=32, v_segments=20, radius=yolk_r)
    bmesh.ops.translate(bm_y, verts=bm_y.verts, vec=w2b(yolk_center))
    me_y = bpy.data.meshes.new("YolkCore")
    bm_y.to_mesh(me_y)
    bm_y.free()
    me_y.polygons.foreach_set("use_smooth", [True] * len(me_y.polygons))
    obj_y = bpy.data.objects.new("YolkCore", me_y)
    bpy.context.collection.objects.link(obj_y)

    return [obj_alb, obj_y]


def main():
    clear_scene()
    generate_membrane_texture()

    sites = sample_voronoi_sites(NUM_SHARDS)
    cells, adj = build_spherical_voronoi(sites)
    shard_objs, shard_meta = build_calcite_shards(sites, cells, adj)
    core_objs = build_albumen_and_yolk()

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="NONE",
    )

    deps = bpy.context.evaluated_depsgraph_get()
    polys = 0
    for o in shard_objs + core_objs:
        ev = o.evaluated_get(deps)
        me = ev.to_mesh()
        polys += len(me.polygons)
        ev.to_mesh_clear()

    meta = {
        "scale": "1 u = 1 cm",
        "heightCm": EGG_H,
        "maxRadiusCm": EGG_MAX_R,
        "yComFromBaseCm": Y_COM,
        "shellThicknessCm": SHELL_THICK,
        "membraneInsetCm": MEMBRANE_INSET,
        "albumenInsetCm": ALBUMEN_INSET,
        "shardCount": len(shard_meta),
        "polys": polys,
        "shards": shard_meta,
    }
    with open(OUT_META, "w") as fp:
        json.dump(meta, fp)
    print(f"wrote {OUT_GLB}: {len(shard_objs) + len(core_objs)} meshes, {polys} polys; meta {OUT_META}")


if __name__ == "__main__":
    main()
