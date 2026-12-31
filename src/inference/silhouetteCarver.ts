import { extractForegroundMask } from '../image/mask.ts'
import { sampleRaster } from '../image/raster.ts'
import type { Raster } from '../types/project.ts'
import { idx, voxelIndex } from '../types/project.ts'

export type CarveViewKind = 'front' | 'side' | 'back'

export interface CarveViewInput {
  raster?: Raster
  mask?: Uint8Array
  width?: number
  height?: number
}

export interface CarveSilhouetteInput {
  front: CarveViewInput
  side?: CarveViewInput
  back?: CarveViewInput
  gridWidth?: number
}

export interface ResolvedViewMask {
  kind: CarveViewKind
  width: number
  height: number
  mask: Uint8Array
  raster?: Raster
}

export interface CarvedHull {
  mode: 'carved'
  width: number
  height: number
  depth: number
  occupied: Uint8Array
  voxelCount: number
  viewsUsed: CarveViewKind[]
}

export interface CarveFallback {
  mode: 'fallback'
  reason: 'front-only'
}

export type CarveResult = CarvedHull | CarveFallback

const MIN_GRID = 16
const MAX_GRID = 72

function clampGrid(value: number): number {
  return Math.max(MIN_GRID, Math.min(MAX_GRID, Math.round(value)))
}

function viewSize(view: CarveViewInput): { width: number; height: number } {
  if (view.raster) return { width: view.raster.width, height: view.raster.height }
  if (view.width && view.height) return { width: view.width, height: view.height }
  if (view.mask && view.width) {
    const height = Math.floor(view.mask.length / view.width)
    if (height > 0) return { width: view.width, height }
  }
  throw new Error('silhouette view needs a raster or a mask with width and height')
}

function countMask(mask: Uint8Array): number {
  let n = 0
  for (let i = 0; i < mask.length; i++) if (mask[i]) n++
  return n
}

export function extractViewMask(raster: Raster): Uint8Array {
  const extracted = extractForegroundMask(raster)
  if (countMask(extracted) >= Math.max(4, Math.round(extracted.length * 0.02))) return extracted
  const alpha = new Uint8Array(raster.width * raster.height)
  let alphaCount = 0
  for (let i = 0; i < alpha.length; i++) {
    alpha[i] = raster.data[i * 4 + 3] > 24 ? 1 : 0
    if (alpha[i]) alphaCount++
  }
  if (alphaCount >= Math.max(4, Math.round(alpha.length * 0.02))) return alpha
  // Fully opaque single-color fixtures have no separable background; keep the frame.
  return new Uint8Array(alpha.length).fill(1)
}

export function resolveViewMask(kind: CarveViewKind, view: CarveViewInput): ResolvedViewMask {
  const size = viewSize(view)
  if (view.mask) {
    if (view.mask.length !== size.width * size.height) {
      throw new Error(`${kind} mask length does not match ${size.width}x${size.height}`)
    }
    return { kind, width: size.width, height: size.height, mask: view.mask, raster: view.raster }
  }
  if (!view.raster) throw new Error(`${kind} view needs an RGBA raster or a binary foreground mask`)
  return {
    kind,
    width: size.width,
    height: size.height,
    mask: extractViewMask(view.raster),
    raster: view.raster,
  }
}

export function sampleMask(mask: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh)
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / dh))
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / dw))
      out[idx(x, y, dw)] = mask[idx(sx, sy, sw)] ? 1 : 0
    }
  }
  return out
}

export function sampleViewRaster(raster: Raster, width: number, height: number): Raster {
  return sampleRaster(raster, width, height)
}

function largestComponent(occupied: Uint8Array, width: number, height: number, depth: number): Uint8Array {
  const seen = new Uint8Array(occupied.length)
  let best: number[] = []
  const neigh = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1],
  ]
  for (let z = 0; z < depth; z++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const start = voxelIndex(x, y, z, width, height)
        if (!occupied[start] || seen[start]) continue
        const cells: number[] = []
        const stack = [start]
        seen[start] = 1
        while (stack.length) {
          const i = stack.pop()!
          cells.push(i)
          const zz = Math.floor(i / (width * height))
          const rem = i - zz * width * height
          const yy = Math.floor(rem / width)
          const xx = rem - yy * width
          for (const [dx, dy, dz] of neigh) {
            const nx = xx + dx
            const ny = yy + dy
            const nz = zz + dz
            if (nx < 0 || ny < 0 || nz < 0 || nx >= width || ny >= height || nz >= depth) continue
            const ni = voxelIndex(nx, ny, nz, width, height)
            if (!occupied[ni] || seen[ni]) continue
            seen[ni] = 1
            stack.push(ni)
          }
        }
        if (cells.length > best.length) best = cells
      }
    }
  }
  const kept = new Uint8Array(occupied.length)
  for (const i of best) kept[i] = 1
  return kept
}

function countOccupied(occupied: Uint8Array): number {
  let n = 0
  for (let i = 0; i < occupied.length; i++) if (occupied[i]) n++
  return n
}

/**
 * Visual-hull carving on a CPU voxel grid.
 * Front is required. Side and Back are optional.
 * A voxel survives only when every supplied silhouette covers its projection.
 * Front-only input returns a fallback so the existing single-view depth path can run.
 *
 * Coordinate convention: X width, Y height, Z depth with z=0 at the front.
 * Front maps (x, y). Back maps mirrored x. Side maps image x to depth z.
 */
export function carveSilhouettes(input: CarveSilhouetteInput): CarveResult {
  if (!input.front) throw new Error('silhouette carving requires a Front view')
  if (!input.side && !input.back) return { mode: 'fallback', reason: 'front-only' }

  const front = resolveViewMask('front', input.front)
  const side = input.side ? resolveViewMask('side', input.side) : null
  const back = input.back ? resolveViewMask('back', input.back) : null

  const width = clampGrid(input.gridWidth ?? 28)
  const height = Math.max(MIN_GRID, Math.round(width * (front.height / Math.max(1, front.width))))
  const depth = side
    ? Math.max(2, Math.round(height * (side.width / Math.max(1, side.height))))
    : Math.max(2, Math.round(width * 0.6))

  const frontMask = sampleMask(front.mask, front.width, front.height, width, height)
  const backMask = back ? sampleMask(back.mask, back.width, back.height, width, height) : null
  const sideMask = side ? sampleMask(side.mask, side.width, side.height, depth, height) : null

  const occupied = new Uint8Array(width * height * depth)
  for (let z = 0; z < depth; z++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!frontMask[idx(x, y, width)]) continue
        if (backMask && !backMask[idx(width - 1 - x, y, width)]) continue
        if (sideMask && !sideMask[idx(z, y, depth)]) continue
        occupied[voxelIndex(x, y, z, width, height)] = 1
      }
    }
  }

  const kept = countOccupied(occupied) ? largestComponent(occupied, width, height, depth) : occupied
  const viewsUsed: CarveViewKind[] = ['front']
  if (side) viewsUsed.push('side')
  if (back) viewsUsed.push('back')

  return {
    mode: 'carved',
    width,
    height,
    depth,
    occupied: kept,
    voxelCount: countOccupied(kept),
    viewsUsed,
  }
}
