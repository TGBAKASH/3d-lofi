"""Rebuild the Gate's Alpine chronometer casing. Blender 4.2, no add-ons.

blender --background --factory-startup --python tools/blender/build_gate_clock.py
Append -- --render for an optional local studio proof of the casing alone.
Coordinates below use Three's convention: X right, Y up, Z toward the viewer.
"""
import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "apps/web/public/models/gate_clock.glb"
TAU = math.tau
bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, rgb, metal, rough, coat=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1.0)
    shader.inputs["Metallic"].default_value = metal
    shader.inputs["Roughness"].default_value = rough
    shader.inputs["Coat Weight"].default_value = coat
    shader.inputs["Coat Roughness"].default_value = 0.19
    return mat


# Linear PBR values. The darker relieved areas carry reflections from the snow.
BRASS = material("Burnished_brass", (0.89, 0.515, 0.193), 0.80, 0.28)
BRONZE = material("Patinated_bronze", (0.333, 0.149, 0.057), 0.74, 0.39)
BLUE = material("Glacier_enamel", (0.026, 0.112, 0.156), 0.43, 0.31, 0.52)
STEEL = material("Blued_steel", (0.034, 0.053, 0.078), 0.72, 0.35)
ICE = material("Pale_cabochon", (0.34, 0.72, 0.86), 0.15, 0.13, 0.8)
buckets = {}


def xyz(x, y, z):
    return (x, -z, y)


def solid(mat, levels, caps=True, owner=None, rounded=False):
    """Loft closed cross sections, reusing the first profile for hollow rings."""
    key = owner or "Clock_" + mat.name
    bm = buckets.setdefault(key, (None, mat))[0]
    if bm is None:
        bm = bmesh.new()
        buckets[key] = bm, mat
    rings = [[bm.verts.new(xyz(*point)) for point in ring] for ring in levels]
    for a, b in zip(rings, rings[1:] if caps else rings[1:] + rings[:1]):
        for i in range(len(a)):
            bm.faces.new((a[i - 1], a[i], b[i], b[i - 1])).smooth = rounded
        if rounded:
            # Blend normals around turned metal, keep the lathe profile crisp.
            for i in range(len(a)):
                bm.edges.get((a[i - 1], a[i])).smooth = False
    if caps:
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])


def inset(points, distance):
    p = [Vector(v) for v in points]
    for i, v in enumerate(p):
        u = (v - p[i - 1]).normalized()
        w = (p[(i + 1) % len(p)] - v).normalized()
        n = Vector((-u.y - w.y, u.x + w.x))
        yield v + n * distance / max(0.22, 1.0 + u.dot(w))


def plate(mat, points, back, front, bevel=0.0, owner=None):
    area = sum(x * points[i - 1][1] - y * points[i - 1][0] for i, (x, y) in enumerate(points))
    if area > 0:
        points = points[::-1]
    rings = [[(x, y, back) for x, y in points]]
    if bevel:
        rings.append([(x, y, front - bevel) for x, y in points])
        points = list(inset(points, bevel))
    rings.append([(x, y, front) for x, y in points])
    solid(mat, rings, owner=owner)


def box(mat, x, y, w, h, back, front, bevel=0.0):
    plate(mat, [(x + sx * w / 2, y + sy * h / 2) for sx, sy in
                [(-1, -1), (1, -1), (1, 1), (-1, 1)]], back, front, bevel)


def polar(x, y, r, a):
    return x + r * math.cos(a), y + r * math.sin(a)


def wheel(mat, x, y, profile, n=72, owner=None):
    solid(mat, [[(*polar(x, y, radius, TAU * i / n), z) for i in range(n)]
                for radius, z in profile], caps=False, owner=owner, rounded=True)


def stud(mat, x, y, r, z, h, n=8):
    solid(mat, [[(*polar(x, y, radius, i * TAU / n), layer) for i in range(n)]
                for radius, layer in [(r, z), (r * .92, z + .62 * h), (r * .61, z + h)]])


def crest(side, points, mat, back, front, bevel=0.0):
    plate(mat, [(side * x, y) for x, y in points], back, front, bevel)


def barrel():
    # The radial aperture continues through the body. Front lip clears the
    # interactive indicator even at the tip of its gilded diamond (r = 6.02).
    wheel(STEEL, 0, 0, [(5.79, -1.93), (5.96, -1.93), (6.10, -1.79),
                       (6.10, -0.57), (5.93, -0.46), (5.79, -0.55)])
    wheel(BRONZE, 0, 0, [(6.0, -1.67), (6.17, -1.63), (6.17, -1.43), (6.0, -1.37)])
    wheel(BLUE, 0, 0, [(5.99, -1.01), (6.19, -0.97), (6.26, -0.85),
                      (6.26, 0.02), (6.20, 0.09), (6.005, 0.09), (5.98, -0.03)], 96)
    wheel(BRASS, 0, 0, [(6.18, -0.15), (6.30, -0.10), (6.30, 0.015),
                       (6.25, 0.12), (6.195, 0.12), (6.18, 0.035)], 96)
    # Twenty-four gilded winding markers with four larger cardinal keepers.
    for i in range(24):
        a = i * TAU / 24
        if i % 6:
            stud(BRASS, *polar(0, 0, 6.108, a), .077, .08, .086, 6)
        else:
            c, s = math.cos(a), math.sin(a)
            chamfer = [(6.045, -.23), (6.29, -.38), (6.38, -.18),
                       (6.38, .18), (6.29, .38), (6.045, .23)]
            plate(BRONZE, [(c*u-s*v, s*u+c*v) for u, v in chamfer], -1.06, .22, .055)
            stud(BRASS, c * 6.21, s * 6.21, .138, .21, .12)
            stud(ICE, c * 6.21, s * 6.21, .089, .317, .066, 6)


def escapement(side):
    """Open-spoke bridge with an independent wheel pivot."""
    x, y = side * 4.93, -4.925
    owner = "ClockRotorWest" if side < 0 else "ClockRotorEast"
    # The recessed blue bed makes the teeth visible through the arch openings.
    stud(STEEL, x, y, 1.0, -1.22, .50, 28)
    wheel(BRONZE, x, y, [(.86, -.86), (.95, -.86), (.95, -.49),
                         (.93, -.43), (.875, -.43), (.86, -.48)], 28)
    teeth = 14
    def toothed(r, lift, z):
        return [(*polar(x, y, r + lift * int(j in (1, 2)), TAU * (i + fraction) / teeth), z)
                for i in range(teeth) for j, fraction in enumerate((0., .13, .52, .65))]
    solid(BRASS, [toothed(.67, .142, -.61), toothed(.67, .142, -.325),
                  toothed(.643, .139, -.298), toothed(.534, 0, -.298),
                  toothed(.51, 0, -.325), toothed(.51, 0, -.61)], caps=False, owner=owner)
    for i in range(5):
        a = TAU*i/5
        arc = [(0.05, a-.45), (.58, a+.01), (.58, a+.20), (.05, a+.88)]
        plate(BRASS, [polar(x, y, r, theta) for r, theta in arc], -.59, -.345, .019, owner)
    stud(BRONZE, x, y, .218, -.66, .428, 12)
    stud(ICE, x, y, .133, -.259, .142)
    return owner, xyz(x, y, -.45)


def buttress(s):
    # A heavy plinth with a split truss and an open arch on each shoulder.
    x = s * 4.26
    box(STEEL, x, -7.10, 2.86, .40, -2.60, .26, .085)
    box(BRASS, x, -6.872, 2.67, .11, -2.49, .175, .03)
    box(BLUE, x, -6.68, 2.54, .30, -2.43, .095, .064)
    def face(mat, points, back, front, bevel=0):
        crest(s, points, mat, back, front, bevel)
    face(BLUE, [(3.07,-6.58), (3.46,-5.5), (4.37,-4.35), (5.05,-3.55),
                (5.81,-2.12), (5.94,-2.47), (5.65,-4.71), (5.42,-6.58)], -2.26, -1.14, .128)
    face(BRONZE, [(3.08,-6.56), (3.39,-5.10), (4.07,-4.71), (4.03,-5.67),
                  (3.78,-6.56)], -1.29, -.49, .07)
    face(BRASS, [(3.23,-6.43), (3.52,-5.31), (3.7,-5.20), (3.44,-6.43)], -.54, -.437, .022)
    face(BRONZE, [(4.72,-6.56), (5.17,-5.71), (5.67,-5.42), (5.58,-6.56)], -1.43, -.39, .056)
    face(BRASS, [(5.00,-6.43), (5.24,-5.87), (5.41,-5.78), (5.24,-6.43)], -.398, -.324, .018)
    face(BLUE, [(4.34,-6.37), (4.54,-6.15), (4.34,-5.85), (4.14,-6.15)], -1.19, -.43, .035)
    stud(ICE, s * 4.34, -6.15, .095, -.452, .142, 6)
    for dx in (-.97, .97):
        stud(BRONZE, x + dx, -7.11, .103, .226, .11)


def mountains(s):
    # Alpine enamel crest, clipped to the opening between the two gate towers.
    def face(mat, points, back, front, bevel=0.0):
        crest(s, points, mat, back, front, bevel)
    face(BRONZE, [(.15,5.74), (.35,6.24), (1.16,6.39), (1.44,6.02), (2.54,6.29),
                  (3.16,5.89), (4.01,5.88), (4.70,4.87), (5.63,4.70), (5.64,2.33),
                  (4.95,3.28), (4.10,4.11), (3.12,4.93), (2.,5.50), (1.,5.75)],
         -1.72, -.78, .09)
    face(BLUE, [(1.2,5.84), (1.66,5.86), (2.55,6.115), (3.10,5.715), (3.90,5.73),
                (4.60,4.72), (5.48,4.56), (5.51,2.57), (4.80,3.52), (4.,4.44),
                (3.,5.16), (2.,5.61)], -1., -.53, .056)
    face(BRASS, [(2.04,5.71), (2.50,6.02), (3.01,5.59), (2.58,5.71), (2.42,5.62),
                 (2.32,5.78)], -.58, -.394, .026)
    face(BRASS, [(3.17,5.13), (3.81,5.64), (4.71,4.34), (4.28,4.53),
                 (3.90,4.98), (3.60,4.96)], -.56, -.362, .037)
    face(ICE, [(3.58,5.30), (3.79,5.51), (4.25,4.85), (3.86,5.13), (3.71,5.07)], -.38, -.253, .016)
    # A keyed outer lug and its inlaid ice index.
    face(BRONZE, [(5.51,2.81), (5.54,4.25), (6.03,3.71), (6.08,2.42), (5.95,1.85)],
         -1.52, -.23, .069)
    face(BRASS, [(5.67,3.21), (5.70,3.91), (5.89,3.64), (5.94,2.74)], -.242, -.127, .023)
    stud(ICE, 5.18*s, 4.06, .151, -.57, .247)


def plummet():
    box(BRONZE, 0, -6.54, .104, .92, -1.22, -.76, .024)
    plate(BRASS, [(0,-7.19), (.34,-6.71), (0,-6.36), (-.34,-6.71)], -1.1, -.49, .066)
    plate(ICE, [(0,-7.07), (.21,-6.71), (0,-6.49), (-.21,-6.71)], -.52, -.29, .061)


def export():
    barrel()
    plummet()
    pivots = {}
    for side in (-1, 1):
        mountains(side)
        buttress(side)
        key, pivot = escapement(side)
        pivots[key] = pivot
    parent = bpy.data.objects.new("GateChronometer", None)
    bpy.context.scene.collection.objects.link(parent)
    for name, (bm, mat) in buckets.items():
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
        pivot = Vector(pivots.get(name, (0,0,0)))
        for v in bm.verts:
            x, y, z = v.co.x, v.co.z, -v.co.y
            assert abs(x) <= 6.4 and -7.301 < y <= 6.4 and -3 <= z <= .48
            assert math.hypot(x, y) > 5.65, (name, x, y, z)
            v.co -= pivot
        data = bpy.data.meshes.new(name)
        bm.to_mesh(data)
        bm.free()
        data.materials.append(mat)
        obj = bpy.data.objects.new(name, data)
        bpy.context.scene.collection.objects.link(obj)
        obj.parent = parent
        obj.location = pivot
    bpy.ops.export_scene.gltf(filepath=str(OUT), export_format="GLB", export_yup=True,
                              export_apply=True, export_normals=True, export_texcoords=False,
                              export_materials="EXPORT", export_animations=False)
    print("Wrote", OUT.name, OUT.stat().st_size, "bytes")


def proof():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 10
    scene.cycles.use_denoising = True
    scene.render.resolution_x = scene.render.resolution_y = 916
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.world = bpy.data.worlds.new("Cold twilight")
    scene.world.use_nodes = True
    world = scene.world.node_tree.nodes.get("Background")
    world.inputs["Color"].default_value = (.125, .212, .322, 1.)
    world.inputs["Strength"].default_value = .37
    for pos, tint, size, power in [((6,10,8),(1.,.9,.7),7,1720),
                                    ((-7,4,4),(.60,.80,1.),5,1100),
                                    ((0,-7,5),(.9,.82,.7),6,360)]:
        pt = Vector(xyz(*pos))
        bpy.ops.object.light_add(type="AREA", location=pt)
        lamp = bpy.context.object
        lamp.rotation_euler = (-pt).to_track_quat("-Z", "Y").to_euler()
        lamp.data.energy = power
        lamp.data.color = tint
        lamp.data.size = size
    bpy.ops.object.camera_add(location=xyz(5.4,3.98,38.9))
    camera = bpy.context.object
    camera.rotation_euler = (Vector(xyz(0,-.45,0)) - camera.location).to_track_quat("-Z","Y").to_euler()
    camera.data.lens = 92
    scene.camera = camera
    scene.render.filepath = str(Path(__file__).resolve().parent / "renders/gate_clock.png")
    bpy.ops.render.render(write_still=True)


export()
if "--render" in sys.argv:
    proof()
