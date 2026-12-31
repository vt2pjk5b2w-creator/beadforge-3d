import { mapUnifiedToPalette, type ColorCapMode } from '../palettes/colorCap.ts'
import { MARD_221_PALETTE } from '../palettes/mard221.ts'
import type { Palette, Raster } from '../types/project.ts'
import { idx, voxelIndex } from '../types/project.ts'
import type { ProvenanceStatus, UnifiedVoxel, UnifiedVoxelModel } from '../mesh3d/unifiedVoxel.ts'
import { extractViewMask, sampleMask, sampleViewRaster, type CarveViewInput } from './silhouetteCarver.ts'

export interface ColorViewInput extends CarveViewInput {
  raster: Raster
}

export interface MultiViewColorInput {
  width: number
  height: number
  depth: number
  occupied: Uint8Array
  front: ColorViewInput
  side?: ColorViewInput
  back?: ColorViewInput
  palette?: Palette
  colorCap?: ColorCapMode
  pitch?: number
}

interface SampledView {
  raster: Raster
  mask: Uint8Array
  width: number
  height: number
}

interface Rgb {
  r: number
  g: number
  b: number
}

const NEIGHBORS: Array<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]

function occupiedAt(occupied: Uint8Array, x: number, y: number, z: number, w: number, h: number, d: number): boolean {
  if (x < 0 || y < 0 || z < 0 || x >= w || y >= h || z >= d) return false
  return occupied[voxelIndex(x, y, z, w, h)] === 1
}

function sampleView(view: ColorViewInput, width: number, height: number): SampledView {
  const mask = view.mask ?? extractViewMask(view.raster)
  return {
    raster: sampleViewRaster(view.raster, width, height),
    mask: sampleMask(mask, view.raster.width, view.raster.height, width, height),
    width,
    height,
  }
}

function readRgb(view: SampledView, x: number, y: number): Rgb | null {
  if (x < 0 || y < 0 || x >= view.width || y >= view.height) return null
  if (!view.mask[idx(x, y, view.width)]) return null
  const o = idx(x, y, view.width) * 4
  return { r: view.raster.data[o], g: view.raster.data[o + 1], b: view.raster.data[o + 2] }
}

function luminance(rgb: Rgb): number {
  return 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  return {
    r: Math.round(a.r + (b.r - a.r) * t),
    g: Math.round(a.g + (b.g - a.g) * t),
    b: Math.round(a.b + (b.b - a.b) * t),
  }
}

function estimateNormal(
  occupied: Uint8Array,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
): { x: number; y: number; z: number } {
  let nx = 0
  let ny = 0
  let nz = 0
  if (!occupiedAt(occupied, x - 1, y, z, w, h, d)) nx -= 1
  if (!occupiedAt(occupied, x + 1, y, z, w, h, d)) nx += 1
  if (!occupiedAt(occupied, x, y - 1, z, w, h, d)) ny -= 1
  if (!occupiedAt(occupied, x, y + 1, z, w, h, d)) ny += 1
  if (!occupiedAt(occupied, x, y, z - 1, w, h, d)) nz -= 1
  if (!occupiedAt(occupied, x, y, z + 1, w, h, d)) nz += 1
  const len = Math.hypot(nx, ny, nz)
  if (len < 1e-6) return { x: 0, y: 0, z: -1 }
  return { x: nx / len, y: ny / len, z: nz / len }
}

function isSurface(occupied: Uint8Array, x: number, y: number, z: number, w: number, h: number, d: number): boolean {
  return NEIGHBORS.some(([dx, dy, dz]) => !occupiedAt(occupied, x + dx, y + dy, z + dz, w, h, d))
}

function boundaryColors(front: SampledView): Array<{ x: number; y: number; rgb: Rgb }> {
  const out: Array<{ x: number; y: number; rgb: Rgb }> = []
  for (let y = 0; y < front.height; y++) {
    for (let x = 0; x < front.width; x++) {
      if (!front.mask[idx(x, y, front.width)]) continue
      const edge =
        x === 0 ||
        y === 0 ||
        x === front.width - 1 ||
        y === front.height - 1 ||
        !front.mask[idx(x - 1, y, front.width)] ||
        !front.mask[idx(x + 1, y, front.width)] ||
        !front.mask[idx(x, y - 1, front.width)] ||
        !front.mask[idx(x, y + 1, front.width)]
      if (!edge) continue
      const rgb = readRgb(front, x, y)
      if (rgb) out.push({ x, y, rgb })
    }
  }
  return out
}

function nearestBoundary(boundaries: Array<{ x: number; y: number; rgb: Rgb }>, x: number, y: number, fallback: Rgb): Rgb {
  if (!boundaries.length) return fallback
  let best = boundaries[0]
  let bestD = Number.POSITIVE_INFINITY
  for (const cell of boundaries) {
    const d = (cell.x - x) ** 2 + (cell.y - y) ** 2
    if (d < bestD) {
      bestD = d
      best = cell
    }
  }
  return best.rgb
}

function wrapFrontColors(
  occupied: Uint8Array,
  width: number,
  height: number,
  depth: number,
  front: SampledView,
): { rgb: Array<Rgb | null>; observed: Uint8Array } {
  const rgb: Array<Rgb | null> = Array.from({ length: occupied.length }, () => null)
  const observed = new Uint8Array(occupied.length)
  const boundaries = boundaryColors(front)
  const fallback = boundaries[0]?.rgb ?? { r: 196, g: 188, b: 176 }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const frontRgb = readRgb(front, x, y) ?? nearestBoundary(boundaries, x, y, fallback)
      const edgeRgb = nearestBoundary(boundaries, x, y, frontRgb)
      let zFront = -1
      let zBack = -1
      for (let z = 0; z < depth; z++) {
        if (!occupied[voxelIndex(x, y, z, width, height)]) continue
        if (zFront < 0) zFront = z
        zBack = z
      }
      if (zFront < 0) continue
      const span = Math.max(1, zBack - zFront)
      for (let z = 0; z < depth; z++) {
        const i = voxelIndex(x, y, z, width, height)
        if (!occupied[i]) continue
        const t = (z - zFront) / span
        const sideLike = isSurface(occupied, x, y, z, width, height, depth) && z !== zFront
        // Keep inferred sides and back near the front silhouette colors instead of darkening them.
        const wrapped = mix(frontRgb, edgeRgb, sideLike ? 0.35 + 0.25 * t : 0.12 * t)
        rgb[i] = luminance(wrapped) < 18 ? frontRgb : wrapped
        if (z === zFront) observed[i] = 1
      }
    }
  }
  return { rgb, observed }
}

function projectMultiView(
  occupied: Uint8Array,
  width: number,
  height: number,
  depth: number,
  front: SampledView,
  side: SampledView | null,
  back: SampledView | null,
): { rgb: Array<Rgb | null>; observed: Uint8Array } {
  const rgb: Array<Rgb | null> = Array.from({ length: occupied.length }, () => null)
  const observed = new Uint8Array(occupied.length)
  const views: Array<{ dir: { x: number; y: number; z: number }; sample: (x: number, y: number, z: number) => Rgb | null }> = [
    { dir: { x: 0, y: 0, z: -1 }, sample: (x, y) => readRgb(front, x, y) },
  ]
  if (back) views.push({ dir: { x: 0, y: 0, z: 1 }, sample: (x, y) => readRgb(back, width - 1 - x, y) })
  if (side) views.push({ dir: { x: -1, y: 0, z: 0 }, sample: (_x, y, z) => readRgb(side, z, y) })

  for (let z = 0; z < depth; z++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = voxelIndex(x, y, z, width, height)
        if (!occupied[i] || !isSurface(occupied, x, y, z, width, height, depth)) continue
        const normal = estimateNormal(occupied, x, y, z, width, height, depth)
        let best: Rgb | null = null
        let bestDot = 0.12
        for (const view of views) {
          const dot = normal.x * view.dir.x + normal.y * view.dir.y + normal.z * view.dir.z
          if (dot < bestDot) continue
          const sampled = view.sample(x, y, z)
          if (!sampled) continue
          best = sampled
          bestDot = dot
        }
        if (best) {
          rgb[i] = best
          observed[i] = 1
        }
      }
    }
  }

  const queue: number[] = []
  for (let i = 0; i < occupied.length; i++) if (occupied[i] && rgb[i]) queue.push(i)
  while (queue.length) {
    const i = queue.shift()!
    const z = Math.floor(i / (width * height))
    const rem = i - z * width * height
    const y = Math.floor(rem / width)
    const x = rem - y * width
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nx = x + dx
      const ny = y + dy
      const nz = z + dz
      if (!occupiedAt(occupied, nx, ny, nz, width, height, depth)) continue
      const ni = voxelIndex(nx, ny, nz, width, height)
      if (rgb[ni]) continue
      rgb[ni] = rgb[i]
      queue.push(ni)
    }
  }

  return { rgb, observed }
}

export function colorMultiView(input: MultiViewColorInput): UnifiedVoxelModel {
  const { width, height, depth, occupied } = input
  if (occupied.length !== width * height * depth) throw new Error('occupied grid size does not match dimensions')
  const front = sampleView(input.front, width, height)
  const side = input.side ? sampleView(input.side, depth, height) : null
  const back = input.back ? sampleView(input.back, width, height) : null
  const painted = side || back
    ? projectMultiView(occupied, width, height, depth, front, side, back)
    : wrapFrontColors(occupied, width, height, depth, front)

  const voxels: UnifiedVoxel[] = []
  for (let z = 0; z < depth; z++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = voxelIndex(x, y, z, width, height)
        if (!occupied[i]) continue
        const color = painted.rgb[i] ?? { r: 196, g: 188, b: 176 }
        const status: ProvenanceStatus = painted.observed[i] ? 'OBSERVED' : 'INFERRED'
        voxels.push({
          x,
          y,
          z,
          occupied: true,
          rgb: [color.r, color.g, color.b],
          colorSource: status === 'OBSERVED' ? (side || back ? 'multi-view' : 'photo-front') : 'edge-wrap',
          status,
        })
      }
    }
  }

  const model: UnifiedVoxelModel = {
    metadata: {
      sourceType: side || back ? 'multi-view-photos' : 'front-edge-wrap',
      dimensions: [width, height, depth],
      voxelCount: voxels.length,
      pitch: input.pitch ?? 1,
      geometryStatus: 'INFERRED',
    },
    voxels,
  }
  return mapUnifiedToPalette(model, input.palette ?? MARD_221_PALETTE, input.colorCap ?? 'full')
}
