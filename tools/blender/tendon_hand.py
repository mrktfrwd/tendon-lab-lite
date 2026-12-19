"""
TENDON LAB — AAA CAD-Grade 24-DOF MK-IV Anthropomorphic Tendon Hand Builder (Blender 4.2.9 LTS)
Modelled from the project's own turnaround sheet and scene reference frames.

Coordinate frame (Three.js Y-up centimeters, converted via w2b before export_yup=True):
  Origin (0, 0, 0) = center of forearm drive bay mounting saddle
  +X = distal (forearm -5.4..+4.2 -> wrist +4.8 -> palm +5.4..+13.4 -> fingertips +13.4..+22.6)
  +Y = dorsal (3K carbon carapace faces +Y; palmar silicone pads face -Y)
  +Z = radial (Thumb & Index side; Little finger at -Z) — exact anatomical RIGHT HAND.

Upgrades in AAA pass:
  - Curved monocoque 3K carbon-fiber dorsal carapace & cylindrical curved forearm shell w/ true rounded stadium cutouts & conformal UVs
  - Real recessed 6-lobe CNC Torx fasteners & stepped chamfered matte-anodized bearing housings
  - Two-layer zero-z-fighting distal fingertips: recessed inner bone + optical-tactile core strictly INSIDE smooth outer silicone dome
  - Sculpted 1-piece organic multi-lobed ergonomic palm cushion (thenar, hypothenar, distal cushions, central optical hollow)
  - Slotted brushed-stainless brushless capstan bells exposing gleaming wound copper coils & sapphire wrist tendon guides
  - Swaged brass tendon crimp ferrules & baked BVH vertex crevice AO (COLOR_0) on all metal/carbon assemblies
  - 1024px high-detail WebP macro textures (fine biometric silicone ridges, 8-strand Dyneema braid, copper coil albedo+normal, brushed metal normal)
"""
import json
import math
import os
import subprocess
import sys
import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
# TENDON_HAND_OUT overrides the output folder (scratch builds for comparison).
OUT_DIR = os.environ.get("TENDON_HAND_OUT") or os.path.join(ROOT, "public", "models")
TEX_DIR = os.path.join(ROOT, "public", "tex")
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")

os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(TEX_DIR, exist_ok=True)

# +1.0 = Anatomical Right Hand (+Z radial/thumb), -1.0 = Anatomical Left Hand (-Z radial/thumb)
SIDE_SIGN = 1.0


def w2b(x, y, z):
    """Convert Three.js Y-up (x, y, z) to Blender Z-up, applying true chiral reflection when SIDE_SIGN = -1."""
    return Vector((x, -z * SIDE_SIGN, y))


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_empty(name, parent=None, loc_w=(0.0, 0.0, 0.0), rot_euler_w=(0.0, 0.0, 0.0)):
    e = bpy.data.objects.new(name, None)
    e.empty_display_size = 0.4
    bpy.context.collection.objects.link(e)
    if parent is not None:
        e.parent = parent
    e.location = w2b(*loc_w)
    rx, ry, rz = rot_euler_w
    if rx != 0.0 or ry != 0.0 or rz != 0.0:
        e.rotation_euler = (rx, -rz, ry)
    return e


def add_uv_box(obj, scale=0.4):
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


def make_mesh(name, bm, parent=None, loc_w=(0.0, 0.0, 0.0), smooth=True, uv_scale=None, auto_smooth_deg=None):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    if smooth and len(me.polygons) > 0:
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
    obj = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    obj.location = w2b(*loc_w)
    if uv_scale is not None:
        add_uv_box(obj, scale=uv_scale)
    if auto_smooth_deg is not None:
        # Sharp edge split modifier for razor-crisp CNC chamfers on smooth curved shells
        mod = obj.modifiers.new("EdgeSplit", "EDGE_SPLIT")
        mod.split_angle = math.radians(auto_smooth_deg)
        mod.use_edge_angle = True
    return obj


def lathe_local(name, pts_rh, parent=None, loc_w=(0.0, 0.0, 0.0), segs=48, axis='X', cap_ends=True, auto_smooth_deg=None):
    """Revolve (radius, coord_along_axis) profile in local Y-up space into a clean manifold CAD part."""
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    arc = [0.0]
    for i in range(1, len(pts_rh)):
        arc.append(arc[-1] + math.hypot(pts_rh[i][0] - pts_rh[i - 1][0], pts_rh[i][1] - pts_rh[i - 1][1]))
    tot = max(arc[-1], 1e-5)

    rings = []
    for i, (r, h) in enumerate(pts_rh):
        rs = max(r, 1e-4)
        ring = []
        for s in range(segs):
            a = (s / segs) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            if axis == 'X':
                p = w2b(h, rs * ca, rs * sa)
            elif axis == 'Y':
                p = w2b(rs * ca, h, rs * sa)
            else:
                p = w2b(rs * ca, rs * sa, h)
            ring.append(bm.verts.new(p))
        rings.append((ring, arc[i] / tot))

    for ri in range(len(rings) - 1):
        r0, v0 = rings[ri]
        r1, v1 = rings[ri + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            u0, u1 = s / segs, (s + 1) / segs
            f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
            for lp, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
                lp[uv_layer].uv = uv

    if cap_ends:
        for idx, rev in [(0, True), (-1, False)]:
            r_end, h_end = pts_rh[idx]
            if r_end > 0.008:
                pc = w2b(h_end, 0.0, 0.0) if axis == 'X' else (w2b(0.0, h_end, 0.0) if axis == 'Y' else w2b(0.0, 0.0, h_end))
                vc = bm.verts.new(pc)
                rr = rings[idx][0]
                for s in range(segs):
                    sn = (s + 1) % segs
                    f = bm.faces.new((vc, rr[sn], rr[s]) if rev else (vc, rr[s], rr[sn]))
                    for lp in f.loops:
                        lp[uv_layer].uv = (0.5, 0.0 if rev else 1.0)
    return make_mesh(name, bm, parent=parent, loc_w=loc_w, smooth=True, auto_smooth_deg=auto_smooth_deg)


def add_bevel_box_to_bm(bm, sx, sy, sz, cx, cy, cz, bev=0.05, segs=3, rot_z=0.0, rot_y=0.0, rot_x=0.0):
    tmp = bmesh.new()
    bmesh.ops.create_cube(tmp, size=1.0)
    bmesh.ops.scale(tmp, vec=(sx, sz, sy), verts=tmp.verts)
    if bev > 0:
        bmesh.ops.bevel(tmp, geom=tmp.edges[:], offset=bev, segments=segs, affect='EDGES', clamp_overlap=True)
    m_rot = Matrix.Rotation(rot_y, 4, 'Z') @ Matrix.Rotation(rot_x, 4, 'X') @ Matrix.Rotation(-rot_z, 4, 'Y')
    m_tr = Matrix.Translation(w2b(cx, cy, cz))
    bmesh.ops.transform(tmp, matrix=m_tr @ m_rot, verts=tmp.verts)
    vmap = {v.index: bm.verts.new(v.co) for v in tmp.verts}
    for f in tmp.faces:
        try:
            bm.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    tmp.free()


def add_torx_bolt_to_bm(bm, cx, cy, cz, axis='Z', sign=1.0, radius=0.16, depth=0.10):
    """
    Precision countersunk CNC M1.4/M2 Torx fastener with REAL recessed 6-lobe star drive socket
    and chamfered flange rim (no smooth plastic silver domes!).
    """
    segs = 24  # 4 vertices per Torx lobe x 6 lobes = crisp star recess!
    tmp = bmesh.new()
    # Rings along local bolt axis h (0 = seat base, +depth = exposed outer head face)
    # Flip local extrusion sign along Z when mirroring to Left Hand so bolt heads always face OUTWARD!
    eff_sign = sign * SIDE_SIGN if axis == 'Z' else sign
    h_base = 0.0
    h_top = depth
    h_lip = depth * 0.86
    h_bot = depth * 0.14

    def make_ring(r_fn, h):
        ring = []
        for s in range(segs):
            a = (s / segs) * math.tau
            r = max(0.004, r_fn(a))
            # Local Z is bolt axis before orientation transform
            ring.append(tmp.verts.new(Vector((r * math.cos(a), r * math.sin(a), h * eff_sign))))
        return ring

    def torx_r(a, scale):
        # 6-lobe sinusoidal Torx star spline
        return radius * scale * (0.82 + 0.18 * math.cos(6.0 * a))

    rings = [
        make_ring(lambda a: radius * 0.96, h_base),
        make_ring(lambda a: radius * 1.00, h_lip),
        make_ring(lambda a: radius * 0.88, h_top),
        make_ring(lambda a: radius * 0.54, h_top),
        make_ring(lambda a: torx_r(a, 0.50), h_lip),
        make_ring(lambda a: torx_r(a, 0.46), h_bot),
    ]
    for ri in range(len(rings) - 1):
        r0, r1 = rings[ri], rings[ri + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            try:
                if eff_sign >= 0:
                    tmp.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
                else:
                    tmp.faces.new((r0[sn], r0[s], r1[s], r1[sn]))
            except ValueError:
                pass
    # Cap socket floor and underside base
    vc_bot = tmp.verts.new(Vector((0.0, 0.0, h_bot * eff_sign)))
    vc_base = tmp.verts.new(Vector((0.0, 0.0, h_base * eff_sign)))
    for s in range(segs):
        sn = (s + 1) % segs
        try:
            if eff_sign >= 0:
                tmp.faces.new((vc_bot, rings[-1][s], rings[-1][sn]))
                tmp.faces.new((vc_base, rings[0][sn], rings[0][s]))
            else:
                tmp.faces.new((vc_bot, rings[-1][sn], rings[-1][s]))
                tmp.faces.new((vc_base, rings[0][s], rings[0][sn]))
        except ValueError:
            pass

    # Orient bolt local Z onto target Three.js world axis (converted to Blender)
    # In Blender: Three.js +X -> +X, Three.js +Y -> +Z, Three.js +Z -> -Y
    if axis == 'Y':
        m_rot = Matrix.Identity(4)
    elif axis == 'Z':
        m_rot = Matrix.Rotation(math.pi / 2.0, 4, 'X')
    else:  # 'X'
        m_rot = Matrix.Rotation(math.pi / 2.0, 4, 'Y')

    bmesh.ops.transform(tmp, matrix=Matrix.Translation(w2b(cx, cy, cz)) @ m_rot, verts=tmp.verts)
    vmap = {v.index: bm.verts.new(v.co) for v in tmp.verts}
    for f in tmp.faces:
        try:
            bm.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    tmp.free()


def build_2d_rounded_rect_pts(cx, cy, hx, hy, rad, segs_corner=7):
    """Return 2D CCW polyline for a rounded rectangle / stadium slot."""
    rad = min(rad, hx * 0.96, hy * 0.96)
    pts = []
    corners = [
        (cx + hx - rad, cy + hy - rad, 0.0, math.pi * 0.5),
        (cx - hx + rad, cy + hy - rad, math.pi * 0.5, math.pi),
        (cx - hx + rad, cy - hy + rad, math.pi, math.pi * 1.5),
        (cx + hx - rad, cy - hy + rad, math.pi * 1.5, math.tau),
    ]
    for ccx, ccy, a0, a1 in corners:
        for i in range(segs_corner):
            a = a0 + (a1 - a0) * (i / segs_corner)
            pts.append((ccx + math.cos(a) * rad, ccy + math.sin(a) * rad))
    return pts


def build_curved_cutout_shell(
    name,
    outer_pts_2d,
    hole_loops_2d,
    thickness,
    bevel_w,
    map_point_fn,
    uv_scale=(0.35, 0.35),
    parent=None,
    subdiv_cuts=4,
):
    """
    Build a true Class-A CNC curved monocoque shell (carbon dorsal carapace / cylindrical forearm cage):
      1. Create exact 2D Blender Curve with outer contour + rounded stadium cutout splines
      2. Convert to manifold 2D mesh & subdivide long edges so bending onto 3D curves is silky smooth
      3. Extrude solid thickness & bevel all CNC edges cleanly
      4. Map (u, v, n_offset) -> exact 3D curved surface with continuous distortion-free conformal UVs!
    """
    curve_data = bpy.data.curves.new(name + "_Curve", type='CURVE')
    curve_data.dimensions = '2D'
    curve_data.fill_mode = 'BOTH'
    curve_data.resolution_u = 1

    def add_poly_spline(pts):
        sp = curve_data.splines.new('POLY')
        sp.points.add(len(pts) - 1)
        for i, (px, py) in enumerate(pts):
            sp.points[i].co = (px, py, 0.0, 1.0)
        sp.use_cyclic_u = True

    add_poly_spline(outer_pts_2d)
    for hole in hole_loops_2d:
        add_poly_spline(hole)

    c_obj = bpy.data.objects.new(name + "_TmpCurve", curve_data)
    bpy.context.collection.objects.link(c_obj)
    bpy.context.view_layer.objects.active = c_obj
    c_obj.select_set(True)
    bpy.ops.object.convert(target='MESH')
    c_obj = bpy.context.active_object

    bm = bmesh.new()
    bm.from_mesh(c_obj.data)
    bpy.data.objects.remove(c_obj, do_unlink=True)
    bpy.data.curves.remove(curve_data)

    # Clean duplicate verts & subdivide + beautify into uniform equilateral triangles so 3D curved bend has ZERO shading ripples!
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    for _ in range(subdiv_cuts + 2):
        long_edges = [e for e in bm.edges if e.calc_length() > 0.22]
        if not long_edges:
            break
        bmesh.ops.subdivide_edges(bm, edges=long_edges, cuts=1, use_grid_fill=False)
        bmesh.ops.triangulate(bm, faces=bm.faces[:])
        bmesh.ops.beautify_fill(bm, faces=bm.faces[:], edges=bm.edges[:], method='ANGLE')

    # Keep conformal 2D coords before extruding so UVs never break!
    # Extrude into a watertight solid slab along +Z (0 .. thickness)
    geom_ret = bmesh.ops.extrude_face_region(bm, geom=bm.faces[:])
    extruded_verts = [e for e in geom_ret["geom"] if isinstance(e, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=extruded_verts, vec=Vector((0.0, 0.0, thickness)))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Subtle CNC edge chamfer on perimeter & cutout boundaries (edges whose adjacent faces meet near 90 deg)
    if bevel_w > 0:
        sharp_edges = [
            e for e in bm.edges
            if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(42.0)
        ]
        if sharp_edges:
            bmesh.ops.bevel(
                bm,
                geom=sharp_edges,
                offset=bevel_w,
                segments=2,
                affect='EDGES',
                clamp_overlap=True,
            )

    uv_layer = bm.loops.layers.uv.verify()
    # Overwrite any auto-generated curve UVMap with clean conformal 2D (x, s) UVs before warping to 3D!
    for f in bm.faces:
        for lp in f.loops:
            co = lp.vert.co
            lp[uv_layer].uv = (co.x * uv_scale[0], co.y * uv_scale[1])

    for v in bm.verts:
        u2, v2, h2 = v.co.x, v.co.y, v.co.z
        v.co = map_point_fn(u2, v2, h2 - thickness * 0.5)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return make_mesh(name, bm, parent=parent, smooth=True, auto_smooth_deg=42.0)


# ---------------------------------------------------------------------------
# 1. Procedural Macro WebP Maps (Upgraded 1024px for 1:1 Leica Macro Clarity!)
# ---------------------------------------------------------------------------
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


def generate_hand_textures():
    rng = np.random.default_rng(20261208)
    N = 1024
    u = np.linspace(0.0, 1.0, N, endpoint=False, dtype=np.float32)
    v = np.linspace(0.0, 1.0, N, endpoint=False, dtype=np.float32)
    U, V = np.meshgrid(u, v)

    # 1) 1024px Helical 8-strand Braided Pearl-Ivory Dyneema Cable
    a1 = (U * 4.0 + V * 14.0) * math.tau
    a2 = (U * 4.0 - V * 14.0) * math.tau
    s1 = np.maximum(0.0, np.sin(a1))
    s2 = np.maximum(0.0, np.sin(a2))
    f1 = 0.09 * np.sin((U * 4.0 + V * 14.0) * math.tau * 9.0)
    f2 = 0.09 * np.sin((U * 4.0 - V * 14.0) * math.tau * 9.0)
    braid_h = np.maximum(s1 ** 0.68 + f1 * s1, s2 ** 0.68 + f2 * s2)
    crevice = np.clip(braid_h, 0.0, 1.0)
    lum = 0.44 + 0.48 * crevice
    braid_diff = np.stack([lum * 0.99, lum * 0.95, lum * 0.86], axis=2)
    braid_nor = _height_to_normal(braid_h, strength=4.2)
    _save_webp(os.path.join(TEX_DIR, "dyneema_braid_diff.webp"), braid_diff, quality=92)
    _save_webp(os.path.join(TEX_DIR, "dyneema_braid_nor.webp"), braid_nor, quality=92)

    # 2) 1024px Tightly Wound Lacquered Copper Magnet-Wire Stator Coils (Normal + Rich Crevice Albedo!)
    wire_phase = (V * 72.0 + U * 1.5) * math.tau
    wire_crown = np.sqrt(np.clip(0.5 + 0.5 * np.cos(wire_phase), 0.0, 1.0))
    bundle_var = 0.88 + 0.12 * np.sin(U * 18.0 * math.tau)
    wire_h = wire_crown * 0.86 + 0.14 * bundle_var
    copper_nor = _height_to_normal(wire_h, strength=4.6)
    c_val = (0.28 + 0.72 * (wire_crown ** 1.35)) * bundle_var
    copper_diff = np.stack([c_val * 0.96, c_val * 0.48, c_val * 0.22], axis=2)
    _save_webp(os.path.join(TEX_DIR, "copper_coil_nor.webp"), copper_nor, quality=92)
    _save_webp(os.path.join(TEX_DIR, "copper_coil_diff.webp"), copper_diff, quality=92)

    # 3) 1024px Fine Biometric Frosted Silicone Micro-Ridges (delicate Shore 00-30 ridges + frosted micro-grain, NOT wood-grain!)
    du = (U - 0.5) * 1.02
    dv = (V - 0.5) * 1.32
    ang = np.arctan2(dv, du)
    rad = np.sqrt(du * du + dv * dv) + 0.012 * np.sin(ang * 2.0 + 0.5)
    # Finer, gentler rounded ridges matching Leica 2:1 macro C1/F1!
    ridge_s = 0.5 + 0.5 * np.sin(rad * 235.0)
    ridge_h = (ridge_s ** 0.75) * 0.55
    frost = (_tile_noise(rng, N, 256) * 0.6 + rng.random((N, N)).astype(np.float32) * 0.4) * 0.12
    env = np.clip(1.0 - (rad / 0.56) ** 4, 0.0, 1.0)
    sil_nor = _height_to_normal(ridge_h * env + frost, strength=1.45)
    _save_webp(os.path.join(TEX_DIR, "silicone_ridge_nor.webp"), sil_nor, quality=92)

    # 4) 1024px Fine Lathe-Turned Brushed Metal Normal (for motor cans, brass sphere, cradle, pulleys, spur gear!)
    br1 = _tile_noise(rng, N, 64)
    br_line = np.tile(rng.random((N, 1)).astype(np.float32), (1, N)) * 0.45 + np.tile(np.sin(v * math.tau * 220.0)[:, None] * 0.25 + 0.25, (1, N))
    br_h = br_line * 0.75 + br1 * 0.25
    br_nor = _height_to_normal(br_h, strength=1.15)
    _save_webp(os.path.join(TEX_DIR, "brushed_metal_nor.webp"), br_nor, quality=92)

    print(f"generated 6 AAA 1024px hand WebP maps -> {TEX_DIR}")


# ---------------------------------------------------------------------------
# 2. CAD-Grade Sculpted Sub-Assemblies
# ---------------------------------------------------------------------------
def build_forearm_drive_bay(root):
    """
    AAA Open-Frame Cylindrical MK-IV Forearm Actuator Bay (matching B1.jpg & turnaround 1:1!):
      - Curved cylindrical 3K carbon-fiber monocoque frame w/ 4 rounded-corner CNC viewing windows & conformal UVs
      - Stepped gunmetal anodized front/rear bulkheads w/ real recessed 6-lobe Torx screws
      - 8 detailed brushless capstan rotors w/ slotted brushed-stainless outer cans revealing lacquered copper coils
      - Twin flanged matte-black anodized tensioner idlers w/ recessed Torx axle screws & standoff posts
      - Sapphire-lined carpal tendon guide ring collar at wrist junction
    """
    bay = make_empty("ForearmBay", parent=root, loc_w=(0.0, 0.0, 0.0))

    # Rear & Front machined anodized bulkheads (chamfered hollow stepped rings w/ cable pass-through channels)
    lathe_local(
        "ForearmBulkheadRear_Anodized",
        [(2.56, -5.45), (2.78, -5.32), (2.82, -5.22), (2.82, -4.55), (2.70, -4.44), (2.06, -4.44), (1.96, -4.54), (1.96, -5.34), (2.08, -5.45)],
        parent=bay, segs=64, axis='X', cap_ends=False, auto_smooth_deg=42.0,
    )
    lathe_local(
        "ForearmBulkheadFront_Anodized",
        [(2.52, 3.10), (2.74, 3.22), (2.78, 3.30), (2.78, 3.98), (2.64, 4.14), (2.05, 4.14), (1.94, 4.02), (1.94, 3.22), (2.06, 3.10)],
        parent=bay, segs=64, axis='X', cap_ends=False, auto_smooth_deg=42.0,
    )

    # Internal dark anodized stator support spine & transverse divider bulkhead between front/rear motor banks
    bm_spine = bmesh.new()
    add_bevel_box_to_bm(bm_spine, 8.0, 0.36, 4.35, -0.68, 0.0, 0.0, bev=0.06, segs=2)
    add_bevel_box_to_bm(bm_spine, 8.0, 4.35, 0.36, -0.68, 0.0, 0.0, bev=0.06, segs=2)
    add_bevel_box_to_bm(bm_spine, 0.42, 4.75, 4.75, -0.68, 0.0, 0.0, bev=0.07, segs=2)
    make_mesh("ForearmSpine_Anodized", bm_spine, parent=bay, smooth=True, uv_scale=0.35, auto_smooth_deg=42.0)

    # True Curved Cylindrical Monocoque 3K Carbon Shell w/ 4 Large Rounded CNC Viewing Windows (matches B1 1:1!)
    R_cage = 2.66
    # Build two symmetric half-shells wrapping full 360° (each spans pi rad around cylinder circumference)
    # In 2D unrolled space: x in [-4.52, +3.18], s = angle * R_cage
    for side_name, a_center in [("R", 0.0), ("U", math.pi)]:
        s_half = (math.pi * 0.495) * R_cage
        outer_2d = build_2d_rounded_rect_pts(-0.67, 0.0, 3.88, s_half, 0.16, segs_corner=5)
        # 2 large rounded stadium windows exposing the dual stacked brushless motor banks on each flank
        holes_2d = [
            build_2d_rounded_rect_pts(-2.55,  0.0, 1.48, s_half * 0.72, 0.42, segs_corner=7),
            build_2d_rounded_rect_pts( 1.22,  0.0, 1.48, s_half * 0.72, 0.42, segs_corner=7),
        ]

        def map_cyl(u_x, v_s, h_r, ac=a_center):
            ang = ac + v_s / R_cage
            r = R_cage + h_r
            return w2b(u_x, r * math.sin(ang), r * math.cos(ang))

        build_curved_cutout_shell(
            f"ForearmCage_{side_name}_Carbon",
            outer_2d,
            holes_2d,
            thickness=0.22,
            bevel_w=0.035,
            map_point_fn=map_cyl,
            uv_scale=(0.36, 0.36),
            parent=bay,
            subdiv_cuts=3,
        )

    # Real Recessed 6-Lobe Torx Fasteners around Front & Rear Bulkheads
    bm_bolts = bmesh.new()
    for x_b in [-4.68, 3.38]:
        for ang_deg in range(0, 360, 45):
            a = math.radians(ang_deg)
            by = math.sin(a) * 2.76
            bz = math.cos(a) * 2.76
            if abs(bz) >= abs(by):
                add_torx_bolt_to_bm(bm_bolts, x_b, by, bz, axis='Z', sign=1.0 if bz >= 0 else -1.0, radius=0.145, depth=0.08)
            else:
                add_torx_bolt_to_bm(bm_bolts, x_b, by, bz, axis='Y', sign=1.0 if by >= 0 else -1.0, radius=0.145, depth=0.08)
    make_mesh("ForearmBolts_Stainless", bm_bolts, parent=bay, smooth=True, uv_scale=1.0, auto_smooth_deg=45.0)

    # 8 Detailed Brushless Capstan Actuators (slotted brushed stainless bells + gleaming stacked copper coils!)
    capstan_meta = []
    cap_idx = 0
    for bank_x in [-2.58, 1.24]:
        for y_s in [1.14, -1.14]:
            for z_s in [1.14, -1.14]:
                cap_node = make_empty(f"Capstan_{cap_idx}", parent=bay, loc_w=(bank_x, y_s, z_s))
                # Brushed stainless cylindrical outer rotor bell w/ crisp stepped bevel shoulders
                lathe_local(
                    f"CapstanRotor_{cap_idx}_Brushed",
                    [
                        (0.92, -0.76), (1.03, -0.68), (1.04, -0.60), (1.04, 0.60),
                        (1.03, 0.68), (0.92, 0.76), (0.88, 0.76), (0.88, -0.76),
                    ],
                    parent=cap_node, segs=48, axis='X', cap_ends=False, auto_smooth_deg=40.0,
                )
                # Exposed multi-turn gleaming lacquered copper stator coils protruding cleanly from BOTH bell ends!
                lathe_local(
                    f"CapstanCopper_{cap_idx}_Copper",
                    [
                        (0.68, -1.26), (0.96, -1.18), (0.98, -0.75), (0.89, -0.75),
                        (0.89, 0.75), (0.98, 0.75), (0.96, 1.18), (0.68, 1.26),
                    ],
                    parent=cap_node, segs=48, axis='X', cap_ends=True,
                )
                # Dark anodized stator end-plates + grooved brass tendon capstan spool
                lathe_local(
                    f"CapstanEnd_{cap_idx}_Anodized",
                    [(0.40, -1.42), (0.84, -1.36), (0.84, -1.25), (0.40, -1.25)],
                    parent=cap_node, segs=36, axis='X', cap_ends=True, auto_smooth_deg=42.0,
                )
                lathe_local(
                    f"CapstanHub_{cap_idx}_Brass",
                    [(0.48, 1.25), (0.80, 1.29), (0.62, 1.38), (0.80, 1.47), (0.44, 1.51)],
                    parent=cap_node, segs=36, axis='X', cap_ends=True, auto_smooth_deg=42.0,
                )
                capstan_meta.append({"id": cap_idx, "pos": [bank_x, y_s, z_s * SIDE_SIGN], "radius": 0.92})
                cap_idx += 1

    # Twin matte-black anodized tensioner idler pulleys mounted on standoffs w/ real recessed 6-lobe Torx hub bolts!
    idler_meta = []
    for idx, (ix, iy, iz) in enumerate([(-2.85, -0.62, 2.76), (-2.85, 0.62, 2.76), (-2.85, -0.62, -2.76), (-2.85, 0.62, -2.76)]):
        id_node = make_empty(f"TensionIdler_{idx}", parent=bay, loc_w=(ix, iy, iz))
        sign_z = 1.0 if iz > 0 else -1.0
        # Stainless standoff collar
        lathe_local(
            f"IdlerPost_{idx}_Brushed",
            [(0.28, -0.42 * sign_z), (0.30, -0.18 * sign_z)],
            parent=id_node, segs=24, axis='Z', cap_ends=True,
        )
        # Flanged deep V-groove matte-anodized pulley wheel
        lathe_local(
            f"IdlerWheel_{idx}_Anodized",
            [
                (0.54, -0.20 * sign_z), (0.68, -0.15 * sign_z), (0.68, -0.09 * sign_z),
                (0.45, 0.0),
                (0.68, 0.09 * sign_z), (0.68, 0.16 * sign_z), (0.58, 0.22 * sign_z),
                (0.32, 0.22 * sign_z), (0.30, 0.16 * sign_z),
            ],
            parent=id_node, segs=44, axis='Z', cap_ends=True, auto_smooth_deg=40.0,
        )
        # Real recessed 6-lobe Torx axle screw seated inside the pulley counterbore!
        bm_ib = bmesh.new()
        add_torx_bolt_to_bm(bm_ib, 0.0, 0.0, 0.15 * sign_z, axis='Z', sign=sign_z, radius=0.25, depth=0.10)
        make_mesh(f"IdlerBolt_{idx}_Stainless", bm_ib, parent=id_node, smooth=True, uv_scale=1.0, auto_smooth_deg=45.0)
        idler_meta.append({"id": idx, "pos": [ix, iy, iz * SIDE_SIGN], "radius": 0.49})

    # Titanium wrist retinaculum housing + sapphire/ceramic cable fairlead grommets on front bulkhead face!
    lathe_local(
        "WristRetinaculum_Titanium",
        [(1.94, 4.02), (2.20, 4.18), (2.16, 4.62), (1.88, 4.76), (1.60, 4.76), (1.56, 4.02)],
        parent=bay, segs=56, axis='X', cap_ends=False, auto_smooth_deg=42.0,
    )
    # 8 sapphire-lined fairlead guide rings encircling the dorsal/palmar tendon exit channels
    bm_sap = bmesh.new()
    for fy in [1.46, -1.04]:
        for fz in [-1.55, -0.55, 0.55, 1.55]:
            tmp = bmesh.new()
            bmesh.ops.create_cone(tmp, cap_ends=False, segments=20, radius1=0.22, radius2=0.22, depth=0.32)
            m_rot = Matrix.Rotation(math.pi / 2.0, 4, 'Y')
            bmesh.ops.transform(tmp, matrix=Matrix.Translation(w2b(4.12, fy, fz)) @ m_rot, verts=tmp.verts)
            vmap = {v.index: bm_sap.verts.new(v.co) for v in tmp.verts}
            for f in tmp.faces:
                try:
                    bm_sap.faces.new([vmap[v.index] for v in f.verts])
                except ValueError:
                    pass
            tmp.free()
    make_mesh("WristFairleads_Sapphire", bm_sap, parent=bay, smooth=True, uv_scale=1.0)
    return bay, capstan_meta, idler_meta


def build_wrist_and_palm(bay):
    """
    2-DOF universal gimbal wrist + Titanium metacarpal chassis + True Curved Monocoque 3K Carbon Dorsal Carapace
    (with 3 rounded CNC stadium windows!) + Unified Sculpted Anatomical Smoked-Amber Silicone Palm Cushion.
    """
    wrist_flex = make_empty("WristFlex", parent=bay, loc_w=(5.15, 0.0, 0.0))
    lathe_local(
        "WristGimbal_Titanium",
        [(1.22, -0.68), (1.50, -0.45), (1.54, 0.45), (1.32, 0.68)],
        parent=wrist_flex, segs=44, axis='X', cap_ends=True, auto_smooth_deg=42.0,
    )
    for side, sz in [("R", 1.62), ("U", -1.62)]:
        sgn = 1.0 if sz > 0 else -1.0
        lathe_local(
            f"WristCap_{side}_Anodized",
            [(0.58, sz - 0.16 * sgn), (0.68, sz - 0.06 * sgn), (0.68, sz + 0.08 * sgn), (0.60, sz + 0.16 * sgn), (0.34, sz + 0.16 * sgn), (0.34, sz + 0.08 * sgn)],
            parent=wrist_flex, segs=36, axis='Z', auto_smooth_deg=40.0,
        )
        bm_wb = bmesh.new()
        add_torx_bolt_to_bm(bm_wb, 0.0, 0.0, sz + 0.09 * sgn, axis='Z', sign=sgn, radius=0.28, depth=0.11)
        make_mesh(f"WristBolt_{side}_Stainless", bm_wb, parent=wrist_flex, smooth=True, uv_scale=1.0, auto_smooth_deg=45.0)

    wrist_dev = make_empty("WristDev", parent=wrist_flex, loc_w=(0.75, 0.0, 0.0))
    palm = make_empty("PalmRoot", parent=wrist_dev, loc_w=(0.35, 0.0, 0.0))

    # Internal sculpted CNC Grade-5 titanium metacarpal chassis struts
    bm_frame = bmesh.new()
    # Heel block: dark anodized like the turnaround's lower palm rim, so it recedes under the silicone heel.
    bm_heel = bmesh.new()
    add_bevel_box_to_bm(bm_heel, 2.1, 1.85, 5.1, 1.15, -0.05, 0.0, bev=0.24, segs=3)
    make_mesh("PalmHeel_Anodized", bm_heel, parent=palm, smooth=True, uv_scale=0.35, auto_smooth_deg=45.0)
    meta_z = [2.60, 0.85, -0.92, -2.55]
    meta_len = [7.05, 7.35, 6.95, 6.35]
    for mz, mlen in zip(meta_z, meta_len):
        add_bevel_box_to_bm(bm_frame, mlen, 0.78, 0.62, 0.85 + mlen * 0.45, -0.14, mz * 0.92, bev=0.15, segs=3)
    add_bevel_box_to_bm(bm_frame, 1.05, 0.98, 6.0, 6.72, -0.04, 0.0, bev=0.20, segs=3)
    make_mesh("PalmChassis_Titanium", bm_frame, parent=palm, smooth=True, uv_scale=0.35, auto_smooth_deg=45.0)

    # True Sculpted Curved Monocoque 3K Carbon-Fiber Dorsal Carapace (matches hand_turnaround_v1.jpg & E1.jpg 1:1!)
    # Smoothly tapered anatomical shield with rounded corners and 3 rounded-stadium tendon viewing cutouts!
    outer_car = [
        (0.55, -2.45), (0.75, -2.75), (1.35, -3.05),
        (6.05, -3.45), (6.95, -3.35), (7.38, -2.85),
        (7.42,  2.85), (6.98,  3.42), (6.05,  3.52),
        (1.35,  3.12), (0.75,  2.82), (0.55,  2.50),
    ]
    # Smooth out outer carapace contour with subdivision corners
    def round_poly(pts, passes=2):
        cur = list(pts)
        for _ in range(passes):
            nxt = []
            n = len(cur)
            for i in range(n):
                p0 = cur[i]
                p1 = cur[(i + 1) % n]
                nxt.append((p0[0] * 0.75 + p1[0] * 0.25, p0[1] * 0.75 + p1[1] * 0.25))
                nxt.append((p0[0] * 0.25 + p1[0] * 0.75, p0[1] * 0.25 + p1[1] * 0.75))
            cur = nxt
        return cur

    outer_smooth = round_poly(outer_car, passes=2)
    # 3 crisp rounded stadium cutaway windows exposing the titanium metacarpals & pearl-ivory tendons!
    holes_car = [
        build_2d_rounded_rect_pts(4.15,  1.88, 1.72, 0.56, 0.44, segs_corner=7),
        build_2d_rounded_rect_pts(4.22,  0.00, 1.82, 0.60, 0.46, segs_corner=7),
        build_2d_rounded_rect_pts(4.05, -1.86, 1.66, 0.54, 0.42, segs_corner=7),
    ]

    def map_carapace(ux, vz, hn):
        # Natural transverse dorsal arch + graceful downward wrap on the radial/ulnar flanks!
        t_x = max(0.0, min(1.0, (ux - 0.55) / 6.9))
        # Slightly curved longitudinal dome + transverse metacarpal arch
        z_abs = abs(vz)
        arch_drop = 0.048 * (z_abs ** 2.15)
        flank_wrap = max(0.0, z_abs - 2.65) ** 1.65 * 0.68
        y_surf = 1.24 + 0.10 * math.sin(t_x * math.pi) - arch_drop - flank_wrap
        # Approximate outward normal for uniform thickness offset
        slope_z = -(0.048 * 2.15 * (max(z_abs, 1e-4) ** 1.15) + (0.68 * 1.65 * (max(z_abs - 2.65, 0.0) ** 0.65) if z_abs > 2.65 else 0.0)) * (1.0 if vz >= 0 else -1.0)
        n_y = 1.0
        n_z = -slope_z
        inv = 1.0 / math.hypot(n_y, n_z)
        return w2b(ux, y_surf + hn * n_y * inv, vz + hn * n_z * inv)

    build_curved_cutout_shell(
        "PalmCarapace_Carbon",
        outer_smooth,
        holes_car,
        thickness=0.26,
        bevel_w=0.04,
        map_point_fn=map_carapace,
        uv_scale=(0.38, 0.38),
        parent=palm,
        subdiv_cuts=3,
    )

    # Real Countersunk 6-Lobe Torx Bolts seated cleanly on the curved dorsal carbon carapace!
    bm_pbolts = bmesh.new()
    for bx, bz in [(6.78, 2.72), (6.82, 0.92), (6.80, -0.92), (6.62, -2.62), (1.38, 2.18), (1.38, -2.18)]:
        p_surf = map_carapace(bx, bz, 0.14)
        # Convert back from Blender to pre-w2b Three.js coords for bolt helper (accounting for SIDE_SIGN!)
        add_torx_bolt_to_bm(bm_pbolts, p_surf.x, p_surf.z, -p_surf.y * SIDE_SIGN, axis='Y', sign=1.0, radius=0.18, depth=0.09)
    make_mesh("PalmCarapaceBolts_Stainless", bm_pbolts, parent=palm, smooth=True, uv_scale=1.0, auto_smooth_deg=45.0)

    # Contoured watertight dark-anodized palmar housing backing plate (follows organic palm contour, zero boxy edges!)
    bm_pplate = bmesh.new()
    nu_p, nv_p = 44, 10
    p_rings = []
    for iv in range(nv_p + 1):
        tv = iv / nv_p  # 0 = dorsal anchor inside palm chassis, 1 = curved palmar lip seat
        ly = -0.32 - tv * 0.50
        r_shrink = 1.0 - 0.06 * (tv ** 2)
        ring = []
        for iu in range(nu_p):
            th = (iu / nu_p) * math.tau
            ct, st = math.cos(th), math.sin(th)
            # Anatomical tapered palmar footprint (slightly wider at knuckles x=6.7, narrower at wrist x=0.9)
            sx = math.copysign(abs(ct) ** 0.78, ct)
            sz = math.copysign(abs(st) ** 0.78, st)
            px = 3.72 + sx * 3.16 * r_shrink
            width_z = (2.80 + 0.32 * (sx * 0.5 + 0.5)) * r_shrink
            pz = sz * width_z
            ring.append(bm_pplate.verts.new(w2b(px, ly, pz)))
        p_rings.append(ring)
    for iv in range(nv_p):
        for iu in range(nu_p):
            iun = (iu + 1) % nu_p
            bm_pplate.faces.new((p_rings[iv][iu], p_rings[iv][iun], p_rings[iv + 1][iun], p_rings[iv + 1][iu]))
    for idx, rev, cy in [(0, True, -0.32), (-1, False, -0.82)]:
        vc = bm_pplate.verts.new(w2b(3.72, cy, 0.0))
        rr = p_rings[idx]
        for iu in range(nu_p):
            iun = (iu + 1) % nu_p
            bm_pplate.faces.new((vc, rr[iun], rr[iu]) if rev else (vc, rr[iu], rr[iun]))
    make_mesh("PalmPlate_Anodized", bm_pplate, parent=palm, smooth=True, uv_scale=0.35, auto_smooth_deg=42.0)

    # Flush recessed Torx screws on palmar heel
    bm_palmb = bmesh.new()
    for bx, bz in [(1.12, 1.95), (1.12, -1.95), (6.55, 2.25), (6.55, -2.25)]:
        add_torx_bolt_to_bm(bm_palmb, bx, -0.82, bz, axis='Y', sign=-1.0, radius=0.14, depth=0.07)
    make_mesh("PalmPlateBolts_Stainless", bm_palmb, parent=palm, smooth=True, uv_scale=1.0, auto_smooth_deg=45.0)

    # Unified Sculpted Anatomical Smoked-Amber Silicone Palm Cushion (matches hand_turnaround_v1.jpg & D1.jpg 1:1!)
    # Single continuous plump ergonomic pad with thenar mound, hypothenar heel, 3 distal cushions & recessed center dot-hollow!
    bm_palm = bmesh.new()
    uv_l = bm_palm.loops.layers.uv.new("UVMap")
    nx_g, nz_g = 44, 44

    def palm_contour_sdf(lx, lz):
        # Smooth anatomical palm silhouette in local (x in 1.0..6.7, z in -2.95..+2.95)
        u_x = (lx - 3.85) / 2.82
        w_z = 2.52 + 0.36 * max(-1.0, min(1.0, u_x))
        u_z = lz / w_z
        return (abs(u_x) ** 2.6 + abs(u_z) ** 2.6) ** (1.0 / 2.6)

    def palm_cushion_height(lx, lz):
        # Anatomical Gaussian cushion elevations (protruding in -Y palmar direction)
        g = lambda x0, z0, sx, sz: math.exp(-(((lx - x0) / sx) ** 2 + ((lz - z0) / sz) ** 2))
        thenar = 0.46 * g(2.45,  1.62, 1.45, 1.12)      # plump thumb base muscle cushion
        hypo   = 0.40 * g(2.65, -1.68, 1.55, 1.02)      # heel/ulnar cushion
        dist_r = 0.36 * g(5.68,  1.72, 0.92, 0.92)      # distal index pad
        dist_m = 0.35 * g(5.82,  0.02, 0.92, 0.95)      # distal middle pad
        dist_u = 0.33 * g(5.58, -1.65, 0.88, 0.90)      # distal ring/little pad
        base   = 0.16
        heel   = 0.20 * g(1.05, 0.0, 0.95, 2.4)         # keeps the heel thick where it now covers the chassis block
        # Subtle recessed palmar hollow in the middle (where optical-tactile dot array sits!)
        hollow = -0.10 * g(3.95, 0.0, 1.18, 1.12)
        # Moulded creases (hand_turnaround_v1.jpg palm view): slanted distal palmar crease, grooves between the three
        # finger-base pads, and the thenar crease curving round the thumb mound.
        crease = lambda d, w: math.exp(-(d / w) ** 2)
        fade = lambda a, b, x: max(0.0, min(1.0, (x - a) / (b - a)))
        distal = 0.11 * crease(lx - (4.80 + 0.22 * lz / 2.6), 0.20) * (1.0 - fade(2.3, 2.9, abs(lz)))
        between = 0.09 * (crease(lz - 0.86, 0.17) + crease(lz + 0.84, 0.17)) * fade(4.95, 5.45, lx)
        r_th = math.hypot((lx - 2.45) / 1.45, (lz - 1.62) / 1.12)
        thenar_c = 0.08 * crease(r_th - 1.08, 0.13) * fade(1.0, 2.2, lx) * (1.0 - fade(4.6, 5.1, lx))
        return max(0.06, base + thenar + hypo + dist_r + dist_m + dist_u + heel + hollow - distal - between - thenar_c)

    # Polar-grid superellipse cushion mesh so perimeter is silky smooth and embeds solidly into anodized housing!
    nu_c, nv_c = 64, 24
    c_grid = []
    for iv in range(nv_c + 1):
        tv = iv / nv_c  # 0 = buried anchor inside anodized housing -> 0.22 = bezel rim -> 1.0 = center
        ring = []
        if tv < 0.22:
            r_sc = 1.0
            skirt = (1.0 - tv / 0.22) * 0.28
            dom_k = 0.0
        else:
            u_d = (tv - 0.22) / 0.78  # 0 at rim, 1 near center (stop at r_sc=0.045 so center cap has zero pole pinch!)
            r_sc = max(0.045, math.cos(u_d * math.pi * 0.5))
            skirt = 0.0
            dom_k = math.sin(u_d * math.pi * 0.5) ** 0.55
        for iu in range(nu_c):
            th = (iu / nu_c) * math.tau
            ct, st = math.cos(th), math.sin(th)
            sx = math.copysign(abs(ct) ** 0.76, ct) * r_sc
            sz = math.copysign(abs(st) ** 0.76, st) * r_sc
            lx = 3.72 + sx * 3.02
            w_z = 2.66 + 0.26 * max(-1.0, min(1.0, sx))
            lz = sz * w_z
            h_anat = palm_cushion_height(lx, lz)
            ly = -0.78 + skirt - dom_k * h_anat
            u_uv = 0.5 + (lz / 6.2)
            v_uv = 0.5 + ((lx - 3.72) / 6.2)
            ring.append((bm_palm.verts.new(w2b(lx, ly, lz)), u_uv, v_uv))
        c_grid.append(ring)

    for iv in range(nv_c):
        for iu in range(nu_c):
            iun = (iu + 1) % nu_c
            v00, u00, w00 = c_grid[iv][iu]
            v10, u10, w10 = c_grid[iv][iun]
            v11, u11, w11 = c_grid[iv + 1][iun]
            v01, u01, w01 = c_grid[iv + 1][iu]
            try:
                f = bm_palm.faces.new((v00, v10, v11, v01))
                for lp, uv in zip(f.loops, [(u00, w00), (u10, w10), (u11, w11), (u01, w01)]):
                    lp[uv_l].uv = uv
            except ValueError:
                pass
    vc_ctr = bm_palm.verts.new(w2b(3.72, -0.78 - palm_cushion_height(3.72, 0.0), 0.0))
    for iu in range(nu_c):
        iun = (iu + 1) % nu_c
        try:
            f = bm_palm.faces.new((c_grid[-1][iu][0], c_grid[-1][iun][0], vc_ctr))
            for lp in f.loops:
                lp[uv_l].uv = (0.5, 0.5)
        except ValueError:
            pass
    make_mesh("PalmPadUnified_Silicone", bm_palm, parent=palm, smooth=True)

    # Articulated 1-DOF Palm Cupping Arch (Ring & Little metacarpals)
    palm_cup = make_empty("PalmCupArch", parent=palm, loc_w=(0.0, 0.0, -1.2))
    return wrist_flex, wrist_dev, palm, palm_cup


def build_phalanx_titanium(name, length, r_prox, r_dist, parent, has_dorsal_slot=True):
    """
    Sculpted waisted Grade-5 bead-blasted titanium phalanx (higher smoothness + CNC lateral bevel facets + clevis ears):
      - Smooth organic hourglass barrel with crisp dorsal tendon channel & sculpted side flutes
      - Runs along local +X from x = 0.0 to x = length
    """
    bm = bmesh.new()
    segs_r = 40
    stations = [
        (0.05, 0.92, 0.95),
        (0.14, 1.03, 1.05),
        (0.26, 0.91, 0.94),
        (0.42, 0.80, 0.85),
        (0.56, 0.79, 0.84),
        (0.72, 0.86, 0.90),
        (0.85, 1.00, 1.02),
        (0.95, 0.91, 0.94),
    ]
    rings = []
    for t, sy, sz in stations:
        x = t * length
        r_base = r_prox * (1.0 - t) + r_dist * t
        ry = r_base * sy * 0.94
        rz = r_base * sz * 1.03
        ring = []
        for s in range(segs_r):
            a = (s / segs_r) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            # Subtle CNC flat side chamfer sculpting & recessed dorsal tendon guide channel
            y = ry * ca
            z = rz * sa
            if has_dorsal_slot and ca > 0.68 and 0.16 < t < 0.84:
                y -= 0.11 * r_base * ((ca - 0.68) / 0.32) ** 1.3
            if abs(sa) > 0.78 and 0.22 < t < 0.78:
                z *= 0.96
            ring.append(bm.verts.new(w2b(x, y, z)))
        rings.append(ring)

    for ri in range(len(rings) - 1):
        r0, r1 = rings[ri], rings[ri + 1]
        for s in range(segs_r):
            sn = (s + 1) % segs_r
            bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    for idx, rev in [(0, True), (-1, False)]:
        t = stations[idx][0]
        vc = bm.verts.new(w2b(t * length, 0.0, 0.0))
        rr = rings[idx]
        for s in range(segs_r):
            sn = (s + 1) % segs_r
            bm.faces.new((vc, rr[sn], rr[s]) if rev else (vc, rr[s], rr[sn]))

    # Twin CNC clevis fork ears cradling the distal brass pulley with clean bevels
    ear_z = r_dist * 0.86
    add_bevel_box_to_bm(bm, r_dist * 1.18, r_dist * 1.38, r_dist * 0.32, length * 0.96, 0.0, ear_z, bev=0.055, segs=3)
    add_bevel_box_to_bm(bm, r_dist * 1.18, r_dist * 1.38, r_dist * 0.32, length * 0.96, 0.0, -ear_z, bev=0.055, segs=3)

    return make_mesh(name, bm, parent=parent, smooth=True, uv_scale=0.48, auto_smooth_deg=50.0)


def build_knuckle_joint_hardware(prefix, radius, parent):
    """
    Signature MK-IV articulated knuckle joint assembly centered at local (0, 0, 0), axis = Z:
      - Finely grooved satin-brass central tendon pulley drum (with crisp cheek chamfers!)
      - Twin stepped matte-black anodized bearing housing caps w/ recessed counterbore wells
      - Real recessed 6-lobe CNC Torx stainless pivot bolts seated cleanly inside each well!
    """
    w_half = radius * 0.44
    r_flange = radius * 0.97
    r_groove = radius * 0.72
    lathe_local(
        f"{prefix}_Pulley_Brass",
        [
            (r_groove * 0.48, -w_half),
            (r_flange * 0.94, -w_half),
            (r_flange, -w_half * 0.88),
            (r_flange, -w_half * 0.60),
            (r_groove, -w_half * 0.38),
            (r_groove,  w_half * 0.38),
            (r_flange,  w_half * 0.60),
            (r_flange,  w_half * 0.88),
            (r_flange * 0.94, w_half),
            (r_groove * 0.48, w_half),
        ],
        parent=parent, segs=40, axis='Z', cap_ends=True, auto_smooth_deg=42.0,
    )
    cap_z = radius * 1.05
    for side, sz in [("R", cap_z), ("U", -cap_z)]:
        sgn = 1.0 if sz > 0 else -1.0
        # Stepped matte-anodized bearing housing w/ recessed counterbore pocket for Torx screw
        lathe_local(
            f"{prefix}_Cap{side}_Anodized",
            [
                (radius * 0.68, sz - 0.14 * sgn),
                (radius * 0.85, sz - 0.05 * sgn),
                (radius * 0.85, sz + 0.09 * sgn),
                (radius * 0.75, sz + 0.16 * sgn),
                (radius * 0.44, sz + 0.16 * sgn),
                (radius * 0.42, sz + 0.08 * sgn),
            ],
            parent=parent, segs=36, axis='Z', cap_ends=True, auto_smooth_deg=40.0,
        )
        # Real 6-lobe recessed CNC Torx pivot screw seated cleanly inside the counterbore!
        bm_kb = bmesh.new()
        add_torx_bolt_to_bm(bm_kb, 0.0, 0.0, sz + 0.09 * sgn, axis='Z', sign=sgn, radius=radius * 0.38, depth=0.11)
        make_mesh(f"{prefix}_Bolt{side}_Stainless", bm_kb, parent=parent, smooth=True, uv_scale=1.0, auto_smooth_deg=45.0)


def build_distal_fingertip(fname, length, radius, parent):
    """
    AAA Two-Layer Zero-Z-Fighting Hero Distal Phalanx Assembly:
      1. Solid CNC Bead-Blasted Titanium Proximal Body + Stepped Dorsal Fingernail Shield (`TipHood_<fname>_Titanium`):
         Sits cleanly OUTSIDE the silicone sleeve on the dorsal +Y side (zero coplanar intersection or jagged stair-steps!).
      2. Recessed Inner Distal Bone Core + Palmar Optical-Tactile Dot Carrier (`TipCore_<fname>_TipCore`):
         Sits strictly INSIDE the translucent frosted silicone dome (`r = 0.56*R`), creating the exact dark internal core
         silhouette & recessed LED emitter seen through the smoked-amber gel in C1 & F1!
      3. Continuous Smooth Translucent Frosted Silicone Fingertip Dome (`TipPad_<fname>_Silicone`):
         High-res plump capsule dome (`48 x 32`) seated cleanly under the stepped titanium collar with distortion-free
         conformal palmar UVs so biometric fingerprint ridges & internal micro-dot matrix render razor-sharp!
    """
    segs = 44

    # 1) Titanium proximal body (x = 0.04L .. 0.36L) + sleek stepped dorsal fingernail hood (x = 0.36L .. 0.76L, strictly outside silicone!)
    bm_hood = bmesh.new()
    # Proximal collar section cleanly enclosing the DIP distal stem
    prox_st = [
        (0.04, 0.94, 0.90, 0.95),
        (0.15, 1.04, 0.98, 1.05),
        (0.28, 1.05, 0.94, 1.05),
        (0.36, 1.04, 0.78, 1.03),
    ]
    rings = []
    for tf, ryd, ryp, rzf in prox_st:
        x = tf * length
        ring = []
        for s in range(segs):
            a = (s / segs) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            ry = radius * (ryd if ca >= 0 else ryp)
            rz = radius * rzf
            ring.append(bm_hood.verts.new(w2b(x, ry * ca, rz * sa)))
        rings.append(ring)

    # Dorsal fingernail shield sweeps gracefully distally ONLY on +Y dorsal arc (r = 1.05*R clearly outside silicone r = 0.96*R!),
    # smoothly blending via C1 smoothstep around ca = 0 into the inner collar seat (zero sharp corner horn & zero z-fighting!)
    for u in [0.22, 0.48, 0.76, 1.0]:
        ring = []
        for s in range(segs):
            a = (s / segs) * math.tau
            ca, sa = math.cos(a), math.sin(a)
            dors_k = max(0.0, (ca + 0.14) / 1.14) ** 1.5
            x = length * (0.36 + u * (0.36 * dors_k + 0.02))
            # Smooth C1 blend from dorsal wrap (1.05*R) to tucked palmar seat (0.64*R) over ca in [-0.28..+0.28]
            t_bl = max(0.0, min(1.0, (ca + 0.28) / 0.56))
            s_bl = t_bl * t_bl * (3.0 - 2.0 * t_bl)
            r_out = radius * (1.05 - 0.11 * (u ** 1.65))
            r_in = radius * (0.74 - 0.16 * u)
            ry = (r_out * 1.02) * s_bl + (r_in * 0.86) * (1.0 - s_bl)
            rz = (r_out * 1.02) * s_bl + (r_in * 0.92) * (1.0 - s_bl)
            ring.append(bm_hood.verts.new(w2b(x, ry * ca, rz * sa)))
        rings.append(ring)

    for ri in range(len(rings) - 1):
        r0, r1 = rings[ri], rings[ri + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            bm_hood.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
    for idx, rev in [(0, True), (-1, False)]:
        cx_cap = 0.04 * length if idx == 0 else 0.52 * length
        vc = bm_hood.verts.new(w2b(cx_cap, 0.0, 0.0))
        rr = rings[idx]
        for s in range(segs):
            sn = (s + 1) % segs
            bm_hood.faces.new((vc, rr[sn], rr[s]) if rev else (vc, rr[s], rr[sn]))
    obj_hood = make_mesh(f"TipHood_{fname}_Titanium", bm_hood, parent=parent, smooth=True, uv_scale=0.52, auto_smooth_deg=48.0)

    # 2) Recessed Inner Distal Bone & Optical-Tactile Carrier Core (`TipCore_<fname>_TipCore`, r = 0.56*R strictly inside gel!)
    bm_core = bmesh.new()
    nu_k, nv_k = 28, 14
    x_c0 = length * 0.30
    x_c1 = length * 0.78
    r_c = radius * 0.56
    k_grid = []
    for iv in range(nv_k + 1):
        tv = iv / nv_k
        if tv < 0.65:
            u = tv / 0.65
            lx = x_c0 + u * (x_c1 - x_c0) * 0.72
            rc = r_c * (1.0 - 0.08 * u)
        else:
            u = (tv - 0.65) / 0.35
            ang = u * math.pi * 0.5
            lx = x_c0 + (x_c1 - x_c0) * (0.72 + 0.28 * math.sin(ang))
            rc = max(0.012, r_c * 0.92 * math.cos(ang))
        ring = []
        for iu in range(nu_k):
            th = (iu / nu_k) * math.tau
            ca, sa = math.cos(th), math.sin(th)
            # Slightly flatter palmar carrier face (-Y) for embedded LED/camera sensor board!
            ly = ca * rc * (0.95 if ca > 0 else 0.78)
            lz = sa * rc * 0.96
            ring.append(bm_core.verts.new(w2b(lx, ly, lz)))
        k_grid.append(ring)
    for iv in range(nv_k):
        for iu in range(nu_k):
            iun = (iu + 1) % nu_k
            bm_core.faces.new((k_grid[iv][iu], k_grid[iv][iun], k_grid[iv + 1][iun], k_grid[iv + 1][iu]))
    vc0 = bm_core.verts.new(w2b(x_c0, 0.0, 0.0))
    vc1 = bm_core.verts.new(w2b(x_c1, 0.0, 0.0))
    for iu in range(nu_k):
        iun = (iu + 1) % nu_k
        bm_core.faces.new((vc0, k_grid[0][iun], k_grid[0][iu]))
        bm_core.faces.new((k_grid[-1][iu], k_grid[-1][iun], vc1))
    make_mesh(f"TipCore_{fname}_TipCore", bm_core, parent=parent, smooth=True, uv_scale=0.8)

    # 3) Continuous Smooth Translucent Frosted Silicone Fingertip Dome (`TipPad_<fname>_Silicone`)
    #    Cleanly tucks inside titanium dorsal hood (`r_dorsal = 0.88*R` vs hood `1.06*R` -> ZERO overlap!)
    #    while swelling smoothly into a plump anatomical palmar fingertip cushion (`r_palmar = 1.04*R`)!
    bm_pad = bmesh.new()
    uv_l = bm_pad.loops.layers.uv.new("UVMap")
    nu, nv = 48, 32
    x_root = length * 0.30
    x_cyl_end = length * 0.66
    r_tip = radius * 0.96
    x_apex = length * 1.04

    grid = []
    for iv in range(nv + 1):
        tv = iv / nv
        ring = []
        if tv <= 0.38:
            u = tv / 0.38
            lx = x_root + u * (x_cyl_end - x_root)
            r_cur = r_tip * (0.86 + 0.14 * math.sin(u * math.pi * 0.5))
            palmar_bulge = 1.0 + 0.08 * math.sin(u * math.pi)
        else:
            u = (tv - 0.38) / 0.62
            ang = u * (math.pi * 0.5)
            lx = x_cyl_end + math.sin(ang) * (x_apex - x_cyl_end)
            r_cur = r_tip * math.cos(ang)
            palmar_bulge = 1.0 + 0.06 * math.cos(ang)
        r_cur = max(0.012, r_cur)
        for iu in range(nu):
            th = (iu / nu) * math.tau
            ca, sa = math.cos(th), math.sin(th)
            # Dorsal half (+Y) tucked cleanly under titanium fingernail hood (0.86*R < 1.04*R); palmar half plump (1.06*R)!
            ry_k = 0.84 if ca > 0 else 1.05 * palmar_bulge
            rz_k = 0.94 if (ca > 0.25 and lx < length * 0.68) else 1.01
            ly = ca * r_cur * ry_k - (0.05 * radius * (1.0 - tv * 0.35))
            lz = sa * r_cur * rz_k
            # Distortion-free conformal palmar UVs centered directly on the tactile pad belly!
            u_coord = 0.5 + (lz / max(radius * 2.15, 0.1))
            v_coord = 0.5 + ((lx - length * 0.68) / max(length * 0.80, 0.1))
            ring.append((bm_pad.verts.new(w2b(lx, ly, lz)), u_coord, v_coord))
        grid.append(ring)

    for iv in range(nv):
        for iu in range(nu):
            iun = (iu + 1) % nu
            v00, u00, w00 = grid[iv][iu]
            v10, u10, w10 = grid[iv][iun]
            v11, u11, w11 = grid[iv + 1][iun]
            v01, u01, w01 = grid[iv + 1][iu]
            try:
                f = bm_pad.faces.new((v00, v10, v11, v01))
                for lp, uv in zip(f.loops, [(u00, w00), (u10, w10), (u11, w11), (u01, w01)]):
                    lp[uv_l].uv = uv
            except ValueError:
                pass
    vc_base = bm_pad.verts.new(w2b(x_root, 0.0, 0.0))
    vc_tip = bm_pad.verts.new(w2b(x_apex, -0.032 * radius, 0.0))
    for iu in range(nu):
        iun = (iu + 1) % nu
        try:
            bm_pad.faces.new((vc_base, grid[0][iun][0], grid[0][iu][0]))
            f_tip = bm_pad.faces.new((grid[-1][iu][0], grid[-1][iun][0], vc_tip))
            for lp in f_tip.loops:
                lp[uv_l].uv = (0.5, 0.5 + (x_apex - length * 0.68) / max(length * 0.80, 0.1))
        except ValueError:
            pass

    obj_pad = make_mesh(f"TipPad_{fname}_Silicone", bm_pad, parent=parent, smooth=True)

    # 4) MK-IV-N Precision Flush Anatomical Dorsal Micro-Nail Plate (`TipNail_<fname>_Sapphire`)
    #    Runtime-switchable between Matched Bead-Blasted Grade-5 Titanium (default), Bare Fingertips (hidden),
    #    and Translucent Synthetic Sapphire (`ior 1.77`). Seated seamlessly flush into the dorsal titanium hood
    #    (`0.54L -> 1.045L`), with a soft oval manicured fingernail silhouette and `0.42 -> 0.14 mm` chamfered lip!
    nail_local = [x_apex, 0.10 * radius, 0.0]
    if fname in ("Thumb", "Index", "Middle"):
        # The plate is built ON the silicone dome's own dorsal surface function (same maths as section 3), so it
        # hugs the fingertip instead of following a guessed polynomial: a rounded-rectangular fingernail planform
        # (parallel sides, gently convex free edge), rising to hood level at the root so it emerges from under the
        # titanium hood like a nail from its fold, and running tangentially past the dome as a short free edge.
        def pad_dorsal(phi, x):
            if x <= x_cyl_end:
                u = max(0.0, (x - x_root) / (x_cyl_end - x_root))
                tvp = 0.38 * u
                r_cur = r_tip * (0.86 + 0.14 * math.sin(u * math.pi * 0.5))
            else:
                sx = min(0.999, (x - x_cyl_end) / (x_apex - x_cyl_end))
                ang = math.asin(sx)
                tvp = 0.38 + 0.62 * (ang / (math.pi * 0.5))
                r_cur = r_tip * math.cos(ang)
            # rz uses the pad's outer envelope (1.01) on both sides of its 0.68L step so the plate never dips inside
            return Vector((x, math.cos(phi) * r_cur * 0.84 - 0.05 * radius * (1.0 - tvp * 0.35), math.sin(phi) * r_cur * 1.01))

        def pad_frame(phi, x):
            p0 = pad_dorsal(phi, x)
            d_phi = (pad_dorsal(phi + 1e-3, x) - pad_dorsal(phi - 1e-3, x)) / 2e-3
            d_x = (pad_dorsal(phi, x + 1e-3) - pad_dorsal(phi, x - 1e-3)) / 2e-3
            n = d_phi.cross(d_x)
            if n.dot(Vector((0.0, math.cos(phi), math.sin(phi)))) < 0.0:
                n = -n
            return p0, n.normalized(), d_x

        def hood_edge_x(phi):
            dors_k = max(0.0, (math.cos(phi) + 0.14) / 1.14) ** 1.5
            return length * (0.36 + 0.36 * dors_k + 0.02)

        bm_nail = bmesh.new()
        uv_nl = bm_nail.loops.layers.uv.new("UVMap")
        nu_n, nv_n = 32, 22
        half_arc = math.radians(54.0 if fname == "Thumb" else (50.0 if fname == "Index" else 48.0))
        x_follow = x_cyl_end + 0.60 * (x_apex - x_cyl_end)   # plate follows the dome up to here, then runs straight
        x_free = length * (1.000 if fname == "Thumb" else (0.990 if fname == "Index" else 0.975))
        corner_setback = length * 0.085                       # convex free edge: corners sit ~1.9 mm behind centre
        gap = 0.004                                           # 0.04 mm clearance over the silicone (no coplanar faces)
        r_seat = radius * 0.93                                # root seat just under the hood's 0.959R distal edge

        top_g, bot_g = [], []
        for iv in range(nv_n + 1):
            tv = iv / nv_n  # 0 = root tucked under the titanium hood, 1 = 0.14 mm free edge
            thk = 0.042 * (1.0 - 0.67 * (tv ** 1.35))
            seat_t = min(1.0, tv / 0.60)
            seat = 1.0 - seat_t * seat_t * (3.0 - 2.0 * seat_t)
            t_row, b_row = [], []
            for iu in range(nu_n + 1):
                tu = (iu / nu_n) * 2.0 - 1.0
                phi = tu * half_arc
                x_a = hood_edge_x(phi) - 0.035 * length
                x_b = x_free - corner_setback * (abs(tu) ** 2.4)
                x = x_a + tv * (x_b - x_a)
                if x <= x_follow:
                    p0, n, _ = pad_frame(phi, x)
                else:
                    pf, n, d_x = pad_frame(phi, x_follow)
                    p0 = pf + d_x * (x - x_follow)
                p_in = p0 + n * gap
                p_out = p0 + n * (gap + thk)
                p_seat = Vector((x, math.cos(phi) * r_seat, math.sin(phi) * r_seat))
                p_out = p_out.lerp(p_seat, seat)
                t_row.append((bm_nail.verts.new(w2b(p_out.x, p_out.y, p_out.z)), tu * 0.5 + 0.5, tv, p_out))
                b_row.append((bm_nail.verts.new(w2b(p_in.x, p_in.y, p_in.z)), tu * 0.5 + 0.5, tv, p_in))
            top_g.append(t_row)
            bot_g.append(b_row)

        for iv in range(nv_n):
            for iu in range(nu_n):
                f_t = bm_nail.faces.new((top_g[iv][iu][0], top_g[iv + 1][iu][0], top_g[iv + 1][iu + 1][0], top_g[iv][iu + 1][0]))
                for lp, cell in zip(f_t.loops, [top_g[iv][iu], top_g[iv + 1][iu], top_g[iv + 1][iu + 1], top_g[iv][iu + 1]]):
                    lp[uv_nl].uv = (cell[1], cell[2])
                f_b = bm_nail.faces.new((bot_g[iv][iu + 1][0], bot_g[iv + 1][iu + 1][0], bot_g[iv + 1][iu][0], bot_g[iv][iu][0]))
                for lp, cell in zip(f_b.loops, [bot_g[iv][iu + 1], bot_g[iv + 1][iu + 1], bot_g[iv + 1][iu], bot_g[iv][iu]]):
                    lp[uv_nl].uv = (cell[1], cell[2])
            bm_nail.faces.new((bot_g[iv][0][0], bot_g[iv + 1][0][0], top_g[iv + 1][0][0], top_g[iv][0][0]))
            bm_nail.faces.new((top_g[iv][-1][0], top_g[iv + 1][-1][0], bot_g[iv + 1][-1][0], bot_g[iv][-1][0]))
        for iu in range(nu_n):
            bm_nail.faces.new((bot_g[0][iu][0], top_g[0][iu][0], top_g[0][iu + 1][0], bot_g[0][iu + 1][0]))
            bm_nail.faces.new((top_g[-1][iu][0], bot_g[-1][iu][0], bot_g[-1][iu + 1][0], top_g[-1][iu + 1][0]))

        make_mesh(f"TipNail_{fname}_Sapphire", bm_nail, parent=parent, smooth=True, auto_smooth_deg=44.0)
        # Local centre of the free edge (used by the nail-wedge IK), taken from the built geometry itself
        mid = nu_n // 2
        edge_c = (top_g[-1][mid][3] + bot_g[-1][mid][3]) * 0.5
        nail_local = [edge_c.x, edge_c.y, edge_c.z]

    return obj_hood, obj_pad, {
        "apexLocal": [length * 0.68, -radius * 1.05, 0.0],
        "nailLocal": nail_local,
        "radius": radius,
    }


def build_finger(fname, mcp_loc, lengths, radii, parent, is_thumb=False):
    l1, l2, l3 = lengths
    r0, r1, r2, r3 = radii

    if is_thumb:
        cmc = make_empty("Thumb_CMC", parent=parent, loc_w=mcp_loc)
        build_knuckle_joint_hardware("Thumb_CMC", r0 * 1.08, cmc)
        build_phalanx_titanium("Thumb_Meta_Titanium", l1, r0, r1, cmc)
        mcp = make_empty("Thumb_MCP", parent=cmc, loc_w=(l1, 0.0, 0.0))
        build_knuckle_joint_hardware("Thumb_MCP", r1 * 1.04, mcp)
        build_phalanx_titanium("Thumb_Prox_Titanium", l2, r1, r2, mcp)
        ip = make_empty("Thumb_IP", parent=mcp, loc_w=(l2, 0.0, 0.0))
        build_knuckle_joint_hardware("Thumb_IP", r2 * 1.04, ip)
        _, _, pad_info = build_distal_fingertip("Thumb", l3, r3, ip)
        return {
            "name": "Thumb",
            "joints": ["Thumb_CMC", "Thumb_MCP", "Thumb_IP"],
            "lengths": list(lengths),
            "pulleyRadii": [r0 * 0.78, r1 * 0.76, r2 * 0.74],
            "pad": pad_info,
        }

    mcp = make_empty(f"{fname}_MCP", parent=parent, loc_w=mcp_loc)
    build_knuckle_joint_hardware(f"{fname}_MCP", r0 * 1.06, mcp)
    build_phalanx_titanium(f"{fname}_Prox_Titanium", l1, r0, r1, mcp)

    pip = make_empty(f"{fname}_PIP", parent=mcp, loc_w=(l1, 0.0, 0.0))
    build_knuckle_joint_hardware(f"{fname}_PIP", r1 * 1.04, pip)
    build_phalanx_titanium(f"{fname}_Mid_Titanium", l2, r1, r2, pip)

    dip = make_empty(f"{fname}_DIP", parent=pip, loc_w=(l2, 0.0, 0.0))
    build_knuckle_joint_hardware(f"{fname}_DIP", r2 * 1.04, dip)
    _, _, pad_info = build_distal_fingertip(fname, l3, r3, dip)
    return {
        "name": fname,
        "joints": [f"{fname}_MCP", f"{fname}_PIP", f"{fname}_DIP"],
        "lengths": list(lengths),
        "pulleyRadii": [r0 * 0.78, r1 * 0.76, r2 * 0.74],
        "pad": pad_info,
    }


def bake_vertex_crevice_ao(meshes, samples=16, max_dist=1.65):
    """
    Fast BVH raycast crevice Ambient Occlusion baked directly into GLTF COLOR_0 on rigid metal/carbon meshes!
    Darkens sub-millimeter crevices (inside Torx sockets, between clevis forks & brass pulleys, behind carbon ribs,
    between copper stator coils) at ZERO runtime GPU cost!
    """
    bpy.context.view_layer.update()
    # Collect evaluated world-space triangles of all solid non-silicone meshes into one BVHTree
    depsgraph = bpy.context.evaluated_depsgraph_get()
    all_verts = []
    all_polys = []
    v_off = 0
    for obj in meshes:
        if obj.name.endswith("_Silicone") or obj.name.endswith("_TipCore") or obj.name.endswith("_Sapphire"):
            continue
        ev = obj.evaluated_get(depsgraph)
        me = ev.to_mesh()
        mw = obj.matrix_world
        for v in me.vertices:
            all_verts.append(mw @ v.co)
        for p in me.polygons:
            if len(p.vertices) == 3:
                all_polys.append((p.vertices[0] + v_off, p.vertices[1] + v_off, p.vertices[2] + v_off))
            elif len(p.vertices) == 4:
                all_polys.append((p.vertices[0] + v_off, p.vertices[1] + v_off, p.vertices[2] + v_off))
                all_polys.append((p.vertices[0] + v_off, p.vertices[2] + v_off, p.vertices[3] + v_off))
        v_off += len(me.vertices)
        ev.to_mesh_clear()

    bvh = BVHTree.FromPolygons(all_verts, all_polys)

    # Golden-angle cosine-weighted hemisphere directions
    dirs_local = []
    ga = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(samples):
        z = (i + 0.5) / samples
        r = math.sqrt(max(0.0, 1.0 - z * z))
        th = i * ga
        dirs_local.append(Vector((math.cos(th) * r, math.sin(th) * r, z)))

    for obj in meshes:
        me = obj.data
        is_sil = obj.name.endswith("_Silicone") or obj.name.endswith("_TipCore") or obj.name.endswith("_Sapphire")
        col_attr = me.color_attributes.new(name="Color", type='BYTE_COLOR', domain='CORNER')
        if is_sil:
            # Keep silicone pads pure neutral white (1,1,1,1) so physical transmission/SSS controls brightness!
            for d in col_attr.data:
                d.color = (1.0, 1.0, 1.0, 1.0)
            continue

        mw = obj.matrix_world
        n_mat = mw.to_3x3().normalized()
        v_ao = [1.0] * len(me.vertices)
        for vi, v in enumerate(me.vertices):
            wp = mw @ v.co
            wn = (n_mat @ v.normal).normalized()
            # Build orthonormal tangent frame around wn
            up = Vector((0.0, 0.0, 1.0)) if abs(wn.z) < 0.9 else Vector((1.0, 0.0, 0.0))
            tx = wn.cross(up).normalized()
            ty = wn.cross(tx)
            origin = wp + wn * 0.025
            occ = 0.0
            for dl in dirs_local:
                rd = tx * dl.x + ty * dl.y + wn * dl.z
                hit_loc, _, _, hit_dist = bvh.ray_cast(origin, rd, max_dist)
                if hit_loc is not None:
                    # Smooth distance falloff so very tight mechanical crevices (Torx wells, clevis gaps) go rich dark
                    occ += 1.0 - (hit_dist / max_dist) ** 0.75
            ao = max(0.28, 1.0 - (occ / samples) * 0.82)
            v_ao[vi] = ao

        for poly in me.polygons:
            for li in poly.loop_indices:
                a = v_ao[me.loops[li].vertex_index]
                col_attr.data[li].color = (a, a, a, 1.0)


def build_hand_variant(side: str):
    global SIDE_SIGN
    SIDE_SIGN = 1.0 if side == "right" else -1.0
    clear_scene()

    root = make_empty("MK4HandRoot", loc_w=(0.0, 0.0, 0.0))
    bay, capstan_meta, idler_meta = build_forearm_drive_bay(root)
    _, _, palm, palm_cup = build_wrist_and_palm(bay)

    fingers_meta = []
    fingers_meta.append(build_finger("Thumb",  (2.15, -0.58,  3.25), (3.85, 3.05, 2.55), (0.98, 0.86, 0.78, 0.78), palm, is_thumb=True))
    fingers_meta.append(build_finger("Index",  (7.55,  0.04,  2.65), (4.15, 2.55, 2.25), (0.86, 0.74, 0.66, 0.64), palm))
    fingers_meta.append(build_finger("Middle", (7.85,  0.08,  0.85), (4.55, 2.85, 2.35), (0.88, 0.76, 0.68, 0.66), palm))
    fingers_meta.append(build_finger("Ring",   (7.45,  0.02,  0.25), (4.15, 2.60, 2.20), (0.84, 0.72, 0.64, 0.62), palm_cup))
    fingers_meta.append(build_finger("Little", (6.80, -0.06, -1.45), (3.35, 2.05, 1.95), (0.76, 0.65, 0.58, 0.56), palm_cup))

    meshes = [o for o in bpy.data.objects if o.type == 'MESH']
    print(f"[{side}] baking BVH vertex crevice AO across {len(meshes)} CAD meshes...")
    bake_vertex_crevice_ao(meshes, samples=16, max_dist=1.65)

    out_glb = os.path.join(OUT_DIR, "tendon_hand.glb" if side == "right" else "tendon_hand_left.glb")
    out_meta = os.path.join(OUT_DIR, "hand_meta.json" if side == "right" else "hand_left_meta.json")

    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(
        filepath=out_glb,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_vertex_color='ACTIVE',
        export_materials="NONE",
    )

    deps = bpy.context.evaluated_depsgraph_get()
    polys = 0
    for o in meshes:
        ev = o.evaluated_get(deps)
        me = ev.to_mesh()
        polys += len(me.polygons)
        ev.to_mesh_clear()

    meta = {
        "name": f"MK-IV-N Anthropomorphic Tendon Manipulator ({side.upper()})",
        "side": side,
        "scale": "1 u = 1 cm",
        "dof": 24,
        "hasSapphireNailLip": True,
        "capstans": capstan_meta,
        "idlers": idler_meta,
        "fingers": fingers_meta,
        "meshes": len(meshes),
        "polys": polys,
    }
    with open(out_meta, "w") as fp:
        json.dump(meta, fp, indent=2)
    print(f"[{side}] wrote {out_glb}: {len(meshes)} meshes, {polys} polys; meta {out_meta}")


def main():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    sides = ["right", "left"]
    skip_tex = "--skip-tex" in argv
    if "--side" in argv:
        si = argv.index("--side")
        if si + 1 < len(argv) and argv[si + 1] in ("right", "left"):
            sides = [argv[si + 1]]

    if not skip_tex:
        clear_scene()
        generate_hand_textures()

    for side in sides:
        build_hand_variant(side)


if __name__ == "__main__":
    main()
