import type { Marker, Part, PartType, BuildMode, Orientation } from '../types/project.ts'

export function emptyGrid(width: number, height: number): Array<Array<string | null>> {
  return Array.from({ length: height }, () => Array.from({ length: width }, () => null))
}

export function cloneGrid(grid: Array<Array<string | null>>): Array<Array<string | null>> {
  return grid.map((row) => row.slice())
}

export function countBeads(grid: Array<Array<string | null>>): { beadCount: number; colorCounts: Record<string, number> } {
  const colorCounts: Record<string, number> = {}
  let beadCount = 0
  for (const row of grid) {
    for (const cell of row) {
      if (!cell) continue
      beadCount++
      colorCounts[cell] = (colorCounts[cell] ?? 0) + 1
    }
  }
  return { beadCount, colorCounts }
}

export function gridFromMaskColors(
  mask: Uint8Array,
  codes: Array<string | null>,
  width: number,
  height: number,
): Array<Array<string | null>> {
  const grid = emptyGrid(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      grid[y][x] = mask[i] ? codes[i] : null
    }
  }
  return grid
}

export function columnLabel(index: number): string {
  let n = index
  let s = ''
  do {
    s = String.fromCharCode(65 + (n % 26)) + s
    n = Math.floor(n / 26) - 1
  } while (n >= 0)
  return s
}

export function makePart(partial: {
  id: string
  name: string
  nameEn: string
  type: PartType
  mode: BuildMode
  grid: Array<Array<string | null>>
  thickness?: number
  orientation: Orientation
  notes?: string
  notesEn?: string
  markers?: Marker[]
  calibration?: boolean
  required?: boolean
  unverified?: boolean
  layerIndex?: number
  accessoryKind?: string
  originX?: number
  originY?: number
  overlay?: boolean
  pose?: { x: number; y: number; z: number }
  method?: Part['method']
}): Part {
  const height = partial.grid.length
  const width = partial.grid[0]?.length ?? 0
  const { beadCount, colorCounts } = countBeads(partial.grid)
  return {
    id: partial.id,
    name: partial.name,
    nameEn: partial.nameEn,
    type: partial.type,
    mode: partial.mode,
    width,
    height,
    thickness: partial.thickness ?? 1,
    beadCount,
    grid: partial.grid,
    markers: partial.markers ?? [],
    colorCounts,
    connections: [],
    required: partial.required ?? true,
    generated: true,
    exported: false,
    calibration: partial.calibration ?? false,
    orientation: partial.orientation,
    notes: partial.notes ?? '',
    notesEn: partial.notesEn ?? '',
    unverified: partial.unverified ?? true,
    layerIndex: partial.layerIndex,
    accessoryKind: partial.accessoryKind,
    originX: partial.originX ?? 0,
    originY: partial.originY ?? 0,
    overlay: partial.overlay ?? false,
    pose: partial.pose ?? { x: partial.originX ?? 0, y: partial.originY ?? 0, z: partial.layerIndex ?? 0 },
    method: partial.method ?? '正面叠粘',
  }
}

export function refreshPartCounts(part: Part): Part {
  const { beadCount, colorCounts } = countBeads(part.grid)
  return { ...part, beadCount, colorCounts, width: part.grid[0]?.length ?? 0, height: part.grid.length }
}

export function occupiedMask(grid: Array<Array<string | null>>): Uint8Array {
  const h = grid.length
  const w = grid[0]?.length ?? 0
  const mask = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) mask[y * w + x] = grid[y][x] ? 1 : 0
  }
  return mask
}

export function bboxOfGrid(grid: Array<Array<string | null>>): { x: number; y: number; w: number; h: number } {
  const h = grid.length
  const w = grid[0]?.length ?? 0
  let minX = w
  let minY = h
  let maxX = -1
  let maxY = -1
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!grid[y][x]) continue
      minX = Math.min(minX, x)
      minY = Math.min(minY, y)
      maxX = Math.max(maxX, x)
      maxY = Math.max(maxY, y)
    }
  }
  if (maxX < 0) return { x: 0, y: 0, w: 0, h: 0 }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
}

export function cropGridToContent(grid: Array<Array<string | null>>, pad = 0): Array<Array<string | null>> {
  return cropGridToContentWithOrigin(grid, pad).grid
}

export function cropGridToContentWithOrigin(
  grid: Array<Array<string | null>>,
  pad = 0,
): { grid: Array<Array<string | null>>; originX: number; originY: number } {
  const box = bboxOfGrid(grid)
  if (box.w === 0) return { grid: emptyGrid(1, 1), originX: 0, originY: 0 }
  const x0 = Math.max(0, box.x - pad)
  const y0 = Math.max(0, box.y - pad)
  const x1 = Math.min((grid[0]?.length ?? 1) - 1, box.x + box.w - 1 + pad)
  const y1 = Math.min(grid.length - 1, box.y + box.h - 1 + pad)
  const out = emptyGrid(x1 - x0 + 1, y1 - y0 + 1)
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) out[y - y0][x - x0] = grid[y][x]
  }
  return { grid: out, originX: x0, originY: y0 }
}

export function fillGridHoles(grid: Array<Array<string | null>>, fallback: string): Array<Array<string | null>> {
  const h = grid.length
  const w = grid[0]?.length ?? 0
  const exterior = new Uint8Array(w * h)
  const stack: number[] = []
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return
    const i = y * w + x
    if (grid[y][x] || exterior[i]) return
    exterior[i] = 1
    stack.push(i)
  }
  for (let x = 0; x < w; x++) {
    push(x, 0)
    push(x, h - 1)
  }
  for (let y = 0; y < h; y++) {
    push(0, y)
    push(w - 1, y)
  }
  while (stack.length) {
    const p = stack.pop()!
    const x = p % w
    const y = Math.floor(p / w)
    push(x + 1, y)
    push(x - 1, y)
    push(x, y + 1)
    push(x, y - 1)
  }
  const out = cloneGrid(grid)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!out[y][x] && !exterior[y * w + x]) out[y][x] = fallback
    }
  }
  return out
}

export function fallbackColor(grid: Array<Array<string | null>>): string {
  for (const row of grid) for (const cell of row) if (cell) return cell
  return 'BF06'
}
