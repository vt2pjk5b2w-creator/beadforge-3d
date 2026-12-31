import type { AssemblyPlan } from './panelSplit.ts'
import { cellsOfPart } from './interlockingTeeth.ts'

export const INSERT_AXES = ['+x', '-x', '+y', '-y', '+z', '-z'] as const
export type InsertAxis = (typeof INSERT_AXES)[number]

export interface InsertionVoxel {
  x: number
  y: number
  z: number
}

export interface InsertionPart {
  id: string
  voxels: InsertionVoxel[]
}

export interface InsertionStep {
  id: string
  ok: boolean
  axis: InsertAxis | null
  base: boolean
  blockedAxes: InsertAxis[]
}

export interface InsertionReport {
  order: string[]
  steps: InsertionStep[]
  verifiedCount: number
  total: number
  passed: boolean
  summary: string
}

const AXIS_DELTA: Record<InsertAxis, InsertionVoxel> = {
  '+x': { x: 1, y: 0, z: 0 },
  '-x': { x: -1, y: 0, z: 0 },
  '+y': { x: 0, y: 1, z: 0 },
  '-y': { x: 0, y: -1, z: 0 },
  '+z': { x: 0, y: 0, z: 1 },
  '-z': { x: 0, y: 0, z: -1 },
}

function keyOf(voxel: InsertionVoxel): string {
  return `${voxel.x},${voxel.y},${voxel.z}`
}

export function insertionPartsFromPlan(plan: AssemblyPlan): InsertionPart[] {
  return plan.parts.map((part) => ({
    id: part.id,
    voxels: cellsOfPart(part).map((cell) => ({ x: cell.x, y: cell.y, z: cell.z })),
  }))
}

export function insertionSummary(verifiedCount: number, total: number): string {
  return `${verifiedCount}/${total} parts verified collision-free`
}

function partSpan(part: InsertionPart): number {
  if (!part.voxels.length) return 1
  const xs = part.voxels.map((v) => v.x)
  const ys = part.voxels.map((v) => v.y)
  const zs = part.voxels.map((v) => v.z)
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.max(...zs) - Math.min(...zs)) + 1
}

function canInsertAlong(
  part: InsertionPart,
  occupied: Set<string>,
  dimensions: [number, number, number],
  axis: InsertAxis,
): boolean {
  const dir = AXIS_DELTA[axis]
  const reach = Math.max(dimensions[0], dimensions[1], dimensions[2], partSpan(part)) + 2
  for (let step = reach; step >= 0; step--) {
    for (const voxel of part.voxels) {
      const x = voxel.x - dir.x * step
      const y = voxel.y - dir.y * step
      const z = voxel.z - dir.z * step
      if (occupied.has(keyOf({ x, y, z }))) return false
    }
  }
  return true
}

/**
 * Discrete linear insertion check for the planned order P01..PN.
 * Each part must translate from outside the bounding box to its final pose
 * along one axis without overlapping previously placed parts.
 */
export function verifyLinearInsertion(
  parts: InsertionPart[],
  order: string[],
  dimensions: [number, number, number],
): InsertionReport {
  const byId = new Map(parts.map((part) => [part.id, part]))
  const occupied = new Set<string>()
  const steps: InsertionStep[] = []

  order.forEach((id, index) => {
    const part = byId.get(id)
    if (!part) {
      steps.push({ id, ok: false, axis: null, base: false, blockedAxes: [...INSERT_AXES] })
      return
    }
    if (index === 0) {
      for (const voxel of part.voxels) occupied.add(keyOf(voxel))
      steps.push({ id, ok: true, axis: null, base: true, blockedAxes: [] })
      return
    }
    const blockedAxes: InsertAxis[] = []
    let chosen: InsertAxis | null = null
    for (const axis of INSERT_AXES) {
      if (canInsertAlong(part, occupied, dimensions, axis)) {
        chosen = axis
        break
      }
      blockedAxes.push(axis)
    }
    const ok = chosen !== null
    if (ok) {
      for (const voxel of part.voxels) occupied.add(keyOf(voxel))
    }
    steps.push({ id, ok, axis: chosen, base: false, blockedAxes: ok ? blockedAxes : [...INSERT_AXES] })
  })

  const verifiedCount = steps.filter((step) => step.ok).length
  const total = order.length
  return {
    order,
    steps,
    verifiedCount,
    total,
    passed: total > 0 && verifiedCount === total && total === steps.length,
    summary: total === 0 ? '0 parts to verify' : insertionSummary(verifiedCount, total),
  }
}

export function verifyPlanInsertion(plan: AssemblyPlan, dimensions: [number, number, number]): InsertionReport {
  return verifyLinearInsertion(insertionPartsFromPlan(plan), plan.assemblyOrder, dimensions)
}
