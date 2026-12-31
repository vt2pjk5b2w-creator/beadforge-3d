import { detectAccessories } from './accessories.ts'
import { findComponents, isConnected } from './connectivity.ts'
import { cropGridToContentWithOrigin, emptyGrid, fillGridHoles, makePart, refreshPartCounts } from './grid.ts'
import { voxelKey, type VoxelRecord } from './voxels.ts'
import type { InferenceParams, Part, VoxelModel } from '../types/project.ts'
import { idx } from '../types/project.ts'

export interface DecomposeResult {
  parts: Part[]
  subjectVoxels: VoxelRecord[]
  warnings: string[]
}

function alignMarkers(width: number, height: number) {
  return [
    { kind: 'align' as const, x: 0, y: 0, w: 1, h: 1, label: '+' },
    { kind: 'align' as const, x: Math.max(0, width - 1), y: 0, w: 1, h: 1, label: '+' },
    { kind: 'align' as const, x: 0, y: Math.max(0, height - 1), w: 1, h: 1, label: '+' },
    { kind: 'align' as const, x: Math.max(0, width - 1), y: Math.max(0, height - 1), w: 1, h: 1, label: '+' },
  ]
}

function layerSpan(thickness: number, layerCount: number): number {
  const beads = Math.max(1, Math.round(thickness))
  return Math.max(1, Math.min(layerCount, beads))
}

export function buildSubjectVoxels(
  voxels: VoxelModel,
  mask: Uint8Array,
  frontCodes: Array<string | null>,
  backCodes: Array<string | null>,
  layerCount: number,
  fallback: string,
): VoxelRecord[] {
  const records: VoxelRecord[] = []
  for (let y = 0; y < voxels.height; y++) {
    for (let x = 0; x < voxels.width; x++) {
      const i = idx(x, y, voxels.width)
      if (!mask[i]) continue
      const span = layerSpan(voxels.thickness[i] ?? 1, layerCount)
      const z0 = layerCount - span
      for (let z = z0; z < layerCount; z++) {
        const front = z === layerCount - 1
        records.push({
          x,
          y,
          z,
          colorId: front ? frontCodes[i] ?? fallback : backCodes[i] ?? frontCodes[i] ?? fallback,
          source: front ? 'OBSERVED' : 'INFERRED',
          partId: '',
        })
      }
    }
  }
  return records
}

const VOXEL_NEIGHBORS_6: Array<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]

export function findVoxelComponents6(records: VoxelRecord[]): VoxelRecord[][] {
  const map = new Map<string, VoxelRecord>()
  for (const record of records) map.set(voxelKey(record.x, record.y, record.z), record)
  const seen = new Set<string>()
  const components: VoxelRecord[][] = []
  for (const start of map.values()) {
    const startKey = voxelKey(start.x, start.y, start.z)
    if (seen.has(startKey)) continue
    const stack = [start]
    seen.add(startKey)
    const component: VoxelRecord[] = []
    while (stack.length) {
      const current = stack.pop()!
      component.push(current)
      for (const [dx, dy, dz] of VOXEL_NEIGHBORS_6) {
        const nextKey = voxelKey(current.x + dx, current.y + dy, current.z + dz)
        const next = map.get(nextKey)
        if (!next || seen.has(nextKey)) continue
        seen.add(nextKey)
        stack.push(next)
      }
    }
    components.push(component)
  }
  return components.sort((a, b) => b.length - a.length)
}

function gridFromLayer(records: VoxelRecord[], z: number, width: number, height: number, fallback: string) {
  const grid = emptyGrid(width, height)
  for (const record of records) {
    if (record.z !== z) continue
    grid[record.y][record.x] = record.colorId || fallback
  }
  return grid
}

function stampObservedFront(
  grid: Array<Array<string | null>>,
  originX: number,
  originY: number,
  bodyMask: Uint8Array,
  frontCodes: Array<string | null>,
  width: number,
  fallback: string,
) {
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < (grid[0]?.length ?? 0); x++) {
      const i = idx(originX + x, originY + y, width)
      if (!bodyMask[i]) continue
      grid[y][x] = frontCodes[i] ?? fallback
    }
  }
}

function connectLayer(grid: Array<Array<string | null>>, fallback: string): Array<Array<string | null>> {
  if (isConnected(grid)) return grid
  const height = grid.length
  const width = grid[0]?.length ?? 0
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) mask[y * width + x] = grid[y][x] ? 1 : 0
  }
  const comps = findComponents(mask, width, height, false).sort((a, b) => b.cells.length - a.cells.length)
  if (comps.length <= 1) return grid
  const next = grid.map((row) => row.slice())
  const main = comps[0]
  for (let c = 1; c < comps.length; c++) {
    let best: { ax: number; ay: number; bx: number; by: number; dist: number } | null = null
    for (const a of comps[c].cells) {
      for (const b of main.cells) {
        const dist = Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
        if (!best || dist < best.dist) best = { ax: a.x, ay: a.y, bx: b.x, by: b.y, dist }
      }
    }
    if (!best) continue
    let x = best.ax
    let y = best.ay
    while (x !== best.bx || y !== best.by) {
      if (x !== best.bx) x += best.bx > x ? 1 : -1
      else y += best.by > y ? 1 : -1
      if (!next[y][x]) next[y][x] = fallback
    }
  }
  return next
}

export function decomposeModeADepth(
  voxels: VoxelModel,
  mask: Uint8Array,
  frontCodes: Array<string | null>,
  backCodes: Array<string | null>,
  params: InferenceParams,
  fallback: string,
): DecomposeResult {
  const warnings: string[] = []
  const layerCount = Math.max(2, Math.min(10, params.layerCount))
  let bodyMask = new Uint8Array(mask)
  for (let i = 0; i < bodyMask.length; i++) if (!frontCodes[i]) bodyMask[i] = 0

  let accessoryParts: Part[] = []
  if (params.splitAccessories) {
    const extracted = detectAccessories(bodyMask, frontCodes, voxels.frontRgb, voxels.width, voxels.height, 'A', 1)
    // Detached components leave the body. Overlay copies stay on the observed front grid.
    accessoryParts = extracted.accessories.filter((part) => !part.overlay)
    const detached = new Uint8Array(bodyMask)
    for (const part of accessoryParts) {
      const ox = part.originX ?? 0
      const oy = part.originY ?? 0
      for (let y = 0; y < part.height; y++) {
        for (let x = 0; x < part.width; x++) {
          if (part.grid[y][x]) detached[(oy + y) * voxels.width + (ox + x)] = 0
        }
      }
    }
    bodyMask = detached
  }

  let subjectVoxels = buildSubjectVoxels(voxels, bodyMask, frontCodes, backCodes, layerCount, fallback)
  const components = findVoxelComponents6(subjectVoxels)
  if (components.length > 1) {
    warnings.push(`三维六连通分析得到 ${components.length} 个主体分量，最大分量保留为身体，其余分离分量单独成件。`)
    if (params.splitAccessories) {
      const detached = components.slice(1)
      const detachedKeys = new Set(detached.flat().map((record) => voxelKey(record.x, record.y, record.z)))
      subjectVoxels = subjectVoxels.filter((record) => !detachedKeys.has(voxelKey(record.x, record.y, record.z)))
      for (const component of detached) {
        const frontCells = component.filter((record) => record.z === layerCount - 1)
        if (!frontCells.length) continue
        const minX = Math.min(...frontCells.map((record) => record.x))
        const minY = Math.min(...frontCells.map((record) => record.y))
        const maxX = Math.max(...frontCells.map((record) => record.x))
        const maxY = Math.max(...frontCells.map((record) => record.y))
        const grid = emptyGrid(maxX - minX + 1, maxY - minY + 1)
        for (const record of frontCells) grid[record.y - minY][record.x - minX] = record.colorId
        accessoryParts.push(
          makePart({
            id: `ACC${accessoryParts.length + 1}`,
            name: '分离配件',
            nameEn: 'Detached accessory',
            type: 'accessory',
            mode: 'A',
            grid,
            originX: minX,
            originY: minY,
            orientation: 'front',
            notes: '三维六连通分离分量，保留正面量化色号。',
            notesEn: 'Detached 6-connected component keeping quantized front colors.',
            unverified: true,
          }),
        )
        for (const record of frontCells) bodyMask[idx(record.x, record.y, voxels.width)] = 0
      }
    }
  }
  const parts: Part[] = []
  let nextId = 1
  const id = () => `P${String(nextId++).padStart(2, '0')}`

  for (let layer = 0; layer < layerCount; layer++) {
    let grid = gridFromLayer(subjectVoxels, layer, voxels.width, voxels.height, fallback)
    // Front observed cells stay exactly as quantized. Connectivity fill is allowed only behind the front face.
    if (layer < layerCount - 1) grid = connectLayer(grid, fallback)
    else stampObservedFront(grid, 0, 0, bodyMask, frontCodes, voxels.width, fallback)
    const cropped = cropGridToContentWithOrigin(grid, 0)
    // Hole fill must run after cropping: an exterior bay on the full canvas can become enclosed in the content box.
    let filled = fillGridHoles(cropped.grid, fallback)
    if (layer === layerCount - 1) {
      stampObservedFront(filled, cropped.originX, cropped.originY, bodyMask, frontCodes, voxels.width, fallback)
    }
    if (filled.every((row) => row.every((cell) => !cell))) continue
    const partId = id()
    let part = makePart({
      id: partId,
      name: layer === layerCount - 1 ? `主体分层 ${layer + 1}/${layerCount}（后→前，正面观察）` : `主体分层 ${layer + 1}/${layerCount}（后→前，估算）`,
      nameEn: `Body layer ${layer + 1}/${layerCount} (back to front)`,
      type: 'layer-plate',
      mode: 'A',
      grid: filled,
      originX: cropped.originX,
      originY: cropped.originY,
      orientation: 'front',
      layerIndex: layer,
      markers: alignMarkers(cropped.grid[0].length, cropped.grid.length),
      notes:
        layer === layerCount - 1
          ? '正面层保留用户确认图的量化色号，定位孔不穿过正面观察网格。'
          : '后层由单图深度推算切片得到，属于估算 INFERRED，不是原图观测，也不是实测隐藏结构。',
      notesEn:
        layer === layerCount - 1
          ? 'Front layer keeps the quantized colors from the confirmed image. Peg holes do not cross the observed front grid.'
          : 'Rear layer is sliced from single-photo inferred depth and is INFERRED, not observed image truth.',
      unverified: true,
    })
    part = refreshPartCounts(part)
    if (!isConnected(part.grid)) warnings.push(`${part.id} 切片后仍有分离块`)
    parts.push(part)
  }

  for (const accessory of accessoryParts) {
    const renamed = {
      ...accessory,
      id: id(),
      notes: '分离配件保留原图量化色号。',
      notesEn: 'Detached accessory keeps the quantized image colors.',
    }
    parts.push(refreshPartCounts(renamed))
  }

  if (parts.filter((part) => part.type === 'layer-plate').length >= 2) {
    const pegGrid = emptyGrid(2, 1)
    pegGrid[0][0] = 'BF06'
    pegGrid[0][1] = 'BF06'
    parts.push(
      makePart({
        id: id(),
        name: '层间定位豆柱',
        nameEn: 'Inter-layer positioning peg',
        type: 'positioning-peg',
        mode: 'A',
        grid: pegGrid,
        thickness: 1,
        orientation: 'front',
        notes: '定位豆柱为 ENGINEERED 结构件，从后方插入，不占用正面观察格。',
        notesEn: 'Positioning peg is ENGINEERED structure, inserted from the rear, and does not occupy observed front cells.',
        unverified: true,
      }),
    )
  }

  const baseW = Math.max(8, Math.round(voxels.width * 0.7))
  const baseH = Math.max(3, Math.round(voxels.depth + 2))
  const base = emptyGrid(baseW, baseH)
  for (let y = 0; y < baseH; y++) for (let x = 0; x < baseW; x++) base[y][x] = 'BF04'
  parts.push(
    makePart({
      id: id(),
      name: '底部支撑座',
      nameEn: 'Bottom support base',
      type: 'bottom-support',
      mode: 'A',
      grid: base,
      orientation: 'top',
      notes: '底部支撑座为 ENGINEERED 结构，与主体观察体素分开核验。实物防倾倒未验证。',
      notesEn: 'Bottom base is ENGINEERED structure, verified separately from subject voxels. Tip resistance is unverified.',
      unverified: true,
    }),
  )

  return { parts, subjectVoxels, warnings }
}
