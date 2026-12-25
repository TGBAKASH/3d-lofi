"""Render an alpine panorama with ridged noise and depth haze."""
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

rng = np.random.default_rng(103)
w, h = 2304, 1344
y, x = np.mgrid[:h,:w].astype('f')

def noise(x, y, period):
    field = rng.standard_normal((256,256)).astype('f')
    return map_coordinates(field, (y/period, x/period), order=3, mode='wrap')

def mix(a,b,t):
    return a+(np.array(b)-a)*np.clip(t,0,1)[...,None]

sky = mix(np.array([125,182,224]),[246,253,255],y/920)
clouds = sum(noise(x,y*3,p)*p**.55 for p in [400,190,80,32,12,5])
sky = mix(sky,[255,255,255],(clouds+10)/85 * (y/800))
for layer in range(3):
    z = y*.68
    px = x+noise(x,z,140)*21
    height = np.zeros_like(x)
    for period in [340,170,85,43,21,10,5,2]:
        height -= abs(noise(px,z,period))*period**.84*.48
    profile = np.interp(x,[0,210,630,970,1310,1670,2100,2300,2400],
        [550,680,945,766,425,730,655,450,555])
    screen = profile + layer*204 + z*.43 - height - 170 + noise(x,z,250)*34
    dy,dx = np.gradient(screen)
    light = (.78*dx + .48*dy + .42)/np.sqrt(dx*dx+dy*dy+1)
    snow = np.clip(2.4 - np.hypot(dx,dy)*.85+noise(x,z,21)*.42,0,1)
    col = mix(np.array([35,70,110]),[135,184,222], snow)
    col = mix(col,[255,255,255],np.clip(light*1.8,0,1)*(.32+.68*snow))
    col = mix(col,[224,242,255],.53-layer*.21+z/1200)
    for j in range(h):
        line = screen[j].astype(int)
        for offset in range(5):
            sky[(line+offset).clip(0,h-1),np.arange(w)] = col[j]
    sky = mix(sky,[226,241,251],(y-1020-layer*55)/280)
Image.fromarray(np.clip(sky+rng.normal(0,1.8,(h,w,1)),0,255).astype('uint8')).save('apps/web/public/ridge.webp',quality=92)
