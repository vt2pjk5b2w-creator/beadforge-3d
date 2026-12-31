import { luminance } from '../color/lab.ts'
import { distanceTransform, normalizeField } from '../image/distance.ts'
import type { DepthField } from '../types/project.ts'
import type { DepthEstimator, DepthInput } from './depthEstimator.ts'

export class HeuristicDepthEstimator implements DepthEstimator {
  source = 'heuristic' as const

  estimate(input: DepthInput): DepthField {
    const { raster, mask, thicknessScale, depthStrength, shadingStrength, symmetry } = input
    const { width, height, data } = raster
    const dist = normalizeField(distanceTransform(mask, width, height), mask)
    const thickness = new Float32Array(width * height)
    let lumSum = 0
    let lumN = 0
    const lum = new Float32Array(width * height)
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue
      const o = i * 4
      lum[i] = luminance(data[o], data[o + 1], data[o + 2]) / 255
      lumSum += lum[i]
      lumN++
    }
    const meanLum = lumN ? lumSum / lumN : 0.5
    const maxBeads = Math.max(2, Math.round(2 + thicknessScale * 8))

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        if (!mask[i]) continue
        const relief = (lum[i] - meanLum) * shadingStrength
        const prior = dist[i] ** (0.85 + (1 - depthStrength) * 0.4)
        const t = Math.max(0.12, Math.min(1, prior + relief))
        thickness[i] = t * maxBeads
      }
    }

    if (symmetry) {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < Math.floor(width / 2); x++) {
          const a = y * width + x
          const b = y * width + (width - 1 - x)
          if (!mask[a] && !mask[b]) continue
          const v = ((mask[a] ? thickness[a] : 0) + (mask[b] ? thickness[b] : 0)) / ((mask[a] ? 1 : 0) + (mask[b] ? 1 : 0) || 1)
          if (mask[a]) thickness[a] = v
          if (mask[b]) thickness[b] = v
        }
      }
    }

    return { width, height, thickness, source: 'heuristic' }
  }
}

export const defaultDepthEstimator: DepthEstimator = new HeuristicDepthEstimator()
