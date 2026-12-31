import { luminance } from '../color/lab.ts'
import { findComponents } from './connectivity.ts'
import { cropGridToContentWithOrigin, emptyGrid, makePart } from './grid.ts'
import type { BuildMode, Part } from '../types/project.ts'

export interface AccessoryExtract {
  remainingMask: Uint8Array
  accessories: Part[]
}

interface RegionStats {
  cells: Array<{ x: number; y: number }>
  minX: number
  minY: number
  maxX: number
  maxY: number
  meanLum: number
  fill: number
  holes: number
}

function statsOf(
  cells: Array<{ x: number; y: number }>,
  rgb: Uint8ClampedArray,
  width: number,
  mask: Uint8Array,
): RegionStats {
  let minX = width
  let minY = Number.POSITIVE_INFINITY
  let maxX = 0
  let maxY = 0
  let lum = 0
  const set = new Set<number>()
  for (const cell of cells) {
    minX = Math.min(minX, cell.x)
    minY = Math.min(minY, cell.y)
    maxX = Math.max(maxX, cell.x)
    maxY = Math.max(maxY, cell.y)
    const i = cell.y * width + cell.x
    set.add(i)
    const o = i * 4
    lum += luminance(rgb[o], rgb[o + 1], rgb[o + 2])
  }
  const bw = maxX - minX + 1
  const bh = maxY - minY + 1
  let holes = 0
  const seen = new Uint8Array(bw * bh)
  const exterior: number[] = []
  const local = (x: number, y: number) => (y - minY) * bw + (x - minX)
  const pushExt = (x: number, y: number) => {
    if (x < minX || y < minY || x > maxX || y > maxY) return
    const li = local(x, y)
    if (seen[li] || set.has(y * width + x)) return
    seen[li] = 1
    exterior.push(li)
  }
  for (let x = minX; x <= maxX; x++) {
    pushExt(x, minY)
    pushExt(x, maxY)
  }
  for (let y = minY; y <= maxY; y++) {
    pushExt(minX, y)
    pushExt(maxX, y)
  }
  while (exterior.length) {
    const li = exterior.pop()!
    const x = minX + (li % bw)
    const y = minY + Math.floor(li / bw)
    pushExt(x + 1, y)
    pushExt(x - 1, y)
    pushExt(x, y + 1)
    pushExt(x, y - 1)
  }
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      if (!set.has(y * width + x) && !seen[local(x, y)] && mask[y * width + x] === 0) holes++
      else if (!set.has(y * width + x) && !seen[local(x, y)]) holes++
    }
  }
  return {
    cells,
    minX,
    minY,
    maxX,
    maxY,
    meanLum: cells.length ? lum / cells.length : 0,
    fill: cells.length / Math.max(1, bw * bh),
    holes,
  }
}

function looksLikeGlasses(stats: RegionStats, width: number, height: number): boolean {
  const bw = stats.maxX - stats.minX + 1
  const bh = stats.maxY - stats.minY + 1
  const cy = (stats.minY + stats.maxY) / 2
  if (stats.meanLum > 62) return false
  if (stats.fill > 0.62) return false
  if (stats.holes < 4) return false
  if (bw < bh * 1.15) return false
  if (cy < height * 0.28 || cy > height * 0.62) return false
  if (bw < width * 0.18) return false
  return true
}

function looksLikeBrim(stats: RegionStats, width: number, height: number): boolean {
  const bw = stats.maxX - stats.minX + 1
  const bh = stats.maxY - stats.minY + 1
  const cy = (stats.minY + stats.maxY) / 2
  return bw >= bh * 3.2 && bw >= width * 0.38 && cy < height * 0.42 && stats.fill > 0.45
}

function looksLikeWings(stats: RegionStats, width: number, height: number): boolean {
  const bw = stats.maxX - stats.minX + 1
  const bh = stats.maxY - stats.minY + 1
  const cx = (stats.minX + stats.maxX) / 2
  const cy = (stats.minY + stats.maxY) / 2
  const lateral = cx < width * 0.28 || cx > width * 0.72
  if (!lateral || cy <= height * 0.16 || cy >= height * 0.62 || stats.cells.length < 8) return false
  // A two-bead strip is not enough to call the region a wing.
  if (bw < 3 || bh < 3 || stats.fill < 0.4) return false
  return true
}

function nameRegion(
  stats: RegionStats,
  width: number,
  height: number,
  detached: boolean,
): { name: string; nameEn: string; kind: string } {
  if (looksLikeGlasses(stats, width, height)) {
    return { name: '眼镜配件', nameEn: 'Glasses accessory', kind: 'glasses' }
  }
  if (looksLikeBrim(stats, width, height)) {
    return { name: '帽檐配件', nameEn: 'Cap brim accessory', kind: 'brim' }
  }
  if (looksLikeWings(stats, width, height)) {
    return { name: '侧翼配件', nameEn: 'Side wing accessory', kind: 'wings' }
  }
  if (detached) {
    return { name: '未分类配件', nameEn: 'Unclassified accessory', kind: 'unclassified' }
  }
  return { name: '前凸浮雕件', nameEn: 'Front relief detail', kind: 'relief' }
}

function partFromCells(
  cells: Array<{ x: number; y: number }>,
  codes: Array<string | null>,
  width: number,
  height: number,
  meta: {
    id: string
    name: string
    nameEn: string
    kind: string
    mode: BuildMode
    overlay: boolean
  },
): Part | null {
  if (cells.length < 4) return null
  const grid = emptyGrid(width, height)
  for (const cell of cells) {
    const code = codes[cell.y * width + cell.x]
    if (code) grid[cell.y][cell.x] = code
  }
  const cropped = cropGridToContentWithOrigin(grid, 0)
  if (cropped.grid.every((row) => row.every((c) => !c))) return null
  return makePart({
    id: meta.id,
    name: meta.name,
    nameEn: meta.nameEn,
    type: 'accessory',
    mode: meta.mode,
    grid: cropped.grid,
    originX: cropped.originX,
    originY: cropped.originY,
    orientation: 'front',
    accessoryKind: meta.kind,
    overlay: meta.overlay,
    required: true,
    notes: meta.overlay
      ? '前凸浮雕对照件。主体核心层保持实心，此件用于核对凸出细节；实物粘接未验证。'
      : '与主体分离的配件，单独熨烫后按拆装图装配。实物装配未验证。',
    notesEn: meta.overlay
      ? 'Front relief guide. Core body layers stay solid. Attachment is unverified.'
      : 'Detached accessory. Iron separately and assemble as shown. Physical assembly is unverified.',
    unverified: true,
  })
}

function erode(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 1
      for (let dy = -radius; dy <= radius && on; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height || !mask[ny * width + nx]) {
            on = 0
            break
          }
        }
      }
      out[y * width + x] = on
    }
  }
  return out
}

function dilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const out = new Uint8Array(mask.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let on = 0
      for (let dy = -radius; dy <= radius && !on; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          if (mask[ny * width + nx]) on = 1
        }
      }
      out[y * width + x] = on
    }
  }
  return out
}

export function detectAccessories(
  mask: Uint8Array,
  codes: Array<string | null>,
  rgb: Uint8ClampedArray,
  width: number,
  height: number,
  mode: BuildMode,
  startIndex: number,
): AccessoryExtract {
  const remaining = new Uint8Array(mask)
  const accessories: Part[] = []
  let next = startIndex

  const comps = findComponents(mask, width, height, false)
  if (comps.length > 1) {
    const main = comps[0]
    const mainSet = new Set(main.cells.map((c) => c.y * width + c.x))
    for (let i = 0; i < remaining.length; i++) remaining[i] = mainSet.has(i) ? 1 : 0
    for (let c = 1; c < comps.length; c++) {
      if (comps[c].cells.length < 4) continue
      const stats = statsOf(comps[c].cells, rgb, width, mask)
      const labels = nameRegion(stats, width, height, true)
      const part = partFromCells(comps[c].cells, codes, width, height, {
        id: `P${String(next).padStart(2, '0')}`,
        ...labels,
        mode,
        overlay: false,
      })
      if (!part) continue
      accessories.push(part)
      next++
    }
  }

  const radius = Math.max(1, Math.round(Math.min(width, height) * 0.06))
  const core = dilate(erode(remaining, width, height, radius), width, height, Math.max(1, radius - 1))
  const protrusion = new Uint8Array(width * height)
  let protrusionCount = 0
  for (let i = 0; i < remaining.length; i++) {
    if (remaining[i] && !core[i]) {
      protrusion[i] = 1
      protrusionCount++
    }
  }
  const claimed = new Uint8Array(width * height)
  const emitOverlay = (cells: Array<{ x: number; y: number }>) => {
    const stats = statsOf(cells, rgb, width, remaining)
    const bw = stats.maxX - stats.minX + 1
    const bh = stats.maxY - stats.minY + 1
    // A morphological outline of the whole body is not a protruding part.
    const outlineRing = bw >= width * 0.72 && bh >= height * 0.72 && stats.fill < 0.42
    if (outlineRing) return
    if (bw < 2 || bh < 2) return
    if (cells.some((cell) => claimed[cell.y * width + cell.x])) return
    const labels = nameRegion(stats, width, height, false)
    const part = partFromCells(cells, codes, width, height, {
      id: `P${String(next).padStart(2, '0')}`,
      ...labels,
      mode,
      overlay: true,
    })
    if (!part) return
    for (const cell of cells) claimed[cell.y * width + cell.x] = 1
    accessories.push(part)
    next++
  }
  if (protrusionCount >= 6) {
    const reliefComps = findComponents(protrusion, width, height, false).filter((c) => c.cells.length >= 6)
    for (const comp of reliefComps) emitOverlay(comp.cells)
  }
  // A wing can stay attached while a one-bead gap separates its outer rows from the torso.
  // Keep those beads on the core layers and also emit them as an overlay relief plate.
  for (const cells of lateralProtrusions(remaining, width, height)) emitOverlay(cells)

  return { remainingMask: remaining, accessories }
}

function lateralProtrusions(mask: Uint8Array, width: number, height: number): Array<Array<{ x: number; y: number }>> {
  const seeds = new Uint8Array(mask.length)
  let bodyMin = width
  let bodyMax = 0
  for (let y = 0; y < height; y++) {
    const runs: Array<[number, number]> = []
    let x = 0
    while (x < width) {
      if (!mask[y * width + x]) {
        x++
        continue
      }
      const x0 = x
      while (x < width && mask[y * width + x]) x++
      runs.push([x0, x - 1])
    }
    if (!runs.length) continue
    let main = runs[0]
    for (const run of runs) {
      if (run[1] - run[0] > main[1] - main[0]) main = run
    }
    bodyMin = Math.min(bodyMin, main[0])
    bodyMax = Math.max(bodyMax, main[1])
    if (runs.length < 2) continue
    for (const run of runs) {
      if (run === main) continue
      const sideWidth = run[1] - run[0] + 1
      const nearOuterEdge = run[0] <= main[0] - 1 || run[1] >= main[1] + 1
      if (!nearOuterEdge || sideWidth > Math.max(3, Math.round(width * 0.28))) continue
      for (let xx = run[0]; xx <= run[1]; xx++) seeds[y * width + xx] = 1
    }
  }
  if (!seeds.some(Boolean)) return []

  const grown = new Uint8Array(seeds)
  const stack: number[] = []
  for (let i = 0; i < seeds.length; i++) if (seeds[i]) stack.push(i)
  while (stack.length) {
    const p = stack.pop()!
    const x = p % width
    const y = Math.floor(p / width)
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nx = x + dx
      const ny = y + dy
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
      const n = ny * width + nx
      if (grown[n] || !mask[n]) continue
      const outer = nx <= bodyMin + 1 || nx >= bodyMax - 1
      if (!outer) continue
      grown[n] = 1
      stack.push(n)
    }
  }

  return findComponents(grown, width, height, false)
    .filter((comp) => {
      if (comp.cells.length < 8) return false
      const xs = comp.cells.map((cell) => cell.x)
      const ys = comp.cells.map((cell) => cell.y)
      const bw = Math.max(...xs) - Math.min(...xs) + 1
      const bh = Math.max(...ys) - Math.min(...ys) + 1
      return bw >= 2 && bh >= 4
    })
    .map((comp) => comp.cells)
}
