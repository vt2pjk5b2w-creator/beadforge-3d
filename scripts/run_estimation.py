#!/usr/bin/env python3
"""Estimate a 3D bead voxel model from one front photo and measure it against that photo."""

from __future__ import annotations

import json
import math
import shutil
import subprocess
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path("/agent/repos/tmp-72fc27ef58ccc725")
PHOTO = Path("/home/ubuntu/.cursor/projects/agent/assets/final_extracted_crop.png")
MASK_IMG = Path("/home/ubuntu/.cursor/projects/agent/assets/final_foreground_mask.png")
WORK = Path("/tmp/beadforge-estimation")
ART = Path("/opt/cursor/artifacts")

# Locked before measurement. Uniform scale + translation only.
SCALE = 0.892
DX = 38
DY = 234
BEAD_PITCH_PX = 21
BG = np.array([29, 25, 22], dtype=np.int16)

# Mask-image coordinates, inclusive. Fixed before the scored run.
REGIONS = {
    "帽顶": [(280, 118, 920, 295)],
    "帽檐": [(250, 296, 960, 455)],
    "眼镜": [(360, 456, 859, 790)],
    "左翼": [(120, 290, 249, 760)],
    "右翼": [(860, 456, 995, 760)],
    "身体": [(506, 805, 760, 1010)],
    "双手": [(370, 850, 505, 1010), (761, 805, 880, 990)],
}

FONT = "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc"
FONT_MONO = "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"


def load_rgb(path: Path) -> np.ndarray:
    return np.array(Image.open(path).convert("RGB"))


def mask_foreground(mask_rgb: np.ndarray) -> np.ndarray:
    return np.abs(mask_rgb.astype(np.int16) - BG).sum(axis=2) > 40


def align_mask_to_photo(mask_fg: np.ndarray, photo_shape: tuple[int, int]) -> np.ndarray:
    ph, pw = photo_shape
    out = np.zeros((ph, pw), dtype=bool)
    ys = np.arange(ph)
    xs = np.arange(pw)
    my = np.rint((ys - DY) / SCALE).astype(np.int32)
    mx = np.rint((xs - DX) / SCALE).astype(np.int32)
    valid_y = (my >= 0) & (my < mask_fg.shape[0])
    valid_x = (mx >= 0) & (mx < mask_fg.shape[1])
    yy = np.where(valid_y, my, 0)
    xx = np.where(valid_x, mx, 0)
    sampled = mask_fg[yy[:, None], xx[None, :]]
    out[valid_y[:, None] & valid_x[None, :]] = sampled[valid_y[:, None] & valid_x[None, :]]
    return out


def region_on_photo(mask_shape: tuple[int, int], photo_shape: tuple[int, int], boxes: list[tuple[int, int, int, int]]) -> np.ndarray:
    region = np.zeros(mask_shape, dtype=bool)
    for x0, y0, x1, y1 in boxes:
        region[y0 : y1 + 1, x0 : x1 + 1] = True
    return align_mask_to_photo(region, photo_shape)


def srgb_to_linear(c: float) -> float:
    x = c / 255.0
    return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4


def rgb_to_lab(r: float, g: float, b: float) -> tuple[float, float, float]:
    R, G, B = srgb_to_linear(r), srgb_to_linear(g), srgb_to_linear(b)
    x = R * 0.4124564 + G * 0.3575761 + B * 0.1804375
    y = R * 0.2126729 + G * 0.7151522 + B * 0.072175
    z = R * 0.0193339 + G * 0.119192 + B * 0.9503041
    xr, yr, zr = x / 0.95047, y / 1.0, z / 1.08883

    def f(t: float) -> float:
        return t ** (1 / 3) if t > 216 / 24389 else (24389 / 27) * t / 116 + 16 / 116

    fx, fy, fz = f(xr), f(yr), f(zr)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def ciede2000(lab1: tuple[float, float, float], lab2: tuple[float, float, float]) -> float:
    L1, a1, b1 = lab1
    L2, a2, b2 = lab2
    C1 = math.hypot(a1, b1)
    C2 = math.hypot(a2, b2)
    Cab = (C1 + C2) / 2
    G = 0.5 * (1 - math.sqrt(Cab**7 / (Cab**7 + 25**7)))
    a1p = (1 + G) * a1
    a2p = (1 + G) * a2
    C1p = math.hypot(a1p, b1)
    C2p = math.hypot(a2p, b2)

    def hp(b: float, ap: float) -> float:
        if ap == 0 and b == 0:
            return 0.0
        h = math.degrees(math.atan2(b, ap))
        return h if h >= 0 else h + 360

    h1p = hp(b1, a1p)
    h2p = hp(b2, a2p)
    dLp = L2 - L1
    dCp = C2p - C1p
    dhp = 0.0
    if C1p * C2p != 0:
        dhp = h2p - h1p
        if dhp > 180:
            dhp -= 360
        elif dhp < -180:
            dhp += 360
    dHp = 2 * math.sqrt(C1p * C2p) * math.sin(math.radians(dhp) / 2)
    Lp = (L1 + L2) / 2
    Cp = (C1p + C2p) / 2
    if C1p * C2p == 0:
        hp_ = h1p + h2p
    else:
        hp_ = (h1p + h2p) / 2
        if abs(h1p - h2p) > 180:
            hp_ += 180 if h1p + h2p < 360 else -180
    T = (
        1
        - 0.17 * math.cos(math.radians(hp_ - 30))
        + 0.24 * math.cos(math.radians(2 * hp_))
        + 0.32 * math.cos(math.radians(3 * hp_ + 6))
        - 0.20 * math.cos(math.radians(4 * hp_ - 63))
    )
    dRo = 30 * math.exp(-(((hp_ - 275) / 25) ** 2))
    Rc = 2 * math.sqrt(Cp**7 / (Cp**7 + 25**7))
    Sl = 1 + (0.015 * (Lp - 50) ** 2) / math.sqrt(20 + (Lp - 50) ** 2)
    Sc = 1 + 0.045 * Cp
    Sh = 1 + 0.015 * Cp * T
    Rt = -math.sin(math.radians(2 * dRo)) * Rc
    return math.sqrt((dLp / Sl) ** 2 + (dCp / Sc) ** 2 + (dHp / Sh) ** 2 + Rt * (dCp / Sc) * (dHp / Sh))


def hex_rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def iou(a: np.ndarray, b: np.ndarray) -> float:
    inter = np.logical_and(a, b).sum()
    union = np.logical_or(a, b).sum()
    return float(inter / union) if union else 1.0


def cell_span(index: int, count: int, size: int) -> tuple[int, int]:
    start = int(math.floor(index * size / count))
    end = int(math.floor((index + 1) * size / count))
    if end <= start:
        end = start + 1
    return start, min(size, end)


def font(size: int, mono: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_MONO if mono else FONT, size)


def save_rgb(path: Path, rgb: np.ndarray) -> None:
    Image.fromarray(rgb.astype(np.uint8)).save(path)


def render_layers(model: dict, out_dir: Path) -> list[str]:
    palette = {c["code"]: hex_rgb(c["hex"]) for c in model["palette"]}
    width, height = model["gridWidth"], model["gridHeight"]
    by_z: dict[int, list[dict]] = {}
    for voxel in model["voxels"]:
        by_z.setdefault(voxel["z"], []).append(voxel)
    names = []
    cell = 28
    for z in range(model["layerCount"]):
        beads = by_z.get(z, [])
        observed_n = sum(1 for voxel in beads if voxel["source"] == "OBSERVED")
        inferred_n = sum(1 for voxel in beads if voxel["source"] == "INFERRED")
        title = f"第 {z + 1}/{model['layerCount']} 层  深度切片  观察 {observed_n}  估算 {inferred_n}"
        img = Image.new("RGB", (80 + width * cell, 110 + height * cell), (247, 241, 230))
        draw = ImageDraw.Draw(img)
        draw.text((16, 12), title, fill=(29, 25, 22), font=font(22))
        draw.text(
            (16, 42),
            "色号在格内。标“观”的是该格正面观察豆；标“估”的是估算厚度，不是实测隐藏结构。未实物验证。",
            fill=(90, 40, 40),
            font=font(14),
        )
        grid = {(v["x"], v["y"]): v for v in beads}
        for y in range(height):
            for x in range(width):
                x0 = 40 + x * cell
                y0 = 78 + y * cell
                voxel = grid.get((x, y))
                if not voxel:
                    draw.rectangle([x0, y0, x0 + cell - 1, y0 + cell - 1], outline=(220, 210, 196))
                    continue
                rgb = palette.get(voxel["colorId"], (180, 180, 180))
                draw.rectangle([x0, y0, x0 + cell - 2, y0 + cell - 2], fill=rgb, outline=(40, 36, 32))
                ink = (26, 24, 22) if sum(rgb) > 380 else (247, 243, 234)
                draw.text((x0 + 2, y0 + 4), voxel["colorId"], fill=ink, font=font(9, mono=True))
                draw.text((x0 + 2, y0 + 15), "观" if voxel["source"] == "OBSERVED" else "估", fill=ink, font=font(10))
        name = f"estimation_layer_{z + 1:02d}.png"
        img.save(out_dir / name)
        names.append(name)
    return names


def render_front_sheet(model: dict, path: Path) -> None:
    palette = {c["code"]: hex_rgb(c["hex"]) for c in model["palette"]}
    width, height = model["gridWidth"], model["gridHeight"]
    front: dict[tuple[int, int], dict] = {}
    for voxel in model["voxels"]:
        key = (voxel["x"], voxel["y"])
        if key not in front or voxel["z"] >= front[key]["z"]:
            front[key] = voxel
    cell = 28
    img = Image.new("RGB", (80 + width * cell, 110 + height * cell), (247, 241, 230))
    draw = ImageDraw.Draw(img)
    draw.text((16, 12), "正面观察图  OBSERVED", fill=(29, 25, 22), font=font(22))
    draw.text((16, 42), "每格只画最前面一颗观察豆。后面的厚度在分层图中标为估算。未实物验证。", fill=(90, 40, 40), font=font(14))
    for y in range(height):
        for x in range(width):
            x0 = 40 + x * cell
            y0 = 78 + y * cell
            voxel = front.get((x, y))
            if not voxel:
                draw.rectangle([x0, y0, x0 + cell - 1, y0 + cell - 1], outline=(220, 210, 196))
                continue
            rgb = palette.get(voxel["colorId"], (180, 180, 180))
            draw.rectangle([x0, y0, x0 + cell - 2, y0 + cell - 2], fill=rgb, outline=(40, 36, 32))
            ink = (26, 24, 22) if sum(rgb) > 380 else (247, 243, 234)
            draw.text((x0 + 2, y0 + 4), voxel["colorId"], fill=ink, font=font(9, mono=True))
            draw.text((x0 + 2, y0 + 15), "观", fill=ink, font=font(10))
    img.save(path)


def render_preview(model: dict, path: Path) -> None:
    palette = {c["code"]: hex_rgb(c["hex"]) for c in model["palette"]}
    # Painter order: back to front, then top to bottom, so the front face stays visible.
    voxels = sorted(model["voxels"], key=lambda v: (v["z"], v["y"], v["x"]))
    cell = 16
    depth_step = 7
    width = 860
    height = 980
    img = Image.new("RGB", (width, height), (32, 30, 28))
    draw = ImageDraw.Draw(img)
    draw.text((24, 18), "估算 3D 预览  正面观察 / 背面与厚度为估算", fill=(247, 241, 230), font=font(22))
    draw.text((24, 50), "启发式深度，无机器学习深度模型。隐藏几何未实测。", fill=(220, 190, 160), font=font(16))
    ox, oy = 150, 120
    for voxel in voxels:
        x, y, z = voxel["x"], voxel["y"], voxel["z"]
        sx = ox + x * cell + z * depth_step
        sy = oy + y * cell - z * depth_step
        rgb = palette.get(voxel["colorId"], (160, 160, 160))
        if voxel["source"] == "INFERRED":
            side = tuple(max(0, int(c * 0.62)) for c in rgb)
            draw.polygon(
                [(sx + cell - 2, sy), (sx + cell - 2 + depth_step, sy - depth_step), (sx + cell - 2 + depth_step, sy + cell - 2 - depth_step), (sx + cell - 2, sy + cell - 2)],
                fill=side,
            )
            rgb = tuple(max(0, int(c * 0.82)) for c in rgb)
        draw.rectangle([sx, sy, sx + cell - 3, sy + cell - 3], fill=rgb, outline=(20, 18, 16))
    img.save(path)


def main() -> None:
    ART.mkdir(parents=True, exist_ok=True)
    if WORK.exists():
        shutil.rmtree(WORK)
    WORK.mkdir(parents=True)

    photo = load_rgb(PHOTO)
    mask_rgb = load_rgb(MASK_IMG)
    mask_fg = mask_foreground(mask_rgb)
    photo_fg = align_mask_to_photo(mask_fg, photo.shape[:2])

    ys, xs = np.where(photo_fg)
    margin = 8
    x0 = max(0, int(xs.min()) - margin)
    y0 = max(0, int(ys.min()) - margin)
    x1 = min(photo.shape[1], int(xs.max()) + 1 + margin)
    y1 = min(photo.shape[0], int(ys.max()) + 1 + margin)
    crop = photo[y0:y1, x0:x1]
    crop_mask = photo_fg[y0:y1, x0:x1]
    grid_width = int(max(16, min(72, round(crop.shape[1] / BEAD_PITCH_PX))))

    rgba = np.zeros((crop.shape[0], crop.shape[1], 4), dtype=np.uint8)
    rgba[:, :, :3] = crop
    rgba[:, :, 3] = 255
    (WORK / "crop.rgba").write_bytes(rgba.tobytes())
    (WORK / "mask.u8").write_bytes(crop_mask.astype(np.uint8).tobytes())
    meta = {
        "width": int(crop.shape[1]),
        "height": int(crop.shape[0]),
        "gridWidth": grid_width,
        "crop": {"x": x0, "y": y0, "width": int(crop.shape[1]), "height": int(crop.shape[0])},
        "alignment": {"scale": SCALE, "dx": DX, "dy": DY, "method": "uniform-scale-and-translation"},
        "beadPitchPx": BEAD_PITCH_PX,
        "regionsMask": REGIONS,
        "occupancy": "coverage",
        "coverageThreshold": 0.5,
        "gridPhase": {"dx": 0, "dy": 0, "applied": False, "reason": "bead-center phase was not reliable"},
        "samplingMethod": "5x5",
    }
    (WORK / "meta.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))

    subprocess.check_call(
        ["node", "--experimental-strip-types", str(ROOT / "scripts/estimation_voxel.ts"), str(WORK)],
        cwd=ROOT,
    )
    model = json.loads((WORK / "model.json").read_text())

    # Front projection of the reassembled voxel model.
    gw, gh = model["gridWidth"], model["gridHeight"]
    front_code = [[None for _ in range(gw)] for _ in range(gh)]
    front_z = [[-1 for _ in range(gw)] for _ in range(gh)]
    front_source = [[None for _ in range(gw)] for _ in range(gh)]
    for voxel in model["voxels"]:
        if voxel["z"] >= front_z[voxel["y"]][voxel["x"]]:
            front_z[voxel["y"]][voxel["x"]] = voxel["z"]
            front_code[voxel["y"]][voxel["x"]] = voxel["colorId"]
            front_source[voxel["y"]][voxel["x"]] = voxel["source"]

    palette = {c["code"]: hex_rgb(c["hex"]) for c in model["palette"]}
    rendered = np.zeros_like(photo)
    rendered_fg = np.zeros(photo.shape[:2], dtype=bool)
    for gy in range(gh):
        cy0, cy1 = cell_span(gy, gh, crop.shape[0])
        for gx in range(gw):
            code = front_code[gy][gx]
            if not code:
                continue
            cx0, cx1 = cell_span(gx, gw, crop.shape[1])
            rgb = palette[code]
            rendered[y0 + cy0 : y0 + cy1, x0 + cx0 : x0 + cx1] = rgb
            rendered_fg[y0 + cy0 : y0 + cy1, x0 + cx0 : x0 + cx1] = True

    overall_iou = iou(rendered_fg, photo_fg)
    region_ious = {}
    region_masks = {}
    for name, boxes in REGIONS.items():
        region = region_on_photo(mask_fg.shape, photo.shape[:2], boxes)
        region_masks[name] = region
        region_ious[name] = iou(rendered_fg & region, photo_fg & region)

    overlap = rendered_fg & photo_fg
    diff = np.linalg.norm(rendered.astype(np.float32) - photo.astype(np.float32), axis=2)
    overlap_n = int(overlap.sum())
    share_45 = float((diff[overlap] > 45).mean()) if overlap_n else 1.0
    share_70 = float((diff[overlap] > 70).mean()) if overlap_n else 1.0
    region_share_45 = {}
    for name, region in region_masks.items():
        sel = overlap & region
        region_share_45[name] = float((diff[sel] > 45).mean()) if sel.any() else 1.0

    # Confident color match on visible front beads only. Rear guessed beads are excluded.
    palette_labs = [(c["code"], rgb_to_lab(*hex_rgb(c["hex"]))) for c in model["palette"]]
    visible = 0
    confident = 0
    skipped_occluded = 0
    for gy in range(gh):
        cy0, cy1 = cell_span(gy, gh, crop.shape[0])
        for gx in range(gw):
            if front_source[gy][gx] != "OBSERVED":
                if front_source[gy][gx] == "INFERRED":
                    skipped_occluded += 1
                continue
            cx0, cx1 = cell_span(gx, gw, crop.shape[1])
            patch_fg = photo_fg[y0 + cy0 : y0 + cy1, x0 + cx0 : x0 + cx1]
            if patch_fg.sum() < 3:
                continue
            patch = photo[y0 + cy0 : y0 + cy1, x0 + cx0 : x0 + cx1][patch_fg]
            median = np.median(patch.astype(np.float32), axis=0)
            lab = rgb_to_lab(float(median[0]), float(median[1]), float(median[2]))
            ranked = sorted((ciede2000(lab, plab), code) for code, plab in palette_labs)
            visible += 1
            if ranked[0][0] <= 5 and (ranked[1][0] - ranked[0][0]) >= 2:
                confident += 1
    confident_share = confident / visible if visible else 0.0

    # Screenshots
    shutil.copy(PHOTO, ART / "estimation_original_photo.png")
    render_preview(model, ART / "estimation_3d_preview.png")
    render_front_sheet(model, ART / "estimation_front_observed.png")
    layer_files = render_layers(model, ART)

    # Front comparison: original crop, rendered front, difference.
    comp = Image.new("RGB", (crop.shape[1] * 3 + 48, crop.shape[0] + 70), (28, 26, 24))
    draw = ImageDraw.Draw(comp)
    draw.text((12, 10), "原照片", fill=(247, 241, 230), font=font(20))
    draw.text((crop.shape[1] + 28, 10), "回装正面（对照原照片，不是量化网格）", fill=(247, 241, 230), font=font(20))
    draw.text((crop.shape[1] * 2 + 40, 10), "重叠区 RGB 差", fill=(247, 241, 230), font=font(20))
    comp.paste(Image.fromarray(crop), (8, 48))
    front_view = photo.copy()
    front_view[~photo_fg] = (front_view[~photo_fg] * 0.25).astype(np.uint8)
    front_view[rendered_fg] = rendered[rendered_fg]
    comp.paste(Image.fromarray(front_view[y0:y1, x0:x1]), (crop.shape[1] + 24, 48))
    heat = np.zeros_like(crop)
    local_overlap = overlap[y0:y1, x0:x1]
    local_diff = diff[y0:y1, x0:x1]
    heat[local_overlap] = np.stack(
        [
            np.clip(local_diff[local_overlap] * 2, 0, 255),
            np.clip(180 - local_diff[local_overlap], 0, 255),
            np.zeros(local_overlap.sum()),
        ],
        axis=1,
    ).astype(np.uint8)
    comp.paste(Image.fromarray(heat), (crop.shape[1] * 2 + 40, 48))
    comp.save(ART / "estimation_front_comparison.png")

    diff_img = photo.copy()
    diff_img[~overlap] = (diff_img[~overlap] * 0.2).astype(np.uint8)
    err = np.clip(diff, 0, 120) / 120
    diff_img[overlap] = np.stack(
        [40 + err[overlap] * 215, 40 + (1 - err[overlap]) * 80, 40 + (1 - err[overlap]) * 40],
        axis=1,
    ).astype(np.uint8)
    save_rgb(ART / "estimation_front_difference.png", diff_img)

    # Region overlay on the aligned photo, for the fixed boundaries.
    overlay = photo.copy()
    colors = {
        "帽顶": (255, 220, 0),
        "帽檐": (255, 60, 60),
        "眼镜": (40, 190, 255),
        "左翼": (80, 255, 80),
        "右翼": (80, 255, 80),
        "身体": (255, 150, 0),
        "双手": (255, 0, 255),
    }
    for name, region in region_masks.items():
        edge = region & ~np.pad(region, 1, constant_values=False)[1:-1, 2:]
        overlay[region & photo_fg] = (overlay[region & photo_fg] * 0.72 + np.array(colors[name]) * 0.28).astype(np.uint8)
        overlay[edge] = colors[name]
    save_rgb(ART / "estimation_fixed_regions.png", overlay)

    targets = {
        "silhouetteIoU": overall_iou >= 0.95 and overall_iou > 0.865,
        "regionIoU": all(v >= 0.90 for v in region_ious.values()),
        "rgbDiff45": share_45 <= 0.10 and all(v <= 0.15 for v in region_share_45.values()),
        "rgbDiff70": share_70 <= 0.05,
        "confidentColor": confident_share >= 0.95,
    }
    report = {
        "status": "unverified",
        "comparisonBaseline": "original photo final_extracted_crop.png",
        "depthEstimator": model["depthEstimator"],
        "mlDepthModel": False,
        "alignment": meta["alignment"],
        "crop": meta["crop"],
        "grid": [gw, gh],
        "beadPitchPx": BEAD_PITCH_PX,
        "layerCount": model["layerCount"],
        "voxelDepth": model["depth"],
        "beads": model["counts"],
        "reassembly": model["reassembly"],
        "manufacturedPipeline": model["manufactured"],
        "silhouetteIoU": overall_iou,
        "silhouetteBaseline": 0.865,
        "regionIoU": region_ious,
        "overlapPixels": overlap_n,
        "rgbDiffShareOver45": share_45,
        "regionRgbDiffShareOver45": region_share_45,
        "rgbDiffShareOver70": share_70,
        "visibleFrontBeads": visible,
        "confidentColorMatches": confident,
        "confidentColorShare": confident_share,
        "occludedGuessedBeadsExcluded": model["counts"]["inferred"],
        "targetsMet": targets,
        "labels": {
            "front": "OBSERVED",
            "backSideThickness": "估算 INFERRED",
            "supports": "ENGINEERED",
            "physical": "未验证",
        },
        "artifacts": [
            "estimation_original_photo.png",
            "estimation_3d_preview.png",
            "estimation_front_observed.png",
            "estimation_front_comparison.png",
            "estimation_front_difference.png",
            "estimation_fixed_regions.png",
            *layer_files,
            "estimation_metrics.json",
        ],
    }
    (ART / "estimation_metrics.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    (WORK / "estimation_metrics.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
