import { createRaster } from '../image/raster.ts'
import type { Raster } from '../types/project.ts'

function setPx(r: Raster, x: number, y: number, rgb: [number, number, number], a = 255) {
  if (x < 0 || y < 0 || x >= r.width || y >= r.height) return
  const i = (y * r.width + x) * 4
  r.data[i] = rgb[0]
  r.data[i + 1] = rgb[1]
  r.data[i + 2] = rgb[2]
  r.data[i + 3] = a
}

function fillCircle(r: Raster, cx: number, cy: number, rad: number, rgb: [number, number, number], shade = 0.18) {
  for (let y = Math.floor(cy - rad); y <= cy + rad; y++) {
    for (let x = Math.floor(cx - rad); x <= cx + rad; x++) {
      const dx = x - cx
      const dy = y - cy
      const d = Math.hypot(dx, dy)
      if (d > rad) continue
      const nz = Math.sqrt(Math.max(0, 1 - (d / rad) ** 2))
      const light = 0.72 + nz * 0.28 - (dx / rad) * shade
      setPx(r, x, y, [
        Math.max(0, Math.min(255, rgb[0] * light)),
        Math.max(0, Math.min(255, rgb[1] * light)),
        Math.max(0, Math.min(255, rgb[2] * light)),
      ])
    }
  }
}

function fillEllipse(r: Raster, cx: number, cy: number, rx: number, ry: number, rgb: [number, number, number]) {
  for (let y = Math.floor(cy - ry); y <= cy + ry; y++) {
    for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
      const nx = (x - cx) / rx
      const ny = (y - cy) / ry
      if (nx * nx + ny * ny > 1) continue
      const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))
      const light = 0.7 + nz * 0.3
      setPx(r, x, y, [rgb[0] * light, rgb[1] * light, rgb[2] * light])
    }
  }
}

function fillRect(r: Raster, x0: number, y0: number, w: number, h: number, rgb: [number, number, number]) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) setPx(r, x, y, rgb)
}

export function sampleChibiFigurine(): Raster {
  const r = createRaster(320, 360)
  for (let i = 0; i < r.data.length; i += 4) {
    r.data[i] = 214
    r.data[i + 1] = 208
    r.data[i + 2] = 198
    r.data[i + 3] = 255
  }
  fillEllipse(r, 160, 318, 78, 16, [176, 170, 162])
  fillCircle(r, 78, 168, 28, [236, 232, 224])
  fillCircle(r, 242, 168, 28, [236, 232, 224])
  fillCircle(r, 160, 150, 92, [196, 42, 48])
  fillRect(r, 78, 78, 164, 28, [214, 46, 50])
  for (let y = 52; y < 92; y++) {
    for (let x = 108; x < 212; x++) {
      const check = (Math.floor((x - 108) / 12) + Math.floor((y - 52) / 12)) % 2 === 0
      setPx(r, x, y, check ? [232, 196, 64] : [32, 28, 26])
    }
  }
  fillRect(r, 92, 108, 136, 10, [244, 240, 232])
  fillCircle(r, 160, 168, 62, [242, 214, 186])
  fillRect(r, 108, 148, 104, 8, [28, 24, 22])
  fillCircle(r, 132, 172, 18, [28, 24, 22])
  fillCircle(r, 188, 172, 18, [28, 24, 22])
  fillCircle(r, 132, 172, 12, [242, 214, 186])
  fillCircle(r, 188, 172, 12, [242, 214, 186])
  fillCircle(r, 132, 174, 5, [48, 36, 28])
  fillCircle(r, 188, 174, 5, [48, 36, 28])
  fillEllipse(r, 160, 268, 48, 42, [196, 42, 48])
  fillCircle(r, 108, 268, 16, [236, 232, 224])
  fillCircle(r, 212, 268, 16, [236, 232, 224])
  fillRect(r, 142, 292, 14, 16, [196, 42, 48])
  fillRect(r, 164, 292, 14, 16, [196, 42, 48])
  return r
}

export function sampleCat(): Raster {
  const r = createRaster(300, 300)
  for (let i = 0; i < r.data.length; i += 4) {
    r.data[i] = 232
    r.data[i + 1] = 236
    r.data[i + 2] = 240
    r.data[i + 3] = 255
  }
  fillEllipse(r, 150, 268, 70, 14, [190, 196, 202])
  fillCircle(r, 150, 168, 78, [232, 168, 92])
  fillCircle(r, 92, 92, 28, [232, 168, 92])
  fillCircle(r, 208, 92, 28, [232, 168, 92])
  fillCircle(r, 92, 96, 14, [242, 196, 176])
  fillCircle(r, 208, 96, 14, [242, 196, 176])
  fillCircle(r, 124, 160, 10, [40, 36, 32])
  fillCircle(r, 176, 160, 10, [40, 36, 32])
  fillEllipse(r, 150, 188, 16, 10, [214, 112, 112])
  fillEllipse(r, 150, 230, 42, 28, [244, 220, 186])
  return r
}

export function sampleAsymmetricRobot(): Raster {
  const r = createRaster(300, 340)
  for (let i = 0; i < r.data.length; i += 4) {
    r.data[i] = 36
    r.data[i + 1] = 42
    r.data[i + 2] = 48
    r.data[i + 3] = 255
  }
  fillRect(r, 108, 48, 84, 70, [92, 168, 196])
  fillRect(r, 96, 122, 108, 110, [64, 122, 148])
  fillRect(r, 48, 140, 48, 22, [232, 196, 84])
  fillRect(r, 204, 156, 62, 22, [232, 120, 72])
  fillRect(r, 118, 232, 24, 58, [80, 88, 96])
  fillRect(r, 158, 232, 24, 58, [80, 88, 96])
  fillCircle(r, 132, 78, 10, [240, 236, 220])
  fillCircle(r, 168, 78, 10, [240, 236, 220])
  fillRect(r, 128, 98, 44, 8, [32, 36, 40])
  return r
}

export const SAMPLE_BUILDERS = [
  { id: 'chibi', name: 'Q版公仔', nameEn: 'Chibi figurine', build: sampleChibiFigurine },
  { id: 'cat', name: '立体小猫', nameEn: '3D cat', build: sampleCat },
  { id: 'robot', name: '不对称机器人', nameEn: 'Asymmetric robot', build: sampleAsymmetricRobot },
] as const
