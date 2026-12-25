"""
LOFI CITADEL — Monumental Glacial Noir Architecture Asset Generator (Blender 4.2 LTS)

Exports bespoke sculpted PBR-textured GLB architectural monuments:
  - tribunal_monolith.glb    (Central stepped octagonal ziggurat, 8 sweeping ribs, council table, decision crystal cradle)
  - citadel_gate.glb         (Twin-bastion alpine fortress gatehouse, beveled pylons, carved rune lintel, cryo beacons)
  - station_treasury.glb     (Armored circular vault bulkhead, concentric door rings, cryo bars, ice core)
  - station_redteam.glb      (Threat containment arena, angled blast shields, crimson emitter prongs)
  - station_archive.glb      (Crystalline obelisk library shrine, orbiting carved record slabs)
  - station_execution.glb    (Precision titanium signing sanctum, dual interlocking gimbal rings, signing crystal)
  - citadel_wall_segment.glb (Battered brutalist fortress curtain wall with buttresses, battlements, snow cap)
  - alpine_peak.glb          (Sculpted ridged-multifractal jagged glacier mountain peak)
  - ice_crystal_cluster.glb  (Multi-shard faceted translucent glacial crystal formation)

Renders a Cycles OPTIX studio showcase sheet (renders/citadel_assets.png) for visual verification.
"""

import math
import os
import sys
import numpy as np
import bpy
import bmesh
from mathutils import Vector, Matrix, Euler

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import build_yetis as by  # reuse material & bmesh sculpting helpers!

TEX_DIR = os.path.join(HERE, "tex")
OUT_MODELS = os.path.abspath(os.path.join(HERE, "..", "..", "apps", "web", "public", "models"))
OUT_RENDERS = os.path.join(HERE, "renders")
os.makedirs(OUT_MODELS, exist_ok=True)
os.makedirs(OUT_RENDERS, exist_ok=True)


def make_arch_mats():
    return {
        "basalt": by.make_pbr_mat(
            "ArchBasalt",
            base_color=(0.30, 0.35, 0.42, 1.0),
            metallic=0.08,
            roughness=0.80,
            albedo_tex="basalt_albedo.png",
            rough_tex="basalt_rough.png",
            normal_tex="basalt_normal.png",
            normal_strength=1.2,
            uv_scale=0.35,
        ),
        "basalt_dark": by.make_pbr_mat(
            "ArchBasaltDark",
            base_color=(0.14, 0.17, 0.21, 1.0),
            metallic=0.14,
            roughness=0.72,
            albedo_tex="basalt_albedo.png",
            rough_tex="basalt_rough.png",
            normal_tex="basalt_normal.png",
            normal_strength=1.1,
            uv_scale=0.45,
        ),
        "snow": by.make_pbr_mat(
            "ArchSnow",
            base_color=(0.82, 0.90, 0.96, 1.0),
            metallic=0.02,
            roughness=0.68,
            albedo_tex="snow_albedo.png",
            rough_tex="snow_rough.png",
            normal_tex="snow_normal.png",
            normal_strength=0.85,
            uv_scale=0.28,
        ),
        "titanium": by.make_pbr_mat(
            "ArchTitanium",
            base_color=(0.44, 0.50, 0.56, 1.0),
            metallic=0.88,
            roughness=0.28,
            rough_tex="metal_rough.png",
            normal_tex="metal_normal.png",
            normal_strength=0.75,
            coat=0.35,
            coat_rough=0.14,
            uv_scale=0.65,
        ),
        "brass": by.make_pbr_mat(
            "ArchBrass",
            base_color=(0.82, 0.62, 0.28, 1.0),
            metallic=0.92,
            roughness=0.24,
            rough_tex="metal_rough.png",
            normal_tex="metal_normal.png",
            normal_strength=0.45,
            uv_scale=0.8,
        ),
        "ice": by.make_pbr_mat(
            "ArchIce",
            base_color=(0.56, 0.82, 0.96, 1.0),
            metallic=0.05,
            roughness=0.12,
            albedo_tex="ice_albedo.png",
            rough_tex="ice_rough.png",
            normal_tex="ice_normal.png",
            normal_strength=0.7,
            coat=0.95,
            coat_rough=0.05,
            uv_scale=0.5,
        ),
        "cliff": by.make_pbr_mat(
            "ArchCliff",
            base_color=(0.30, 0.35, 0.42, 1.0),
            metallic=0.04,
            roughness=0.88,
            albedo_tex="cliff_albedo.png",
            rough_tex="cliff_rough.png",
            normal_tex="cliff_normal.png",
            normal_strength=1.6,
            uv_scale=0.14,
        ),
        "glow_ice": by.make_pbr_mat("GlowIce", base_color=(0.34, 0.80, 1.0, 1.0), roughness=0.1, emission=(0.28, 0.78, 1.0), emission_strength=3.6),
        "glow_red": by.make_pbr_mat("GlowRed", base_color=(1.0, 0.12, 0.18, 1.0), roughness=0.1, emission=(1.0, 0.10, 0.16), emission_strength=4.2),
        "glow_amber": by.make_pbr_mat("GlowAmber", base_color=(1.0, 0.62, 0.18, 1.0), roughness=0.1, emission=(1.0, 0.58, 0.16), emission_strength=3.6),
        "glow_teal": by.make_pbr_mat("GlowTeal", base_color=(0.14, 0.90, 0.80, 1.0), roughness=0.1, emission=(0.12, 0.88, 0.78), emission_strength=3.6),
    }


def add_oct_step(bm: bmesh.types.BMesh, center_z: float, r_bot: float, r_top: float, height: float, sides: int = 8, rot_z: float = math.pi / 8):
    r0 = [Vector((math.cos(j / sides * math.tau + rot_z) * r_bot, math.sin(j / sides * math.tau + rot_z) * r_bot, center_z)) for j in range(sides)]
    r1 = [Vector((math.cos(j / sides * math.tau + rot_z) * r_top, math.sin(j / sides * math.tau + rot_z) * r_top, center_z + height)) for j in range(sides)]
    by.bm_loft_rings(bm, [r0, r1], cap_bottom=True, cap_top=True)


def add_arch_rib(bm: bmesh.types.BMesh, angle: float, r_start: float, r_end: float, z_start: float, z_peak: float, width: float, depth: float):
    ca, sa = math.cos(angle), math.sin(angle)
    tx, ty = -sa, ca
    steps = 10
    rings = []
    for i in range(steps + 1):
        t = i / steps
        r = r_start * (1.0 - t) + r_end * t
        z = z_start + (z_peak - z_start) * math.sin(t * math.pi * 0.52)
        c = Vector((ca * r, sa * r, z))
        w = width * (1.0 - 0.35 * t)
        d = depth * (1.0 - 0.25 * t)
        rad_dir = Vector((ca, sa, 0))
        tan_dir = Vector((tx, ty, 0))
        up_dir = Vector((0, 0, 1))
        ring = [
            c - tan_dir * w - rad_dir * d * 0.5 - up_dir * d * 0.35,
            c + tan_dir * w - rad_dir * d * 0.5 - up_dir * d * 0.35,
            c + tan_dir * w + rad_dir * d * 0.5 + up_dir * d * 0.35,
            c - tan_dir * w + rad_dir * d * 0.5 + up_dir * d * 0.35,
        ]
        rings.append(ring)
    by.bm_loft_rings(bm, rings, cap_bottom=True, cap_top=True)


def build_tribunal_monolith(mats):
    root = bpy.data.objects.new("TribunalMonolith", None)
    bpy.context.collection.objects.link(root)

    bm_stone = bmesh.new()
    bm_dark = bmesh.new()
    bm_snow = bmesh.new()
    bm_metal = bmesh.new()
    bm_glow = bmesh.new()
    bm_core = bmesh.new()

    # Stepped octagonal brutalist ziggurat dais (top terrace at z = 2.8)
    add_oct_step(bm_dark, 0.0, 12.6, 12.1, 0.72, sides=16)
    add_oct_step(bm_snow, 0.72, 11.4, 11.2, 0.16, sides=16)
    add_oct_step(bm_stone, 0.72, 10.6, 10.1, 0.76, sides=8)
    add_oct_step(bm_snow, 1.48, 9.6, 9.4, 0.14, sides=8)
    add_oct_step(bm_dark, 1.48, 9.0, 8.6, 0.72, sides=8)
    add_oct_step(bm_stone, 2.20, 7.6, 7.2, 0.60, sides=8)

    # Recessed glowing perimeter channels on terrace
    by.add_torus_ring(bm_glow, Vector((0, 0, 2.81)), 6.95, 0.075, maj_seg=32, min_seg=6)
    by.add_torus_ring(bm_glow, Vector((0, 0, 1.50)), 9.72, 0.065, maj_seg=32, min_seg=6)

    # Council stone table ring + central plinth
    add_oct_step(bm_metal, 2.80, 4.15, 4.0, 0.42, sides=16)
    by.add_torus_ring(bm_glow, Vector((0, 0, 3.23)), 3.92, 0.065, maj_seg=40, min_seg=6)

    # 8 sweeping gothic-brutalist arched buttress ribs cradling the central spire
    for i in range(8):
        a = (i / 8) * math.tau + math.pi / 8
        ca, sa = math.cos(a), math.sin(a)
        add_arch_rib(bm_dark, a, 8.3, 2.95, 2.15, 9.8, 0.42, 0.68)
        # Buttress pillar + glowing lantern finial
        by.add_beveled_plate(bm_stone, Vector((ca * 8.45, sa * 8.45, 4.15)), (1.1, 1.1, 4.0), rot_euler=(0, 0, a), bevel_amt=0.14, bevel_segs=2)
        by.add_beveled_plate(bm_metal, Vector((ca * 8.45, sa * 8.45, 6.32)), (1.32, 1.32, 0.34), rot_euler=(0, 0, a), bevel_amt=0.06, bevel_segs=1)
        by.add_faceted_crystal(bm_glow, Vector((ca * 8.45, sa * 8.45, 6.50)), Vector((0, 0, 1)), 1.05, 0.26, sides=6)

    # 5 Yeti Council Pedestals evenly spaced on the outer terrace at r = 5.65m, z = 2.8m
    for i in range(5):
        a = (i / 5) * math.tau - math.pi / 2  # start at front (-Y)
        px, py = math.cos(a) * 5.65, math.sin(a) * 5.65
        add_oct_step(bm_dark, 2.80, 1.32, 1.18, 0.34, sides=8, rot_z=a)
        add_oct_step(bm_metal, 3.14, 1.14, 1.08, 0.10, sides=8, rot_z=a)

    # Central sculpted monolith spire & iron gimbal cradle
    by.add_beveled_plate(bm_dark, Vector((0, 0, 5.20)), (2.45, 2.45, 4.2), rot_euler=(0, 0, math.pi / 8), bevel_amt=0.22, bevel_segs=2)
    for sx in (-1, 1):
        for sy in (-1, 1):
            by.add_beveled_plate(bm_metal, Vector((sx * 1.15, sy * 1.15, 5.4)), (0.36, 0.36, 4.8), rot_euler=(0, 0, 0), bevel_amt=0.06, bevel_segs=1)
    by.add_beveled_plate(bm_metal, Vector((0, 0, 7.55)), (3.1, 3.1, 0.42), rot_euler=(0, 0, math.pi / 8), bevel_amt=0.08, bevel_segs=2)
    # Suspended razor-sharp crystal core (bipyramid!)
    by.add_bipyramid_crystal(bm_core, Vector((0, 0, 9.75)), Vector((0, 0, 1)), 2.85, 2.05, 1.15, sides=6)
    # Outer iron halo collar
    by.add_torus_ring(bm_metal, Vector((0, 0, 9.75)), 2.45, 0.12, maj_seg=36, min_seg=8, rot_euler=(math.pi * 0.48, 0, 0))

    # Flanking stairways toward the Gate (-Y) and flanks
    for sa in (-math.pi / 2, math.pi / 2, 0.0, math.pi):
        ca, s_ = math.cos(sa), math.sin(sa)
        for st in range(5):
            r = 12.2 - st * 0.92
            z = 0.28 + st * 0.56
            by.add_beveled_plate(bm_stone, Vector((ca * r, s_ * r, z)), (3.8, 1.15, 0.56), rot_euler=(0, 0, sa + math.pi / 2), bevel_amt=0.06, bevel_segs=1)

    by.create_obj_from_bm("Tribunal_Stone", bm_stone, mats["basalt"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("Tribunal_Dark", bm_dark, mats["basalt_dark"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("Tribunal_Snow", bm_snow, mats["snow"], parent=root, smooth=True, uv_cube=0.22)
    by.create_obj_from_bm("Tribunal_Metal", bm_metal, mats["titanium"], parent=root, smooth=True, uv_cube=0.5)
    by.create_obj_from_bm("Tribunal_Glow", bm_glow, mats["glow_ice"], parent=root, smooth=False)
    by.create_obj_from_bm("Tribunal_Core", bm_core, mats["ice"], parent=root, smooth=False, uv_cube=0.4)
    return root


def build_citadel_gate(mats):
    root = bpy.data.objects.new("CitadelGate", None)
    bpy.context.collection.objects.link(root)

    bm_stone = bmesh.new()
    bm_dark = bmesh.new()
    bm_snow = bmesh.new()
    bm_metal = bmesh.new()
    bm_ice = bmesh.new()
    bm_glow = bmesh.new()

    for sx in (-1, 1):
        px = sx * 9.0
        # Massive battered pylon bastion
        by.add_beveled_plate(bm_dark, Vector((px, 0, 2.2)), (5.6, 5.8, 4.4), bevel_amt=0.32, bevel_segs=2)
        by.add_beveled_plate(bm_stone, Vector((px, 0, 9.2)), (4.5, 4.7, 10.6), bevel_amt=0.28, bevel_segs=2)
        by.add_beveled_plate(bm_stone, Vector((px, 0, 16.5)), (3.8, 4.0, 4.6), bevel_amt=0.22, bevel_segs=2)
        # Slanted fortress buttresses
        by.add_beveled_plate(bm_dark, Vector((px + sx * 2.8, -1.5, 5.5)), (2.0, 2.4, 11.2), rot_euler=(0.08, sx * -0.18, 0), bevel_amt=0.18, bevel_segs=2)
        by.add_beveled_plate(bm_dark, Vector((px + sx * 2.8, 1.5, 5.5)), (2.0, 2.4, 11.2), rot_euler=(-0.08, sx * -0.18, 0), bevel_amt=0.18, bevel_segs=2)
        # Crown battlements & spire
        by.add_beveled_plate(bm_metal, Vector((px, 0, 19.0)), (4.6, 4.8, 0.72), bevel_amt=0.10, bevel_segs=2)
        by.add_faceted_crystal(bm_dark, Vector((px, 0, 19.35)), Vector((0, 0, 1)), 4.6, 1.8, sides=4)
        by.add_beveled_plate(bm_snow, Vector((px, 0, 18.75)), (4.1, 4.3, 0.25), bevel_amt=0.08, bevel_segs=1)
        # Glowing vertical rune slit
        by.add_beveled_plate(bm_glow, Vector((px, -2.42, 10.5)), (0.34, 0.24, 9.6), bevel_amt=0.04, bevel_segs=1)
        # Base cryo-brazier crystal
        by.add_faceted_crystal(bm_ice, Vector((px - sx * 2.2, -3.2, 0.0)), Vector((sx * -0.2, -0.3, 0.95)), 4.8, 0.92, sides=6)
        by.add_faceted_crystal(bm_glow, Vector((px - sx * 2.7, -3.8, 0.0)), Vector((sx * -0.35, -0.3, 0.9)), 2.8, 0.56, sides=5)

    # Brutalist arch lintel & frieze
    by.add_beveled_plate(bm_dark, Vector((0, 0, 16.4)), (16.4, 4.4, 3.2), bevel_amt=0.22, bevel_segs=2)
    by.add_beveled_plate(bm_stone, Vector((0, 0, 18.2)), (15.6, 3.8, 1.4), bevel_amt=0.14, bevel_segs=2)
    by.add_beveled_plate(bm_snow, Vector((0, 0, 19.0)), (14.8, 3.4, 0.35), bevel_amt=0.12, bevel_segs=1)
    # Angled arch haunches
    for sx in (-1, 1):
        by.add_beveled_plate(bm_stone, Vector((sx * 5.2, 0, 13.4)), (4.2, 3.8, 1.8), rot_euler=(0, sx * 0.65, 0), bevel_amt=0.16, bevel_segs=2)
    # Illuminated horizontal gate seal emblem
    by.add_beveled_plate(bm_glow, Vector((0, -2.28, 16.4)), (10.8, 0.24, 0.42), bevel_amt=0.05, bevel_segs=1)
    by.add_bipyramid_crystal(bm_glow, Vector((0, -2.4, 16.4)), Vector((0, 0, 1)), 1.65, 1.65, 0.68, sides=4)
    # Bridge threshold floor slab
    by.add_beveled_plate(bm_dark, Vector((0, 0, 0.16)), (14.0, 9.6, 0.32), bevel_amt=0.08, bevel_segs=1)

    by.create_obj_from_bm("Gate_Stone", bm_stone, mats["basalt"], parent=root, smooth=False, uv_cube=0.22)
    by.create_obj_from_bm("Gate_Dark", bm_dark, mats["basalt_dark"], parent=root, smooth=False, uv_cube=0.22)
    by.create_obj_from_bm("Gate_Snow", bm_snow, mats["snow"], parent=root, smooth=True, uv_cube=0.2)
    by.create_obj_from_bm("Gate_Metal", bm_metal, mats["titanium"], parent=root, smooth=True, uv_cube=0.4)
    by.create_obj_from_bm("Gate_Ice", bm_ice, mats["ice"], parent=root, smooth=False, uv_cube=0.35)
    by.create_obj_from_bm("Gate_Glow", bm_glow, mats["glow_ice"], parent=root, smooth=False)
    return root


def build_station_treasury(mats):
    root = bpy.data.objects.new("StationTreasury", None)
    bpy.context.collection.objects.link(root)
    bm_s, bm_d, bm_m, bm_g, bm_sn = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()

    add_oct_step(bm_d, 0.0, 7.5, 7.0, 0.85, sides=8)
    add_oct_step(bm_s, 0.85, 6.4, 6.1, 0.55, sides=8)
    add_oct_step(bm_sn, 1.40, 5.7, 5.5, 0.12, sides=8)
    # Armored circular vault bulkhead standing behind dais
    by.add_beveled_plate(bm_d, Vector((0, 2.2, 4.4)), (6.6, 2.2, 6.0), bevel_amt=0.26, bevel_segs=2)
    by.add_torus_ring(bm_m, Vector((0, 0.95, 4.4)), 2.25, 0.34, maj_seg=32, min_seg=10, rot_euler=(math.pi / 2, 0, 0))
    by.add_torus_ring(bm_m, Vector((0, 0.85, 4.4)), 1.48, 0.18, maj_seg=24, min_seg=8, rot_euler=(math.pi / 2, 0, 0))
    for i in range(8):
        a = (i / 8) * math.tau
        by.add_beveled_plate(
            bm_m,
            Vector((math.cos(a) * 1.65, 0.88, 4.4 + math.sin(a) * 1.65)),
            (1.15, 0.22, 0.22),
            rot_euler=(0, -a, 0),
            bevel_amt=0.04,
            bevel_segs=1,
        )
    by.add_faceted_crystal(bm_g, Vector((0, 0.65, 4.4)), Vector((0, -1, 0)), 0.72, 0.68, sides=6)
    by.add_torus_ring(bm_g, Vector((0, 0, 1.54)), 3.6, 0.09, maj_seg=32, min_seg=6)
    # Flanking cryo vault bars
    for sx in (-1, 1):
        by.add_beveled_plate(bm_s, Vector((sx * 4.2, 1.0, 3.6)), (1.1, 1.2, 4.6), bevel_amt=0.14, bevel_segs=2)
        by.add_faceted_crystal(bm_g, Vector((sx * 4.2, 1.0, 5.9)), Vector((0, 0, 1)), 1.1, 0.32, sides=6)

    by.create_obj_from_bm("Treasury_Stone", bm_s, mats["basalt"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("Treasury_Dark", bm_d, mats["basalt_dark"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("Treasury_Metal", bm_m, mats["titanium"], parent=root, smooth=True, uv_cube=0.5)
    by.create_obj_from_bm("Treasury_Glow", bm_g, mats["glow_ice"], parent=root, smooth=False)
    by.create_obj_from_bm("Treasury_Snow", bm_sn, mats["snow"], parent=root, smooth=True, uv_cube=0.25)
    return root


def build_station_redteam(mats):
    root = bpy.data.objects.new("StationRedTeam", None)
    bpy.context.collection.objects.link(root)
    bm_s, bm_d, bm_m, bm_g = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()

    add_oct_step(bm_d, 0.0, 7.6, 7.1, 0.85, sides=8)
    add_oct_step(bm_s, 0.85, 6.2, 5.9, 0.55, sides=8)
    by.add_torus_ring(bm_g, Vector((0, 0, 1.44)), 3.7, 0.11, maj_seg=6, min_seg=6)
    # 6 angled armored blast shields leaning inward toward crimson containment core
    for i in range(6):
        a = (i / 6) * math.tau
        r = 4.6
        ca, sa = math.cos(a), math.sin(a)
        by.add_beveled_plate(
            bm_d,
            Vector((ca * r, sa * r, 3.6)),
            (2.2, 0.55, 4.4),
            rot_euler=(0.24, 0, a + math.pi / 2),
            bevel_amt=0.10,
            bevel_segs=2,
        )
        by.add_beveled_plate(
            bm_g,
            Vector((ca * (r - 0.35), sa * (r - 0.35), 4.0)),
            (0.24, 0.18, 3.1),
            rot_euler=(0.24, 0, a + math.pi / 2),
            bevel_amt=0.03,
            bevel_segs=1,
        )
    # Central crimson containment spire
    by.add_beveled_plate(bm_m, Vector((0, 0, 2.3)), (1.6, 1.6, 1.8), rot_euler=(0, 0, math.pi / 4), bevel_amt=0.12, bevel_segs=2)
    by.add_bipyramid_crystal(bm_g, Vector((0, 0, 4.65)), Vector((0, 0, 1)), 1.95, 1.45, 0.85, sides=4)

    by.create_obj_from_bm("RedTeam_Stone", bm_s, mats["basalt"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("RedTeam_Dark", bm_d, mats["basalt_dark"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("RedTeam_Metal", bm_m, mats["titanium"], parent=root, smooth=True, uv_cube=0.5)
    by.create_obj_from_bm("RedTeam_Glow", bm_g, mats["glow_red"], parent=root, smooth=False)
    return root


def build_station_archive(mats):
    root = bpy.data.objects.new("StationArchive", None)
    bpy.context.collection.objects.link(root)
    bm_s, bm_d, bm_b, bm_g = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()

    add_oct_step(bm_d, 0.0, 7.5, 7.0, 0.85, sides=8)
    add_oct_step(bm_s, 0.85, 6.2, 5.9, 0.55, sides=8)
    by.add_torus_ring(bm_g, Vector((0, 0, 1.44)), 3.6, 0.085, maj_seg=32, min_seg=6)
    # Cluster of monumental stepped archive obelisks
    obelisks = [
        (0, 0, 6.2, 1.15),
        (-2.2, 1.4, 4.8, 0.78),
        (2.3, 1.2, 5.2, 0.82),
        (-2.6, -1.6, 3.6, 0.65),
        (2.4, -1.8, 4.0, 0.72),
    ]
    for ox, oy, h, w in obelisks:
        by.add_beveled_plate(bm_d, Vector((ox, oy, 1.4 + h * 0.5)), (w, w, h), bevel_amt=0.10, bevel_segs=2)
        by.add_faceted_crystal(bm_g, Vector((ox, oy, 1.4 + h)), Vector((0, 0, 1)), 1.05, w * 0.45, sides=4)
        by.add_beveled_plate(bm_b, Vector((ox, oy, 1.4 + h * 0.72)), (w * 1.18, w * 1.18, 0.18), bevel_amt=0.03, bevel_segs=1)
    # Hovering engraved brass/amber record slabs
    for i in range(4):
        a = (i / 4) * math.tau + 0.4
        by.add_beveled_plate(bm_b, Vector((math.cos(a) * 3.1, math.sin(a) * 3.1, 3.9 + (i % 2) * 0.6)), (1.1, 0.14, 1.6), rot_euler=(0.08, 0, a + math.pi / 2), bevel_amt=0.04, bevel_segs=1)

    by.create_obj_from_bm("Archive_Stone", bm_s, mats["basalt"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("Archive_Dark", bm_d, mats["basalt_dark"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("Archive_Brass", bm_b, mats["brass"], parent=root, smooth=True, uv_cube=0.6)
    by.create_obj_from_bm("Archive_Glow", bm_g, mats["glow_amber"], parent=root, smooth=False)
    return root


def build_station_execution(mats):
    root = bpy.data.objects.new("StationExecution", None)
    bpy.context.collection.objects.link(root)
    bm_s, bm_d, bm_m, bm_b, bm_g = bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new(), bmesh.new()

    add_oct_step(bm_d, 0.0, 7.5, 7.0, 0.85, sides=8)
    add_oct_step(bm_s, 0.85, 6.2, 5.9, 0.55, sides=8)
    by.add_torus_ring(bm_g, Vector((0, 0, 1.44)), 3.6, 0.09, maj_seg=36, min_seg=6)
    # 4 titanium anchor pylons
    for i in range(4):
        a = (i / 4) * math.tau + math.pi / 4
        by.add_beveled_plate(bm_m, Vector((math.cos(a) * 3.8, math.sin(a) * 3.8, 3.0)), (0.72, 0.72, 3.6), rot_euler=(0, 0, a), bevel_amt=0.08, bevel_segs=2)
        by.add_faceted_crystal(bm_g, Vector((math.cos(a) * 3.8, math.sin(a) * 3.8, 4.8)), Vector((0, 0, 1)), 0.82, 0.24, sides=6)
    # Interlocking precision signing gimbals around suspended teal crystal
    by.add_torus_ring(bm_m, Vector((0, 0, 4.6)), 2.25, 0.16, maj_seg=36, min_seg=8, rot_euler=(0.35, 0.5, 0))
    by.add_torus_ring(bm_b, Vector((0, 0, 4.6)), 1.65, 0.12, maj_seg=32, min_seg=8, rot_euler=(1.1, -0.4, 0.2))
    by.add_bipyramid_crystal(bm_g, Vector((0, 0, 4.6)), Vector((0, 0, 1)), 1.40, 1.15, 0.62, sides=6)

    by.create_obj_from_bm("Execution_Stone", bm_s, mats["basalt"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("Execution_Dark", bm_d, mats["basalt_dark"], parent=root, smooth=False, uv_cube=0.25)
    by.create_obj_from_bm("Execution_Metal", bm_m, mats["titanium"], parent=root, smooth=True, uv_cube=0.5)
    by.create_obj_from_bm("Execution_Brass", bm_b, mats["brass"], parent=root, smooth=True, uv_cube=0.5)
    by.create_obj_from_bm("Execution_Glow", bm_g, mats["glow_teal"], parent=root, smooth=False)
    return root


def build_wall_segment(mats):
    root = bpy.data.objects.new("CitadelWallSegment", None)
    bpy.context.collection.objects.link(root)
    bm_s, bm_d, bm_sn = bmesh.new(), bmesh.new(), bmesh.new()

    by.add_beveled_plate(bm_d, Vector((0, 0, 5.2)), (14.4, 3.8, 10.4), bevel_amt=0.28, bevel_segs=2)
    by.add_beveled_plate(bm_s, Vector((0, 0, 11.1)), (14.6, 4.5, 1.5), bevel_amt=0.18, bevel_segs=2)
    for ox in (-5.0, 0.0, 5.0):
        by.add_beveled_plate(bm_s, Vector((ox, 0, 12.85)), (3.4, 4.2, 2.0), bevel_amt=0.16, bevel_segs=2)
        by.add_beveled_plate(bm_sn, Vector((ox, 0, 13.95)), (3.2, 4.0, 0.28), bevel_amt=0.08, bevel_segs=1)
    # Heavy vertical buttresses
    for ox in (-6.6, 0.0, 6.6):
        by.add_beveled_plate(bm_d, Vector((ox, -2.0, 5.0)), (1.5, 1.6, 10.0), rot_euler=(0.06, 0, 0), bevel_amt=0.16, bevel_segs=2)

    by.create_obj_from_bm("Wall_Stone", bm_s, mats["basalt"], parent=root, smooth=False, uv_cube=0.20)
    by.create_obj_from_bm("Wall_Dark", bm_d, mats["basalt_dark"], parent=root, smooth=False, uv_cube=0.20)
    by.create_obj_from_bm("Wall_Snow", bm_sn, mats["snow"], parent=root, smooth=True, uv_cube=0.20)
    return root


def build_alpine_peak(mats):
    root = bpy.data.objects.new("AlpinePeak", None)
    bpy.context.collection.objects.link(root)
    bm = bmesh.new()
    rng = np.random.default_rng(42)

    # Sculpted jagged glacial peak using ridged radial profile
    levels = 8
    segs = 14
    rings = []
    for li in range(levels):
        t = li / (levels - 1)
        z = t * 54.0
        base_r = (1.0 - t) ** 1.18 * 32.0 + 0.6
        ring = []
        for j in range(segs):
            a = (j / segs) * math.tau
            ridge = 1.0 + 0.28 * math.sin(a * 3.0 + t * 1.4) + 0.16 * math.cos(a * 5.0 - t * 2.2) + float(rng.uniform(-0.08, 0.08))
            drift_x = math.sin(t * 2.2) * 3.2
            drift_y = math.cos(t * 1.7) * 2.4
            ring.append(Vector((math.cos(a) * base_r * ridge + drift_x, math.sin(a) * base_r * ridge + drift_y, z)))
        rings.append(ring)
    by.bm_loft_rings(bm, rings, cap_bottom=True, cap_top=True)
    by.create_obj_from_bm("Peak_Rock", bm, mats["cliff"], parent=root, smooth=False, uv_cube=0.05)

    # Snow-mantled upper crags
    bm_sn = bmesh.new()
    for li in range(4):
        a = (li / 4) * math.tau + 0.3
        by.add_faceted_crystal(
            bm_sn,
            Vector((math.cos(a) * 4.0, math.sin(a) * 4.0, 24.0 + li * 4.5)),
            Vector((math.cos(a) * 0.35, math.sin(a) * 0.35, 0.92)),
            16.0 - li * 1.5,
            5.5 - li * 0.6,
            sides=5,
        )
    by.create_obj_from_bm("Peak_Snow", bm_sn, mats["snow"], parent=root, smooth=False, uv_cube=0.08)
    return root


def build_ice_crystal_cluster(mats):
    root = bpy.data.objects.new("IceCrystalCluster", None)
    bpy.context.collection.objects.link(root)
    bm = bmesh.new()
    shards = [
        ((0, 0, 0), (0.05, 0.08, 1.0), 6.4, 1.15),
        ((-1.2, 0.5, 0), (-0.36, 0.2, 0.9), 4.6, 0.85),
        ((1.3, -0.4, 0), (0.38, -0.18, 0.9), 5.0, 0.92),
        ((-0.4, -1.2, 0), (-0.15, -0.42, 0.88), 3.4, 0.68),
        ((0.6, 1.1, 0), (0.28, 0.36, 0.88), 3.8, 0.72),
        ((2.1, 0.7, 0), (0.58, 0.25, 0.76), 2.8, 0.52),
    ]
    for pos, d, ln, r in shards:
        by.add_faceted_crystal(bm, Vector(pos), Vector(d), ln, r, sides=6)
    by.create_obj_from_bm("Crystal_Ice", bm, mats["ice"], parent=root, smooth=False, uv_cube=0.35)
    return root


def main():
    by.clear_scene()
    by.setup_studio_render(samples=24, res_x=1600, res_y=900)
    mats = make_arch_mats()

    builders = [
        ("tribunal_monolith", build_tribunal_monolith, (0, 0, 0)),
        ("citadel_gate", build_citadel_gate, (0, 26, 0)),
        ("station_treasury", build_station_treasury, (-22, 6, 0)),
        ("station_redteam", build_station_redteam, (22, 6, 0)),
        ("station_archive", build_station_archive, (-18, -20, 0)),
        ("station_execution", build_station_execution, (18, -20, 0)),
        ("citadel_wall_segment", build_wall_segment, (24, 42, 0)),
        ("alpine_peak", build_alpine_peak, (-44, 38, 0)),
        ("ice_crystal_cluster", build_ice_crystal_cluster, (14, -2, 0)),
    ]

    for name, fn, render_loc in builders:
        obj = fn(mats)
        out_path = os.path.join(OUT_MODELS, f"{name}.glb")
        by.export_hierarchy(obj, out_path)
        obj.location = render_loc

    # Broad sunlit-noir studio showcase shot of the exported Citadel assets
    for l in bpy.data.objects:
        if l.type == "LIGHT":
            l.data.energy *= 4.5
            l.location = (l.location.x * 3.5, l.location.y * 3.5, l.location.z * 3.5)
            l.data.size = 18.0
    # Expand floor
    for o in bpy.data.objects:
        if o.type == "MESH" and o.name.startswith("Cylinder"):
            o.scale = (6, 6, 1)

    by.aim_camera((28, -56, 30), (0, 0, 6), lens=32)
    render_path = os.path.join(OUT_RENDERS, "citadel_assets.png")
    bpy.context.scene.render.filepath = render_path
    bpy.ops.render.render(write_still=True)
    print(f"[render] {render_path}")


if __name__ == "__main__":
    main()
