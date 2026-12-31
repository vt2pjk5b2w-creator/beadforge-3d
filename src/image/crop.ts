import type { CropRect, Raster } from '../types/project.ts'
import { luminance } from '../color/lab.ts'

function rowStats(raster: Raster, y: number): { mean: number; darkFrac: number } {
  let sum = 0
  let dark = 0
  let opaque = 0
  for (let x = 0; x < raster.width; x++) {
    const i = (y * raster.width + x) * 4
    // Transparent cutout margins are empty, not phone-screenshot black bars.
    if (raster.data[i + 3] < 16) continue
    const lum = luminance(raster.data[i], raster.data[i + 1], raster.data[i + 2])
    sum += lum
    if (lum < 28) dark++
    opaque++
  }
  if (opaque < raster.width * 0.05) return { mean: 255, darkFrac: 0 }
  return { mean: sum / opaque, darkFrac: dark / opaque }
}

function colStats(raster: Raster, x: number, y0: number, y1: number): { mean: number; darkFrac: number } {
  let sum = 0
  let dark = 0
  let opaque = 0
  const n = Math.max(1, y1 - y0 + 1)
  for (let y = y0; y <= y1; y++) {
    const i = (y * raster.width + x) * 4
    if (raster.data[i + 3] < 16) continue
    const lum = luminance(raster.data[i], raster.data[i + 1], raster.data[i + 2])
    sum += lum
    if (lum < 28) dark++
    opaque++
  }
  if (opaque < n * 0.05) return { mean: 255, darkFrac: 0 }
  return { mean: sum / opaque, darkFrac: dark / opaque }
}

function isHardChrome(mean: number, darkFrac: number): boolean {
  return darkFrac >= 0.42 || mean < 22
}

function isPhotoContent(mean: number, darkFrac: number): boolean {
  return darkFrac < 0.38 && mean > 68
}

export function detectBlackBars(raster: Raster): CropRect {
  const maxTrimY = Math.floor(raster.height * 0.45)
  const maxTrimX = Math.floor(raster.width * 0.45)
  let top = 0
  let bottom = raster.height - 1
  const topEdge = rowStats(raster, 0)
  const bottomEdge = rowStats(raster, raster.height - 1)
  if (isHardChrome(topEdge.mean, topEdge.darkFrac)) {
    while (top < maxTrimY) {
      const s = rowStats(raster, top)
      if (isPhotoContent(s.mean, s.darkFrac)) break
      top++
    }
  }
  if (isHardChrome(bottomEdge.mean, bottomEdge.darkFrac)) {
    while (bottom > raster.height - 1 - maxTrimY && bottom > top + 8) {
      const s = rowStats(raster, bottom)
      if (isPhotoContent(s.mean, s.darkFrac)) break
      bottom--
    }
  }

  let left = 0
  let right = raster.width - 1
  const leftEdge = colStats(raster, 0, top, bottom)
  const rightEdge = colStats(raster, raster.width - 1, top, bottom)
  if (isHardChrome(leftEdge.mean, leftEdge.darkFrac)) {
    while (left < maxTrimX) {
      const s = colStats(raster, left, top, bottom)
      if (isPhotoContent(s.mean, s.darkFrac)) break
      left++
    }
  }
  if (isHardChrome(rightEdge.mean, rightEdge.darkFrac)) {
    while (right > raster.width - 1 - maxTrimX && right > left + 8) {
      const s = colStats(raster, right, top, bottom)
      if (isPhotoContent(s.mean, s.darkFrac)) break
      right--
    }
  }

  const trimmed =
    top > raster.height * 0.02 ||
    raster.height - 1 - bottom > raster.height * 0.02 ||
    left > raster.width * 0.02 ||
    raster.width - 1 - right > raster.width * 0.02

  if (!trimmed) return { x: 0, y: 0, width: raster.width, height: raster.height }
  return {
    x: left,
    y: top,
    width: Math.max(1, right - left + 1),
    height: Math.max(1, bottom - top + 1),
  }
}

export function clampCrop(rect: CropRect, width: number, height: number): CropRect {
  const x = Math.max(0, Math.min(width - 1, rect.x))
  const y = Math.max(0, Math.min(height - 1, rect.y))
  const w = Math.max(8, Math.min(width - x, rect.width))
  const h = Math.max(8, Math.min(height - y, rect.height))
  return { x, y, width: w, height: h }
}

export function defaultCrop(raster: Raster): CropRect {
  return detectBlackBars(raster)
}

export function extractTrimmedRaster(raster: Raster): { rect: CropRect; raster: Raster; trimmed: boolean } {
  const rect = detectBlackBars(raster)
  const trimmed = rect.x > 0 || rect.y > 0 || rect.width < raster.width || rect.height < raster.height
  const data = new Uint8ClampedArray(rect.width * rect.height * 4)
  for (let y = 0; y < rect.height; y++) {
    for (let x = 0; x < rect.width; x++) {
      const si = ((rect.y + y) * raster.width + (rect.x + x)) * 4
      const di = (y * rect.width + x) * 4
      data[di] = raster.data[si]
      data[di + 1] = raster.data[si + 1]
      data[di + 2] = raster.data[si + 2]
      data[di + 3] = raster.data[si + 3]
    }
  }
  return { rect, raster: { width: rect.width, height: rect.height, data }, trimmed }
}

export function suggestSubjectCrop(
  width: number,
  height: number,
  bounds: { x: number; y: number; w: number; h: number },
  padRatio = 0.1,
): CropRect {
  const pad = Math.max(12, Math.round(Math.min(width, height) * padRatio))
  return clampCrop(
    {
      x: bounds.x - pad,
      y: bounds.y - pad,
      width: bounds.w + pad * 2,
      height: bounds.h + pad * 2,
    },
    width,
    height,
  )
}
