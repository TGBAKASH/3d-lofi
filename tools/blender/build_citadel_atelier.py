"""Construct LOFI CITADEL's second architectural layer in Blender 4.2 LTS.

blender -b --factory-startup --python tools/blender/build_citadel_atelier.py

The file is a kit, not a single world-space scene. Named groups are arranged
and instanced at runtime. Units are metres. Helpers use the browser's Y-up,
positive-Z-towards-the-viewer coordinates for alignment with the six existing
instruments, then rotate into Blender coordinates once when creating meshes.
"""
from pathlib import Path
from random import Random
from math import pi, tau, sin, cos, sqrt
import bpy
from mathutils import Vector, Matrix

OUT = Path(__file__).resolve().parents[2] / "apps/web/public/models/citadel_atelier.glb"
rng = Random(412082)
V = Vector
X, Y, Z = V((1,0,0)), V((0,1,0)), V((0,0,1))

# Per-corner linear colors keep the entire kit texture-free and permit one
# draw per finish per part. Ambient wear is painted into recesses and edges.
rock = "33475a"
slate = "253647"
ink = "162735"
steel = "678097"
porcelain = "a7bbc9"
ice = "c7e0eb"
snow = "e7eff5"
copper = "b2794d"
gold = "e8bd76"
brass = "c79356"
patina = "316b70"
lapis = "165780"
wine = "96383a"
wood = "73402c"
hours = "ffbe67"
wick = "ffdfa3"
spark = "7edbee"
red = "fa654a"

def linear(c, ao=1.0):
    def convert(i):
        f = int(c[i:i+2],16) / 255
        return round(ao * (f/12.92 if f<=.04045 else ((f+.055)/1.055)**2.4) * 2048) / 2048
    return tuple(convert(i) for i in (0,2,4)) + (1,)

def turn(angle):
    return Matrix.Rotation(angle, 3, 'Y')

def roll(angle):
    return Matrix.Rotation(angle, 3, 'Z')

def rot(angle, distance):
    return V((sin(angle)*distance,0,cos(angle)*distance))

def plane(angle, distance):
    return V((cos(angle)*distance,sin(angle)*distance,0))

def material(name,metal,rough):
    m=bpy.data.materials.new(name)
    m.use_nodes=True
    n=m.node_tree.nodes
    base=n.get("Principled BSDF")
    base.inputs["Base Color"].default_value=(1.,1.,1.,1.)
    base.inputs["Metallic"].default_value=metal
    base.inputs["Roughness"].default_value=rough
    vc=n.new("ShaderNodeVertexColor")
    vc.layer_name="Pigment"
    m.node_tree.links.new(vc.outputs["Color"],base.inputs["Base Color"])
    return m

class Form:
    """Low-poly loft modelling. Face corners retain flat edge normals."""
    def __init__(self, title, kind):
        self.title=title
        self.kind=kind
        self.points=[]
        self.faces=[]
        self.pigments=[]

    def face(self,points,c,ao=1.0):
        first=len(self.points)
        # A 0.49 mm grid, over sixty times finer than the smallest inlay.
        # Removing transform noise here keeps the packed streams lossless.
        self.points.extend(tuple(round(c*2048)/2048 for c in (v.x,-v.z,v.y)) for v in points)
        self.faces.append(tuple(range(first,len(self.points))))
        self.pigments.extend([linear(c,ao)]*len(points))

    def loft(self,rings,c,cap=True,reverse=False):
        # Vertices around each section are CCW when viewed from the terminal cap.
        if reverse:
            rings=[r[::-1] for r in rings]
        n=len(rings[0])
        for k,(a,b) in enumerate(zip(rings,rings[1:])):
            for i in range(n):
                j=(i+1)%n
                self.face([a[i],a[j],b[j],b[i]], c if isinstance(c,str) else c[k],
                          .97 + .03*sin(i*1.32))
        if cap:
            self.face(rings[0][::-1],c if isinstance(c,str) else c[0],.68)
            self.face(rings[-1],c if isinstance(c,str) else c[-1])

    def block(self,p,dim,c,cut=0,m=None):
        a,b,d=[v/2 for v in dim]
        c0=min(a*.85,d*.85,cut)
        profile=[(-a,d),(a,d),(a,-d),(-a,-d)] if c0<=0 else [
            (-a+c0,d),(a-c0,d),(a,d-c0),(a,c0-d),(a-c0,-d),(c0-a,-d),(-a,c0-d),(-a,d-c0)]
        origin=V(p)
        if m is None: m=Matrix.Identity(3)
        self.loft([[origin+m@V((x,y,z)) for x,z in profile] for y in (-b,b)],c)

    def shaft(self,p,steps,c,n=8,offset=0):
        origin=V(p)
        self.loft([[origin+rot(i*tau/n+offset,r)+Y*y for i in range(n)] for y,r in steps],c)

    def beam(self,a,b,r,c,top=None,n=6):
        a,b=V(a),V(b)
        axis=(b-a).normalized()
        tangent=axis.cross(Y if abs(axis.y)<.97 else X).normalized()
        bitangent=axis.cross(tangent)
        u=[cos(i*tau/n)*tangent+sin(i*tau/n)*bitangent for i in range(n)]
        self.loft([[p+v*w for v in u] for p,w in ((a,r),(b,r if top is None else top))],c)

    def ring(self,center,radius,width,depth,c,n=32,start=0,end=tau,flat=False):
        p=V(center)
        axis=Y if flat else Z
        arc=rot if flat else plane
        # Follow the rim, using the surface normal as the first edge.
        sections=[]
        for i in range(n+1):
            a=start+(end-start)*(i/n)
            sections.append([p+arc(a,radius+w)+axis*h for w,h in [
              (-width/2,-depth/2),(-width/2,depth/2),(width/2,depth/2),(width/2,-depth/2)]])
        self.loft(sections,c,cap=(end-start)<tau-.00001,reverse=end<start)

    def fin(self,outline,z,depth,c):
        # CCW 2D silhouette extruded towards the camera.
        area=sum(x*v-y*u for (x,y),(u,v) in zip(outline,outline[1:]+outline[:1]))
        self.loft([[V((x,y,t)) for x,y in outline] for t in (z-depth/2,z+depth/2)],c,reverse=area<0)

    def stone_cap(self,p,width,length,c):
        x,y,z=p
        self.block((x,y,z),(width,.22,length),c,.11)
        self.block((x,y+.15,z),(width-.09,.09,length-.09),snow,.12)

    def export(self,parent,m):
        if not self.faces: return
        mesh=bpy.data.meshes.new(self.title+"_"+self.kind)
        mesh.from_pydata(self.points,[],self.faces)
        mesh.update()
        if mesh.validate(verbose=False):
            raise RuntimeError("Invalid mesh: "+mesh.name)
        # Compact geometry at glTF export while retaining all hard face edges.
        attrs=mesh.color_attributes.new(name="Pigment",type='FLOAT_COLOR',domain='CORNER')
        attrs.data.foreach_set("color",[value for c in self.pigments for value in c])
        mesh.color_attributes.active_color=attrs
        # Object-aligned tile coordinates. The shared basalt/snow textures in
        # the runtime are optional detail, independent of the painted palette.
        uv=mesh.uv_layers.new(name="Tile")
        coords=[]
        for poly in mesh.polygons:
            normal=poly.normal
            axis=max(range(3),key=lambda i: abs(normal[i]))
            dims=[(1,2),(0,2),(0,1)][axis]
            for idx in poly.vertices:
                point=self.points[idx]
                coords.extend(round(point[k]*512)/2048 for k in dims)
        uv.data.foreach_set("uv",coords)
        mesh.materials.append(m)
        obj=bpy.data.objects.new(mesh.name,mesh)
        bpy.context.collection.objects.link(obj)
        obj.parent=parent

class Kit:
    def __init__(self,title):
        self.name=title
        self.obj=bpy.data.objects.new(title,None)
        bpy.context.collection.objects.link(self.obj)
        self.stone=Form(title,"Masonry")
        self.metal=Form(title,"Bronze")
        self.lamp=Form(title,"Light")

    def export(self):
        for f in (self.stone,self.metal,self.lamp):
            f.export(self.obj,materials[f.kind])

def cross_lantern(k,p,s=1.0):
    """Glazed lantern with flared bronze hood and four framing ribs."""
    a,b,l=k.stone,k.metal,k.lamp
    p=V(p)
    def stepped(f,steps,color,n=6):
        f.shaft(p,[(s*y,s*r) for y,r in steps],color,n)
    stepped(a,[(0,.49),(.22,.38),(.3,.32),(.86,.29)],slate)
    stepped(b,[(.79,.34),(.88,.41),(.96,.38)],brass)
    stepped(l,[(.95,.26),(1.4,.32),(1.65,.24)],wick)
    for i in range(3):
        offset=rot(i*tau/3,.31*s)
        b.beam(p+offset+Y*(.94*s),p+offset+Y*(1.7*s),s*.036,copper,n=4)
    stepped(b,[(1.66,.39),(1.75,.52),(2.03,.095),(2.24,.042)], [copper,gold,brass])

def spire(k,x,y,z,w,h):
    a,b,l=k.stone,k.metal,k.lamp
    at=(x,y,z)
    a.shaft(at,[(0,w),(.19*h,w*.76),(.58*h,w*.78)], [slate,rock],8,pi/8)
    b.shaft(at,[(.51*h,w*.8),(.56*h,w*.95),(.59*h,w*.94)], [copper,gold],8,pi/8)
    l.shaft(at,[(.59*h,w*.7),(.73*h,w*.7)],hours,8,pi/8)
    for i in range(8):
        ang=i*tau/8+pi/8
        a.block(V(at)+rot(ang,w*.72)+Y*(h*.66),(w*.23,h*.17,w*.22),slate,m=turn(ang))
    a.shaft(at,[(.73*h,w),(.77*h,w*1.04),(.84*h,w*.54),(.98*h,.08*w)],[ice,patina,lapis],8,pi/8)
    b.shaft(at,[(.92*h,w*.27),(.975*h,w*.13),(h*1.06,w*.025)],gold,8,pi/8)

def gate():
    k=Kit("ClockHall")
    a,b,l=k.stone,k.metal,k.lamp
    # Concentric carved voussoirs surrounding the existing mechanical dial.
    center=V((0,7.62,3.11))
    for i in range(24):
        lo=i*pi/24
        hi=lo+pi/24
        r=6.9 + (.27 if i in (0,11,12,23) else 0)
        a.ring(center-Z*.49,r,1.08,.74,rock if i%2 else slate,2,lo+.006,hi-.006)
        if i%3==2:
            b.ring(center-Z*.055,6.91,.55,.1,brass,1,lo+.035,hi-.035)
    for r in (6.36,7.45):
        b.ring(center,r,.1,.15,gold,44,0,pi)
    for side in (-1,1):
        x=9*side
        # Tapered Gothic window tracery set in each of the flanking pillars.
        a.block((x,10.25,2.55),(3.75,14.6,.62),slate,.14)
        for j in (-1,0,1):
            cx=x+j*.87
            end=14.84-abs(j)*1.24
            l.fin([(cx-.28,6),(cx+.28,6),(cx+.28,end),(cx,end+.6),(cx-.28,end)],2.94,.1,hours if j else wick)
            a.block((cx,8.1,3),(.09,4.1,.095),ink)
            for level in (6.9,9.3,10.18,12.02):
                a.block((cx,level,3.02),(.73,.095,.14),ink)
        for j in (-1,1):
            cx=x+j*1.73
            a.block((cx,10.98,3.05),(.47,11.6,.68),steel,.11)
            b.block((cx,11.02,3.41),(.12,11.5,.1),copper)
            b.block((cx,13.6,3.28),(.72,.4,.86),brass,.12)
            b.block((cx,6.4,3.31),(.66,.26,.8),gold,.09)
        # Bronze throat around the vertical banners and the clock opening.
        for j in range(4):
            a.block((x,3.56+j*.55,3.11),(4.25-j*.16,.52,1.23-j*.11),rock if j%2 else slate,.14)
        for level in (5.88,16,17.8):
            b.block((x,level,3.05),(4.28,.21,1.27),brass,.08)
            a.block((x,level+.16,3.05),(4.42,.15,1.31),ice,.08)
        a.shaft((x,18.94,0),[(0,2.68),(.32,2.5),(1.55,1.78),(2.3,1.67)], [steel,lapis,slate])
        b.shaft((x,20.66,0),[(0,1.91),(.22,1.95),(.33,1.86)],brass)
        # Tapered outer observation towers and attached flying buttresses.
        spire(k,side*14.35,.12,-2.38,2.32,17.5)
        b.beam((side*10.75,14,-1),(side*13.6,10.7,-1),.38,copper)
        a.beam((side*11,13.54,-1.06),(side*13.6,10.23,-1.06),.45,rock)
        cross_lantern(k,(side*7.16,1.85,4.97),1.36)
        for j in range(7):
            a.block((side*(6.86+.16*j),.39+j*.61,3.44),(1.11,.57,1.07),rock,.08)
        a.block((side*3.61,16.37,2.03),(5.81,1.9,.62),ink,.09)
        for j in range(4):
            cx=side*(1.61+j*1.19)
            b.fin([(cx-.42,16.3),(cx,16.84),(cx+.42,16.3),(cx,15.76)],2.43,.08,copper)
            l.fin([(cx-.17,16.3),(cx,16.57),(cx+.17,16.3),(cx,16.03)],2.52,.08,hours)
    # Snow-covered lintel and an open-work brass star made from crossing laths.
    for h in (15.14,17.45,18.76):
        b.block((0,h,2.44),(13.53,.14,.43),gold,.06)
    a.block((0,18.97,2.34),(13.58,.22,.79),ice,.07)
    for i in range(8):
        t=i*tau/8
        p=V((0,16.33,2.84))
        b.beam(p+plane(t,.41),p+plane(t,1.41 if i%2 else 1.72),.23,gold,.025,4)
    b.ring((0,16.33,2.82),.94,.16,.18,copper,24)
    l.fin([(-.52,16.33),(0,17.18),(.52,16.33),(0,15.48)],2.96,.13,wick)
    k.export()

def vault():
    k=Kit("TreasuryMint")
    a,b,l=k.stone,k.metal,k.lamp
    p=V((0,4.64,-1.46))
    # Break the massive housing into recessed cassettes and steel ribs.
    a.ring(p,4.44,1.15,1.38,ink,32)
    for i in range(24):
        t=tau*i/24
        a.ring(p+Z*.87,4.42,1.09,.64,steel if i%2 else rock,2,t+.008,t+tau/24-.008)
        if i%2==0:
            b.beam(p+plane(t+.13,4.51)+Z*1.13,p+plane(t+.13,4.51)+Z*1.38,.14,gold,n=6)
    for r,dep,w,paint in [(2.76,.24,.23,brass),(3.55,.74,.16,copper),(4.91,1.11,.15,gold),(5.08,.55,.14,patina)]:
        b.ring(p+Z*dep,r,w,.24,paint,48)
    for s in (-1,1):
        for j in range(3):
            cx=s*(4.75+j*.56)
            top=7.95-j*1.29
            b.shaft((cx,1,-1.25),[(0,.32),(.42,.31),(.56,.23),(top,.23),(top+.12,.32),(top+.34,.32)],
                    [steel,copper,patina,brass,steel],8)
            l.shaft((cx,1,-1.25),[(top+.35,.24),(top+.92,.24)],spark,8)
            b.shaft((cx,1,-1.25),[(top+.93,.34),(top+1.04,.34),(top+1.21,.11)], [copper,brass],8)
        # Stepped vault boxes with metal escutcheons and riveted lids.
        for j in range(3):
            x=s*(5.64-j*.85)
            z=1.17+j*1.05
            for row in range(3-j):
                y=1.72+row*.82
                a.block((x,y,z),(1.4,.78,.9),patina,.075)
                b.block((x,y+.24,z),(1.43,.09,.92),brass,.05)
                b.block((x,y,z+.49),(.26,.24,.075),gold)
                b.block((x,y,z+.54),(.075,.125,.05),ink)
        b.beam((s*4.81,4,.27),(s*4.81,6.03,.27),.33,steel,n=8)
        b.beam((s*4.81,4.72,.27),(s*4.81,5.33,.27),.38,copper,n=8)
    a.shaft((0,.26,0),[(0,7.54),(.47,7.2),(.75,7.05)], [ink,rock],16)
    b.ring((0,1.51,0),4.73,.18,.05,gold,44,flat=True)
    for x in (-3.26,3.26):
        cross_lantern(k,(x,1.54,2.85),.79)
    k.export()

    wheel=Kit("MintWheel")
    b=wheel.metal
    for i in range(24):
        angle=i*tau/24
        b.ring((0,0,0),3.06,.51,.19,gold if i%6==0 else brass,2,angle-.077,angle+.077)
        b.block(plane(angle,3.41),(.33,.24,.17),copper,m=roll(angle))
    b.ring((0,0,0),3.31,.23,.23,steel,40)
    wheel.export()



def archive():
    k=Kit("Scriptorium")
    a,b,l=k.stone,k.metal,k.lamp
    p=V((0,5.05,-4))
    # A lantern clerestory and a double carved arch. A shelf on each side
    # frames the 3D ledger. Its gilded spines are scenery, never audit marks.
    a.ring(p,6.61,1.02,1.37,rock,28,0,pi)
    a.ring(p,6.08,.65,1.14,wood,28,0,pi)
    b.ring(p+Z*.79,6.99,.13,.14,gold,36,0,pi)
    b.ring(p+Z*.76,5.88,.18,.17,brass,36,0,pi)
    for j in range(13):
        t=(j+.5)*pi/13
        q=p+plane(t,6.53)+Z*.85
        a.block(q,(.52,.53,.35),lapis,m=roll(t+pi/4))
        b.block(q+Z*.19,(.3,.3,.09),gold,m=roll(t+pi/4))
    for i in range(9):
        x=(i-4)*1.07
        height=5.07+sqrt(5.78**2-x*x)-.33
        z=-4.4
        l.fin([(x-.44,4.02),(x+.44,4.02),(x+.44,height-.96),(x,height),(x-.44,height-.96)],
              z,.097,hours if i%2 else "f39852")
        a.block((x,6.2,z+.16),(.072,3.98,.13),wood)
        b.block((x,7.96,z+.16),(.88,.09,.17),copper)
    for s in (-1,1):
        spire(k,s*6.69,.04,-4.4,1.41,10.58)
        angle=-s*.67
        center=V((s*6.22,0,1.02))
        m=turn(angle)
        def shelf(x,y,z,dim,paint,form=a,cut=.0):
            form.block(center+m@V((x,y,z)),dim,paint,cut,m=m)
        # The shelf fronts sit just behind the open ledger's edges.
        shelf(0,4.95,0,(5.12,9.42,.61),wood,cut=.1)
        shelf(0,5,.34,(4.83,8.99,.12),ink)
        for x in (-2.52,2.52,0):
            shelf(x,4.87,.52,(.18,9.37,.64),wood,cut=.025)
            shelf(x,4.87,.89,(.036,9.37,.052),brass,b)
        for row in range(7):
            y=1.32+row*1.15
            shelf(0,y,.71,(5.36,.15,.83),wood,cut=.045)
            shelf(0,y,1.137,(5.33,.038,.04),brass,b)
            for j in range(2):
                x=-2.29+j*2.52
                for i in range(6):
                    w=.29+rng.random()*.067
                    h=.73+rng.random()*.25
                    paint=rng.choice([wine,patina,lapis,brass,wood,"b26d41","5b4650","9ba299"])
                    shelf(x+w/2,y+.08+h/2,.81,(w,h,.43),paint)
                    if i%2==row%2:
                        shelf(x+w/2,y+h-.11,1.039,(w*.9,.056,.025),gold,b)
                    x+=w+.028
        shelf(0,9.56,.49,(5.64,.34,1.34),brass,b,.09)
        shelf(0,9.82,.49,(5.54,.22,1.25),snow,a,.12)
        cross_lantern(k,(s*4.46,2.77,4.16),1.03)
        a.block((s*4.46,1.39,4.16),(1.08,2.81,1.08),wood,.14)
        b.block((s*4.46,2.54,4.16),(1.12,.14,1.12),gold,.13)
    a.shaft((0,.44,0),[(0,8.15),(.56,7.84),(.69,7.76)], [slate,wood],16)
    b.ring((0,1.17,0),7.35,.19,.11,brass,32,flat=True)
    k.export()

def observatory():
    k=Kit("Astrolabe")
    a,b,l=k.stone,k.metal,k.lamp
    origin=V((0,4.63,-3.48))
    # Celestial meridian and graduated sextant, clear of the working arc.
    for r,w,depth,paint in [(5.7,.67,.32,lapis),(5.36,.15,.56,brass),(6.09,.18,.44,gold)]:
        b.ring(origin,r,w,depth,paint,44,-.42,pi+.42)
    for i in range(49):
        ang=i*pi/48
        wide=i%4==0
        b.block(origin+plane(ang,5.68)+Z*.23,(.54 if wide else .28,.064 if wide else .04,.07),
                gold if wide else steel,m=roll(ang))
    for s in (-1,1):
        a.shaft((s*5.25,0,-3.46),[(0,1.15),(.54,.94),(4.33,.66),(4.61,.77)],
                [rock,patina,steel],8)
        # Tapered copper feathers reference the signing pen. They neither
        # advance nor indicate any approval without explicit state updates.
        for i in range(4):
            x=s*(3.58+i*.76)
            z=-.51+i*.66
            y=7.62-i*.85
            a.fin([(x-s*.37,1.31),(x+s*.34,1.31),(x+s*.56,y-1.44),
                   (x+s*1.04,y+.46),(x-s*.26,y-.59)],z,.46,patina if i%2 else lapis)
            b.beam((x,1.64,z+.26),(x+s*.63,y-.18,z+.26),.097,gold,.044,5)
            for j in range(3):
                v=y-2.64+j*.45
                q=V((x,v,z+.32))
                l.beam(q-X*(.23*s),q+V((.46*s,.31,0)),.042,spark,n=4)
        for j in range(3):
            a.shaft((s*(4.05+.69*j),.45,2.36-j*.46),[(0,.45),(1.9+j*.57,.31)],rock)
        cross_lantern(k,(s*4.88,2.57,1.71),.74)
    a.shaft((0,.26,0),[(0,7.85),(.62,7.46),(.84,7.44)], [ink,steel],16)
    b.ring((0,1.13,0),7.14,.19,.09,gold,48,flat=True)
    b.ring((0,1.43,0),4.62,.19,.06,copper,48,flat=True)
    # Star sight and plumb line on the apex.
    b.beam((0,9,-2.93),(0,10.98,-2.93),.05,brass)
    l.fin([(-.22,9.21),(0,9.74),(.22,9.21),(0,8.68)],-2.93,.135,spark)
    k.export()

def foundry():
    k=Kit("Foundry")
    a,b,l=k.stone,k.metal,k.lamp
    p=V((0,4.38,-4.94))
    # Hemispherical blast shield, toothed ribs and heat slots.
    for i in range(15):
        t=i*pi/15
        a.ring(p,5.74,1.42,1.39,slate if i%2 else ink,2,t+.014,t+pi/15-.014)
        b.ring(p+Z*.78,6.16,.16,.26,copper,2,t+.017,t+pi/15-.017)
        l.ring(p+Z*.79,5.66,.9 if i%3==1 else .52,.19,red,1,t+.081,t+.13)
    b.ring(p,5.01,.2,1.5,brass,32,0,pi)
    a.ring(p,4.75,.31,.69,wine,32,0,pi)
    for s in (-1,1):
        # Three banks of vertically ribbed furnace housings and elbow pipes.
        for j in range(3):
            x=s*(4.88+j*.91)
            z=-2.03+j*1.76
            h=8.43-j*1.23
            a.shaft((x,0,z),[(0,.98),(1.23,.91),(1.45,.71),(h,.52),(h+.13,.65),(h+.36,.65)],
                    [rock,steel,wine,ink,rock],8)
            for q in range(4):
                b.shaft((x,h*.48+q*.75,z),[(0,.71),(.23,.71)],copper,8)
            l.shaft((x,h+.38,z),[(0,.53),(.14,.53)],red,8)
            a.shaft((x,h+.53,z),[(0,.68),(.18,.68),(.43,.42)], [ink,steel],8)
            a.shaft((x,h+.85,z),[(0,.34),(.06,.3)],ink,8)
            b.beam((x,h-.41,z+.64),(x,h-.37,z+1.46),.16,brass,n=8)
            b.beam((x,h-.37,z+1.46),(x,1.33,z+1.46),.16,patina,n=8)
        for j in range(3):
            x=s*(1.2+j*1.32)
            a.fin([(x-s*.62,1),(x+s*.62,1),(x+s*.76,6.32),(x+s*.22,7.69),(x-s*.48,6.83)],
                  -4.65,.44,wine)
            l.beam((x,2.26,-4.37),(x,6.31,-4.37),.05,red,n=4)
        # Caution stripe interrupted by the existing example tray.
        for i in range(10):
            t=.74+i*.18
            b.ring((0,1.18,0),7.07,.46,.13,gold if i%2 else ink,2,s*t,s*(t+.17),True)
    a.shaft((0,.26,0),[(0,7.85),(.62,7.46),(.85,7.44)], [ink,slate],16)
    b.ring((0,1.4,0),5.07,.23,.11,copper,28,flat=True)
    k.export()

def cloister():
    k=Kit("Cloister")
    a,b,l=k.stone,k.metal,k.lamp
    for s in (-1,1):
        for j in range(3):
            # Snow-covered supporters step down to either side of the apse.
            x=s*(5.85+j*5.13)
            z=-17.8+j*2.19
            h=14.7-j*1.36
            spire(k,x,0,z,1.72,h)
            if j<2:
                for r,w,paint in [(3.3,.64,rock),(2.94,.14,brass)]:
                    target=b if paint==brass else a
                    target.ring((x+s*2.56,5.5,z+1.36),r,w,.88,paint,13,0,pi)
                a.block((x+s*2.56,9.46,z+.82),(6.06,.8,2.79),rock,.14)
                a.stone_cap((x+s*2.56,10.04,z+.82),6.27,3,steel)
                for i in range(3):
                    cx=x+s*(1.21+i*1.31)
                    l.fin([(cx-.4,1.05),(cx+.4,1.05),(cx+.4,5.33),(cx,6.73),(cx-.4,5.33)],
                          z+.52,.23,hours)
                    a.block((cx,3.04,z+.69),(.096,4.45,.2),ink)
    # Floral rose window directly behind the central icy spire.
    q=V((0,7.15,-18.5))
    a.block((0,5.11,-19.12),(11.72,10.36,1.02),slate,.08)
    a.ring(q,5.53,1.36,1.31,slate,36)
    a.shaft((0,0,-16.13),[(0,1.03),(5.88,.54)],rock)
    b.ring(q+Z*.68,5.73,.21,.44,gold,40)
    b.ring(q+Z*.86,4.88,.22,.23,copper,40)
    for i in range(12):
        t=i*tau/12
        b.beam(q+plane(t,1),q+plane(t,4.81),.09,brass,.17)
        pane=q+plane(t+pi/12,3.65)
        l.block(pane,(1.91,.71,.22),spark if i%2 else hours,m=roll(t+pi/12))
        b.ring(q+plane(t+pi/12,3.65)+Z*.25,.89,.16,.22,steel,12)
    b.ring(q+Z*.88,1.94,.45,.27,gold,20)
    l.ring(q,1.33,.45,.34,spark,20)
    # Terrace edging follows the original stepped tribunal footprint.
    b.ring((0,.79,0),11.71,.22,.18,brass,16,flat=True)
    b.ring((0,1.58,0),9.93,.17,.14,gold,16,flat=True)
    for i in range(8):
        t=i*tau/8+pi/8
        p=rot(t,8.45)
        b.shaft(p,[(2.19,.81),(2.4,.83),(2.63,.74)], [copper,brass],8)
        b.shaft(p,[(5.45,.71),(5.71,.79),(5.89,.72)], [brass,copper],8)
        b.beam(p+Y*5.42,p+Y*7.05,.83,brass,.3,4)
        for j in (-1,1):
            edge=p+turn(t)@V((.43*j,0,.58))
            b.beam(edge+Y*2.67,edge+Y*5.39,.069,copper,n=4)
    k.export()

def beacon():
    k=Kit("PathLight")
    cross_lantern(k,(0,0,0))
    k.export()
    k=Kit("Lookout")
    spire(k,0,0,0,2.95,18.2)
    k.export()

def pine():
    k=Kit("Spruce")
    a=k.stone
    a.shaft((0,0,0),[(0,.21),(2.04,.14)],wood,6)
    for j in range(4):
        level=.91+j*1.03
        width=1.43-j*.27
        n=12 if j<3 else 8
        edge=[rot(tau*i/n+j*1.1,width*(.75 if i%2 else 1.0)*rng.uniform(.87,1.09))+
              Y*(level+rng.uniform(-.17,.16)) for i in range(n)]
        tips=[v*.97+Y*(.66 if i%2 else .39) for i,v in enumerate(edge)]
        a.loft([edge,tips],"183d45" if j%2 else "1b424d",cap=False)
        under=V((0,level+.43,0))
        peak=V((0,level+1.82,0))
        for i,v in enumerate(tips):
            w=tips[(i+1)%n]
            a.face([under,w,v],"1c3c48")
            a.face([v,w,peak],ice if i%3 else snow)
    k.export()

def main():
    global materials
    # This process is run headless with --factory-startup. No user file is opened.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    materials={
        "Masonry":material("Tinted basalt",.09,.78),
        "Bronze":material("Hammered alloy",.72,.35),
        "Light":material("Coloured glazing",.02,.62),
    }
    gate()
    vault()
    archive()
    observatory()
    foundry()
    cloister()
    beacon()
    pine()
    for obj in bpy.data.objects:
        if obj.type=="MESH":
            obj.data.calc_loop_triangles()
            print(obj.name,len(obj.data.loop_triangles),"triangles")
    bpy.ops.export_scene.gltf(
        filepath=str(OUT), export_format='GLB', export_apply=True,
        export_texcoords=True, export_normals=True, export_materials='EXPORT',
        export_yup=True, export_vertex_color='ACTIVE', export_animations=False)
    print("Wrote", OUT.name, OUT.stat().st_size, "bytes")

if __name__=="__main__":
    main()
