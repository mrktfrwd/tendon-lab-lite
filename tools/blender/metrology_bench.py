"""
TENDON LAB — AAA Blender 4.2.9 LTS Metrology Bench, 3D Recessed M6 Granite, Hero Props & Twilight Workshop
Usage:
  blender -b --factory-startup -P tools/blender/metrology_bench.py

Upgrades in AAA pass:
  - Real 3D countersunk stainless M6 threaded inserts across the hero optical breadboard zone (real parallax, depth, threads!)
  - Swiss-horology CNC 16 mm watch spur gear: 36 beveled involute teeth, recessed circular web pockets, raised central boss hub
  - Detailed fountain pen: sculpted 14k gold nib w/ shoulders, slit, breather hole, black ribbed ebonite feed, engraved nib normal, threaded brass grip section
  - Precision tapered dial calipers w/ recessed dial texture, needle & knurled thumb roller
  - Rich twilight workshop set dressing (mullioned skylight dormer, detailed oscilloscope bezel/knobs/BNCs, articulated spring lamp, shelf bokeh)
  - 2048px chalky speckled egg textures + fine 1024px granite/carbon/titanium/nib/caliper maps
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
# TENDON_BENCH_OUT overrides the output folder (scratch builds for comparison).
OUT_DIR = os.environ.get("TENDON_BENCH_OUT") or os.path.join(ROOT, "public", "models")
OUT_GLB = os.path.join(OUT_DIR, "bench_props.glb")
OUT_META = os.path.join(OUT_DIR, "bench_meta.json")
TEX_DIR = os.path.join(ROOT, "public", "tex")
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")

os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
os.makedirs(TEX_DIR, exist_ok=True)


def w2b(x, y, z):
    """Convert Three.js Y-up world coordinates (cm) to Blender Z-up coordinates before export_yup=True."""
    return Vector((x, -z, y))


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def add_uv_box(obj, scale=1.0):
    me = obj.data
    uv_layer = me.uv_layers.new(name="UVMap") if len(me.uv_layers) == 0 else me.uv_layers.active
    verts = me.vertices
    for poly in me.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            v = verts[me.loops[li].vertex_index].co
            if az >= ax and az >= ay:
                uv_layer.data[li].uv = (v.x * scale, v.y * scale)
            elif ax >= ay:
                uv_layer.data[li].uv = (v.y * scale, v.z * scale)
            else:
                uv_layer.data[li].uv = (v.x * scale, v.z * scale)


def make_mesh_obj(name, bm, smooth=True, auto_smooth_deg=None, recalc_normals=True):
    if recalc_normals:
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if smooth and len(mesh.polygons) > 0:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if auto_smooth_deg is not None:
        mod = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
        mod.split_angle = math.radians(auto_smooth_deg)
        mod.use_edge_angle = True
    return obj


def lathe_profile(name, pts_ry, segs=64, center_w=(0.0, 0.0, 0.0), axis='Y', cap_ends=True, auto_smooth_deg=None):
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    cx, cy, cz = center_w
    rings = []
    arc = [0.0]
    for i in range(1, len(pts_ry)):
        arc.append(arc[-1] + math.hypot(pts_ry[i][0] - pts_ry[i - 1][0], pts_ry[i][1] - pts_ry[i - 1][1]))
    total_arc = max(arc[-1], 1e-5)

    for i, (r, h) in enumerate(pts_ry):
        ring = []
        r_safe = max(r, 1e-4)
        for s in range(segs):
            ang = (s / segs) * math.tau
            ca, sa = math.cos(ang), math.sin(ang)
            if axis == 'Y':
                p = w2b(cx + r_safe * ca, cy + h, cz + r_safe * sa)
            elif axis == 'X':
                p = w2b(cx + h, cy + r_safe * ca, cz + r_safe * sa)
            else:
                p = w2b(cx + r_safe * ca, cy + r_safe * sa, cz + h)
            ring.append(bm.verts.new(p))
        rings.append((ring, arc[i] / total_arc))

    bm.verts.ensure_lookup_table()
    for ri in range(len(rings) - 1):
        r0, v0 = rings[ri]
        r1, v1 = rings[ri + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            u0, u1 = s / segs, (s + 1) / segs
            try:
                f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
                for lp, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                    lp[uv_layer].uv = uv
            except ValueError:
                pass

    if cap_ends:
        r_bot, h_bot = pts_ry[0]
        if r_bot > 0.01:
            p0 = w2b(cx, cy + h_bot, cz) if axis == 'Y' else (w2b(cx + h_bot, cy, cz) if axis == 'X' else w2b(cx, cy, cz + h_bot))
            vc = bm.verts.new(p0)
            rb = rings[0][0]
            for s in range(segs):
                sn = (s + 1) % segs
                f = bm.faces.new((vc, rb[sn], rb[s]))
                for lp in f.loops:
                    lp[uv_layer].uv = (0.5, 0.0)
        r_top, h_top = pts_ry[-1]
        if r_top > 0.01:
            p1 = w2b(cx, cy + h_top, cz) if axis == 'Y' else (w2b(cx + h_top, cy, cz) if axis == 'X' else w2b(cx, cy, cz + h_top))
            vc = bm.verts.new(p1)
            rt = rings[-1][0]
            for s in range(segs):
                sn = (s + 1) % segs
                f = bm.faces.new((vc, rt[s], rt[sn]))
                for lp in f.loops:
                    lp[uv_layer].uv = (0.5, 1.0)

    return make_mesh_obj(name, bm, smooth=True, auto_smooth_deg=auto_smooth_deg)


def make_beveled_box(name, size_w, center_w, rot_euler_w=(0.0, 0.0, 0.0), bevel=0.08, segments=2, uv_scale=0.15):
    bm = bmesh.new()
    sx, sy, sz = size_w
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(sx, sz, sy), verts=bm.verts)
    if bevel > 0.0:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=segments, affect='EDGES', clamp_overlap=True)
    rx, ry, rz = rot_euler_w
    m_rot = Matrix.Rotation(ry, 4, 'Z') @ Matrix.Rotation(rx, 4, 'X') @ Matrix.Rotation(-rz, 4, 'Y')
    m_tr = Matrix.Translation(w2b(*center_w))
    bmesh.ops.transform(bm, matrix=m_tr @ m_rot, verts=bm.verts)
    obj = make_mesh_obj(name, bm, smooth=False)
    add_uv_box(obj, scale=uv_scale)
    return obj


# ---------------------------------------------------------------------------
# 1. Procedural Micro-Surface PBR Texture Maps
# ---------------------------------------------------------------------------
def _save_webp(path_webp, arr_rgb, quality=90):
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


def _height_to_normal(h, strength=2.4):
    dx = (np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)) * 0.5 * strength
    dy = (np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)) * 0.5 * strength
    nx, ny = -dx, -dy
    nz = np.ones_like(h)
    inv = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    return np.stack([nx * inv * 0.5 + 0.5, ny * inv * 0.5 + 0.5, nz * inv * 0.5 + 0.5], axis=2)


def generate_textures():
    rng = np.random.default_rng(202612)
    N = 1024

    # A) Honed Starrett Black-Granite Micro-Grain Normal + Roughness (with subtle IPA wipe streaks!)
    g1 = _tile_noise(rng, N, 16)
    g2 = _tile_noise(rng, N, 64)
    g3 = _tile_noise(rng, N, 192)
    g4 = rng.random((N, N)).astype(np.float32)
    granite_h = 0.20 * g1 + 0.30 * g2 + 0.34 * g3 + 0.16 * g4
    granite_nor = _height_to_normal(granite_h, strength=2.15)
    # Diagonal metrology wipe streaks + mineral crystal roughness variance
    u = np.linspace(0.0, 1.0, N, endpoint=False, dtype=np.float32)
    U, V = np.meshgrid(u, u)
    streak = _tile_noise(rng, N, 12) * 0.5 + 0.25 * np.sin((U * 2.0 + V * 6.0) * math.tau) + 0.25
    wipe = _tile_noise(rng, N, 8) * 0.45 + _tile_noise(rng, N, 24) * 0.35 + streak * 0.20
    crystal_sparkle = np.clip((g3 * g4 - 0.50) * 3.5, 0.0, 1.0)
    rough = np.clip(0.24 + 0.22 * wipe + 0.08 * g2 - 0.14 * crystal_sparkle, 0.12, 0.56)
    _save_webp(os.path.join(TEX_DIR, "granite_nor.webp"), granite_nor, quality=92)
    _save_webp(os.path.join(TEX_DIR, "granite_rough.webp"), np.repeat(rough[..., None], 3, axis=2), quality=90)

    # B) 2048px Natural Matte Speckled Brown Hen's Egg Diffuse + Chalky Pore Normal
    NE = 2048
    e_base = _tile_noise(rng, NE, 8) * 0.55 + _tile_noise(rng, NE, 24) * 0.45
    e_fine = _tile_noise(rng, NE, 128)
    e_pores = _tile_noise(rng, NE, 384)
    col = np.zeros((NE, NE, 3), dtype=np.float32)
    col[..., 0] = 0.62 + 0.10 * e_base - 0.04 * e_fine
    col[..., 1] = 0.37 + 0.07 * e_base - 0.03 * e_fine
    col[..., 2] = 0.21 + 0.04 * e_base - 0.02 * e_fine
    speck_mask = np.zeros((NE, NE), dtype=np.float32)
    for count, r_lo, r_hi, amp in [(140, 4.5, 11.5, 0.80), (750, 2.0, 5.2, 0.70), (2800, 0.9, 2.4, 0.56), (4800, 0.45, 1.1, 0.38)]:
        cx = rng.uniform(0, NE, count)
        cy = rng.uniform(0, NE, count)
        rr = rng.uniform(r_lo, r_hi, count)
        aa = rng.uniform(0.45, 1.0, count) * amp
        for x0, y0, rad, a0 in zip(cx, cy, rr, aa):
            x_min, x_max = int(x0 - rad * 1.5), int(x0 + rad * 1.5) + 1
            y_min, y_max = int(y0 - rad * 1.5), int(y0 + rad * 1.5) + 1
            xs = np.arange(x_min, x_max) % NE
            ys = np.arange(y_min, y_max) % NE
            dx = np.minimum(np.abs(xs - x0), NE - np.abs(xs - x0))
            dy = np.minimum(np.abs(ys - y0), NE - np.abs(ys - y0))
            d2 = (dx[None, :] ** 2 + dy[:, None] ** 2) / (rad * rad)
            patch = np.clip(1.0 - d2, 0.0, 1.0) ** 1.45 * a0
            speck_mask[np.ix_(ys, xs)] = np.maximum(speck_mask[np.ix_(ys, xs)], patch)
    speck_col = np.array([0.135, 0.058, 0.025], dtype=np.float32)
    col = col * (1.0 - speck_mask[..., None]) + speck_col[None, None, :] * speck_mask[..., None]
    chalk = np.clip((e_pores - 0.78) * 3.4, 0.0, 0.25)
    col = np.clip(col + chalk[..., None] * np.array([0.24, 0.19, 0.14], dtype=np.float32), 0.0, 1.0)
    egg_h = 0.26 * e_fine + 0.74 * e_pores - 0.15 * speck_mask
    egg_nor = _height_to_normal(egg_h, strength=2.05)
    _save_webp(os.path.join(TEX_DIR, "egg_diff.webp"), col, quality=92)
    _save_webp(os.path.join(TEX_DIR, "egg_nor.webp"), egg_nor, quality=90)

    # C) Bead-Blasted Grade-5 Titanium Fine Micro-Grain Normal + Subtle Sparkle Roughness
    ti_n1 = _tile_noise(rng, N, 128)
    ti_n2 = _tile_noise(rng, N, 320)
    ti_n3 = rng.random((N, N)).astype(np.float32)
    ti_h = 0.20 * ti_n1 + 0.45 * ti_n2 + 0.35 * ti_n3
    ti_nor = _height_to_normal(ti_h, strength=1.25)
    _save_webp(os.path.join(TEX_DIR, "ti_bead_nor.webp"), ti_nor, quality=92)

    # D) True 2x2 Twill 3K Dry-Weave Carbon Fiber Diffuse + Fiber-Direction Normal (1024px!)
    N_cf = 1024
    tows = 20
    u_cf = (np.arange(N_cf, dtype=np.float32) / N_cf) * tows
    U_cf, V_cf = np.meshgrid(u_cf, u_cf)
    iu = np.floor(U_cf).astype(int)
    iv = np.floor(V_cf).astype(int)
    fu = U_cf - iu
    fv = V_cf - iv
    warp_top = ((iu + iv) % 4) < 2
    crown_warp = np.sin(np.clip(fu, 0.04, 0.96) * np.pi) * (0.76 + 0.24 * np.sin(fv * np.pi))
    crown_weft = np.sin(np.clip(fv, 0.04, 0.96) * np.pi) * (0.76 + 0.24 * np.sin(fu * np.pi))
    fil_warp = np.sin(fu * np.pi * 14.0) * 0.06
    fil_weft = np.sin(fv * np.pi * 14.0) * 0.06
    cf_h = np.where(warp_top, crown_warp + fil_warp, crown_weft + fil_weft)
    gap = np.minimum(np.sin(fu * np.pi), np.sin(fv * np.pi))
    gap_mask = np.clip(gap * 4.8, 0.0, 1.0)
    # Clear high-contrast dry-weave 3K twill luminance (warp vs weft clearly legible under AgX!)
    lum = np.where(warp_top, 0.26 + 0.16 * crown_warp, 0.08 + 0.07 * crown_weft) * (0.28 + 0.72 * gap_mask)
    cf_diff = np.stack([lum * 0.96, lum * 0.99, lum * 1.05], axis=2)
    cf_nor = _height_to_normal(cf_h, strength=3.4)
    _save_webp(os.path.join(TEX_DIR, "carbon_3k_diff.webp"), cf_diff, quality=92)
    _save_webp(os.path.join(TEX_DIR, "carbon_3k_nor.webp"), cf_nor, quality=92)

    # E) Ornate Engraved 14k Fountain Pen Nib Normal Map (512px)
    NN = 512
    un = np.linspace(-1.0, 1.0, NN, dtype=np.float32)
    vn = np.linspace(0.0, 1.0, NN, dtype=np.float32)
    UN, VN = np.meshgrid(un, vn)
    # Fine border filigree + central slit + scrollwork lines
    border_d = np.abs(np.abs(UN) - (0.72 * (1.0 - VN * 0.65)))
    scroll = np.sin(VN * 38.0 + np.abs(UN) * 14.0) * np.exp(-border_d * 10.0)
    engrave = (
        np.exp(-((border_d * 28.0) ** 2)) * 0.85
        + np.exp(-((np.abs(UN) * 65.0) ** 2)) * (VN > 0.36).astype(np.float32) * 1.0
        + np.clip(scroll, 0.0, 1.0) * 0.45
    )
    nib_nor = _height_to_normal(1.0 - engrave, strength=3.2)
    _save_webp(os.path.join(TEX_DIR, "pen_nib_nor.webp"), nib_nor, quality=92)

    # F) Mitutoyo-style Dial Caliper Face Texture (512px)
    NC = 512
    uc = np.linspace(-1.0, 1.0, NC, dtype=np.float32)
    UC, VC = np.meshgrid(uc, uc)
    rc = np.sqrt(UC * UC + VC * VC)
    ac = np.arctan2(VC, UC)
    # Clean satin white metrology dial face with 100 fine black ticks + bold 10-unit ticks + red needle!
    dial = np.ones((NC, NC, 3), dtype=np.float32) * np.array([0.86, 0.87, 0.85], dtype=np.float32)
    tick_ring = (rc > 0.68) & (rc < 0.88)
    tick_fine = np.abs(np.sin(ac * 50.0)) < 0.07
    tick_major = (rc > 0.60) & (rc < 0.90) & (np.abs(np.sin(ac * 5.0)) < 0.06)
    mask_t = (tick_ring & tick_fine) | tick_major
    dial[mask_t] = np.array([0.08, 0.09, 0.11], dtype=np.float32)
    # Slender black/red pointer needle at ~22 deg + center pivot cap
    needle_a = ac - 0.42
    needle_d = np.abs(np.sin(needle_a)) * rc
    needle_m = (np.cos(needle_a) > 0) & (rc < 0.78) & (needle_d < 0.025)
    dial[needle_m] = np.array([0.75, 0.14, 0.10], dtype=np.float32)
    dial[rc < 0.09] = np.array([0.15, 0.16, 0.18], dtype=np.float32)
    dial[rc > 0.92] = np.array([0.08, 0.09, 0.11], dtype=np.float32)
    _save_webp(os.path.join(TEX_DIR, "caliper_dial_diff.webp"), dial, quality=92)

    print(f"generated 9 AAA bench/prop WebP maps -> {TEX_DIR}")


# ---------------------------------------------------------------------------
# 2. CAD-Grade Bench, 3D Recessed M6 Granite, Hero Props & Twilight Workshop
# ---------------------------------------------------------------------------
def build_granite_breadboard_with_3d_m6():
    """
    Honed Starrett black-granite optical breadboard (84 x 4 x 58 cm, top plane y = 0.0)
    with REAL 3D recessed stainless M6 threaded inserts across the entire hero camera zone!
      - Hero 3D grid: x in [-20.0 .. +20.0], z in [-10.0 .. +12.5] on exact 2.5 cm (25 mm) centers
        (exact alignment with shader `mod(wp.xz + 1.25, 2.5) - 1.25` -> hole centers at multiples of 2.5!)
      - Each insert has a real 45° chamfered brushed-stainless counterbore collar, 5 physical internal helical thread rings,
        and a deep black-anodized bore bottom — ZERO flat 2D sticker rings at grazing macro angles!
    """
    # Build perforated hero top plate via Blender 2D Curve + real circular holes so granite sits flush around every 3D bore!
    # Outer slab dimensions: x in [-42..+42], z in [-31..+27] -> center (0, -2, -2)
    # 3D hole centers: ix in -8..+8 (x = -20..+20), iz in -4..+5 (z = -10..+12.5) -> 17 x 10 = 170 real 3D M6 holes!
    hole_r = 0.34  # outer chamfer rim radius (matches 6 mm M6 counterbore = 6.8 mm Ø)
    hole_centers = [(ix * 2.5, iz * 2.5) for ix in range(-8, 9) for iz in range(-4, 6)]

    # 1) Create exact perforated granite top slab (y = -0.75 .. 0.0) with real circular cutouts at all 170 hero M6 holes!
    curve = bpy.data.curves.new("GraniteTopCurve", type='CURVE')
    curve.dimensions = '2D'
    curve.fill_mode = 'BOTH'

    def add_loop(pts):
        sp = curve.splines.new('POLY')
        sp.points.add(len(pts) - 1)
        for i, (px, pz) in enumerate(pts):
            # In Blender XY plane: X = Three.js X, Y = -Three.js Z
            sp.points[i].co = (px, -pz, 0.0, 1.0)
        sp.use_cyclic_u = True

    # Outer rectangle with clean perimeter points
    add_loop([(-42.0, -31.0), (42.0, -31.0), (42.0, 27.0), (-42.0, 27.0)])
    # Circular hole cutouts at exact 25 mm optical breadboard centers
    h_segs = 18
    for hx, hz in hole_centers:
        pts = [(hx + math.cos(i / h_segs * math.tau) * hole_r, hz + math.sin(i / h_segs * math.tau) * hole_r) for i in range(h_segs)]
        add_loop(pts)

    c_obj = bpy.data.objects.new("GraniteTopTmp", curve)
    bpy.context.collection.objects.link(c_obj)
    bpy.context.view_layer.objects.active = c_obj
    c_obj.select_set(True)
    bpy.ops.object.convert(target='MESH')
    c_obj = bpy.context.active_object

    bm_top = bmesh.new()
    bm_top.from_mesh(c_obj.data)
    bpy.data.objects.remove(c_obj, do_unlink=True)
    bpy.data.curves.remove(curve)
    bmesh.ops.remove_doubles(bm_top, verts=bm_top.verts, dist=1e-4)

    # Extrude downward to y = -4.0 (Blender z = -4.0) so slab is solid 4 cm thick Starrett granite block
    ret = bmesh.ops.extrude_face_region(bm_top, geom=bm_top.faces[:])
    ext_v = [e for e in ret["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm_top, verts=ext_v, vec=Vector((0.0, 0.0, -4.0)))
    bmesh.ops.recalc_face_normals(bm_top, faces=bm_top.faces)

    granite_obj = make_mesh_obj("GraniteBreadboard", bm_top, smooth=False)
    add_uv_box(granite_obj, scale=0.10)

    # 2) Build ALL 170 real 3D countersunk stainless M6 threaded inserts in ONE batched CAD mesh (`GraniteM6Inserts`)!
    bm_ins = bmesh.new()
    # Lathe profile for one precision stainless M6 counterbore + 4 internal thread ridges (y=0.002 down to y=-0.72)
    prof_ins = [
        (0.355,  0.000),  # flush outer edge seated in granite hole
        (0.335,  0.004),  # tiny crisp proud machined micro-rim
        (0.285, -0.048),  # 45-deg gleaming stainless counterbore chamfer!
        (0.215, -0.105),  # inner bore lip
        (0.238, -0.160),  # thread 1 root
        (0.195, -0.215),  # thread 1 crest
        (0.238, -0.270),  # thread 2 root
        (0.195, -0.325),  # thread 2 crest
        (0.238, -0.380),  # thread 3 root
        (0.195, -0.435),  # thread 3 crest
        (0.238, -0.490),  # thread 4 root
        (0.195, -0.545),  # thread 4 crest
        (0.215, -0.660),  # lower sleeve wall
    ]
    n_p = len(prof_ins)
    # Precompute unit circle
    cs = [(math.cos(s / h_segs * math.tau), math.sin(s / h_segs * math.tau)) for s in range(h_segs)]

    bm_bot = bmesh.new()
    for hx, hz in hole_centers:
        rings = []
        for r, hy in prof_ins:
            ring = [bm_ins.verts.new(w2b(hx + r * ca, hy, hz + r * sa)) for ca, sa in cs]
            rings.append(ring)
        for ri in range(n_p - 1):
            r0, r1 = rings[ri], rings[ri + 1]
            for s in range(h_segs):
                sn = (s + 1) % h_segs
                # Explicit consistent upward+inward winding for ALL 170 open inserts (e2 x e1 = (-0.048, 0, +0.07) -> INWARD & UPWARD!)
                bm_ins.faces.new((r0[s], r1[s], r1[sn], r0[sn]))
        # Dark recessed bore floor disc so deep hole interior is pitch black
        vc = bm_bot.verts.new(w2b(hx, -0.66, hz))
        rb = [bm_bot.verts.new(w2b(hx + 0.22 * ca, -0.66, hz + 0.22 * sa)) for ca, sa in cs]
        for s in range(h_segs):
            sn = (s + 1) % h_segs
            bm_bot.faces.new((vc, rb[sn], rb[s]))

    ins_obj = make_mesh_obj("GraniteM6Inserts", bm_ins, smooth=True, auto_smooth_deg=42.0, recalc_normals=False)
    add_uv_box(ins_obj, scale=1.4)
    bot_obj = make_mesh_obj("GraniteM6Bores", bm_bot, smooth=False, recalc_normals=False)
    add_uv_box(bot_obj, scale=1.0)
    return [granite_obj, ins_obj, bot_obj]


def build_pedestal(x=-11.6, z=0.0, prefix="Pedestal"):
    """Matte-black anodized vertical mounting pedestal + circular bolted flange + CNC socket-head M5 bolts + saddle."""
    prof = [
        (4.15, 0.00),
        (4.18, 0.06),
        (4.18, 0.56),
        (4.02, 0.68),
        (2.85, 0.72),
        (2.60, 0.94),
        (2.58, 7.65),
        (2.42, 7.82),
        (2.42, 8.20),
        (2.15, 8.28),
    ]
    col = lathe_profile(f"{prefix}Post", prof, segs=72, center_w=(x, 0.0, z), axis='Y', auto_smooth_deg=42.0)

    # 4 detailed recessed M5 hex-socket cap bolts around flange at R=3.40
    bm = bmesh.new()
    segs = 24
    for i in range(4):
        ang = i * (math.pi / 2.0) + math.pi / 4.0
        bx = x + 3.40 * math.cos(ang)
        bz = z + 3.40 * math.sin(ang)
        bolt_prof = [(0.28, 0.62), (0.28, 0.80), (0.24, 0.84), (0.14, 0.84), (0.13, 0.70)]
        rings = []
        for br, bh in bolt_prof:
            ring = []
            for s in range(segs):
                a = s / segs * math.tau
                r_use = br * (0.90 + 0.10 * math.cos(6 * a)) if br < 0.15 else br
                ring.append(bm.verts.new(w2b(bx + r_use * math.cos(a), bh, bz + r_use * math.sin(a))))
            rings.append(ring)
        for ri in range(len(rings) - 1):
            for s in range(segs):
                sn = (s + 1) % segs
                bm.faces.new((rings[ri][s], rings[ri][sn], rings[ri + 1][sn], rings[ri + 1][s]))
        vc = bm.verts.new(w2b(bx, 0.70, bz))
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((vc, rings[-1][s], rings[-1][sn]))
    bolts = make_mesh_obj(f"{prefix}Bolts", bm, smooth=True, auto_smooth_deg=42.0)
    add_uv_box(bolts, scale=1.0)

    saddle = make_beveled_box(f"{prefix}Saddle", (4.8, 1.0, 4.4), (x, 8.55, z), bevel=0.14, segments=3, uv_scale=0.3)
    return [col, bolts, saddle]


def build_brass_egg_cradle(x=5.0, z=0.6):
    prof = [
        (1.88, 0.00),
        (1.98, 0.10),
        (1.97, 0.42),
        (1.80, 0.56),
        (1.42, 0.78),
        (1.22, 1.12),
        (1.26, 1.48),
        (1.56, 1.84),
        (1.86, 2.18),
        (1.87, 2.33),
        (1.75, 2.40),
        (1.62, 2.33),
        (1.48, 2.02),
        (1.18, 1.72),
        (0.20, 1.62),
    ]
    return lathe_profile("BrassEggCradle", prof, segs=80, center_w=(x, 0.0, z), axis='Y', auto_smooth_deg=55.0)


def build_hero_egg(x=5.0, z=0.6, y_base=1.80):
    height = 5.75
    max_r = 2.15
    steps = 56
    prof = []
    for i in range(steps + 1):
        ang = (i / steps) * math.pi
        y = y_base + 0.5 * height * (1.0 - math.cos(ang))
        t = 0.5 * (1.0 - math.cos(ang))
        asym = 1.07 - 0.16 * t
        r = max_r * math.sin(ang) * asym
        prof.append((0.015 if i in (0, steps) else r, y))
    return lathe_profile("HeroEgg", prof, segs=80, center_w=(x, 0.0, z), axis='Y', cap_ends=True)


def build_vernier_calipers(x=15.5, z=-4.8, yaw_deg=-18.0):
    """Precision brushed stainless Mitutoyo-style dial calipers w/ tapered measuring jaws, dial bezel & readable face."""
    bm_steel = bmesh.new()
    bm_dark = bmesh.new()
    yaw = math.radians(yaw_deg)

    def add_box(bm, sx, sy, sz, cx, cy, cz, bev=0.03):
        ret = bmesh.ops.create_cube(bm, size=1.0)
        verts = ret["verts"]
        bmesh.ops.scale(bm, vec=(sx, sz, sy), verts=verts)
        bmesh.ops.translate(bm, vec=w2b(cx, cy, cz), verts=verts)
        if bev > 0:
            edges = list({e for v in verts for e in v.link_edges})
            bmesh.ops.bevel(bm, geom=edges, offset=bev, segments=2, affect='EDGES', clamp_overlap=True)

    # Tapered precision measuring jaw helper (realistic curved taper instead of blocky bricks!)
    def add_tapered_jaw(bm, x0, z_sign, length_z, w_base, w_tip, thick):
        pts_2d = [
            (x0, 0.0),
            (x0 + w_base, 0.0),
            (x0 + w_base * 0.85, z_sign * length_z * 0.58),
            (x0 + w_tip, z_sign * length_z),
            (x0, z_sign * length_z),
        ]
        bot = [bm.verts.new(w2b(px, 0.02, pz)) for px, pz in pts_2d]
        top = [bm.verts.new(w2b(px, 0.02 + thick, pz)) for px, pz in pts_2d]
        n = len(pts_2d)
        bm.faces.new(top if z_sign > 0 else list(reversed(top)))
        bm.faces.new(list(reversed(bot)) if z_sign > 0 else bot)
        for i in range(n):
            ni = (i + 1) % n
            bm.faces.new((bot[i], bot[ni], top[ni], top[i]) if z_sign > 0 else (bot[ni], bot[i], top[i], top[ni]))

    # Slim stainless graduated main beam
    add_box(bm_steel, 19.6, 0.30, 1.48, 0.0, 0.16, 0.0, 0.025)
    # Fixed external & internal jaws (left end)
    add_tapered_jaw(bm_steel, -9.8,  1.0, 4.4, 1.65, 0.28, 0.32)
    add_tapered_jaw(bm_steel, -9.8, -1.0, 2.2, 1.15, 0.22, 0.28)
    # Sliding carriage + jaws
    add_box(bm_steel, 4.4, 0.48, 1.98, -3.2, 0.25, 0.0, 0.04)
    add_tapered_jaw(bm_steel, -5.4,  1.0, 4.4, 1.45, 0.26, 0.32)
    add_tapered_jaw(bm_steel, -5.4, -1.0, 2.2, 1.05, 0.20, 0.28)

    # Stepped circular dial housing bezel + recessed dial face (planar UV 0..1 for caliper_dial_diff!)
    m_dial = Matrix.Translation(w2b(-2.6, 0.52, 0.48))
    bmesh.ops.create_cone(bm_steel, cap_ends=True, segments=40, radius1=1.44, radius2=1.38, depth=0.42, matrix=m_dial)
    # Clean flat circular dial face with exact 0..1 radial UV!
    uv_d = bm_dark.loops.layers.uv.new("UVMap")
    d_segs = 40
    vc = bm_dark.verts.new(w2b(-2.6, 0.74, 0.48))
    ring_d = []
    for s in range(d_segs):
        a = s / d_segs * math.tau
        ca, sa = math.cos(a), math.sin(a)
        ring_d.append((bm_dark.verts.new(w2b(-2.6 + 1.22 * ca, 0.74, 0.48 + 1.22 * sa)), 0.5 + 0.5 * ca, 0.5 + 0.5 * sa))
    for s in range(d_segs):
        sn = (s + 1) % d_segs
        f = bm_dark.faces.new((vc, ring_d[s][0], ring_d[sn][0]))
        for lp, uv in zip(f.loops, [(0.5, 0.5), (ring_d[s][1], ring_d[s][2]), (ring_d[sn][1], ring_d[sn][2])]):
            lp[uv_d].uv = uv

    # Knurled thumb roller & locking screw
    m_rol = Matrix.Translation(w2b(-0.9, 0.30, 1.22)) @ Matrix.Rotation(math.pi / 2.0, 4, 'X')
    bmesh.ops.create_cone(bm_steel, cap_ends=True, segments=24, radius1=0.46, radius2=0.46, depth=0.28, matrix=m_rol)
    m_lck = Matrix.Translation(w2b(-3.2, 0.55, -1.08)) @ Matrix.Rotation(math.pi / 2.0, 4, 'X')
    bmesh.ops.create_cone(bm_steel, cap_ends=True, segments=18, radius1=0.26, radius2=0.26, depth=0.38, matrix=m_lck)

    m_world = Matrix.Translation(w2b(x, 0.0, z)) @ Matrix.Rotation(yaw, 4, 'Z')
    bmesh.ops.transform(bm_steel, matrix=m_world, verts=bm_steel.verts)
    bmesh.ops.transform(bm_dark, matrix=m_world, verts=bm_dark.verts)

    obj_s = make_mesh_obj("CalipersSteel", bm_steel, smooth=True, auto_smooth_deg=42.0)
    obj_d = make_mesh_obj("CalipersDial", bm_dark, smooth=False)
    add_uv_box(obj_s, scale=0.4)
    return [obj_s, obj_d]


def build_scenario_props():
    """AAA Hero Tactile Props (220g Brass Sphere, Detailed Engraved Fountain Pen, CNC Swiss Watch Spur Gear)."""
    # 1) 220 g Satin-Turned Solid Brass Sphere (Ø 3.7 cm -> R = 1.85 cm)
    steps = 48
    r_sp = 1.85
    prof_sp = [(max(0.015, r_sp * math.sin(i / steps * math.pi)), -r_sp * math.cos(i / steps * math.pi)) for i in range(steps + 1)]
    sphere = lathe_profile("PropBrassSphere", prof_sp, segs=72, center_w=(0.0, 0.0, 0.0), axis='Y')

    # 2) Weighted Ebonite & Brushed-Brass Fountain Pen (matches E1.jpg 1:1!)
    pen_ebonite = lathe_profile(
        "PropPenEbonite",
        [(0.48, -6.18), (0.58, -5.85), (0.63, -2.5), (0.64, 1.2), (0.61, 2.12), (0.58, 2.20)],
        segs=56, center_w=(0.0, 0.0, 0.0), axis='X', auto_smooth_deg=45.0,
    )
    # Turned brass rear finial + trim collar ring
    pen_brass = lathe_profile(
        "PropPenBrass",
        [(0.06, -6.72), (0.48, -6.64), (0.52, -6.52), (0.52, -6.16), (0.48, -6.14)],
        segs=48, center_w=(0.0, 0.0, 0.0), axis='X', auto_smooth_deg=42.0,
    )
    # Threaded & machined brushed-brass grip section (real fine cap threads at x = 2.20..2.75 + flared finger lip at x = 4.55!)
    sec_pts = [(0.59, 2.18)]
    for ti in range(7):
        x0 = 2.22 + ti * 0.085
        sec_pts.append((0.625, x0 + 0.02))
        sec_pts.append((0.578, x0 + 0.065))
    sec_pts.extend([
        (0.58, 2.84), (0.54, 3.25), (0.48, 4.10), (0.46, 4.38),
        (0.515, 4.54), (0.50, 4.64), (0.43, 4.70),
    ])
    pen_sec = lathe_profile("PropPenSection", sec_pts, segs=56, center_w=(0.0, 0.0, 0.0), axis='X', auto_smooth_deg=42.0)

    # Sculpted Authentic 14k Gold Fountain Pen Nib (wide swept shoulders, arched wings, slit, breather hole, iridium tip!)
    bm_nib = bmesh.new()
    uv_n = bm_nib.loops.layers.uv.new("UVMap")
    # Stations along X from collar x=4.62 to iridium tip x=7.08: (x, half_width, arch_y, thickness, v_uv)
    nib_st = [
        (4.62, 0.34, 0.29, 0.048, 0.00),
        (5.05, 0.42, 0.31, 0.046, 0.18),
        (5.48, 0.48, 0.29, 0.044, 0.36),  # broad classic fountain-pen nib shoulders!
        (5.88, 0.40, 0.24, 0.040, 0.52),
        (6.30, 0.27, 0.17, 0.036, 0.70),
        (6.72, 0.14, 0.09, 0.032, 0.86),
        (7.08, 0.042, 0.03, 0.034, 1.00), # rounded iridium writing tip!
    ]
    n_arc = 10  # smooth arched cross-section across the nib width (-1..+1)
    top_grid, bot_grid = [], []
    for nx, hw, arch, thk, vv in nib_st:
        t_row, b_row = [], []
        for k in range(n_arc + 1):
            u = (k / n_arc) * 2.0 - 1.0  # -1..+1 across width
            # Parabolic arch profile (highest along spine u=0, dipping smoothly to edges u=±1)
            z = u * hw
            y_top = arch * (1.0 - 0.78 * u * u) + 0.06
            # Subtle physical slit dip right down centerline past breather hole (vv > 0.38)
            slit_dip = 0.018 * math.exp(-((u * 12.0) ** 2)) if vv > 0.38 else 0.0
            y_bot = y_top - thk
            t_row.append((bm_nib.verts.new(w2b(nx, y_top - slit_dip, z)), u * 0.5 + 0.5, vv))
            b_row.append((bm_nib.verts.new(w2b(nx, y_bot, z * 0.96)), u * 0.5 + 0.5, vv))
        top_grid.append(t_row)
        bot_grid.append(b_row)

    for i in range(len(nib_st) - 1):
        for k in range(n_arc):
            # Top engraved gold face
            f_t = bm_nib.faces.new((top_grid[i][k][0], top_grid[i + 1][k][0], top_grid[i + 1][k + 1][0], top_grid[i][k + 1][0]))
            for lp, cell in zip(f_t.loops, [top_grid[i][k], top_grid[i + 1][k], top_grid[i + 1][k + 1], top_grid[i][k + 1]]):
                lp[uv_n].uv = (cell[1], cell[2])
            # Bottom face
            f_b = bm_nib.faces.new((bot_grid[i][k + 1][0], bot_grid[i + 1][k + 1][0], bot_grid[i + 1][k][0], bot_grid[i][k][0]))
            for lp, cell in zip(f_b.loops, [bot_grid[i][k + 1], bot_grid[i + 1][k + 1], bot_grid[i + 1][k], bot_grid[i][k]]):
                lp[uv_n].uv = (cell[1], cell[2])
        # Left & right rim walls
        bm_nib.faces.new((bot_grid[i][0][0], bot_grid[i + 1][0][0], top_grid[i + 1][0][0], top_grid[i][0][0]))
        bm_nib.faces.new((top_grid[i][-1][0], top_grid[i + 1][-1][0], bot_grid[i + 1][-1][0], bot_grid[i][-1][0]))
    # Cap tip edge cleanly
    for k in range(n_arc):
        bm_nib.faces.new((top_grid[-1][k][0], bot_grid[-1][k][0], bot_grid[-1][k + 1][0], top_grid[-1][k + 1][0]))
    nib = make_mesh_obj("PropPenNib", bm_nib, smooth=True, auto_smooth_deg=48.0)

    # Slim black ribbed ebonite ink feed tucked cleanly underneath the arched 14k gold nib!
    feed_pts = [(0.24, 4.62), (0.23, 5.10), (0.19, 5.65), (0.13, 6.18), (0.06, 6.52), (0.015, 6.66)]
    pen_feed = lathe_profile("PropPenFeed", feed_pts, segs=24, center_w=(0.0, -0.09, 0.0), axis='X')

    # 3) Swiss-Horology CNC 16 mm Solid Brass Watch Spur Gear (36 chamfered involute teeth + recessed web + stepped hub!)
    bm_g = bmesh.new()
    teeth = 36
    r_root = 0.675
    r_tip = 0.805
    r_web_out = 0.595
    r_hub_out = 0.315
    r_bore = 0.165
    h_rim = 0.135     # half-thickness of toothed rim (0.27 cm total)
    h_web = 0.072     # recessed circular web half-thickness (0.063 cm deep pocket!)
    h_hub = 0.148     # proud machined central boss collar!
    n_pts = teeth * 4

    # Build radial concentric rings on top (+Y) and bottom (-Y) so gear has real 3D CNC stepped pockets & beveled teeth!
    def ring_pts(r_fn, y_val):
        verts = []
        for i in range(n_pts):
            ang = (i / n_pts) * math.tau
            phase = i % 4
            if phase == 1:
                ang += 0.015
            elif phase == 2:
                ang -= 0.015
            r = r_fn(phase)
            verts.append(bm_g.verts.new(w2b(r * math.cos(ang), y_val, r * math.sin(ang))))
        return verts

    tooth_r = lambda ph: r_tip if ph in (1, 2) else r_root
    tooth_ch = lambda ph: (r_tip - 0.025) if ph in (1, 2) else (r_root - 0.012)

    # Top profile rings (from outer toothed edge inward to inner bore)
    t_out_wall  = ring_pts(tooth_r,   h_rim - 0.025)
    t_out_cham  = ring_pts(tooth_ch,  h_rim)
    t_rim_in    = ring_pts(lambda _: r_web_out, h_rim)
    t_web_out   = ring_pts(lambda _: r_web_out - 0.03, h_web)
    t_web_in    = ring_pts(lambda _: r_hub_out + 0.03, h_web)
    t_hub_out   = ring_pts(lambda _: r_hub_out, h_hub)
    t_hub_in    = ring_pts(lambda _: r_bore + 0.028, h_hub)
    t_bore_lip  = ring_pts(lambda _: r_bore, h_hub - 0.025)

    # Bottom symmetric profile rings
    b_out_wall  = ring_pts(tooth_r,  -(h_rim - 0.025))
    b_out_cham  = ring_pts(tooth_ch, -h_rim)
    b_rim_in    = ring_pts(lambda _: r_web_out, -h_rim)
    b_web_out   = ring_pts(lambda _: r_web_out - 0.03, -h_web)
    b_web_in    = ring_pts(lambda _: r_hub_out + 0.03, -h_web)
    b_hub_out   = ring_pts(lambda _: r_hub_out, -h_hub)
    b_hub_in    = ring_pts(lambda _: r_bore + 0.028, -h_hub)
    b_bore_lip  = ring_pts(lambda _: r_bore, -(h_hub - 0.025))

    def stitch(r0, r1, flip=False):
        for i in range(n_pts):
            ni = (i + 1) % n_pts
            bm_g.faces.new((r0[i], r0[ni], r1[ni], r1[i]) if not flip else (r0[ni], r0[i], r1[i], r1[ni]))

    # Outer toothed perimeter wall & inner bore wall
    stitch(b_out_wall, t_out_wall, flip=False)
    stitch(t_bore_lip, b_bore_lip, flip=False)
    # Top stepped CNC profile
    top_chain = [t_out_wall, t_out_cham, t_rim_in, t_web_out, t_web_in, t_hub_out, t_hub_in, t_bore_lip]
    for k in range(len(top_chain) - 1):
        stitch(top_chain[k], top_chain[k + 1], flip=False)
    # Bottom stepped CNC profile
    bot_chain = [b_out_wall, b_out_cham, b_rim_in, b_web_out, b_web_in, b_hub_out, b_hub_in, b_bore_lip]
    for k in range(len(bot_chain) - 1):
        stitch(bot_chain[k], bot_chain[k + 1], flip=True)

    gear = make_mesh_obj("PropSpurGear", bm_g, smooth=True, auto_smooth_deg=36.0)
    # Radial planar top-down UVs so concentric lathe turning brushes look real!
    me_g = gear.data
    uv_g = me_g.uv_layers.new(name="UVMap")
    for poly in me_g.polygons:
        for li in poly.loop_indices:
            co = me_g.vertices[me_g.loops[li].vertex_index].co
            uv_g.data[li].uv = (0.5 + co.x * 0.6, 0.5 + co.y * 0.6)

    return [sphere, pen_ebonite, pen_brass, pen_sec, nib, pen_feed, gear]


def build_m1_hand_silhouette(ped_x=-11.6, ped_z=0.0):
    """Minimal stand-in group kept for API compatibility (hidden at runtime by M2+ CAD hand)."""
    return [make_beveled_box("M1StandInCarapace", (1.0, 1.0, 1.0), (ped_x, 11.4, ped_z), bevel=0.05)]


def build_twilight_workshop():
    """
    Rich layered out-of-focus twilight metrology workshop matching A1/C1/D1/E1 bokeh depth:
      - Angled skylight dormer with structural mullions & soft twilight cool wash
      - Detailed bench oscilloscope w/ bezel, knobs, BNC connectors, green CRT trace & warm amber bokeh orbs
      - Articulated spring-arm architect desk lamp w/ glowing 2700 K tungsten reflector
      - Oiled walnut rear bench, dark acoustic shelving, backlit instrument indicators & mid-ground silhouettes
    """
    objs = []
    # Back & left dark studio walls
    objs.append(make_beveled_box("WorkshopBackWall", (240.0, 130.0, 2.0), (0.0, 44.0, -78.0), bevel=0.0, uv_scale=0.05))
    objs.append(make_beveled_box("WorkshopLeftWall", (2.0, 130.0, 150.0), (-66.0, 44.0, -16.0), bevel=0.0, uv_scale=0.05))

    # Sloped upper-right skylight dormer soffit + crisp structural window mullions
    # Dormer soffit as a real sloped ceiling: its low end lands on the skylight frame at the mullion (x 27, y ~36) and
    # it runs back to the wall, instead of a plank floating down to bench height (11 Dec environment round 2).
    objs.append(make_beveled_box("WorkshopSkylightSlope", (34.0, 2.4, 30.0), (15.5, 47.5, -63.0), rot_euler_w=(0.0, 0.0, -0.82), bevel=0.22, uv_scale=0.05))
    objs.append(make_beveled_box("WorkshopSkylightMullionA", (1.4, 28.0, 1.4), (27.0, 25.0, -68.5), bevel=0.08, uv_scale=0.1))
    objs.append(make_beveled_box("WorkshopSkylightMullionB", (54.0, 1.4, 1.4), (38.0, 22.0, -68.5), bevel=0.08, uv_scale=0.1))
    objs.append(make_beveled_box("WorkshopSkylightPane", (56.0, 28.0, 0.8), (38.0, 25.0, -71.0), bevel=0.0, uv_scale=0.05))
    objs.append(make_beveled_box("WorkshopLitWall", (48.0, 19.0, 1.0), (26.0, 12.5, -73.0), bevel=0.0, uv_scale=0.05))

    # Rear oiled-walnut workbench + modular dark shelving & precision tool rack silhouettes
    objs.append(make_beveled_box("WorkshopRearBench", (140.0, 2.6, 34.0), (14.0, 5.2, -55.0), bevel=0.18, uv_scale=0.08))
    objs.append(make_beveled_box("WorkshopCabinet", (36.0, 28.0, 22.0), (43.0, 16.5, -61.0), bevel=0.22, uv_scale=0.08))
    # Rear acoustic slat / drawer stack left-center for richer dark bokeh structure
    objs.append(make_beveled_box("WorkshopCabinetL", (24.0, 22.0, 18.0), (-26.0, 14.0, -60.0), bevel=0.2, uv_scale=0.08))
    objs.append(make_beveled_box("WorkshopShelf", (64.0, 1.4, 14.0), (10.0, 22.5, -67.0), bevel=0.1, uv_scale=0.08))

    # --- detail that holds up when the lens is sharp (bokeh 0) ---
    # Right cabinet (x 25..61, y 2.5..30.5, front face z = -50): drawer bank left, tall door right, shadow gaps,
    # brushed stainless bar pulls.
    fz = -50.0
    for i, (cy, h) in enumerate([(26.2, 7.2), (18.8, 7.2), (10.6, 8.8), (4.4, 3.0)]):
        objs.append(make_beveled_box(f"WorkshopCabinetDrawer_{i}", (16.4, h - 0.5, 0.7), (33.6, cy, fz + 0.35), bevel=0.12, uv_scale=0.08))
        if h > 4:
            objs.append(make_beveled_box(f"WorkshopPull_D{i}", (6.0, 0.36, 0.42), (33.6, cy + h / 2 - 1.6, fz + 1.05), bevel=0.1, uv_scale=0.2))
    objs.append(make_beveled_box("WorkshopCabinetDoor_0", (17.6, 26.4, 0.7), (51.6, 16.5, fz + 0.35), bevel=0.12, uv_scale=0.08))
    objs.append(make_beveled_box("WorkshopPull_Door", (0.36, 9.0, 0.42), (43.8, 19.0, fz + 1.05), bevel=0.1, uv_scale=0.2))
    # Left cabinet (x -38..-14, y 3..25, face z = -51): four-drawer tool chest.
    for i in range(4):
        cy = 4.0 + 2.6 + i * 5.2
        objs.append(make_beveled_box(f"WorkshopCabinetLDrawer_{i}", (22.6, 4.7, 0.6), (-26.0, cy, -50.7), bevel=0.1, uv_scale=0.08))
        objs.append(make_beveled_box(f"WorkshopPull_L{i}", (8.0, 0.32, 0.4), (-26.0, cy + 1.2, -50.05), bevel=0.09, uv_scale=0.2))
    # Shelf brackets and a few metrology things on the shelf (top at y 23.2, z -74..-60).
    for i, bx in enumerate([-18.0, 10.0, 38.0]):
        objs.append(make_beveled_box(f"WorkshopBracket_{i}", (0.8, 6.0, 0.8), (bx, 19.0, -73.2), bevel=0.1, uv_scale=0.2))
        objs.append(make_beveled_box(f"WorkshopBracketArm_{i}", (0.8, 0.8, 12.0), (bx, 21.4, -67.2), rot_euler_w=(0.0, 0.0, 0.0), bevel=0.1, uv_scale=0.2))
    for i, (cx, w, h, d) in enumerate([(-14.0, 16.0, 6.5, 10.0), (4.0, 12.0, 4.8, 9.0)]):
        objs.append(make_beveled_box(f"WorkshopCase_{i}", (w, h, d), (cx, 23.2 + h / 2, -67.0), bevel=0.35, uv_scale=0.08))
        objs.append(make_beveled_box(f"WorkshopCaseSeam_{i}", (w + 0.08, 0.18, d + 0.08), (cx, 23.2 + h * 0.62, -67.0), bevel=0.04, uv_scale=0.2))
        for lx in (cx - w * 0.28, cx + w * 0.28):
            objs.append(make_beveled_box(f"WorkshopLatch_{i}_{int(lx * 10)}", (1.1, 1.2, 0.3), (lx, 23.2 + h * 0.62, -67.0 + d / 2 + 0.12), bevel=0.06, uv_scale=0.2))
    for i in range(6):
        h = [11.0, 10.2, 11.6, 9.4, 10.8, 11.2][i]
        objs.append(make_beveled_box(f"WorkshopManual_{i}", (2.2, h, 8.5), (24.0 + i * 2.35, 23.2 + h / 2, -68.5), bevel=0.15, uv_scale=0.08))
    objs.append(make_beveled_box("WorkshopGaugeCase", (12.0, 1.8, 7.0), (16.5, 24.1, -64.8), bevel=0.2, uv_scale=0.08))
    for i in range(9):
        objs.append(make_beveled_box(f"WorkshopGaugeBlock_{i}", (0.9, 0.9 + 0.25 * i, 3.0), (11.7 + i * 1.2, 25.0 + 0.12 * i, -64.8), bevel=0.05, uv_scale=0.2))
    # Back wall, left: a quiet grid of dark acoustic tiles so the wall is not a flat void when sharp.
    for ix in range(5):
        for iy in range(3):
            objs.append(make_beveled_box(f"WorkshopAcousticTile_{ix}_{iy}", (9.2, 9.2, 1.6), (-56.0 + ix * 9.8, 30.0 + iy * 9.8, -76.4), bevel=0.6, uv_scale=0.08))

    # Detailed Metrology Oscilloscope (bezel + front panel + rotary knobs + CRT screen!)
    objs.append(make_beveled_box("WorkshopScopeBody", (17.5, 10.2, 12.5), (15.5, 10.8, -52.0), rot_euler_w=(0.0, -0.14, 0.0), bevel=0.30, uv_scale=0.1))
    objs.append(make_beveled_box("WorkshopScopeBezel", (8.2, 6.0, 0.7), (12.8, 11.2, -45.7), rot_euler_w=(0.0, -0.14, 0.0), bevel=0.12, uv_scale=0.2))
    objs.append(make_beveled_box("WorkshopScopeScreen", (7.0, 4.9, 0.35), (12.8, 11.2, -45.5), rot_euler_w=(0.0, -0.14, 0.0), bevel=0.04, uv_scale=0.2))
    # Rotary encoder knobs on oscilloscope right control bank
    for ki, (kx, ky) in enumerate([(18.2, 13.0), (20.4, 13.0), (18.2, 11.2), (20.4, 11.2), (18.2, 8.6), (20.4, 8.6)]):
        objs.append(lathe_profile(f"WorkshopScopeKnob_{ki}", [(0.55, 0.0), (0.55, 0.75), (0.48, 0.85)], segs=18, center_w=(kx, ky, -45.4), axis='Z'))

    # Warm-amber bokeh lights (oscilloscope LEDs + creamy golden bokeh discs directly inside C1's 100mm telephoto frustum y∈[7..14]!)
    for i, (lx, ly, lz, rad) in enumerate([
        (17.2, 9.8, -45.2, 0.34),
        (19.1, 9.8, -45.0, 0.38),
        (21.0, 9.8, -44.8, 0.30),
        (-3.2, 9.6, -46.5, 1.85),   # large left-flank creamy golden bokeh orb right beside C1 egg pinch!
        (-7.6, 12.2, -50.0, 2.25),  # upper-left secondary golden bokeh orb
        (0.6, 7.6, -48.5, 1.35),    # lower-left delicate warm accent orb
        (11.4, 9.4, -46.5, 1.75),   # large right-flank creamy golden bokeh orb right beside C1 egg pinch!
        (15.2, 12.6, -50.5, 2.10),  # upper-right golden bokeh orb
        (28.5, 11.2, -56.0, 0.90),
    ]):
        sp_prof = [(max(0.015, rad * math.sin(k / 14 * math.pi)), -rad * math.cos(k / 14 * math.pi)) for k in range(15)]
        objs.append(lathe_profile(f"WorkshopAmberLED_{i}", sp_prof, segs=24, center_w=(lx, ly, lz), axis='Y'))

    # Articulated matte-black architect desk lamp w/ twin parallel spring arms & curved dome shade
    lamp_x, lamp_y, lamp_z = 16.8, 20.8, -48.0
    objs.append(make_beveled_box("WorkshopLampArmA", (0.42, 15.2, 0.42), (9.4, 13.5, -52.5), rot_euler_w=(0.0, 0.0, -0.52), bevel=0.06))
    objs.append(make_beveled_box("WorkshopLampArmA2", (0.30, 14.8, 0.30), (10.2, 13.1, -52.5), rot_euler_w=(0.0, 0.0, -0.52), bevel=0.05))
    objs.append(make_beveled_box("WorkshopLampArmB", (0.42, 13.0, 0.42), (12.9, 21.8, -50.2), rot_euler_w=(0.15, 0.0, -1.10), bevel=0.06))
    shade_prof = [
        (0.85, 3.1), (1.70, 2.7), (2.95, 1.65), (3.90, 0.35), (4.05, 0.0), (3.76, 0.0), (2.65, 1.48), (0.95, 2.55),
    ]
    objs.append(lathe_profile("WorkshopLampShade", shade_prof, segs=40, center_w=(lamp_x, lamp_y, lamp_z), axis='Y'))
    objs.append(lathe_profile("WorkshopLampBulb", [(0.05, 0.0), (1.95, 0.30), (2.55, 0.65), (1.50, 1.15), (0.05, 1.35)], segs=28, center_w=(lamp_x, lamp_y + 0.12, lamp_z), axis='Y'))

    return objs


def main():
    clear_scene()
    if "--skip-tex" not in __import__("sys").argv:
        generate_textures()

    ped_x, ped_z = -11.6, 0.0
    ped_r_x, ped_r_z = 21.6, 0.0
    egg_x, egg_z = 5.0, 0.6

    all_objs = []
    all_objs.extend(build_granite_breadboard_with_3d_m6())
    all_objs.extend(build_pedestal(ped_x, ped_z, prefix="Pedestal"))
    all_objs.extend(build_pedestal(ped_r_x, ped_r_z, prefix="PedestalRight"))
    all_objs.append(build_brass_egg_cradle(egg_x, egg_z))
    all_objs.append(build_hero_egg(egg_x, egg_z, y_base=1.82))
    all_objs.extend(build_vernier_calipers(17.2, -7.8, -8.0))
    all_objs.extend(build_scenario_props())
    all_objs.extend(build_m1_hand_silhouette(ped_x, ped_z))
    all_objs.extend(build_twilight_workshop())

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
    for o in all_objs:
        if o.type == 'MESH':
            ev = o.evaluated_get(deps)
            me = ev.to_mesh()
            polys += len(me.polygons)
            ev.to_mesh_clear()

    meta = {
        "scale": "1 u = 1 cm",
        "pedestalMount": [ped_x, 11.4, ped_z],
        "pedestalRightMount": [ped_r_x, 11.4, ped_r_z],
        "eggCradlePos": [egg_x, 0.0, egg_z],
        "eggCenter": [egg_x, 1.82 + 5.75 * 0.48, egg_z],
        "eggApexY": 1.82 + 5.75,
        "eggRadius": 2.16,
        "lampBulbPos": [14.5, 17.8, -47.0],
        "skylightPos": [23.0, 24.5, -50.8],
        "heroM6Bounds": [-21.0, 21.0, -11.0, 13.5],
        "meshes": len(all_objs),
        "polys": polys,
    }
    with open(OUT_META, "w") as fp:
        json.dump(meta, fp, indent=2)
    print(f"wrote {OUT_GLB}: {len(all_objs)} meshes, {polys} polys; meta {OUT_META}")


if __name__ == "__main__":
    main()
