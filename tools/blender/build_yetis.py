"""
LOFI CITADEL — Hero Yeti Agent Asset Generator (Blender 4.2 LTS + bmesh + Cycles OPTIX)

Builds 5 bespoke, silhouette-distinct, articulated Glacial Noir Yeti mascot models:
  - yeti_glacier.glb   (Transaction Planner  — pale frost fur, ice antlers, rune staff, cyan prism)
  - yeti_sentinel.glb  (Adversarial Guard    — obsidian armor, crimson fissures, war-horns, threat scanner)
  - yeti_router.glb    (Transaction Analyst  — brushed titanium, conduit fins, monocle, amber gyroscope)
  - yeti_archivist.glb (Evidence Keeper      — frosted limestone robe, brass halo, orbiting crystal slabs)
  - yeti_ripple.glb    (Independent Reviewer — translucent teal ice-glass, crest fins, water-drop pendulum)

Each model:
  - Sculpted via multi-ring bmesh lofting + organic profile sculpting + bevels + Smart UV projection
  - Uses generated PBR normal/roughness/albedo textures (embedded directly in the exported GLB!)
  - Exports named child parts (*_Relic, *_Halo, *_Eyes) so Three.js animates them with live app state
  - Renders Cycles OPTIX studio lineup + individual close-ups for visual inspection
"""

import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import textures

TEX_DIR = os.path.join(HERE, "tex")
OUT_MODELS = os.path.abspath(os.path.join(HERE, "..", "..", "apps", "web", "public", "models"))
OUT_RENDERS = os.path.join(HERE, "renders")
os.makedirs(OUT_MODELS, exist_ok=True)
os.makedirs(OUT_RENDERS, exist_ok=True)


# ─────────────────────────────────────────────────────────────────────────────
# Scene & Material Helpers
# ─────────────────────────────────────────────────────────────────────────────

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load_img(filename: str, colorspace: str = "Non-Color"):
    path = os.path.join(TEX_DIR, filename)
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = colorspace
    return img


def make_pbr_mat(
    name: str,
    base_color=(0.8, 0.85, 0.9, 1.0),
    metallic=0.0,
    roughness=0.6,
    emission=None,
    emission_strength=0.0,
    normal_tex=None,
    normal_strength=0.8,
    rough_tex=None,
    albedo_tex=None,
    coat=0.0,
    coat_rough=0.1,
    alpha=1.0,
    subsurface=0.0,
    uv_scale=2.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    out.location = (600, 0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.location = (220, 0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    base_color = (*base_color[:3], base_color[3] if len(base_color) > 3 else 1.0)
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_rough
    if "Subsurface Weight" in bsdf.inputs and subsurface > 0:
        bsdf.inputs["Subsurface Weight"].default_value = subsurface
    if alpha < 1.0:
        bsdf.inputs["Alpha"].default_value = alpha
        if hasattr(mat, "blend_method"):
            mat.blend_method = "BLEND"

    if emission is not None and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = (*emission[:3], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    # Shared mapping node
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    tex_coord.location = (-800, 0)
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.location = (-600, 0)
    mapping.inputs["Scale"].default_value = (uv_scale, uv_scale, uv_scale)
    nt.links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])

    # Also double-check mix input color is RGBA 4-tuple
    if albedo_tex:
        t = nt.nodes.new("ShaderNodeTexImage")
        t.location = (-320, 260)
        t.image = load_img(albedo_tex, "sRGB")
        nt.links.new(mapping.outputs["Vector"], t.inputs["Vector"])
        mix = nt.nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.location = (-40, 240)
        mix.inputs["Factor"].default_value = 0.55
        mix.inputs[6].default_value = base_color
        nt.links.new(t.outputs["Color"], mix.inputs[7])
        nt.links.new(mix.outputs[2], bsdf.inputs["Base Color"])

    if rough_tex:
        tr = nt.nodes.new("ShaderNodeTexImage")
        tr.location = (-320, 0)
        tr.image = load_img(rough_tex, "Non-Color")
        nt.links.new(mapping.outputs["Vector"], tr.inputs["Vector"])
        mr = nt.nodes.new("ShaderNodeMapRange")
        mr.location = (-40, 0)
        mr.inputs["To Min"].default_value = max(0.04, roughness - 0.16)
        mr.inputs["To Max"].default_value = min(0.98, roughness + 0.16)
        nt.links.new(tr.outputs["Color"], mr.inputs["Value"])
        nt.links.new(mr.outputs["Result"], bsdf.inputs["Roughness"])

    if normal_tex:
        tn = nt.nodes.new("ShaderNodeTexImage")
        tn.location = (-320, -280)
        tn.image = load_img(normal_tex, "Non-Color")
        nt.links.new(mapping.outputs["Vector"], tn.inputs["Vector"])
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nm.location = (-40, -280)
        nm.inputs["Strength"].default_value = normal_strength
        nt.links.new(tn.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


# ─────────────────────────────────────────────────────────────────────────────
# BMesh Organic & Hard-Surface Sculpting Primitives
# ─────────────────────────────────────────────────────────────────────────────

def create_obj_from_bm(name: str, bm: bmesh.types.BMesh, mat, parent=None, smooth=True, uv_cube=1.2):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    # Fast deterministic box/cubic UV mapping so normal/roughness maps always wrap cleanly
    if not mesh.uv_layers:
        mesh.uv_layers.new(name="UVMap")
    uv_layer = mesh.uv_layers.active.data
    verts = mesh.vertices
    for poly in mesh.polygons:
        n = poly.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for li in poly.loop_indices:
            co = verts[mesh.loops[li].vertex_index].co
            if az >= ax and az >= ay:
                uv_layer[li].uv = (co.x * uv_cube, co.y * uv_cube)
            elif ax >= ay:
                uv_layer[li].uv = (co.y * uv_cube, co.z * uv_cube)
            else:
                uv_layer[li].uv = (co.x * uv_cube, co.z * uv_cube)

    for poly in mesh.polygons:
        poly.use_smooth = smooth

    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(mat)
    bpy.context.collection.objects.link(obj)
    if parent:
        obj.parent = parent
    return obj


def bm_loft_rings(bm: bmesh.types.BMesh, rings, cap_bottom=True, cap_top=True):
    """Loft a closed watertight organic mesh through a list of vertex rings (each list[Vector])."""
    n_seg = len(rings[0])
    v_rings = [[bm.verts.new(p) for p in r] for r in rings]
    for i in range(len(v_rings) - 1):
        r0, r1 = v_rings[i], v_rings[i + 1]
        for j in range(n_seg):
            jn = (j + 1) % n_seg
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))
    if cap_bottom:
        c0 = bm.verts.new(sum(rings[0], Vector()) / n_seg)
        for j in range(n_seg):
            bm.faces.new((v_rings[0][(j + 1) % n_seg], v_rings[0][j], c0))
    if cap_top:
        c1 = bm.verts.new(sum(rings[-1], Vector()) / n_seg)
        for j in range(n_seg):
            bm.faces.new((v_rings[-1][j], v_rings[-1][(j + 1) % n_seg], c1))


def oval_ring(center, rx, ry, segs=16, ridge_fn=None, tilt_x=0.0):
    pts = []
    ct, st = math.cos(tilt_x), math.sin(tilt_x)
    for j in range(segs):
        a = (j / segs) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        mod = ridge_fn(a) if ridge_fn else 1.0
        lx = ca * rx * mod
        ly = sa * ry * mod
        # Positive Y is FORWARD (towards viewer in front view -Y facing +Y wait: let's standardize -Y = FRONT!)
        # In Blender camera looking from -Y toward origin, -Y faces camera!
        py = ly * ct
        pz = -ly * st
        pts.append(Vector((center[0] + lx, center[1] + py, center[2] + pz)))
    return pts


def add_curved_horn(bm: bmesh.types.BMesh, root: Vector, points_rel, radii, segs=10):
    rings = []
    prev_dir = (Vector(points_rel[1]) - Vector(points_rel[0])).normalized()
    for i, (pr, rad) in enumerate(zip(points_rel, radii)):
        p = root + Vector(pr)
        if i < len(points_rel) - 1:
            d = (Vector(points_rel[i + 1]) - Vector(pr)).normalized()
        else:
            d = prev_dir
        prev_dir = d
        up = Vector((0, 0, 1)) if abs(d.z) < 0.92 else Vector((1, 0, 0))
        u = d.cross(up).normalized()
        v = d.cross(u).normalized()
        ring = []
        for j in range(segs):
            a = (j / segs) * math.tau
            flute = 1.0 + 0.08 * math.cos(a * 4.0)
            ring.append(p + (u * math.cos(a) + v * math.sin(a)) * (rad * flute))
        rings.append(ring)
    bm_loft_rings(bm, rings, cap_bottom=True, cap_top=True)


def add_bipyramid_crystal(bm: bmesh.types.BMesh, center: Vector, axis: Vector, top_len: float, bot_len: float, radius: float, sides: int = 6):
    """Crisp faceted double-terminated diamond crystal shard (no pinched waist!)."""
    d = axis.normalized()
    up = Vector((0, 0, 1)) if abs(d.z) < 0.92 else Vector((1, 0, 0))
    u = d.cross(up).normalized()
    v = d.cross(u).normalized()
    eq_top = []
    eq_bot = []
    for j in range(sides):
        a = (j / sides) * math.tau
        rad_dir = u * math.cos(a) + v * math.sin(a)
        # Slight alternating offset gives natural carved gemstone facets
        mod = 1.0 if j % 2 == 0 else 0.90
        eq_top.append(bm.verts.new(center + d * (top_len * 0.14) + rad_dir * (radius * mod)))
        eq_bot.append(bm.verts.new(center - d * (bot_len * 0.14) + rad_dir * (radius * mod)))
    top_v = bm.verts.new(center + d * top_len)
    bot_v = bm.verts.new(center - d * bot_len)
    for j in range(sides):
        jn = (j + 1) % sides
        bm.faces.new((eq_top[j], eq_top[jn], top_v))
        bm.faces.new((eq_bot[j], eq_bot[jn], eq_top[jn], eq_top[j]))
        bm.faces.new((eq_bot[jn], eq_bot[j], bot_v))


def add_armored_cuff(bm: bmesh.types.BMesh, center: Vector, r_bot: float, r_top: float, height: float, sides: int = 8, rot_euler=(0, 0, 0)):
    """Hollow-feeling beveled octagonal armored gauntlet cuff that wraps cleanly outside the arm."""
    xf = Matrix.Translation(center) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    r0 = [xf @ Vector((math.cos(j / sides * math.tau + math.pi / sides) * r_bot, math.sin(j / sides * math.tau + math.pi / sides) * r_bot, -height * 0.5)) for j in range(sides)]
    r1 = [xf @ Vector((math.cos(j / sides * math.tau + math.pi / sides) * (r_bot * 1.06), math.sin(j / sides * math.tau + math.pi / sides) * (r_bot * 1.06), -height * 0.25)) for j in range(sides)]
    r2 = [xf @ Vector((math.cos(j / sides * math.tau + math.pi / sides) * (r_top * 1.06), math.sin(j / sides * math.tau + math.pi / sides) * (r_top * 1.06), height * 0.25)) for j in range(sides)]
    r3 = [xf @ Vector((math.cos(j / sides * math.tau + math.pi / sides) * r_top, math.sin(j / sides * math.tau + math.pi / sides) * r_top, height * 0.5)) for j in range(sides)]
    bm_loft_rings(bm, [r0, r1, r2, r3], cap_bottom=True, cap_top=True)


def add_faceted_crystal(bm: bmesh.types.BMesh, center: Vector, direction: Vector, length: float, radius: float, sides: int = 6):
    d = direction.normalized()
    up = Vector((0, 0, 1)) if abs(d.z) < 0.92 else Vector((1, 0, 0))
    u = d.cross(up).normalized()
    v = d.cross(u).normalized()
    r0 = [center + (u * math.cos(j / sides * math.tau) + v * math.sin(j / sides * math.tau)) * (radius * 0.65) for j in range(sides)]
    r1 = [center + d * (length * 0.35) + (u * math.cos(j / sides * math.tau) + v * math.sin(j / sides * math.tau)) * radius for j in range(sides)]
    r2 = [center + d * (length * 0.78) + (u * math.cos(j / sides * math.tau) + v * math.sin(j / sides * math.tau)) * (radius * 0.72) for j in range(sides)]
    tip = bm.verts.new(center + d * length)
    base_v = [bm.verts.new(p) for p in r0]
    mid_v = [bm.verts.new(p) for p in r1]
    top_v = [bm.verts.new(p) for p in r2]
    bc = bm.verts.new(center - d * (length * 0.08))
    for j in range(sides):
        jn = (j + 1) % sides
        bm.faces.new((base_v[jn], base_v[j], bc))
        bm.faces.new((base_v[j], base_v[jn], mid_v[jn], mid_v[j]))
        bm.faces.new((mid_v[j], mid_v[jn], top_v[jn], top_v[j]))
        bm.faces.new((top_v[j], top_v[jn], tip))


def add_beveled_plate(bm: bmesh.types.BMesh, center: Vector, size: tuple, rot_euler=(0, 0, 0), bevel_amt=0.04, bevel_segs=2):
    sub = bmesh.new()
    bmesh.ops.create_cube(sub, size=1.0)
    bmesh.ops.scale(sub, vec=size, verts=sub.verts)
    bmesh.ops.bevel(sub, geom=sub.edges, offset=bevel_amt, segments=bevel_segs, affect="EDGES", clamp_overlap=True)
    xf = Matrix.Translation(center) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    bmesh.ops.transform(sub, matrix=xf, verts=sub.verts)
    # Copy into target bm
    vmap = {v: bm.verts.new(v.co) for v in sub.verts}
    for f in sub.faces:
        bm.faces.new([vmap[v] for v in f.verts])
    sub.free()


def add_fur_tuft(bm: bmesh.types.BMesh, base: Vector, dir_vec: Vector, width: float, thickness: float, length: float):
    d = dir_vec.normalized()
    up = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    u = d.cross(up).normalized()
    v = d.cross(u).normalized()
    pts = [
        [base - u * width, base + v * thickness, base + u * width, base - v * thickness * 0.6],
        [
            base + d * (length * 0.45) - u * (width * 0.72),
            base + d * (length * 0.45) + v * (thickness * 0.85),
            base + d * (length * 0.45) + u * (width * 0.72),
            base + d * (length * 0.45) - v * (thickness * 0.4),
        ],
        [
            base + d * (length * 0.82) - u * (width * 0.25),
            base + d * (length * 0.82) + v * (thickness * 0.25),
            base + d * (length * 0.82) + u * (width * 0.25),
            base + d * (length * 0.82) - v * (thickness * 0.15),
        ],
    ]
    bm_loft_rings(bm, pts, cap_bottom=True, cap_top=True)


def add_torus_ring(bm: bmesh.types.BMesh, center: Vector, major_r: float, minor_r: float, maj_seg=32, min_seg=8, rot_euler=(0, 0, 0)):
    xf = Matrix.Translation(center) @ Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    rings = []
    for i in range(maj_seg):
        a = (i / maj_seg) * math.tau
        ca, sa = math.cos(a), math.sin(a)
        ring = []
        for j in range(min_seg):
            b = (j / min_seg) * math.tau
            cb, sb = math.cos(b), math.sin(b)
            r = major_r + minor_r * cb
            p = Vector((r * ca, r * sa, minor_r * sb))
            ring.append(xf @ p)
        rings.append(ring)
    v_rings = [[bm.verts.new(p) for p in r] for r in rings]
    for i in range(maj_seg):
        r0 = v_rings[i]
        r1 = v_rings[(i + 1) % maj_seg]
        for j in range(min_seg):
            jn = (j + 1) % min_seg
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))


# ─────────────────────────────────────────────────────────────────────────────
# Sculpted Heroic Yeti Builder
# ─────────────────────────────────────────────────────────────────────────────

def build_yeti(spec: dict):
    agent = spec["agent"]
    root = bpy.data.objects.new(f"Yeti_{agent}", None)
    bpy.context.collection.objects.link(root)

    body_mat = make_pbr_mat(
        f"{agent}_FurMat",
        base_color=spec["body"],
        metallic=spec.get("body_metal", 0.04),
        roughness=spec.get("body_rough", 0.72),
        normal_tex=spec.get("body_normal", "fur_normal.png"),
        normal_strength=spec.get("body_normal_str", 0.9),
        rough_tex=spec.get("body_rough_tex", "fur_rough.png"),
        subsurface=spec.get("subsurface", 0.14),
        coat=spec.get("body_coat", 0.0),
        coat_rough=0.14,
        alpha=spec.get("body_alpha", 1.0),
        uv_scale=2.6,
    )
    armor_mat = make_pbr_mat(
        f"{agent}_ArmorMat",
        base_color=spec["armor"],
        metallic=spec.get("armor_metal", 0.78),
        roughness=spec.get("armor_rough", 0.30),
        normal_tex=spec.get("armor_normal", "metal_normal.png"),
        normal_strength=0.75,
        rough_tex=spec.get("armor_rough_tex", "metal_rough.png"),
        coat=spec.get("armor_coat", 0.25),
        coat_rough=0.12,
        uv_scale=2.2,
    )
    accent_mat = make_pbr_mat(
        f"{agent}_AccentMat",
        base_color=spec["accent"],
        metallic=spec.get("accent_metal", 0.55),
        roughness=spec.get("accent_rough", 0.22),
        normal_tex="ice_normal.png" if spec.get("ice_accent") else "metal_normal.png",
        normal_strength=0.55,
        coat=0.65,
        coat_rough=0.06,
        uv_scale=1.8,
    )
    glow_mat = make_pbr_mat(
        f"{agent}_GlowMat",
        base_color=spec["glow"],
        metallic=0.1,
        roughness=0.12,
        emission=spec["glow"],
        emission_strength=spec.get("glow_str", 6.5),
        coat=0.9,
        coat_rough=0.04,
    )
    eye_mat = make_pbr_mat(
        f"{agent}_EyeMat",
        base_color=spec["eye"],
        metallic=0.0,
        roughness=0.08,
        emission=spec["eye"],
        emission_strength=9.0,
    )
    dark_mat = make_pbr_mat(
        f"{agent}_DarkSocket",
        base_color=(0.03, 0.04, 0.055, 1.0),
        metallic=0.2,
        roughness=0.85,
    )

    # Dimensions vary slightly per character for distinct silhouettes
    h_scale = spec.get("h_scale", 1.0)
    shoulder_w = spec.get("shoulder_w", 1.0)
    hunch = spec.get("hunch", 0.0)  # forward lean in -Y

    # ── 1. Sculpted Muscular Body Mesh (Torso, Legs, Arms, Hands, Head) ──────
    bm_body = bmesh.new()

    # Torso: broad V-taper with muscular pecs and upper back trapezius hump
    torso_levels = [
        (0.92, 0.44, 0.34, 0.02, 0.0),
        (1.12, 0.49 * shoulder_w, 0.37, 0.0, 0.0),
        (1.38, 0.56 * shoulder_w, 0.41, -0.02 - hunch * 0.2, 0.04),
        (1.68, 0.72 * shoulder_w, 0.49, -0.05 - hunch * 0.5, 0.12),
        (1.96, 0.84 * shoulder_w, 0.55, -0.08 - hunch * 0.8, 0.16),
        (2.22, 0.80 * shoulder_w, 0.53, -0.10 - hunch * 1.1, 0.18),
        (2.44, 0.62 * shoulder_w, 0.45, -0.12 - hunch * 1.2, 0.10),
        (2.58, 0.38, 0.34, -0.16 - hunch * 1.3, 0.0),
    ]
    torso_rings = []
    for z, rx, ry, cy, chest_bulge in torso_levels:
        def ridge(a, cb=chest_bulge):
            front = max(0.0, -math.sin(a))  # -Y is front
            back = max(0.0, math.sin(a))    # +Y is back
            lat = abs(math.cos(a))
            # Sculpted pec cleft + shoulder width + trapezius hump
            return 1.0 + cb * (front ** 1.6) * (0.4 + 0.6 * math.sin(a * 2.0) ** 2) + 0.14 * back * cb + 0.05 * math.cos(a * 6) + 0.06 * lat
        torso_rings.append(oval_ring((0, cy, z * h_scale), rx, ry, segs=20, ridge_fn=ridge))
    bm_loft_rings(bm_body, torso_rings)

    # Planted muscular legs
    for sx in (-1, 1):
        leg_levels = [
            (0.06, sx * 0.44, -0.06, 0.24, 0.29),
            (0.32, sx * 0.42, -0.02, 0.22, 0.25),
            (0.56, sx * 0.39, -0.07, 0.25, 0.26),  # knee slightly forward
            (0.82, sx * 0.36, 0.0, 0.28, 0.29),    # heavy thigh
            (1.06, sx * 0.30, 0.02, 0.30, 0.31),
        ]
        leg_rings = [oval_ring((cx, cy, z * h_scale), rx, ry, segs=12, ridge_fn=lambda a: 1.0 + 0.05 * math.cos(a * 5)) for z, cx, cy, rx, ry in leg_levels]
        bm_loft_rings(bm_body, leg_rings)

    # Heavy heroic arms + clawed hands
    for sx in (-1, 1):
        arm_reach_fwd = -0.18 if sx == 1 else -0.08
        if agent == "SENTINEL":
            arm_reach_fwd -= 0.14
        arm_levels = [
            (Vector((sx * 0.72 * shoulder_w, -0.04 - hunch, 2.22 * h_scale)), 0.30, 0.30),
            (Vector((sx * 0.96 * shoulder_w, -0.06 - hunch, 1.98 * h_scale)), 0.31, 0.29),
            (Vector((sx * 1.08 * shoulder_w, -0.12 - hunch, 1.66 * h_scale)), 0.25, 0.24),
            (Vector((sx * 1.12 * shoulder_w, arm_reach_fwd - 0.12 - hunch, 1.32 * h_scale)), 0.32, 0.30),
            (Vector((sx * 1.06 * shoulder_w, arm_reach_fwd - 0.22 - hunch, 1.00 * h_scale)), 0.35, 0.32),
            (Vector((sx * 1.00 * shoulder_w, arm_reach_fwd - 0.26 - hunch, 0.80 * h_scale)), 0.26, 0.21),
        ]
        arm_rings = [oval_ring(tuple(c), rx, ry, segs=12, ridge_fn=lambda a: 1.0 + 0.06 * math.cos(a * 4)) for c, rx, ry in arm_levels]
        bm_loft_rings(bm_body, arm_rings)

        # Articulated sculpted palm claws (3 heavy fingers + thumb)
        wrist = Vector((sx * 1.00 * shoulder_w, arm_reach_fwd - 0.26 - hunch, 0.80 * h_scale))
        for fi in (-1, 0, 1):
            fb = wrist + Vector((fi * 0.09, -0.10, -0.02))
            add_curved_horn(
                bm_body,
                fb,
                [(0, 0, 0), (fi * 0.02, -0.05, -0.13), (fi * -0.02, -0.01, -0.24)],
                [0.068, 0.052, 0.022],
                segs=7,
            )
        # Thumb
        add_curved_horn(
            bm_body,
            wrist + Vector((-sx * 0.16, -0.08, -0.02)),
            [(0, 0, 0), (-sx * 0.08, -0.06, -0.09), (-sx * 0.03, -0.09, -0.18)],
            [0.064, 0.048, 0.020],
            segs=7,
        )

    # Sculpted Head (strong jaw, brow overhang, cheekbones, cranium)
    hc = Vector((0, -0.18 - hunch * 1.4, 2.74 * h_scale))
    head_levels = [
        (-0.28, 0.26, 0.29, -0.06),  # chin/jaw
        (-0.14, 0.36, 0.36, -0.08),  # mouth/jawline
        (0.02, 0.42, 0.40, -0.04),   # cheeks
        (0.16, 0.40, 0.42, -0.08),   # heavy brow
        (0.32, 0.37, 0.38, -0.02),   # forehead
        (0.46, 0.26, 0.27, 0.04),    # crown
    ]
    head_rings = []
    for dz, rx, ry, fy in head_levels:
        def h_mod(a, z_rel=dz):
            front = max(0.0, -math.sin(a))
            if z_rel > 0.10 and z_rel < 0.24:
                return 1.0 + 0.22 * (front ** 2.2)  # fierce brow ridge
            if z_rel < -0.08:
                return 1.0 + 0.10 * (front ** 1.5)  # strong ape/yeti jaw
            return 1.0 + 0.05 * math.cos(a * 6)
        head_rings.append(oval_ring((hc.x, hc.y + fy, hc.z + dz), rx, ry, segs=18, ridge_fn=h_mod))
    bm_loft_rings(bm_body, head_rings)

    # Layered sculpted fur mantle / shoulder mane ruff wrapping prominently around neck & back!
    mane_count = 16 if agent != "ARCHIVIST" else 12
    for i in range(mane_count):
        ang = (i / mane_count) * math.tau
        ca, sa = math.cos(ang), math.sin(ang)
        if sa < -0.68:
            continue  # leave chest crystal emblem completely clear!
        base = Vector((ca * 0.56 * shoulder_w, -0.10 - hunch + sa * 0.42, 2.52 * h_scale))
        dvec = Vector((ca * 0.72, sa * 0.72, -0.34 if sa < 0 else -0.58))
        add_fur_tuft(bm_body, base, dvec, width=0.22, thickness=0.11, length=0.62 if sa > -0.1 else 0.42)

    # Upper collar crown ruff framing the sculpted head
    for i in range(9):
        ang = math.pi * 0.08 + (i / 8.0) * math.pi * 0.84
        ca, sa = math.cos(ang), math.sin(ang)
        base = Vector((ca * 0.46, -0.14 - hunch + sa * 0.34, 2.66 * h_scale))
        add_fur_tuft(bm_body, base, Vector((ca * 0.65, sa * 0.55, 0.52)), width=0.14, thickness=0.09, length=0.40)

    # Sculpted nose bridge & brow crest ridge for unmistakable fierce Yeti expression
    add_beveled_plate(bm_body, hc + Vector((0, -0.37, 0.17)), (0.64, 0.16, 0.11), rot_euler=(0.2, 0, 0), bevel_amt=0.032, bevel_segs=2)
    add_beveled_plate(bm_body, hc + Vector((0, -0.40, -0.02)), (0.14, 0.10, 0.14), rot_euler=(0.18, 0, 0), bevel_amt=0.028, bevel_segs=2)

    # Cheek fur flares & chin beard tufts
    for sx in (-1, 1):
        add_fur_tuft(bm_body, hc + Vector((sx * 0.32, -0.22, -0.06)), Vector((sx * 0.72, -0.35, -0.55)), width=0.10, thickness=0.07, length=0.34)
    for bi in (-0.16, -0.08, 0.0, 0.08, 0.16):
        add_fur_tuft(
            bm_body,
            hc + Vector((bi, -0.30, -0.22)),
            Vector((bi * 0.38, -0.34, -0.92)),
            width=0.075,
            thickness=0.055,
            length=0.32 - abs(bi) * 0.45,
        )

    body_obj = create_obj_from_bm(f"{agent}_Body", bm_body, body_mat, parent=root, smooth=True, uv_cube=1.1)

    # ── 2. Dark Eye Socket Recess ────────────────────────────────────────────
    bm_sock = bmesh.new()
    for sx in (-1, 1):
        add_beveled_plate(bm_sock, hc + Vector((sx * 0.145, -0.38, 0.055)), (0.16, 0.12, 0.085), rot_euler=(0.0, sx * 0.18, 0.0), bevel_amt=0.018, bevel_segs=1)
    create_obj_from_bm(f"{agent}_Sockets", bm_sock, dark_mat, parent=root, smooth=False)

    # ── 3. Sculpted Hard-Surface Armor (Pauldrons, Bracers, Boots, Belt, Chest) ─
    bm_armor = bmesh.new()
    bm_accent = bmesh.new()

    # Heavy beveled armored boots flat-planted at Z = 0.0
    for sx in (-1, 1):
        add_beveled_plate(bm_armor, Vector((sx * 0.44, -0.14, 0.12)), (0.48, 0.66, 0.24), bevel_amt=0.055, bevel_segs=2)
        add_beveled_plate(bm_armor, Vector((sx * 0.44, -0.06, 0.34)), (0.42, 0.46, 0.26), rot_euler=(0.12, 0, 0), bevel_amt=0.045, bevel_segs=2)
        add_beveled_plate(bm_accent, Vector((sx * 0.44, -0.42, 0.10)), (0.34, 0.16, 0.14), bevel_amt=0.03, bevel_segs=1)

    # Waist tactical belt + front buckle plate
    add_beveled_plate(bm_armor, Vector((0, -0.02, 1.06 * h_scale)), (1.02 * shoulder_w, 0.78, 0.20), bevel_amt=0.04, bevel_segs=2)
    add_beveled_plate(bm_accent, Vector((0, -0.40, 1.06 * h_scale)), (0.38, 0.14, 0.26), bevel_amt=0.03, bevel_segs=2)

    # Layered shoulder pauldrons (positioned cleanly outside shoulder curve — zero Z-fighting!)
    for sx in (-1, 1):
        add_beveled_plate(
            bm_armor,
            Vector((sx * 0.94 * shoulder_w, -0.06 - hunch, 2.26 * h_scale)),
            (0.64, 0.80, 0.40),
            rot_euler=(0.06, sx * 0.44, sx * -0.14),
            bevel_amt=0.075,
            bevel_segs=2,
        )
        add_beveled_plate(
            bm_accent,
            Vector((sx * 1.07 * shoulder_w, -0.08 - hunch, 2.38 * h_scale)),
            (0.46, 0.56, 0.15),
            rot_euler=(0.06, sx * 0.50, sx * -0.14),
            bevel_amt=0.04,
            bevel_segs=2,
        )
        # Sculpted wrap-around octagonal forearm gauntlets (sized OUTSIDE forearm radius 0.35!)
        arm_fwd = -0.18 if sx == 1 else -0.08
        if agent == "SENTINEL":
            arm_fwd -= 0.14
        add_armored_cuff(
            bm_armor,
            Vector((sx * 1.09 * shoulder_w, arm_fwd - 0.20 - hunch, 1.15 * h_scale)),
            r_bot=0.41,
            r_top=0.38,
            height=0.44,
            sides=8,
            rot_euler=(0.14, sx * -0.08, 0),
        )
        add_armored_cuff(
            bm_accent,
            Vector((sx * 1.09 * shoulder_w, arm_fwd - 0.20 - hunch, 1.15 * h_scale)),
            r_bot=0.445,
            r_top=0.425,
            height=0.14,
            sides=8,
            rot_euler=(0.14, sx * -0.08, 0),
        )

    # Chest harness frame sitting cleanly in front of pectoral surface (zero clipping!)
    add_beveled_plate(
        bm_armor,
        Vector((0, -0.58 - hunch * 0.85, 1.98 * h_scale)),
        (0.84 * shoulder_w, 0.24, 0.62),
        rot_euler=(0.08, 0, 0),
        bevel_amt=0.06,
        bevel_segs=2,
    )
    add_beveled_plate(
        bm_accent,
        Vector((0, -0.66 - hunch * 0.85, 1.98 * h_scale)),
        (0.60 * shoulder_w, 0.12, 0.44),
        rot_euler=(0.08, 0, 0),
        bevel_amt=0.035,
        bevel_segs=2,
    )

    # ── 4. Emissive Core, Eyes, Tusks, Spine Crystals & Signature Archetype Gear ──
    bm_glow = bmesh.new()
    bm_eyes = bmesh.new()
    bm_relic = bmesh.new()
    bm_halo = bmesh.new()

    # Crisp diamond-terminated chest crystal core
    add_bipyramid_crystal(
        bm_glow,
        Vector((0, -0.73 - hunch * 0.85, 1.98 * h_scale)),
        Vector((0, 0, 1)),
        0.27,
        0.27,
        0.16,
        sides=6,
    )

    # Emissive eyes & sharp tusks
    if agent == "SENTINEL":
        # Menacing crimson slit visor eyes
        for sx in (-1, 1):
            add_beveled_plate(bm_eyes, hc + Vector((sx * 0.14, -0.44, 0.055)), (0.16, 0.04, 0.036), rot_euler=(0.0, sx * 0.28, 0.0), bevel_amt=0.008, bevel_segs=1)
    elif agent == "ROUTER":
        # Asymmetric precision optic visor + glowing monocle lens
        add_beveled_plate(bm_eyes, hc + Vector((0.145, -0.44, 0.055)), (0.13, 0.05, 0.06), bevel_amt=0.012, bevel_segs=1)
        add_torus_ring(bm_accent, hc + Vector((0.145, -0.46, 0.055)), 0.095, 0.022, maj_seg=18, min_seg=6, rot_euler=(math.pi / 2, 0, 0))
        add_beveled_plate(bm_eyes, hc + Vector((-0.145, -0.43, 0.055)), (0.11, 0.04, 0.035), bevel_amt=0.008, bevel_segs=1)
    else:
        for sx in (-1, 1):
            add_faceted_crystal(bm_eyes, hc + Vector((sx * 0.145, -0.42, 0.055)), Vector((0, -1, 0)), 0.075, 0.052, sides=6)

    # Lower jaw fangs / ice tusks
    for sx in (-1, 1):
        add_curved_horn(
            bm_glow if agent in ("GLACIER", "RIPPLE") else bm_accent,
            hc + Vector((sx * 0.16, -0.35, -0.20)),
            [(0, 0, 0), (sx * 0.03, -0.07, 0.06), (sx * 0.05, -0.10, 0.16)],
            [0.052, 0.036, 0.011],
            segs=6,
        )

    # Signature Horns, Back Crystals & Floating Relic per Agent!
    if agent == "GLACIER":
        # Majestic branching frost-antler horns
        for sx in (-1, 1):
            add_curved_horn(
                bm_accent,
                hc + Vector((sx * 0.28, 0.02, 0.30)),
                [(0, 0, 0), (sx * 0.28, 0.06, 0.26), (sx * 0.42, 0.18, 0.62), (sx * 0.30, 0.22, 0.90)],
                [0.10, 0.08, 0.052, 0.018],
                segs=8,
            )
            add_curved_horn(
                bm_glow,
                hc + Vector((sx * 0.56, 0.10, 0.60)),
                [(0, 0, 0), (sx * 0.18, -0.02, 0.20), (sx * 0.22, -0.04, 0.38)],
                [0.045, 0.032, 0.010],
                segs=6,
            )
        # Tall back crystal crown
        for cx, cz, dx, ln, rad in [(0, 2.28, 0, 0.92, 0.17), (-0.28, 2.02, -0.4, 0.68, 0.12), (0.28, 2.02, 0.4, 0.68, 0.12), (0, 1.72, 0, 0.62, 0.13)]:
            add_faceted_crystal(bm_glow, Vector((cx, 0.44 - hunch, cz * h_scale)), Vector((dx, 0.8, 0.6)), ln, rad, sides=6)
        # Right-hand crystal planner staff
        staff_base = Vector((1.48, -0.34, 0.02))
        add_faceted_crystal(bm_accent, staff_base, Vector((0, 0, 1)), 2.85, 0.055, sides=6)
        add_beveled_plate(bm_armor, staff_base + Vector((0, 0, 2.75)), (0.34, 0.34, 0.14), bevel_amt=0.03, bevel_segs=1)
        # Hovering planner prism relic (crisp bipyramid!)
        add_bipyramid_crystal(bm_relic, staff_base + Vector((0, 0, 3.12)), Vector((0, 0, 1)), 0.44, 0.34, 0.18, sides=6)
        add_torus_ring(bm_halo, staff_base + Vector((0, 0, 3.12)), 0.36, 0.024, maj_seg=24, min_seg=6, rot_euler=(math.pi * 0.38, 0.25, 0))

    elif agent == "SENTINEL":
        # Fierce swept-back obsidian war-horns + crimson brow crest
        for sx in (-1, 1):
            add_curved_horn(
                bm_armor,
                hc + Vector((sx * 0.32, -0.02, 0.26)),
                [(0, 0, 0), (sx * 0.32, 0.14, 0.14), (sx * 0.48, 0.38, 0.38), (sx * 0.36, 0.56, 0.72)],
                [0.13, 0.10, 0.072, 0.020],
                segs=7,
            )
            # Forearm energy blades
            add_faceted_crystal(
                bm_glow,
                Vector((sx * 1.32 * shoulder_w, -0.36 - hunch, 1.08 * h_scale)),
                Vector((sx * 0.2, -0.85, -0.45)),
                0.78,
                0.085,
                sides=4,
            )
        # Angular spine threat spikes
        for i, z in enumerate((2.36, 2.02, 1.66, 1.34)):
            add_faceted_crystal(bm_glow if i % 2 == 0 else bm_accent, Vector((0, 0.48 - hunch, z * h_scale)), Vector((0, 0.85, 0.52)), 0.72 - i * 0.08, 0.13, sides=4)
        # Crimson threat scanner prism hovering left side (crisp diamond!)
        sc = Vector((-1.62, -0.58, 2.48))
        add_bipyramid_crystal(bm_relic, sc, Vector((0, 0, 1)), 0.36, 0.36, 0.20, sides=4)
        add_torus_ring(bm_halo, sc, 0.40, 0.028, maj_seg=6, min_seg=6, rot_euler=(math.pi * 0.42, 0.4, 0))
        add_torus_ring(bm_halo, sc, 0.54, 0.018, maj_seg=6, min_seg=6, rot_euler=(math.pi * 0.58, -0.5, 0.2))

    elif agent == "ROUTER":
        # Twin angular conduit pylons on back + swept geometric antennae horns
        for sx in (-1, 1):
            add_beveled_plate(
                bm_armor,
                Vector((sx * 0.44, 0.44 - hunch, 2.38 * h_scale)),
                (0.18, 0.22, 1.24),
                rot_euler=(-0.18, sx * -0.14, 0),
                bevel_amt=0.03,
                bevel_segs=1,
            )
            add_beveled_plate(
                bm_glow,
                Vector((sx * 0.44, 0.50 - hunch, 2.66 * h_scale)),
                (0.07, 0.08, 0.82),
                rot_euler=(-0.18, sx * -0.14, 0),
                bevel_amt=0.01,
                bevel_segs=1,
            )
            add_curved_horn(
                bm_accent,
                hc + Vector((sx * 0.28, 0.02, 0.30)),
                [(0, 0, 0), (sx * 0.20, 0.08, 0.22), (sx * 0.22, 0.16, 0.52)],
                [0.08, 0.06, 0.022],
                segs=6,
            )
        # Rotating multi-ring brass/amber gyroscope astrolabe (crisp octahedron!)
        gc = Vector((1.58, -0.52, 2.38))
        add_bipyramid_crystal(bm_relic, gc, Vector((0, 0, 1)), 0.26, 0.26, 0.16, sides=8)
        add_torus_ring(bm_halo, gc, 0.38, 0.028, maj_seg=28, min_seg=6, rot_euler=(0.45, 0.3, 0))
        add_torus_ring(bm_halo, gc, 0.50, 0.022, maj_seg=28, min_seg=6, rot_euler=(1.2, -0.45, 0.3))

    elif agent == "ARCHIVIST":
        # Regal golden brass halo + tall shoulder collar + orbiting crystal evidence tablets
        add_torus_ring(bm_halo, hc + Vector((0, 0.28, 0.14)), 0.72, 0.036, maj_seg=36, min_seg=8, rot_euler=(math.pi / 2, 0, 0))
        add_torus_ring(bm_halo, hc + Vector((0, 0.28, 0.14)), 0.90, 0.020, maj_seg=36, min_seg=6, rot_euler=(math.pi / 2, 0, 0))
        for i in range(8):
            a = (i / 8) * math.tau
            p = hc + Vector((math.cos(a) * 0.81, 0.28, 0.14 + math.sin(a) * 0.81))
            add_faceted_crystal(bm_glow, p, Vector((math.cos(a), 0, math.sin(a))), 0.18, 0.045, sides=4)
        # Crown horns
        for sx in (-1, 1):
            add_curved_horn(
                bm_accent,
                hc + Vector((sx * 0.24, 0.0, 0.34)),
                [(0, 0, 0), (sx * 0.12, 0.05, 0.32), (sx * 0.04, 0.10, 0.62)],
                [0.085, 0.06, 0.018],
                segs=6,
            )
        # Ornate carved robe skirt panels
        for ang in (0.6, 1.5, 2.4, 3.8, 4.7, 5.6):
            p = Vector((math.cos(ang) * 0.56, math.sin(ang) * 0.44, 0.64 * h_scale))
            add_beveled_plate(bm_accent, p, (0.38, 0.10, 0.76 * h_scale), rot_euler=(0.12, 0, ang + math.pi / 2), bevel_amt=0.025, bevel_segs=1)
        # Orbiting glowing evidence tablets
        for idx, (ox, oy, oz, ry) in enumerate([(-1.55, -0.45, 2.20, 0.3), (-1.22, -0.78, 1.72, -0.25), (1.42, -0.32, 2.05, 0.45)]):
            add_beveled_plate(bm_relic, Vector((ox, oy, oz)), (0.32, 0.045, 0.46), rot_euler=(0.15, ry, 0.2 * idx), bevel_amt=0.015, bevel_segs=1)

    elif agent == "RIPPLE":
        # Sleek swept aquatic crystalline crest horns & shoulder fins
        for sx in (-1, 1):
            add_curved_horn(
                bm_accent,
                hc + Vector((sx * 0.22, 0.0, 0.28)),
                [(0, 0, 0), (sx * 0.30, 0.26, 0.28), (sx * 0.44, 0.62, 0.50), (sx * 0.28, 0.90, 0.62)],
                [0.10, 0.085, 0.056, 0.014],
                segs=8,
            )
            # Swept shoulder wave fins
            add_faceted_crystal(
                bm_accent,
                Vector((sx * 0.92 * shoulder_w, 0.10, 2.38 * h_scale)),
                Vector((sx * 0.45, 0.75, 0.48)),
                0.95,
                0.15,
                sides=4,
            )
        # Central dorsal ice-glass crest
        for i, z in enumerate((2.92, 2.48, 2.04)):
            add_faceted_crystal(bm_glow, Vector((0, 0.40, z * h_scale)), Vector((0, 0.92, 0.38)), 0.76 - i * 0.12, 0.11, sides=4)
        # Floating water-drop pendulum orb + concentric ripple rings
        wc = Vector((-1.52, -0.50, 2.26))
        add_bipyramid_crystal(bm_relic, wc, Vector((0, 0, 1)), 0.42, 0.24, 0.19, sides=10)
        add_torus_ring(bm_halo, wc + Vector((0, 0, -0.32)), 0.38, 0.018, maj_seg=32, min_seg=6, rot_euler=(0, 0, 0))
        add_torus_ring(bm_halo, wc + Vector((0, 0, -0.32)), 0.56, 0.012, maj_seg=32, min_seg=6, rot_euler=(0, 0, 0))

    create_obj_from_bm(f"{agent}_Armor", bm_armor, armor_mat, parent=root, smooth=False)
    create_obj_from_bm(f"{agent}_Accent", bm_accent, accent_mat, parent=root, smooth=True)
    create_obj_from_bm(f"{agent}_Glow", bm_glow, glow_mat, parent=root, smooth=False)
    create_obj_from_bm(f"{agent}_Eyes", bm_eyes, eye_mat, parent=root, smooth=False)
    create_obj_from_bm(f"{agent}_Relic", bm_relic, glow_mat, parent=root, smooth=True)
    create_obj_from_bm(f"{agent}_Halo", bm_halo, accent_mat if agent != "SENTINEL" else glow_mat, parent=root, smooth=True)

    return root


YETI_SPECS = [
    {
        "agent": "GLACIER",
        "body": (0.76, 0.85, 0.93, 1.0),
        "body_rough": 0.80,
        "armor": (0.16, 0.25, 0.36, 1.0),
        "armor_metal": 0.68,
        "armor_rough": 0.30,
        "accent": (0.42, 0.74, 0.94, 1.0),
        "accent_metal": 0.28,
        "accent_rough": 0.14,
        "ice_accent": True,
        "glow": (0.28, 0.76, 1.0),
        "eye": (0.45, 0.88, 1.0),
        "glow_str": 3.2,
        "h_scale": 1.02,
        "shoulder_w": 1.04,
        "hunch": 0.04,
        "subsurface": 0.14,
    },
    {
        "agent": "SENTINEL",
        "body": (0.09, 0.105, 0.13, 1.0),
        "body_rough": 0.64,
        "body_metal": 0.32,
        "armor": (0.05, 0.06, 0.08, 1.0),
        "armor_metal": 0.90,
        "armor_rough": 0.26,
        "accent": (0.36, 0.06, 0.08, 1.0),
        "accent_metal": 0.65,
        "accent_rough": 0.22,
        "glow": (1.0, 0.08, 0.14),
        "eye": (1.0, 0.10, 0.16),
        "glow_str": 3.8,
        "h_scale": 1.0,
        "shoulder_w": 1.14,
        "hunch": 0.14,
        "subsurface": 0.0,
    },
    {
        "agent": "ROUTER",
        "body": (0.50, 0.56, 0.62, 1.0),
        "body_rough": 0.40,
        "body_metal": 0.76,
        "body_normal": "metal_normal.png",
        "body_rough_tex": "metal_rough.png",
        "armor": (0.24, 0.28, 0.33, 1.0),
        "armor_metal": 0.92,
        "armor_rough": 0.22,
        "accent": (0.82, 0.56, 0.20, 1.0),
        "accent_metal": 0.90,
        "accent_rough": 0.18,
        "glow": (1.0, 0.56, 0.12),
        "eye": (1.0, 0.70, 0.22),
        "glow_str": 3.4,
        "h_scale": 0.98,
        "shoulder_w": 0.98,
        "hunch": 0.02,
        "subsurface": 0.0,
    },
    {
        "agent": "ARCHIVIST",
        "body": (0.72, 0.67, 0.57, 1.0),
        "body_rough": 0.70,
        "armor": (0.22, 0.20, 0.18, 1.0),
        "armor_metal": 0.58,
        "armor_rough": 0.36,
        "accent": (0.86, 0.69, 0.32, 1.0),
        "accent_metal": 0.88,
        "accent_rough": 0.18,
        "glow": (1.0, 0.76, 0.32),
        "eye": (1.0, 0.86, 0.48),
        "glow_str": 3.2,
        "h_scale": 1.06,
        "shoulder_w": 0.94,
        "hunch": -0.02,
        "subsurface": 0.10,
    },
    {
        "agent": "RIPPLE",
        "body": (0.22, 0.64, 0.66, 1.0),
        "body_rough": 0.20,
        "body_metal": 0.10,
        "body_normal": "ice_normal.png",
        "body_rough_tex": "ice_rough.png",
        "body_coat": 0.94,
        "armor": (0.08, 0.24, 0.28, 1.0),
        "armor_metal": 0.52,
        "armor_rough": 0.18,
        "accent": (0.18, 0.82, 0.76, 1.0),
        "accent_metal": 0.22,
        "accent_rough": 0.10,
        "ice_accent": True,
        "glow": (0.08, 0.88, 0.78),
        "eye": (0.42, 1.0, 0.92),
        "glow_str": 3.4,
        "h_scale": 1.01,
        "shoulder_w": 0.94,
        "hunch": 0.0,
        "subsurface": 0.24,
    },
]


# ─────────────────────────────────────────────────────────────────────────────
# Export & Studio Cycles Render Verification
# ─────────────────────────────────────────────────────────────────────────────

def setup_studio_render(samples=32, res_x=1440, res_y=720):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.refresh_devices()
    use_gpu = False
    for d in prefs.devices:
        d.use = d.type == "OPTIX"
        if d.use:
            use_gpu = True
    if not use_gpu:
        prefs.compute_device_type = "CUDA"
        prefs.refresh_devices()
        for d in prefs.devices:
            d.use = d.type == "CUDA"
            if d.use:
                use_gpu = True
    scene.cycles.device = "GPU" if use_gpu else "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
    scene.view_settings.exposure = 0.2

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.025, 0.042, 0.068, 1.0)
        bg.inputs["Strength"].default_value = 0.65

    # Studio glacial floor plinth
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=14, depth=0.3, location=(0, 0, -0.15))
    floor = bpy.context.active_object
    floor.data.materials.append(
        make_pbr_mat("FloorMat", base_color=(0.11, 0.14, 0.18, 1.0), metallic=0.15, roughness=0.45, normal_tex="basalt_normal.png", rough_tex="basalt_rough.png", uv_scale=8.0)
    )

    # Three-point glacial noir studio lights
    def area(name, loc, target, energy, color, size):
        bpy.ops.object.light_add(type="AREA", location=loc)
        l = bpy.context.active_object
        l.name = name
        l.data.energy = energy
        l.data.color = color
        l.data.size = size
        direction = Vector(target) - Vector(loc)
        l.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()

    area("Key", (7.0, -10.0, 9.0), (0, 0, 1.6), 950, (0.82, 0.92, 1.0), 5.0)
    area("Rim", (-8.0, 8.0, 7.5), (0, 0, 1.8), 1100, (0.48, 0.78, 1.0), 6.0)
    area("Fill", (-8.0, -7.0, 4.0), (0, 0, 1.5), 300, (0.95, 0.80, 0.65), 4.5)


def aim_camera(loc, target, lens=42):
    bpy.ops.object.camera_add(location=loc)
    cam = bpy.context.active_object
    cam.data.lens = lens
    cam.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    bpy.context.scene.camera = cam
    return cam


def export_hierarchy(root_obj, filepath):
    bpy.ops.object.select_all(action="DESELECT")
    root_obj.select_set(True)
    for child in root_obj.children_recursive:
        child.select_set(True)
    bpy.context.view_layer.objects.active = root_obj
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_yup=True,
    )
    size_kb = os.path.getsize(filepath) / 1024
    print(f"[export] {os.path.basename(filepath)} ({size_kb:.1f} KB)")


def main():
    # Ensure textures exist
    if not os.path.exists(os.path.join(TEX_DIR, "fur_normal.png")):
        textures.generate_all(512)

    clear_scene()
    setup_studio_render(samples=28, res_x=1600, res_y=760)

    spacing = 3.55
    roots = []
    for i, spec in enumerate(YETI_SPECS):
        r = build_yeti(spec)
        # Export centered at origin FIRST
        out_path = os.path.join(OUT_MODELS, f"yeti_{spec['agent'].lower()}.glb")
        export_hierarchy(r, out_path)
        # Place for studio lineup render
        r.location = ((i - 2) * spacing, 0.0, 0.0)
        roots.append(r)

    # Render full 5-Yeti lineup cleanly uncropped!
    aim_camera((0.0, -21.0, 3.2), (0.0, 0.0, 1.8), lens=36)
    lineup_path = os.path.join(OUT_RENDERS, "yetis_lineup.png")
    bpy.context.scene.render.filepath = lineup_path
    bpy.ops.render.render(write_still=True)
    print(f"[render] {lineup_path}")

    # Close-up hero shot of GLACIER + SENTINEL pair
    bpy.context.scene.render.resolution_x = 1280
    bpy.context.scene.render.resolution_y = 760
    aim_camera((-5.3, -7.2, 2.35), (-5.3, 0.0, 1.82), lens=42)
    closeup_path = os.path.join(OUT_RENDERS, "yetis_closeup.png")
    bpy.context.scene.render.filepath = closeup_path
    bpy.ops.render.render(write_still=True)
    print(f"[render] {closeup_path}")


if __name__ == "__main__":
    main()
