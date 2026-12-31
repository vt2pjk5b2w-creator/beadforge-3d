import { sampleRaster } from '../image/raster.ts'
import { extractForegroundMask } from '../image/mask.ts'
import { defaultDepthEstimator } from './heuristicDepth.ts'
import type { DepthEstimator } from './depthEstimator.ts'
import type { InferenceParams, Raster, VoxelModel } from '../types/project.ts'
import { idx, voxelIndex } from '../types/project.ts'

export interface VoxelizeResult {
  voxels: VoxelModel
  mask: Uint8Array
  sampled: Raster
}

export function voxelizeImage(
  raster: Raster,
  maskFull: Uint8Array | null,
  params: InferenceParams,
  estimator: DepthEstimator = defaultDepthEstimator,
): VoxelizeResult {
  const aspect = raster.height / raster.width
  const width = Math.max(16, Math.min(72, Math.round(params.gridWidth)))
  const height = Math.max(16, Math.round(width * aspect))
  const sampled = sampleRaster(raster, width, height)
  const mask = maskFull
    ? sampleMask(maskFull, raster.width, raster.height, width, height)
    : extractForegroundMask(sampled)

  if (params.symmetry) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < Math.floor(width / 2); x++) {
        const a = idx(x, y, width)
        const b = idx(width - 1 - x, y, width)
        const v = mask[a] || mask[b] ? 1 : 0
        mask[a] = v
        mask[b] = v
      }
    }
  }

  const depthField = estimator.estimate({
    raster: sampled,
    mask,
    thicknessScale: params.thicknessScale,
    depthStrength: params.depthStrength,
    shadingStrength: params.shadingStrength,
    symmetry: params.symmetry,
  })

  let maxT = 1
  for (let i = 0; i < depthField.thickness.length; i++) maxT = Math.max(maxT, depthField.thickness[i])
  const depth = Math.max(2, Math.min(16, Math.ceil(maxT)))
  const occupied = new Uint8Array(width * height * depth)
  const colors: Array<string | null> = Array.from({ length: width * height * depth }, () => null)
  const frontRgb = new Uint8ClampedArray(sampled.data)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = idx(x, y, width)
      if (!mask[i]) continue
      const beads = Math.max(1, Math.round(depthField.thickness[i]))
      const z0 = params.symmetry ? Math.max(0, Math.floor((depth - beads) / 2)) : 0
      for (let z = 0; z < beads; z++) {
        const zz = Math.min(depth - 1, z0 + z)
        occupied[voxelIndex(x, y, zz, width, height)] = 1
      }
    }
  }

  return {
    voxels: {
      width,
      height,
      depth,
      occupied,
      colors,
      thickness: depthField.thickness,
      frontRgb,
    },
    mask,
    sampled,
  }
}

function sampleMask(mask: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh)
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / dh))
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / dw))
      out[idx(x, y, dw)] = mask[idx(sx, sy, sw)]
    }
  }
  return out
}

export function estimateBackRgb(front: Uint8ClampedArray, mask: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(front.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = idx(x, y, width)
      const o = i * 4
      if (!mask[i]) {
        out[o + 3] = 0
        continue
      }
      // Estimated back: slightly darker, less saturated, and sampled from a mirrored-but-shifted neighborhood.
      const sx = Math.min(width - 1, Math.max(0, width - 1 - x + ((y % 3) - 1)))
      const so = idx(sx, y, width) * 4
      const r = front[o] * 0.35 + front[so] * 0.25
      const g = front[o + 1] * 0.35 + front[so + 1] * 0.25
      const b = front[o + 2] * 0.35 + front[so + 2] * 0.25
      out[o] = Math.round(r * 0.62)
      out[o + 1] = Math.round(g * 0.58 + 8)
      out[o + 2] = Math.round(b * 0.7 + 12)
      out[o + 3] = 255
    }
  }
  return out
}
