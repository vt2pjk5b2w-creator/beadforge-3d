import { ciede2000 } from './ciede2000.ts'
import { hexToRgb, rgbToLab } from './lab.ts'
import type { DitherMode, Lab, Palette, PaletteColor } from '../types/project.ts'

export interface PreparedColor extends PaletteColor {
  lab: Lab
  r: number
  g: number
  b: number
}

export function preparePalette(palette: Palette): PreparedColor[] {
  return palette.colors.map((c) => {
    const rgb = hexToRgb(c.hex)
    return { ...c, ...rgb, lab: rgbToLab(rgb.r, rgb.g, rgb.b) }
  })
}

export function nearestColor(r: number, g: number, b: number, palette: PreparedColor[]): { color: PreparedColor; deltaE: number } {
  const lab = rgbToLab(r, g, b)
  let best = palette[0]
  let bestD = Number.POSITIVE_INFINITY
  for (const c of palette) {
    const d = ciede2000(lab, c.lab)
    if (d < bestD) {
      bestD = d
      best = c
    }
  }
  return { color: best, deltaE: bestD }
}

export function limitPalette(palette: PreparedColor[], usedCodes: string[], maxColors: number): PreparedColor[] {
  if (maxColors <= 0 || usedCodes.length <= maxColors) {
    const set = new Set(usedCodes)
    return palette.filter((c) => set.has(c.code))
  }
  const counts = new Map<string, number>()
  for (const code of usedCodes) counts.set(code, (counts.get(code) ?? 0) + 1)
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxColors)
  const keep = new Set(ranked.map(([code]) => code))
  return palette.filter((c) => keep.has(c.code))
}

export interface QuantizeResult {
  codes: Array<string | null>
  meanDeltaE: number
  maxDeltaE: number
  used: Record<string, number>
}

export function quantizeGrid(
  rgb: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
  palette: PreparedColor[],
  maxColors: number,
  dither: DitherMode,
): QuantizeResult {
  const codes: Array<string | null> = Array.from({ length: width * height }, () => null)
  const firstPass: string[] = []
  for (let i = 0; i < width * height; i++) {
    if (!mask[i]) continue
    const o = i * 4
    firstPass.push(nearestColor(rgb[o], rgb[o + 1], rgb[o + 2], palette).color.code)
  }
  const limited = maxColors > 0 ? limitPalette(palette, firstPass, maxColors) : palette
  const active = limited.length > 0 ? limited : palette

  const work = new Float32Array(width * height * 3)
  for (let i = 0; i < width * height; i++) {
    const o = i * 4
    work[i * 3] = rgb[o]
    work[i * 3 + 1] = rgb[o + 1]
    work[i * 3 + 2] = rgb[o + 2]
  }

  let sum = 0
  let max = 0
  let n = 0
  const used: Record<string, number> = {}

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      if (!mask[i]) continue
      const r = work[i * 3]
      const g = work[i * 3 + 1]
      const b = work[i * 3 + 2]
      const match = nearestColor(r, g, b, active)
      codes[i] = match.color.code
      used[match.color.code] = (used[match.color.code] ?? 0) + 1
      sum += match.deltaE
      max = Math.max(max, match.deltaE)
      n++
      if (dither === 'off') continue
      const strength = dither === 'light' ? 0.45 : 0.7
      const er = (r - match.color.r) * strength
      const eg = (g - match.color.g) * strength
      const eb = (b - match.color.b) * strength
      const spread = (dx: number, dy: number, f: number) => {
        const nx = x + dx
        const ny = y + dy
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) return
        const ni = ny * width + nx
        if (!mask[ni]) return
        work[ni * 3] += er * f
        work[ni * 3 + 1] += eg * f
        work[ni * 3 + 2] += eb * f
      }
      spread(1, 0, 7 / 16)
      spread(-1, 1, 3 / 16)
      spread(0, 1, 5 / 16)
      spread(1, 1, 1 / 16)
    }
  }

  return { codes, meanDeltaE: n ? sum / n : 0, maxDeltaE: max, used }
}
