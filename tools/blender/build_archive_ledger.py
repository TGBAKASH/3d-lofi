"""Original polar surveyor's ledger for the Archive. Rebuild with Blender 4.2.

blender --background --factory-startup --python tools/blender/build_archive_ledger.py
Add -- --render to produce local proof views after exporting the static mesh.
All design coordinates are X right, Y up, Z toward the reader in Three.js.
"""
import json
import math
from pathlib import Path
import struct
import sys

import bpy
import bmesh
from mathutils import Vector

ROOT = Path(__file__).resolve().parents[2]
MODEL = ROOT / "apps/web/public/models/archive_ledger.glb"
STUDIO = ROOT / "apps/web/build/ledger-art"
TAU = math.tau
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
parts = {}


def material(label, color, metallic, roughness, coat=0.0):
    mat = bpy.data.materials.new(label)
    mat.use_nodes = True
    mat.use_backface_culling = True
    shader = mat.node_tree.nodes["Principled BSDF"]
    for socket, value in {
        "Base Color": (*color, 1.0), "Metallic": metallic, "Roughness": roughness,
        "Coat Weight": coat, "Coat Roughness": .23,
    }.items():
        shader.inputs[socket].default_value = value
    parts[label] = (bmesh.new(), mat)
    return label


# Linear reflectance values. Warm edges sit between chalky paper and blue hide.
HIDE = material("Midnight_calfskin", (.020, .075, .136), .13, .39, .20)
INK = material("Indigo_inset", (.0075, .020, .043), .15, .52)
BRONZE = material("Rubbed_bronze", (.385, .171, .056), .68, .39)
GOLD = material("Surveyor_brass", (.935, .556, .187), .79, .27)
ENAMEL = material("Glacial_enamel", (.070, .435, .605), .21, .19, .65)
PAPER = material("Parchment", (.922, .790, .555), .0, .76)
DECKLE = material("Ochre_deckle", (.677, .420, .168), .14, .54)
SILK = material("Madder_silk", (.474, .015, .048), .09, .49, .08)


def blender(x, y, z):
    return x, -z, y


def loft(mat, rings, hollow=False):
    """One closed shell per component, collected in one draw per material."""
    bm = parts[mat][0]
    loops = [[bm.verts.new(blender(*point)) for point in ring] for ring in rings]
    for a, b in zip(loops, loops[1:] + (loops[:1] if hollow else [])):
        assert len(a) == len(b)
        for i in range(len(a)):
            bm.faces.new((a[i - 1], a[i], b[i], b[i - 1]))
    if not hollow:
        bm.faces.new(loops[0][::-1])
        bm.faces.new(loops[-1])


def ccw(points):
    area = sum(x * points[i-1][1] - y * points[i-1][0] for i, (x, y) in enumerate(points))
    return points[::-1] if area > 0 else points


def offset(points, width):
    if width == 0:
        return points
    vertices = list(map(Vector, points))
    result = []
    for i, p in enumerate(vertices):
        a = (p - vertices[i - 1]).normalized()
        b = (vertices[(i + 1) % len(vertices)] - p).normalized()
        shift = Vector((-a.y - b.y, a.x + b.x)) * (width / max(.22, 1 + a.dot(b)))
        result.append(p + shift)
    return result


def relief(mat, outline, profile, hollow=False, rear=False):
    outline = ccw(outline)
    loft(mat, [[(x, y, -z if rear else z) for x, y in offset(outline, inset)]
               for inset, z in profile], hollow)


def plate(mat, outline, base, tip, bevel=0., rear=False):
    profile = [(0, base)]
    if bevel:
        profile.append((0, tip - bevel))
    profile.append((bevel, tip))
    relief(mat, outline, profile, rear=rear)


def edge(mat, outline, width, base, tip, bevel=0., rear=False):
    profile = [(0, base)]
    if bevel:
        profile.append((0, tip - bevel))
    profile.extend([(bevel, tip), (width-bevel, tip)])
    if bevel:
        profile.append((width, tip - bevel))
    profile.append((width, base))
    relief(mat, outline, profile, hollow=True, rear=rear)


def rect(x0, x1, y0, y1, r=0., steps=1):
    if not r:
        return [(x0,y0), (x1,y0), (x1,y1), (x0,y1)]
    pts = []
    for i, (x, y) in enumerate(((x1-r,y1-r), (x0+r,y1-r), (x0+r,y0+r), (x1-r,y0+r))):
        for j in range(steps+1):
            a = TAU * (i + j/steps) / 4
            pts.append((x + r*math.cos(a), y + r*math.sin(a)))
    return pts


def polygon(x, y, rx, ry=None, n=8, angle=0.):
    ry = rx if ry is None else ry
    return [(x + rx*math.cos(angle + i*TAU/n), y + ry*math.sin(angle + i*TAU/n)) for i in range(n)]


def stud(mat, x, y, r, base, tip, n=6, rear=False):
    outline = polygon(x, y, r, n=n, angle=TAU/(2*n))
    relief(mat, outline, [(0,base), (.07*r,base+.52*(tip-base)), (.42*r,tip)], rear=rear)


def line(mat, a, b, width, base, tip, rear=False):
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    h = Vector((-d.y, d.x)) * (width/2)
    plate(mat, [a-h,b-h,b+h,a+h], base, tip, rear=rear)


def star(mat, x, y, rx, ry, base, tip, rear=False):
    # Four long compass points and four shorter, low facets.
    points = [(x+rx*r*math.cos(i*TAU/16), y+ry*r*math.sin(i*TAU/16))
              for i, r in enumerate((1.,.28,.56,.28)*4)]
    loft(mat, [[(x+(u-x)*k, y+(v-y)*k, -z if rear else z) for u,v in points]
               for k,z in [(1,base),(.30,tip)]])


def mirror(points, side, end=1):
    return [(side*x, end*y) for x,y in points]


def boards(side):
    # Thick rounded leather over solid boards. A narrow welt, a rolled gold
    # line, and the sloping edge of the indigo liner frame the gilded block.
    outline = mirror(rect(.033,4.115,-2.620,2.620,.164,4), side)
    relief(HIDE, outline, [(.060,-.558),(.020,-.542),(0,-.499),(0,-.338),
                           (.012,-.307),(.043,-.287),(.067,-.281)])
    edge(BRONZE, mirror(rect(.046,4.118,-2.623,2.623,.167,4), side),
         .028, -.479,-.407,.008)
    edge(GOLD, mirror(rect(.132,4.053,-2.558,2.558,.127,3), side),
         .018,-.300,-.269,.004)
    plate(INK, mirror(rect(.063,3.879,-2.392,2.392,.068,2), side), -.29,-.243,.022)
    edge(BRONZE, mirror(rect(.085,3.863,-2.377,2.377,.062,2), side),
         .021,-.252,-.229,.005)
    # Broken-in brass ridges on the hinge next to each board.
    for x in (.132,.259):
        plate(BRONZE, mirror(rect(x-.016,x+.016,-2.548,2.548), side), -.32,-.253,.008)


def pages(side):
    # Each signature is a separate low-relief layer, successively inset
    # towards the reader. The uppermost sheet has a rectangular plane with
    # exactly four vertices and NO bevel, ready for the two interactive leaves.
    layers = [
        (DECKLE, .104,3.838,2.351, -.260,-.212),
        (GOLD,   .100,3.841,2.354, -.214,-.193),
        (PAPER,  .098,3.832,2.345, -.194,-.156),
        (DECKLE, .091,3.835,2.347, -.157,-.143),
        (PAPER,  .080,3.824,2.340, -.144,-.105),
        (GOLD,   .079,3.821,2.337, -.106,-.094),
        (DECKLE, .073,3.818,2.333, -.095,-.068),
        (PAPER,  .070,3.805,2.322, -.069,-.047),
        (DECKLE, .066,3.800,2.317, -.048,-.037),
        (PAPER,  .062,3.796,2.312, -.038,-.019),
        (GOLD,   .061,3.792,2.308, -.020,-.012),
        (PAPER,  .060,3.780,2.300, -.013, .000),
    ]
    for mat, a,b,h,base,tip in layers:
        outline = mirror(rect(a,b,-h,h, .023 if tip else 0., 1), side)
        plate(mat, outline, base, tip, .004 if tip else 0.)


def corner(side, end):
    # Cast L-shaped corner shoes. Tapered ends and bright inset arrows
    # lead up to a deep-blue socket containing a little eight-point star.
    def shape(points):
        return mirror(points, side, end)
    outline = shape([
        (3.281,2.512),(3.396,2.406),(3.529,2.444),(3.731,2.412),
        (3.830,2.362),(3.899,2.237),(3.931,1.982),(3.896,1.862),
        (4.008,1.735),(4.137,1.849),(4.137,2.447),(4.112,2.547),
        (4.055,2.615),(3.957,2.642),(3.396,2.642),
    ])
    relief(BRONZE, outline, [(.019,-.586),(0,-.560),(0,-.185),(.021,-.151)])
    plate(GOLD, shape([
        (3.336,2.513),(3.423,2.455),(3.525,2.499),(3.817,2.449),
        (3.865,2.488),(3.531,2.563),(3.450,2.541),(3.424,2.598),
    ]), -.175,-.122,.009)
    plate(GOLD, shape([
        (4.007,1.798),(4.071,1.878),(4.045,1.964),(4.021,2.303),
        (3.964,2.325),(3.979,1.992),(3.944,1.899),
    ]), -.176,-.119,.009)
    x,y = side*3.965, end*2.462
    socket = polygon(x,y,.151,.153,8,TAU/16)
    plate(GOLD,socket,-.160,-.109,.012)
    plate(INK,polygon(x,y,.127,.130,8,TAU/16),-.118,-.096,.007)
    star(GOLD,x,y,.103,.116,-.098,-.067)
    stud(ENAMEL,x,y,.042,-.077,-.046,8)
    for a,b in ((3.439,2.511),(4.010,1.893)):
        stud(ENAMEL,a*side,b*end,.026,-.130,-.096)


def buckle(side):
    # The double-leaf clasp projects beyond the fore-edge. Long blue panels
    # and an alpine ice cabochon distinguish its central pivot from the caps.
    def shape(points):
        return mirror(points, side)
    plate(BRONZE, shape([
        (3.884,-.376),(3.972,-.554),(4.081,-.417),(4.115,-.236),
        (4.186,-.154),(4.186,.154),(4.115,.236),(4.081,.417),
        (3.972,.554),(3.884,.376),(3.919,.236),(3.853,.135),
        (3.853,-.135),(3.919,-.236),
    ]),-.573,-.160,.026)
    plate(HIDE, shape(polygon(3.991,0,.127,.432,8)), -.180,-.119,.014)
    edge(GOLD, shape(polygon(3.991,0,.121,.424,8)),.024,-.136,-.102,.004)
    plate(BRONZE, shape(rect(4.079,4.217,-.171,.171,.038,2)), -.518,-.105,.016)
    for sign in (-1,1):
        y = sign*.11
        plate(GOLD, shape(rect(4.104,4.225,y-.028,y+.028,.010)), -.521,-.084,.010)
        stud(GOLD,3.978*side,.461*sign,.034,-.164,-.109)
        plate(GOLD,shape(polygon(3.991,.268*sign,.032,.071,4)),-.121,-.085,.008)
    # Faceted ice inset in a stepped octagonal bezel.
    x = 3.991*side
    plate(GOLD, polygon(x,0,.152,.184,8), -.140,-.073,.015)
    plate(INK,polygon(x,0,.119,.149,8), -.086,-.063,.006)
    relief(ENAMEL, polygon(x,0,.094,.125,6,TAU/12), [(0,-.071),(.011,-.044),(.047,-.011)])
    # Brass set-down tabs above and below the clasp.
    for end in (-1,1):
        y = end*1.203
        plate(BRONZE,shape(rect(3.870,4.156,y-.104,y+.104,.039)),-.562,-.213,.018)
        plate(GOLD,shape(rect(3.900,4.164,y-.047,y+.047,.021)),-.564,-.18,.012)
        stud(INK,3.966*side,y,.033,-.190,-.151)


def atlas(side, end):
    # A miniature horizon of four crests floats between two linked
    # constellations. The lower border uses a different group of peaks.
    def point(x,y):
        return side*x,end*y
    def ridge(coords):
        return [point(x,y) for x,y in coords]
    if end > 0:
        peaks = [(1.131,2.407),(1.435,2.513),(1.548,2.464),(1.859,2.595),
                 (2.039,2.498),(2.182,2.549),(2.453,2.411)]
    else:
        peaks = [(1.126,2.407),(1.388,2.510),(1.543,2.476),(1.723,2.562),
                 (1.878,2.472),(2.048,2.524),(2.417,2.407)]
    plate(INK, ridge(peaks + [(2.259,2.394),(1.268,2.394)]), -.287,-.236)
    for i in (1,3,5):
        summit = peaks[i]
        above = (summit[0],summit[1]+.018)
        foot = (summit[0]+.054, 2.409)
        left = Vector(peaks[i-1]).lerp(Vector(above),.065)
        right = Vector(peaks[i+1]).lerp(Vector(above),.065)
        plate(GOLD, ridge([left,above,right,
                           (summit[0]+.057,summit[1]-.037),
                           (summit[0]+.012,summit[1]-.051),
                           (summit[0]-.028,summit[1]-.027)]), -.244,-.194)
        plate(BRONZE, ridge([summit,foot,(summit[0]+.128,2.409)]),-.230,-.20)
    # Delicate polygonal constellations etched in the leather margins.
    a = [(0.302,2.450),(.433,2.513),(.590,2.423),(.868,2.486),(1.052,2.441)]
    b = [(2.505,2.439),(2.667,2.518),(2.798,2.466),(3.059,2.518),(3.248,2.425)]
    for row in (a,b):
        nodes = [point(x, y if side*end > 0 else 4.937-y) for x,y in row]
        for left,right in zip(nodes,nodes[1:]):
            line(GOLD,left,right,.014,-.284,-.260)
        for i,(x,y) in enumerate(nodes):
            if i == 2:
                plate(GOLD,polygon(x,y,.064,.066,4),-.271,-.233,.007)
                stud(ENAMEL,x,y,.032,-.239,-.212)
            else:
                stud(GOLD,x,y,.021 if i in (0,4) else .028,-.272,-.238,5)
    # A single compass dart occupies each gap along the long edge.
    for y in (.856, 1.522):
        x,y = point(3.969,y)
        plate(GOLD,polygon(x,y,.046,.116,4),-.285,-.246,.008)
        stud(INK,x,y,.020,-.253,-.231)


def binding():
    # Rolled, ribbed spine. Only this narrow central bead breaches z=0.
    def roll(mat, x, width, z, depth, bottom, top, n=12):
        loft(mat,[[(u,y,w) for u,w in polygon(x,z,width,depth,n,TAU/(2*n))]
                  for y in (bottom, top)])
    roll(INK,0,.206,-.412,.210,-2.621,2.621,16)
    roll(HIDE,0,.054,-.119,.142,-2.403,2.403)
    for side in (-1,1):
        roll(GOLD,side*.033,.007,.010,.009,-2.402,2.402,6)
    for y in (-2.21,-1.50,-.75,0,.75,1.50,2.21):
        roll(BRONZE,0,.048,.009,.025,y-.071,y+.071,8)
        roll(GOLD,0,.049,.010,.033,y-.026,y+.026,8)
    # Folded end bands crest over the top and bottom cover margins.
    for end in (-1,1):
        def shape(points):
            return mirror(points,1,end)
        plate(BRONZE,shape(rect(-.228,.228,2.364,2.663,.048)), -.591,-.121,.021)
        plate(GOLD,shape(rect(-.205,.205,2.540,2.662,.024)), -.603,-.089,.017)
        plate(INK,shape(polygon(0,2.491,.152,.125,8)), -.134,-.066,.012)
        stud(GOLD,0,2.491*end,.092,-.073,-.033,8)
        stud(ENAMEL,0,2.491*end,.052,-.039,-.012)
        for x in (-.153,.153):
            stud(BRONZE,x,2.608*end,.028,-.091,-.052)


def reverse_tooling(s):
    """On the outer boards, a sun and peaks set into a surveyor's compass."""
    cx = 2.072
    def medallion(points):
        return [(s*(x+cx), y) for x,y in points]
    def emboss(mat, points, base=.555, tip=.573, bevel=0.):
        plate(mat,medallion(points),base,tip,bevel,rear=True)

    # Gold tooling frames a dark pressed panel. No letters or textures.
    for mat,margin,fillet in [(BRONZE,.235,.048),(GOLD,.316,.020)]:
        outline = rect(.142+margin,4.10-margin,-2.60+margin,2.60-margin,.188)
        edge(mat,mirror(outline,s),fillet,.550,.571,rear=True)
    for sx in (-1,1):
        for sy in (-1,1):
            emboss(GOLD,[(sx*x,sy*y) for x,y in [(1.169,2.140),(1.465,2.140),
                                                   (1.465,1.842),(1.381,2.050)]])
            stud(ENAMEL,s*(cx+1.414*sx),sy*2.082,.039,.565,.585,rear=True)
    field = [(0,2.015),(-.235,1.41),(-1.18,.65),(-1.37,0),
             (-1.18,-.65),(-.235,-1.41),(0,-2.015),(.235,-1.41),
             (1.18,-.65),(1.37,0),(1.18,.65),(.235,1.41)]
    emboss(INK,field)
    edge(GOLD,medallion(field),.036,.570,.582,rear=True)
    edge(BRONZE,medallion(polygon(0,0,1.052, n=24)),.122,.570,.579,rear=True)
    edge(GOLD,medallion(polygon(0,0,1.023, n=24)),.027,.575,.587,rear=True)
    # The two boards carry complementary day and night emblems.
    if s > 0:
        emboss(GOLD,polygon(0,.584,.237,n=16),.569,.591,.010)
        emboss(ENAMEL,polygon(0,.584,.169,n=16),.584,.596)
    else:
        star(GOLD,s*cx,.597,.310,.258,.570,.598,rear=True)
        stud(ENAMEL,s*cx,.597,.074,.591,.609,rear=True)
    # Ridge facets use different metals to preserve the silhouette when
    # the light runs parallel to the engraved flank.
    for x,peak,base,span in [(-.531,.173,-.408,.326),(.548,.087,-.441,.317),(0.,.401,-.744,.555)]:
        center = x+span*.256
        level = .576 if x else .587
        emboss(BRONZE,[(x-span,base),(x,peak),(center,base)],level-.014,level)
        emboss(GOLD,[(x+.011,peak-.016),(x+span,base),(center+.016,base)],level-.014,level+.002)
        h = peak-base
        emboss(ENAMEL,[(x-span*.455,peak-.45*h),(x,peak+.025),
                      (x+span*.447,peak-.45*h),(x+.095*span,peak-.31*h),
                      (x-.057*span,peak-.415*h),(x-.164*span,peak-.298*h)],
               level-.003,level+.009)
    for end in (-1,1):
        emboss(GOLD,[(0,end*1.814),(.122,end*1.430),(0,end*1.118),(-.122,end*1.430)],
               .571,.585)
        emboss(ENAMEL,polygon(0,end*1.429,.046,.153,4),.577,.594)
        for x in (-1.171,1.171):
            if end == 1:
                emboss(GOLD,polygon(x,0,.104,.167,4),.572,.589)
            line(GOLD,(s*(cx+math.copysign(.198,x)),1.254*end),
                 (s*(cx+x*.72),.795*end),.016,.569,.58,rear=True)


def bookmark():
    # Pleated silk returns between the signatures. A shallow ridge catches
    # the light; two separate woven edges follow the same folds into the tails.
    sections = [
        (2.844,-2.277,-.091,.124),
        (2.844,-2.354,-.065,.124),
        (2.850,-2.477,-.045,.125),
        (2.868,-2.621,-.056,.129),
        (2.915,-2.759,-.114,.137),
        (2.957,-2.871,-.147,.144),
        (2.973,-3.031,-.130,.149),
    ]

    def pos(i,u,d):
        x,y,z,w = sections[i]
        notch = (1-abs(u))*.132 if i == len(sections)-1 else 0.
        return (x+w*u, y+notch+u*.017, z+d+(.014 if i%3 else .009)*(1-abs(u)))

    # A loft along the tail leaves a true V cut and no open shell.
    for mat, steps, d0, d1 in [
        (SILK,(-1.,-.56,0.,.56,1.),-.016,.0),
        (GOLD,(-.832,-.737),-.003,.004),
        (GOLD,(.737,.832),-.003,.004),
    ]:
        contours = []
        for i in range(len(sections)):
            contours.append([pos(i,u,d1) for u in steps] + [pos(i,u,d0) for u in steps[::-1]])
        loft(mat,contours)
    # Tiny brass station badge stitched onto the visible straight portion.
    plate(GOLD,polygon(2.866,-2.559,.070,.098,4),-.070,-.024,.009)
    plate(SILK,polygon(2.866,-2.559,.042,.066,4),-.043,-.019,.004)
    stud(GOLD,2.866,-2.559,.021,-.024,-.009,6)


def orient(bm):
    # Some concave bezels have a centroid outside their own silhouette.
    # Blender's automatic normal pass alone can invert an isolated shell.
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    todo = set(bm.faces)
    while todo:
        shell = [todo.pop()]
        for face in shell:
            for e in face.edges:
                for neighbor in e.link_faces:
                    if neighbor in todo:
                        shell.append(neighbor)
                        todo.remove(neighbor)
        # Signed volume relative to a nearby point keeps the small pin
        # heads well-conditioned even on the outermost fore-edge.
        origin = shell[0].verts[0].co
        volume = 0.
        for face in shell:
            a,b,c = [v.co-origin for v in face.verts]
            volume += a.dot(b.cross(c))
        assert abs(volume) > 1e-10
        if volume < 0:
            bmesh.ops.reverse_faces(bm, faces=shell)
    bm.normal_update()


def export():
    parent = bpy.data.objects.new("ArchiveLedger", None)
    scene.collection.objects.link(parent)
    total = 0
    page_area = {-1: 0.,1: 0.}
    for label, (bm, mat) in parts.items():
        name = "Ledger_" + label
        # Ear clipping projects the faces along their current normal. Do
        # this before triangulating the concave corner shoes and snowcaps.
        bm.normal_update()
        bmesh.ops.triangulate(bm, faces=list(bm.faces), quad_method="BEAUTY", ngon_method="BEAUTY")
        orient(bm)
        assert all(e.is_manifold and e.is_contiguous for e in bm.edges), name
        assert bm.calc_volume(signed=True) > 0, name
        minimum = min(f.calc_area() for f in bm.faces)
        assert minimum > 1e-9, (name, "degenerate face", minimum)
        # Prove the whole triangle, including its interior, clears both
        # interactive leaves. No raised hardware extends out of the gutter.
        for face in bm.faces:
            if any(-v.co.y > 1e-7 for v in face.verts):
                assert all(abs(v.co.x) < .05 for v in face.verts), (name, "raised detail outside spine")
            if all(abs(v.co.y) < 1e-7 for v in face.verts):
                assert label == PAPER and face.normal.y < -.999
                side = 1 if face.verts[0].co.x > 0 else -1
                for v in face.verts:
                    assert .05999 < v.co.x*side < 3.78001
                    assert abs(v.co.z) < 2.30001
                page_area[side] += face.calc_area()
        print(name, len(bm.faces), "triangles", flush=True)
        total += len(bm.faces)
        data = bpy.data.meshes.new(name)
        bm.to_mesh(data)
        bm.free()
        data.materials.append(mat)
        obj = bpy.data.objects.new(name,data)
        obj.parent = parent
        scene.collection.objects.link(obj)
    print("Total triangles", total, flush=True)
    assert all(abs(area-3.72*4.60) < 1e-4 for area in page_area.values())
    assert total <= 15_000
    bpy.ops.export_scene.gltf(filepath=str(MODEL), export_format="GLB",
                              export_yup=True, export_apply=True, export_normals=True,
                              export_texcoords=False, export_materials="EXPORT", export_animations=False)
    print("Export", MODEL.name, MODEL.stat().st_size, "bytes", flush=True)
    assert MODEL.stat().st_size <= 750_000
    with MODEL.open("rb") as stream:
        magic, version, size, json_size, tag = struct.unpack("<4s4I", stream.read(20))
        assert magic == b"glTF" and version == 2 and size == MODEL.stat().st_size
        metadata = json.loads(stream.read(json_size))
    assert len(metadata["meshes"]) == len(metadata["materials"]) == len(parts)
    assert not any(k in metadata for k in ("cameras","animations","textures","images"))
    assert all(len(m["primitives"]) == 1 for m in metadata["meshes"])
    positions = [metadata["accessors"][m["primitives"][0]["attributes"]["POSITION"]] for m in metadata["meshes"]]
    bounds = [tuple(round(fn(acc[field][i] for acc in positions),5) for i in range(3))
              for fn,field in ((min,"min"),(max,"max"))]
    print("Three coordinates bounds",bounds, flush=True)


def proof():
    STUDIO.mkdir(parents=True,exist_ok=True)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.render.resolution_x, scene.render.resolution_y = 1440, 1000
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.film_transparent = False
    scene.world = bpy.data.worlds.new("Cold gallery")
    scene.world.use_nodes = True
    world = scene.world.node_tree.nodes["Background"]
    world.inputs["Color"].default_value = (.205,.322,.445,1.)
    world.inputs["Strength"].default_value = .38
    # The export is already complete. These studio lamps appear in proofs only.
    for pos,tint,size,power in [
        ((-4,5,8),(1.,.905,.77),6.,950),
        ((7,0,5),(.57,.77,1.),4.,780),
        ((-2,-6,3),(1.,.75,.49),6.,310),
        ((-4,1,-5),(.70,.86,1.),5.,610),
    ]:
        pt = Vector(blender(*pos))
        bpy.ops.object.light_add(type="AREA",location=pt)
        lamp = bpy.context.object
        lamp.rotation_euler = (-pt).to_track_quat("-Z","Y").to_euler()
        lamp.data.shape = "DISK"
        lamp.data.energy = power
        lamp.data.color = tint
        lamp.data.size = size
    bpy.ops.object.camera_add()
    camera = scene.camera = bpy.context.object
    camera.data.type = "ORTHO"
    for title,view,target,width in [
        ("front",(0,0,26),(0,-.166,0),9.08),
        ("detail",(8.4,4.2,10),(2.73,2.286,-.20),3.77),
        ("angle",(8.4,-7.25,19),(0,-.155,-.29),10.65),
        ("back",(0,0,-24),(0,-.166,0),9.08),
    ]:
        camera.location = Vector(blender(*target)) + Vector(blender(*view))
        camera.rotation_euler = (Vector(blender(*target))-camera.location).to_track_quat("-Z","Y").to_euler()
        camera.data.ortho_scale = width
        scene.render.filepath = str(STUDIO / (title+".png"))
        bpy.ops.render.render(write_still=True)


for side in (-1,1):
    boards(side)
    pages(side)
    buckle(side)
    reverse_tooling(side)
    for end in (-1,1):
        corner(side,end)
        atlas(side,end)
binding()
bookmark()
export()
if "--render" in sys.argv:
    proof()
