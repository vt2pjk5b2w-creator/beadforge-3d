import { nearestColor, preparePalette, type PreparedColor } from '../color/quantize.ts'
import { countBeads, emptyGrid } from './grid.ts'
import type { IronablePart } from '../mesh3d/panelSplit.ts'
import type { Palette, Part, Raster } from '../types/project.ts'

export const MIDI_FACE_PITCH_MM = 5
export const MINI_FACE_PITCH_MM = 2.6
export const FACE_SUBGRID = 2

export const MINI_MIDI_DRY_FIT_ZH =
  '预装提醒：2 颗 2.6mm 迷你豆合计 5.2mm，比 1 颗 5.0mm 标准豆大约 4%。按 19 豆脸宽累计偏差约 3.8mm，请先干排试装再熨烫粘合。'
export const PHOTO_HEIGHT_FACE_ALIGN_ZH =
  '水平切片是俯视薄片，无法容纳正面脸区。迷你豆脸部图纸仍可单独制作；请改用前后分层后再生成叠层对位和装配依赖。'
export const PHOTO_FACE_PARENT_MISSING_ZH =
  '当前零件中没有可容纳正面脸区的正面主板。迷你豆脸部图纸仍可单独制作，但不会生成叠层对位或装配依赖。'
export const MESH_NO_FRONT_SLAB_ZH =
  '当前切片没有可容纳正面脸区的正面主板。迷你豆脸部图纸仍可单独制作；请将切片主轴改为 Z 从前到后，再生成对位和装配依赖。'

export interface FaceRegion {
  x: number
  y: number
  width: number
  height: number
}

export interface FaceRefinePlate {
  id: 'FACE'
  width: number
  height: number
  grid: Array<Array<string | null>>
  beadCount: number
  colorCounts: Record<string, number>
  region: FaceRegion
  parentPartId: string
  pitchMm: typeof MINI_FACE_PITCH_MM
  parentPitchMm: number
  allowedCodes: string[]
}

function occupiedBounds(mask: Uint8Array, width: number, height: number): FaceRegion | null {
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  if (maxX < minX || maxY < minY) return null
  return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }
}

export function detectFaceRegion(mask: Uint8Array, width: number, height: number): FaceRegion | null {
  const bounds = occupiedBounds(mask, width, height)
  if (!bounds) return null
  const tall = bounds.height > bounds.width * 1.15
  const faceHeight = tall ? Math.max(4, Math.round(bounds.height * 0.58)) : bounds.height
  return { x: bounds.x, y: bounds.y, width: bounds.width, height: Math.min(bounds.height, faceHeight) }
}

export function faceSubgrid(parentPitchMm: number): number {
  return parentPitchMm >= MIDI_FACE_PITCH_MM ? FACE_SUBGRID : 1
}

export function detectFaceRegionFromGrid(grid: Array<Array<string | null>>, originX = 0, originY = 0): FaceRegion | null {
  const height = grid.length
  const width = grid[0]?.length ?? 0
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (grid[y]?.[x]) mask[y * width + x] = 1
    }
  }
  const local = detectFaceRegion(mask, width, height)
  if (!local) return null
  return { x: originX + local.x, y: originY + local.y, width: local.width, height: local.height }
}

export function cropGrid(grid: Array<Array<string | null>>, region: FaceRegion, originX = 0, originY = 0): Array<Array<string | null>> {
  const out = emptyGrid(region.width, region.height)
  for (let y = 0; y < region.height; y++) {
    for (let x = 0; x < region.width; x++) {
      out[y][x] = grid[region.y - originY + y]?.[region.x - originX + x] ?? null
    }
  }
  return out
}

function sampleCellRgb(raster: Raster, x0: number, y0: number, x1: number, y1: number): { r: number; g: number; b: number } | null {
  let r = 0
  let g = 0
  let b = 0
  let n = 0
  const left = Math.max(0, Math.floor(x0))
  const top = Math.max(0, Math.floor(y0))
  const right = Math.min(raster.width, Math.ceil(x1))
  const bottom = Math.min(raster.height, Math.ceil(y1))
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * raster.width + x) * 4
      if (raster.data[i + 3] < 16) continue
      r += raster.data[i]
      g += raster.data[i + 1]
      b += raster.data[i + 2]
      n++
    }
  }
  if (!n) return null
  return { r: r / n, g: g / n, b: b / n }
}

function restrictPalette(palette: Palette, allowedCodes: string[]): PreparedColor[] {
  const prepared = preparePalette(palette)
  const allowed = new Set(allowedCodes)
  const filtered = prepared.filter((color) => allowed.has(color.code))
  return filtered.length ? filtered : prepared
}

export function allowedFaceCodes(frontCodes: Array<string | null>, mask: Uint8Array, region: FaceRegion, width: number): string[] {
  const codes = new Set<string>()
  for (let y = 0; y < region.height; y++) {
    for (let x = 0; x < region.width; x++) {
      const i = (region.y + y) * width + (region.x + x)
      if (!mask[i]) continue
      const code = frontCodes[i]
      if (code) codes.add(code)
    }
  }
  return [...codes].sort()
}

export function buildFaceRefinePlate(input: {
  raster: Raster
  mask: Uint8Array
  frontCodes: Array<string | null>
  width: number
  height: number
  palette: Palette
  parentPartId: string
  parentPitchMm?: number
}): FaceRefinePlate | null {
  const region = detectFaceRegion(input.mask, input.width, input.height)
  if (!region) return null
  const allowedCodes = allowedFaceCodes(input.frontCodes, input.mask, region, input.width)
  if (!allowedCodes.length) return null
  const palette = restrictPalette(input.palette, allowedCodes)
  const parentPitchMm = input.parentPitchMm ?? MIDI_FACE_PITCH_MM
  const subgrid = faceSubgrid(parentPitchMm)
  const miniW = region.width * subgrid
  const miniH = region.height * subgrid
  const grid = emptyGrid(miniW, miniH)
  for (let my = 0; my < miniH; my++) {
    for (let mx = 0; mx < miniW; mx++) {
      const parentX = region.x + Math.floor(mx / subgrid)
      const parentY = region.y + Math.floor(my / subgrid)
      const parentIndex = parentY * input.width + parentX
      if (!input.mask[parentIndex] || !input.frontCodes[parentIndex]) continue
      const cellW = input.raster.width / input.width
      const cellH = input.raster.height / input.height
      const rgb = sampleCellRgb(
        input.raster,
        (parentX + (mx % subgrid) / subgrid) * cellW,
        (parentY + (my % subgrid) / subgrid) * cellH,
        (parentX + ((mx % subgrid) + 1) / subgrid) * cellW,
        (parentY + ((my % subgrid) + 1) / subgrid) * cellH,
      )
      const fallback = input.frontCodes[parentIndex]!
      grid[my][mx] = rgb ? nearestColor(rgb.r, rgb.g, rgb.b, palette).color.code : fallback
    }
  }
  const counts = countBeads(grid)
  if (!counts.beadCount) return null
  const used = Object.keys(counts.colorCounts)
  if (used.some((code) => !allowedCodes.includes(code))) {
    throw new Error('face refinement introduced a palette color outside the parent face set')
  }
  return {
    id: 'FACE',
    width: miniW,
    height: miniH,
    grid,
    beadCount: counts.beadCount,
    colorCounts: counts.colorCounts,
    region,
    parentPartId: input.parentPartId,
    pitchMm: MINI_FACE_PITCH_MM,
    parentPitchMm,
    allowedCodes,
  }
}

export function faceOverlayGrid(face: FaceRefinePlate): Array<Array<string | null>> {
  return face.width === face.region.width * FACE_SUBGRID ? downsampleGrid2x(face.grid) : face.grid
}

export function downsampleGrid2x(grid: Array<Array<string | null>>): Array<Array<string | null>> {
  const height = Math.ceil(grid.length / FACE_SUBGRID)
  const width = Math.ceil((grid[0]?.length ?? 0) / FACE_SUBGRID)
  const out = emptyGrid(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[y][x] = grid[y * FACE_SUBGRID]?.[x * FACE_SUBGRID] ?? grid[y * FACE_SUBGRID]?.[x * FACE_SUBGRID + 1] ?? null
    }
  }
  return out
}

export function subdivideGrid2x(grid: Array<Array<string | null>>): Array<Array<string | null>> {
  const height = grid.length
  const width = grid[0]?.length ?? 0
  const out = emptyGrid(width * FACE_SUBGRID, height * FACE_SUBGRID)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const code = grid[y]?.[x] ?? null
      if (!code) continue
      for (let dy = 0; dy < FACE_SUBGRID; dy++) {
        for (let dx = 0; dx < FACE_SUBGRID; dx++) {
          out[y * FACE_SUBGRID + dy][x * FACE_SUBGRID + dx] = code
        }
      }
    }
  }
  return out
}

export function projectMeshFrontGrid(model: {
  metadata: { dimensions: [number, number, number] }
  voxels: Array<{ x: number; y: number; z: number; occupied: boolean; colorId?: string }>
}): { grid: Array<Array<string | null>>; width: number; height: number } {
  const [width, height] = model.metadata.dimensions
  const grid = emptyGrid(width, height)
  const frontZ = Array.from({ length: width * height }, () => -1)
  for (const voxel of model.voxels) {
    if (!voxel.occupied) continue
    const row = height - 1 - voxel.y
    const i = row * width + voxel.x
    if (voxel.z < frontZ[i]!) continue
    frontZ[i] = voxel.z
    grid[row][voxel.x] = voxel.colorId ?? 'UNK'
  }
  return { grid, width, height }
}

export function buildMeshFaceRefinePlate(
  grid: Array<Array<string | null>>,
  parentPartId: string,
  originX = 0,
  originY = 0,
): FaceRefinePlate | null {
  const region = detectFaceRegionFromGrid(grid, originX, originY)
  if (!region) return null
  const cropped = cropGrid(grid, region, originX, originY)
  const counts = countBeads(cropped)
  if (!counts.beadCount) return null
  return {
    id: 'FACE',
    width: cropped[0]?.length ?? 0,
    height: cropped.length,
    grid: cropped,
    beadCount: counts.beadCount,
    colorCounts: counts.colorCounts,
    region,
    parentPartId,
    pitchMm: MINI_FACE_PITCH_MM,
    parentPitchMm: MINI_FACE_PITCH_MM,
    allowedCodes: Object.keys(counts.colorCounts).sort(),
  }
}

export function regionFitsBox(
  region: FaceRegion,
  box: { originX: number; originY: number; width: number; height: number },
): boolean {
  return (
    region.x >= box.originX &&
    region.y >= box.originY &&
    region.x + region.width <= box.originX + box.width &&
    region.y + region.height <= box.originY + box.height
  )
}

function photoPartBox(part: Part): { originX: number; originY: number; width: number; height: number } {
  return {
    originX: part.originX ?? part.pose?.x ?? 0,
    originY: part.originY ?? part.pose?.y ?? 0,
    width: part.width,
    height: part.height,
  }
}

export function selectPhotoFaceParent(parts: Part[], region: FaceRegion): Part | null {
  const usable = parts.filter((part) => !part.calibration)
  const fits = (part: Part) => part.orientation === 'front' && regionFitsBox(region, photoPartBox(part))
  const frontPlate = usable.find((part) => part.type === 'front-plate' && fits(part))
  if (frontPlate) return frontPlate
  return (
    usable
      .filter((part) => part.type === 'layer-plate' && fits(part))
      .sort((a, b) => (b.pose?.z ?? b.layerIndex ?? 0) - (a.pose?.z ?? a.layerIndex ?? 0) || b.id.localeCompare(a.id))[0] ?? null
  )
}

export interface MeshFaceUnderlay {
  id: string
  width: number
  height: number
  originX: number
  originY: number
  grid: Array<Array<string | null>>
}

export function meshZUnderlay(part: IronablePart, modelHeight: number): MeshFaceUnderlay {
  return {
    id: part.id,
    width: part.width,
    height: part.height,
    originX: part.originU,
    originY: modelHeight - (part.originV + part.height),
    grid: part.grid.slice().reverse(),
  }
}

function meshPartFrontZ(part: IronablePart): number {
  if (!part.cells.length) return part.layerIndex
  return Math.max(...part.cells.map((cell) => cell.z))
}

export function selectMeshFaceParent(
  parts: IronablePart[],
  region: FaceRegion,
  modelHeight: number,
): { part: IronablePart; underlay: MeshFaceUnderlay } | null {
  const zParts = parts.filter((part) => part.axis === 'z')
  if (!zParts.length) return null
  const frontZ = Math.max(...zParts.map(meshPartFrontZ))
  const candidates = zParts
    .filter((part) => meshPartFrontZ(part) === frontZ)
    .map((part) => ({ part, underlay: meshZUnderlay(part, modelHeight) }))
    .filter(({ underlay }) => regionFitsBox(region, underlay))
    .sort(
      (a, b) =>
        b.underlay.width * b.underlay.height - a.underlay.width * a.underlay.height || a.part.id.localeCompare(b.part.id),
    )
  return candidates[0] ?? null
}

export function faceRefineSheetNotes(face: FaceRefinePlate, lang: 'zh' | 'en' = 'zh'): string[] {
  const notes = [MINI_MIDI_DRY_FIT_ZH]
  if (!face.parentPartId) {
    notes.push(lang === 'zh' ? PHOTO_FACE_PARENT_MISSING_ZH : 'No front plate can hold the face region, so overlay alignment is omitted.')
  }
  return notes
}
