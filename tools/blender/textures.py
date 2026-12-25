"""
LOFI CITADEL — Procedural PBR Texture Generator (Blender + NumPy)

Generates crisp, tileable PBR texture sets (albedo, roughness, normal map)
using multi-octave tileable value noise, ridged multifractal noise, and
Sobel normal derivation. Saved under tools/blender/tex/ and copied to
apps/web/public/textures/ for Three.js ground/surface detail.
"""

import os
import shutil
import numpy as np
import bpy

TEX_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tex")
WEB_TEX_DIR = os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "apps", "web", "public", "textures")
)
os.makedirs(TEX_DIR, exist_ok=True)
os.makedirs(WEB_TEX_DIR, exist_ok=True)


def _tile_noise(size: int, freq: int, seed: int) -> np.ndarray:
    rng = np.random.default_rng(seed)
    grid = rng.random((freq, freq), dtype=np.float32)
    y = np.linspace(0, freq, size, endpoint=False, dtype=np.float32)
    x = np.linspace(0, freq, size, endpoint=False, dtype=np.float32)
    yi = np.floor(y).astype(np.int32)
    xi = np.floor(x).astype(np.int32)
    yf = y - yi
    xf = x - xi
    # Smoothstep
    yf = yf * yf * (3.0 - 2.0 * yf)
    xf = xf * xf * (3.0 - 2.0 * xf)
    y0 = yi % freq
    y1 = (yi + 1) % freq
    x0 = xi % freq
    x1 = (xi + 1) % freq
    g00 = grid[np.ix_(y0, x0)]
    g10 = grid[np.ix_(y0, x1)]
    g01 = grid[np.ix_(y1, x0)]
    g11 = grid[np.ix_(y1, x1)]
    nx0 = g00 * (1.0 - xf[None, :]) + g10 * xf[None, :]
    nx1 = g01 * (1.0 - xf[None, :]) + g11 * xf[None, :]
    return nx0 * (1.0 - yf[:, None]) + nx1 * yf[:, None]


def fbm(size: int, octaves: int = 5, base_freq: int = 4, seed: int = 1) -> np.ndarray:
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    freq = base_freq
    for i in range(octaves):
        acc += _tile_noise(size, min(freq, size // 2), seed + i * 37) * amp
        norm += amp
        amp *= 0.5
        freq *= 2
    return np.clip(acc / max(norm, 1e-6), 0.0, 1.0)


def ridged(size: int, octaves: int = 5, base_freq: int = 4, seed: int = 10) -> np.ndarray:
    acc = np.zeros((size, size), dtype=np.float32)
    amp = 0.5
    norm = 0.0
    freq = base_freq
    for i in range(octaves):
        n = _tile_noise(size, min(freq, size // 2), seed + i * 53)
        r = 1.0 - np.abs(n * 2.0 - 1.0)
        acc += (r * r) * amp
        norm += amp
        amp *= 0.5
        freq *= 2
    return np.clip(acc / max(norm, 1e-6), 0.0, 1.0)


def height_to_normal(height: np.ndarray, strength: float = 3.0) -> np.ndarray:
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) * strength
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) * strength
    nx = -dx
    ny = dy
    nz = np.ones_like(height)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz + 1e-8)
    rgb = np.stack([(nx * inv_len) * 0.5 + 0.5, (ny * inv_len) * 0.5 + 0.5, (nz * inv_len) * 0.5 + 0.5], axis=-1)
    return np.clip(rgb, 0.0, 1.0)


def save_png(arr: np.ndarray, path: str, colorspace: str = "Non-Color") -> str:
    h, w = arr.shape[:2]
    if arr.ndim == 2:
        rgba = np.ones((h, w, 4), dtype=np.float32)
        rgba[..., 0] = arr
        rgba[..., 1] = arr
        rgba[..., 2] = arr
    else:
        rgba = np.ones((h, w, 4), dtype=np.float32)
        rgba[..., :3] = arr
    img = bpy.data.images.new(os.path.basename(path), width=w, height=h, alpha=False, float_buffer=False)
    img.colorspace_settings.name = colorspace
    img.pixels.foreach_set(rgba.ravel())
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    return path


def lerp_rgb(a: tuple, b: tuple, t: np.ndarray) -> np.ndarray:
    a_arr = np.array(a, dtype=np.float32)[None, None, :]
    b_arr = np.array(b, dtype=np.float32)[None, None, :]
    return a_arr * (1.0 - t[..., None]) + b_arr * t[..., None]


def generate_all(size: int = 512) -> dict:
    paths = {}

    # 1. Brutalist carved basalt stone with horizontal ashlar seams and subtle frost dust
    n1 = fbm(size, 6, 4, seed=11)
    n2 = ridged(size, 4, 8, seed=29)
    yy, xx = np.meshgrid(np.linspace(0, 1, size, endpoint=False), np.linspace(0, 1, size, endpoint=False), indexing="ij")
    rows = 4
    row_f = (yy * rows) % 1.0
    row_i = np.floor(yy * rows)
    col_f = ((xx * 2.0) + (row_i % 2) * 0.5) % 1.0
    seam_h = np.clip(np.minimum(row_f, 1.0 - row_f) / 0.045, 0.0, 1.0)
    seam_v = np.clip(np.minimum(col_f, 1.0 - col_f) / 0.03, 0.0, 1.0)
    ashlar = seam_h * seam_v
    stone_h = np.clip(ashlar * (0.55 + 0.30 * n1 + 0.15 * n2), 0.0, 1.0)
    frost_mask = np.clip((n1 - 0.62) * 3.0, 0.0, 1.0) * (1.0 - ashlar * 0.55)
    stone_col = lerp_rgb((0.085, 0.105, 0.130), (0.195, 0.235, 0.285), stone_h)
    fm = (frost_mask * 0.55)[..., None]
    stone_col = lerp_rgb((0.0, 0.0, 0.0), (0.72, 0.84, 0.93), frost_mask * 0.55) + stone_col * (1.0 - fm)
    stone_rough = np.clip(0.88 - stone_h * 0.22 - frost_mask * 0.18 + n2 * 0.08, 0.32, 0.96)
    stone_nrm = height_to_normal(stone_h, strength=4.2)
    paths["basalt_albedo"] = save_png(stone_col, os.path.join(TEX_DIR, "basalt_albedo.png"), "sRGB")
    paths["basalt_rough"] = save_png(stone_rough, os.path.join(TEX_DIR, "basalt_rough.png"))
    paths["basalt_normal"] = save_png(stone_nrm, os.path.join(TEX_DIR, "basalt_normal.png"))

    # 2. Wind-swept glacial snow & dark exposed slate ridges
    sn_base = fbm(size, 6, 4, seed=101)
    ripples = 0.5 + 0.5 * np.sin((yy * 14.0 + sn_base * 2.4) * np.pi * 2.0)
    sn_h = np.clip(0.65 * sn_base + 0.35 * ripples, 0.0, 1.0)
    snow_col = lerp_rgb((0.18, 0.24, 0.31), (0.76, 0.86, 0.94), np.clip((sn_h - 0.18) * 1.4, 0.0, 1.0))
    sparkle = (_tile_noise(size, size // 2, seed=999) > 0.985).astype(np.float32) * 0.25
    snow_col = np.clip(snow_col + sparkle[..., None], 0.0, 1.0)
    snow_rough = np.clip(0.78 - sparkle * 1.8 - ripples * 0.12, 0.22, 0.90)
    snow_nrm = height_to_normal(sn_h, strength=2.6)
    paths["snow_albedo"] = save_png(snow_col, os.path.join(TEX_DIR, "snow_albedo.png"), "sRGB")
    paths["snow_rough"] = save_png(snow_rough, os.path.join(TEX_DIR, "snow_rough.png"))
    paths["snow_normal"] = save_png(snow_nrm, os.path.join(TEX_DIR, "snow_normal.png"))

    # 3. Brushed gunmetal / titanium
    streak = fbm(size, 4, 8, seed=77)
    streak_h = np.mean(np.roll(streak, i, axis=1) for i in range(-4, 5)) if False else (
        sum(np.roll(streak, i, axis=1) for i in range(-6, 7)) / 13.0
    )
    panel_x = np.clip(np.minimum((xx * 2) % 1, 1 - (xx * 2) % 1) / 0.025, 0.0, 1.0)
    panel_y = np.clip(np.minimum((yy * 2) % 1, 1 - (yy * 2) % 1) / 0.025, 0.0, 1.0)
    metal_h = np.clip(streak_h * 0.7 + (panel_x * panel_y) * 0.3, 0.0, 1.0)
    metal_rough = np.clip(0.24 + (1.0 - streak_h) * 0.24 + (1.0 - panel_x * panel_y) * 0.3, 0.14, 0.72)
    metal_nrm = height_to_normal(metal_h, strength=2.5)
    paths["metal_rough"] = save_png(metal_rough, os.path.join(TEX_DIR, "metal_rough.png"))
    paths["metal_normal"] = save_png(metal_nrm, os.path.join(TEX_DIR, "metal_normal.png"))

    # 4. Faceted glacial ice fissures
    ice_r = ridged(size, 5, 6, seed=211)
    ice_n = fbm(size, 4, 4, seed=223)
    ice_h = np.clip(ice_r * 0.72 + ice_n * 0.28, 0.0, 1.0)
    ice_col = lerp_rgb((0.40, 0.66, 0.84), (0.90, 0.97, 1.0), ice_r)
    ice_rough = np.clip(0.06 + (1.0 - ice_r) * 0.22, 0.04, 0.35)
    ice_nrm = height_to_normal(ice_h, strength=3.2)
    paths["ice_albedo"] = save_png(ice_col, os.path.join(TEX_DIR, "ice_albedo.png"), "sRGB")
    paths["ice_rough"] = save_png(ice_rough, os.path.join(TEX_DIR, "ice_rough.png"))
    paths["ice_normal"] = save_png(ice_nrm, os.path.join(TEX_DIR, "ice_normal.png"))

    # 5. Sculpted alpine yeti fur / shaggy ridge micro-detail
    fur_base = fbm(size, 5, 8, seed=313)
    fur_dir = sum(np.roll(fur_base, i, axis=0) * (1.0 - abs(i) / 8.0) for i in range(-7, 8)) / 7.5
    fur_r = ridged(size, 4, 12, seed=347)
    fur_h = np.clip(0.6 * fur_dir + 0.4 * fur_r, 0.0, 1.0)
    fur_rough = np.clip(0.62 + (1.0 - fur_h) * 0.28, 0.45, 0.94)
    fur_nrm = height_to_normal(fur_h, strength=3.8)
    paths["fur_rough"] = save_png(fur_rough, os.path.join(TEX_DIR, "fur_rough.png"))
    paths["fur_normal"] = save_png(fur_nrm, os.path.join(TEX_DIR, "fur_normal.png"))

    # 6. Natural jagged alpine cliff granite (no ashlar brick seams!)
    ck_r = ridged(size, 6, 4, seed=401)
    ck_f = fbm(size, 5, 6, seed=419)
    ck_h = np.clip(ck_r * 0.65 + ck_f * 0.35, 0.0, 1.0)
    cliff_col = lerp_rgb((0.08, 0.10, 0.13), (0.28, 0.34, 0.42), ck_h)
    cliff_snow = np.clip((ck_f - 0.54) * 3.5, 0.0, 1.0)
    cliff_col = lerp_rgb((0.0, 0.0, 0.0), (0.76, 0.85, 0.94), cliff_snow * 0.6) + cliff_col * (1.0 - cliff_snow[..., None] * 0.6)
    cliff_rough = np.clip(0.90 - ck_h * 0.18 - cliff_snow * 0.15, 0.42, 0.96)
    cliff_nrm = height_to_normal(ck_h, strength=5.0)
    paths["cliff_albedo"] = save_png(cliff_col, os.path.join(TEX_DIR, "cliff_albedo.png"), "sRGB")
    paths["cliff_rough"] = save_png(cliff_rough, os.path.join(TEX_DIR, "cliff_rough.png"))
    paths["cliff_normal"] = save_png(cliff_nrm, os.path.join(TEX_DIR, "cliff_normal.png"))

    # Mirror ground textures into apps/web/public/textures for direct Three.js use
    for name in ("basalt_albedo.png", "basalt_rough.png", "basalt_normal.png", "snow_albedo.png", "snow_rough.png", "snow_normal.png"):
        src = os.path.join(TEX_DIR, name)
        dst = os.path.join(WEB_TEX_DIR, name)
        if os.path.exists(src):
            shutil.copy2(src, dst)

    print(f"[textures] Generated {len(paths)} PBR maps in {TEX_DIR}")
    return paths


if __name__ == "__main__":
    generate_all(512)
