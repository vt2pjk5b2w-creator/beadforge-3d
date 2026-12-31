import type { UnifiedVoxelModel } from './unifiedVoxel.ts'
import { planeAxes, type AssemblyPlan, type IronablePart, type PartCell, type SplitAxis } from './panelSplit.ts'

export type { PartCell }

export interface InterlockReport {
  plan: AssemblyPlan
  toothWidth: 1 | 2
  transferredBeads: number
  conserved: boolean
  roundTrip: boolean
}

function coordOf(cell: PartCell, axis: SplitAxis): number {
  return cell[axis]
}

function planeKey(cell: PartCell, axis: SplitAxis): string {
  const axes = planeAxes(axis)
  return `${cell[axes.u]},${cell[axes.v]}`
}

function voxelKey(cell: { x: number; y: number; z: number }): string {
  return `${cell.x},${cell.y},${cell.z}`
}

export function cellsOfPart(part: IronablePart): PartCell[] {
  if (part.cells?.length) return part.cells.map((cell) => ({ ...cell }))
  const axes = planeAxes(part.axis)
  const cells: PartCell[] = []
  for (let v = 0; v < part.height; v++) {
    for (let u = 0; u < part.width; u++) {
      const code = part.grid[v][u]
      if (!code) continue
      const cell: PartCell = { x: 0, y: 0, z: 0, code }
      cell[part.axis] = part.layerIndex
      cell[axes.u] = part.originU + u
      cell[axes.v] = part.originV + v
      cells.push(cell)
    }
  }
  return cells
}

function rebuildPart(part: IronablePart, cells: PartCell[]): IronablePart {
  const axes = planeAxes(part.axis)
  const us = cells.map((cell) => cell[axes.u])
  const vs = cells.map((cell) => cell[axes.v])
  const minU = cells.length ? Math.min(...us) : part.originU
  const maxU = cells.length ? Math.max(...us) : part.originU
  const minV = cells.length ? Math.min(...vs) : part.originV
  const maxV = cells.length ? Math.max(...vs) : part.originV
  const width = Math.max(1, maxU - minU + 1)
  const height = Math.max(1, maxV - minV + 1)
  const grid: Array<Array<string | null>> = Array.from({ length: height }, () => Array.from({ length: width }, () => null))
  const colorCounts: Record<string, number> = {}
  const primary = cells.filter((cell) => coordOf(cell, part.axis) === part.layerIndex)
  const drawn = primary.length ? primary : cells
  for (const cell of drawn) {
    grid[cell[axes.v] - minV][cell[axes.u] - minU] = cell.code
  }
  for (const cell of cells) colorCounts[cell.code] = (colorCounts[cell.code] ?? 0) + 1
  return {
    ...part,
    originU: minU,
    originV: minV,
    width,
    height,
    grid,
    holes: [],
    beadCount: cells.length,
    colorCounts,
    cells: cells.map((cell) => ({ ...cell })),
  }
}

function recountBom(parts: IronablePart[]): AssemblyPlan['bom'] {
  const colors: Record<string, number> = {}
  let totalBeads = 0
  for (const part of parts) {
    totalBeads += part.beadCount
    for (const [code, count] of Object.entries(part.colorCounts)) colors[code] = (colors[code] ?? 0) + count
  }
  return {
    totalBeads,
    partsCount: parts.length,
    rodCount: 0,
    rods: [],
    colors,
  }
}

export function occupiedKeys(model: UnifiedVoxelModel): Set<string> {
  return new Set(model.voxels.filter((voxel) => voxel.occupied).map((voxel) => voxelKey(voxel)))
}

export function reassemblePartKeys(parts: IronablePart[]): Map<string, string> {
  const out = new Map<string, string>()
  for (const part of parts) {
    for (const cell of cellsOfPart(part)) {
      const key = voxelKey(cell)
      if (out.has(key)) throw new Error(`duplicate bead ownership at ${key}`)
      out.set(key, cell.code)
    }
  }
  return out
}

export function coordinatesRoundTrip(model: UnifiedVoxelModel, plan: AssemblyPlan): boolean {
  const expected = new Map(
    model.voxels.filter((voxel) => voxel.occupied).map((voxel) => [voxelKey(voxel), voxel.colorId ?? 'UNK']),
  )
  let actual: Map<string, string>
  try {
    actual = reassemblePartKeys(plan.parts)
  } catch {
    return false
  }
  if (actual.size !== expected.size) return false
  for (const [key, code] of expected) {
    if (actual.get(key) !== code) return false
  }
  return true
}

export function beadsConserved(model: UnifiedVoxelModel, plan: AssemblyPlan): boolean {
  const occupied = model.voxels.filter((voxel) => voxel.occupied).length
  const partSum = plan.parts.reduce((sum, part) => sum + cellsOfPart(part).length, 0)
  return occupied === partSum && occupied === plan.bom.totalBeads && coordinatesRoundTrip(model, plan)
}

/**
 * Glue-free interlocking: alternate 1–2 bead tabs and slots between adjacent layers.
 * Beads only change part ownership. No bead is added or removed.
 */
export function applyInterlockingTeeth(plan: AssemblyPlan, toothWidth: 1 | 2 = 2): InterlockReport {
  const width = toothWidth === 1 ? 1 : 2
  const owned = new Map<string, PartCell[]>()
  for (const part of plan.parts) owned.set(part.id, cellsOfPart(part))

  let transferred = 0
  const byLayer = new Map<number, IronablePart[]>()
  for (const part of plan.parts) {
    const list = byLayer.get(part.layerIndex) ?? []
    list.push(part)
    byLayer.set(part.layerIndex, list)
  }
  const layers = [...byLayer.keys()].sort((a, b) => a - b)

  for (let i = 0; i < layers.length - 1; i++) {
    const lowerParts = byLayer.get(layers[i]) ?? []
    const upperParts = byLayer.get(layers[i + 1]) ?? []
    for (const lower of lowerParts) {
      for (const upper of upperParts) {
        const lowerCells = owned.get(lower.id) ?? []
        const upperCells = owned.get(upper.id) ?? []
        const lowerMap = new Map(lowerCells.map((cell) => [planeKey(cell, plan.axis), cell]))
        const contacts = upperCells
          .filter((cell) => lowerMap.has(planeKey(cell, plan.axis)))
          .sort((a, b) => {
            const axes = planeAxes(plan.axis)
            return a[axes.v] - b[axes.v] || a[axes.u] - b[axes.u]
          })
        if (contacts.length < width * 2) continue

        const nextUpper = new Map(upperCells.map((cell) => [voxelKey(cell), cell]))
        const moved: PartCell[] = []
        for (let c = 0; c < contacts.length; c++) {
          const run = Math.floor(c / width)
          if (run % 2 === 0) continue
          const cell = contacts[c]
          nextUpper.delete(voxelKey(cell))
          moved.push(cell)
        }
        if (!moved.length || nextUpper.size === 0) continue
        owned.set(upper.id, [...nextUpper.values()])
        owned.set(lower.id, [...lowerCells, ...moved])
        transferred += moved.length
      }
    }
  }

  const parts = plan.parts.map((part) => rebuildPart(part, owned.get(part.id) ?? []))
  const next: AssemblyPlan = {
    ...plan,
    parts,
    rods: [],
    assemblyOrder: parts.map((part) => part.id),
    bom: recountBom(parts),
    notes: [
      ...plan.notes,
      `无胶互锁齿：相邻层交替 ${width} 豆宽凸榫与凹槽。珠子只改归属，数量守恒。实物配合未验证。`,
    ],
    notesEn: [
      ...plan.notesEn,
      `Glue-free interlocking teeth: adjacent layers alternate ${width}-bead tabs and slots. Beads only change ownership. Physical fit is unverified.`,
    ],
  }

  return {
    plan: next,
    toothWidth: width,
    transferredBeads: transferred,
    conserved: next.bom.totalBeads === plan.bom.totalBeads && parts.every((part) => part.beadCount > 0),
    roundTrip: false,
  }
}

export function applyInterlockingTeethToModel(
  model: UnifiedVoxelModel,
  plan: AssemblyPlan,
  toothWidth: 1 | 2 = 2,
): InterlockReport {
  const result = applyInterlockingTeeth(plan, toothWidth)
  return {
    ...result,
    conserved: beadsConserved(model, result.plan),
    roundTrip: coordinatesRoundTrip(model, result.plan),
  }
}
