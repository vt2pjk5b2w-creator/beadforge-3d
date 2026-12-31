import type { ProvenanceStatus, UnifiedVoxel, UnifiedVoxelModel } from './unifiedVoxel.ts'

export type SplitAxis = 'x' | 'y' | 'z'

export const BEAD_PITCH_MM = 2.6
export const ROD_DIAMETER_MM = 2

export interface IronableHole {
  x: number
  y: number
  rodId: string
}

export interface IronablePin {
  x: number
  y: number
  id: string
  mateId: string
}

export interface PartCell {
  x: number
  y: number
  z: number
  code: string
}

export interface IronablePart {
  id: string
  layerIndex: number
  islandIndex: number
  axis: SplitAxis
  originU: number
  originV: number
  width: number
  height: number
  grid: Array<Array<string | null>>
  holes: IronableHole[]
  pins?: IronablePin[]
  beadCount: number
  colorCounts: Record<string, number>
  geometryStatus: ProvenanceStatus
  colorStatus: ProvenanceStatus
  cells: PartCell[]
  subPartId?: string
}

export interface ConnectorRod {
  id: string
  u: number
  v: number
  layerStart: number
  layerEnd: number
  spanBeads: number
  spanMm: number
  beadPitchMm: number
  rodDiameterMm: number
}

export interface AssemblyBom {
  totalBeads: number
  partsCount: number
  rodCount: number
  rods: Array<{ id: string; lengthBeads: number; lengthMm: number; u: number; v: number; layerStart: number; layerEnd: number }>
  colors: Record<string, number>
}

export interface SolidSubPartSummary {
  id: string
  axis: SplitAxis
  beadCount: number
  plateIds: string[]
  centroid: { x: number; y: number; z: number }
}

export interface MatingConnector {
  id: string
  partA: string
  partB: string
  contactBeads: number
  pins: Array<{ x: number; y: number; z: number }>
  tabs: Array<{ x: number; y: number; z: number }>
}

export interface AssemblyPlan {
  axis: SplitAxis
  parts: IronablePart[]
  rods: ConnectorRod[]
  assemblyOrder: string[]
  bom: AssemblyBom
  beadPitchMm: number
  rodDiameterMm: number
  physicalFitVerified: false
  geometryStatus: ProvenanceStatus
  notes: string[]
  notesEn: string[]
  mode?: 'layers' | 'solid'
  hollow?: boolean
  subParts?: SolidSubPartSummary[]
  connectors?: MatingConnector[]
}

interface PlaneAxes {
  u: 'x' | 'y' | 'z'
  v: 'x' | 'y' | 'z'
}

export function planeAxes(axis: SplitAxis): PlaneAxes {
  if (axis === 'y') return { u: 'x', v: 'z' }
  if (axis === 'z') return { u: 'x', v: 'y' }
  return { u: 'z', v: 'y' }
}

function coordOf(voxel: UnifiedVoxel, axis: 'x' | 'y' | 'z'): number {
  return voxel[axis]
}

function cellKey(u: number, v: number): string {
  return `${u},${v}`
}

function findIslands(mask: Uint8Array, width: number, height: number): Array<Array<{ u: number; v: number }>> {
  const seen = new Uint8Array(mask.length)
  const islands: Array<Array<{ u: number; v: number }>> = []
  const neigh = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      const start = v * width + u
      if (!mask[start] || seen[start]) continue
      const cells: Array<{ u: number; v: number }> = []
      const stack = [{ u, v }]
      seen[start] = 1
      while (stack.length) {
        const cell = stack.pop()!
        cells.push(cell)
        for (const [du, dv] of neigh) {
          const nu = cell.u + du
          const nv = cell.v + dv
          if (nu < 0 || nv < 0 || nu >= width || nv >= height) continue
          const i = nv * width + nu
          if (!mask[i] || seen[i]) continue
          seen[i] = 1
          stack.push({ u: nu, v: nv })
        }
      }
      cells.sort((a, b) => a.v - b.v || a.u - b.u)
      islands.push(cells)
    }
  }
  islands.sort((a, b) => a[0].v - b[0].v || a[0].u - b[0].u)
  return islands
}

function consecutiveRuns(layers: number[]): Array<{ start: number; end: number }> {
  if (!layers.length) return []
  const sorted = [...layers].sort((a, b) => a - b)
  const runs: Array<{ start: number; end: number }> = []
  let start = sorted[0]
  let prev = sorted[0]
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === prev + 1) {
      prev = sorted[i]
      continue
    }
    runs.push({ start, end: prev })
    start = sorted[i]
    prev = sorted[i]
  }
  runs.push({ start, end: prev })
  return runs
}

function pickRodCells(candidates: Array<{ u: number; v: number }>): Array<{ u: number; v: number }> {
  if (candidates.length === 0) return []
  if (candidates.length === 1) return [candidates[0]]
  let best: [{ u: number; v: number }, { u: number; v: number }] | null = null
  let bestScore = -1
  for (let i = 0; i < candidates.length; i++) {
    for (let j = i + 1; j < candidates.length; j++) {
      const a = candidates[i]
      const b = candidates[j]
      const dist = (a.u - b.u) ** 2 + (a.v - b.v) ** 2
      const nonCollinear = a.u !== b.u && a.v !== b.v ? 1 : 0
      const score = nonCollinear * 1_000_000 + dist
      if (score > bestScore) {
        bestScore = score
        best = [a, b]
      }
    }
  }
  return best ? best.sort((a, b) => a.v - b.v || a.u - b.u) : [candidates[0]]
}

function interiorCandidates(cells: Array<{ u: number; v: number }>): Array<{ u: number; v: number }> {
  if (cells.length <= 4) return cells
  const us = cells.map((c) => c.u)
  const vs = cells.map((c) => c.v)
  const minU = Math.min(...us)
  const maxU = Math.max(...us)
  const minV = Math.min(...vs)
  const maxV = Math.max(...vs)
  const inset = cells.filter((c) => c.u > minU && c.u < maxU && c.v > minV && c.v < maxV)
  return inset.length >= 2 ? inset : cells
}

export function splitUnifiedToAssembly(model: UnifiedVoxelModel, axis: SplitAxis = 'y'): AssemblyPlan {
  const occupied = model.voxels.filter((voxel) => voxel.occupied)
  const axes = planeAxes(axis)
  const layerCount = model.metadata.dimensions[axis === 'x' ? 0 : axis === 'y' ? 1 : 2]
  const width = model.metadata.dimensions[axes.u === 'x' ? 0 : axes.u === 'y' ? 1 : 2]
  const height = model.metadata.dimensions[axes.v === 'x' ? 0 : axes.v === 'y' ? 1 : 2]
  const byLayer: UnifiedVoxel[][] = Array.from({ length: layerCount }, () => [])
  for (const voxel of occupied) byLayer[coordOf(voxel, axis)].push(voxel)

  const occupancy: Array<Set<string>> = byLayer.map((layer) => {
    const set = new Set<string>()
    for (const voxel of layer) set.add(cellKey(coordOf(voxel, axes.u), coordOf(voxel, axes.v)))
    return set
  })

  const parts: IronablePart[] = []
  let partNumber = 1
  for (let layerIndex = 0; layerIndex < layerCount; layerIndex++) {
    const mask = new Uint8Array(width * height)
    const colorAt = new Map<string, UnifiedVoxel>()
    for (const voxel of byLayer[layerIndex]) {
      const u = coordOf(voxel, axes.u)
      const v = coordOf(voxel, axes.v)
      mask[v * width + u] = 1
      colorAt.set(cellKey(u, v), voxel)
    }
    const islands = findIslands(mask, width, height)
    islands.forEach((cells, islandIndex) => {
      const minU = Math.min(...cells.map((c) => c.u))
      const maxU = Math.max(...cells.map((c) => c.u))
      const minV = Math.min(...cells.map((c) => c.v))
      const maxV = Math.max(...cells.map((c) => c.v))
      const partW = maxU - minU + 1
      const partH = maxV - minV + 1
      const grid: Array<Array<string | null>> = Array.from({ length: partH }, () => Array.from({ length: partW }, () => null))
      const colorCounts: Record<string, number> = {}
      const partCells: PartCell[] = []
      let inferredColor = false
      for (const cell of cells) {
        const voxel = colorAt.get(cellKey(cell.u, cell.v))!
        const code = voxel.colorId ?? 'UNK'
        grid[cell.v - minV][cell.u - minU] = code
        colorCounts[code] = (colorCounts[code] ?? 0) + 1
        partCells.push({ x: voxel.x, y: voxel.y, z: voxel.z, code })
        if (voxel.status !== 'OBSERVED') inferredColor = true
      }
      parts.push({
        id: `P${String(partNumber).padStart(2, '0')}`,
        layerIndex,
        islandIndex,
        axis,
        originU: minU,
        originV: minV,
        width: partW,
        height: partH,
        grid,
        holes: [],
        beadCount: cells.length,
        colorCounts,
        geometryStatus: model.metadata.geometryStatus,
        colorStatus: inferredColor ? 'INFERRED' : 'OBSERVED',
        cells: partCells,
      })
      partNumber++
    })
  }

  const rods: ConnectorRod[] = []
  const notes: string[] = []
  const notesEn: string[] = []

  // Prefer a through-core span: longest consecutive run whose shared cross-section has cells.
  let bestSpan = { start: 0, end: -1, cells: [] as Array<{ u: number; v: number }> }
  for (let start = 0; start < layerCount; start++) {
    let shared = new Set(occupancy[start])
    for (let end = start; end < layerCount; end++) {
      if (end > start) {
        const next = new Set<string>()
        for (const key of shared) if (occupancy[end].has(key)) next.add(key)
        shared = next
      }
      if (shared.size === 0) break
      const span = end - start + 1
      const bestLen = bestSpan.end - bestSpan.start + 1
      if (span > bestLen || (span === bestLen && shared.size > bestSpan.cells.length)) {
        bestSpan = {
          start,
          end,
          cells: [...shared].map((key) => {
            const [u, v] = key.split(',').map(Number)
            return { u, v }
          }),
        }
      }
    }
  }

  const candidates = interiorCandidates(bestSpan.cells.sort((a, b) => a.v - b.v || a.u - b.u))
  const chosen = pickRodCells(candidates)
  if (chosen.length < 2) {
    notes.push('几何不足以放置两根非共线定位杆，仅保留可用孔位。实物配合未验证。')
    notesEn.push('Geometry cannot host two non-collinear alignment rods; only available hole sites are kept. Physical fit is unverified.')
  } else if (chosen[0].u === chosen[1].u || chosen[0].v === chosen[1].v) {
    notes.push('可用芯部截面只能放下共线孔位。实物配合未验证。')
    notesEn.push('The available core cross-section only allows collinear hole sites. Physical fit is unverified.')
  }

  chosen.forEach((cell, index) => {
    const layers = occupancy
      .map((set, layerIndex) => (set.has(cellKey(cell.u, cell.v)) ? layerIndex : -1))
      .filter((layerIndex) => layerIndex >= 0)
    const runs = consecutiveRuns(layers)
    const run = runs.sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start)[0]
    if (!run) return
    const spanBeads = run.end - run.start + 1
    const rod: ConnectorRod = {
      id: `R${String(index + 1).padStart(2, '0')}`,
      u: cell.u,
      v: cell.v,
      layerStart: run.start,
      layerEnd: run.end,
      spanBeads,
      spanMm: Number((spanBeads * BEAD_PITCH_MM).toFixed(2)),
      beadPitchMm: BEAD_PITCH_MM,
      rodDiameterMm: ROD_DIAMETER_MM,
    }
    rods.push(rod)
    for (const part of parts) {
      if (part.layerIndex < rod.layerStart || part.layerIndex > rod.layerEnd) continue
      const localX = rod.u - part.originU
      const localY = rod.v - part.originV
      if (localX < 0 || localY < 0 || localX >= part.width || localY >= part.height) continue
      if (!part.grid[localY][localX]) continue
      part.holes.push({ x: localX, y: localY, rodId: rod.id })
    }
  })

  const assemblyOrder = parts.map((part) => part.id)
  const colors: Record<string, number> = {}
  let totalBeads = 0
  for (const part of parts) {
    totalBeads += part.beadCount
    for (const [code, count] of Object.entries(part.colorCounts)) colors[code] = (colors[code] ?? 0) + count
  }

  notes.push('几何与未观察颜色保持 INFERRED。连接杆规格为 2.6mm 豆距 / 2mm 杆，实物装配未验证。')
  notesEn.push('Geometry and unobserved colors stay INFERRED. Rod spec is 2.6 mm bead pitch / 2 mm rod. Physical assembly is unverified.')

  return {
    axis,
    parts,
    rods,
    assemblyOrder,
    bom: {
      totalBeads,
      partsCount: parts.length,
      rodCount: rods.length,
      rods: rods.map((rod) => ({
        id: rod.id,
        lengthBeads: rod.spanBeads,
        lengthMm: rod.spanMm,
        u: rod.u,
        v: rod.v,
        layerStart: rod.layerStart,
        layerEnd: rod.layerEnd,
      })),
      colors,
    },
    beadPitchMm: BEAD_PITCH_MM,
    rodDiameterMm: ROD_DIAMETER_MM,
    physicalFitVerified: false,
    geometryStatus: model.metadata.geometryStatus,
    notes,
    notesEn,
  }
}

export function explodedPartOffset(
  layerIndex: number,
  layerCount: number,
  explode: number,
  axis: SplitAxis,
  spacing = 2.2,
): { x: number; y: number; z: number } {
  const t = Math.max(0, Math.min(1, explode))
  if (t <= 0 || layerCount <= 1) return { x: 0, y: 0, z: 0 }
  const mid = (layerCount - 1) / 2
  const delta = (layerIndex - mid) * t * spacing
  if (axis === 'x') return { x: delta, y: 0, z: 0 }
  if (axis === 'z') return { x: 0, y: 0, z: delta }
  return { x: 0, y: delta, z: 0 }
}

export function bomConserved(model: UnifiedVoxelModel, plan: AssemblyPlan): boolean {
  const occupied = model.voxels.filter((voxel) => voxel.occupied).length
  const partSum = plan.parts.reduce((sum, part) => sum + part.beadCount, 0)
  const colorSum = Object.values(plan.bom.colors).reduce((sum, count) => sum + count, 0)
  return occupied === plan.bom.totalBeads && partSum === occupied && colorSum === occupied
}
