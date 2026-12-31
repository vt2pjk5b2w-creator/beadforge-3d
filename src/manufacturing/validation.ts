import { placePart } from './assembly3d.ts'
import { countSources, voxelKey, voxelsFromParts, type VoxelCoord, type VoxelRecord } from './voxels.ts'
import type { Bom, Part } from '../types/project.ts'

export interface FrontGridMismatch {
  x: number
  y: number
  expectedColorId: string
  actualColorId: string | null
}

export interface ValidationReport {
  missingVoxels: VoxelCoord[]
  extraVoxels: VoxelCoord[]
  duplicateOwnership: VoxelCoord[]
  bomMismatch: number
  frontGridMismatch: FrontGridMismatch[]
  physicalVerification: 'PENDING' | 'PASSED' | 'FAILED'
  observedCount: number
  inferredCount: number
  engineeredCount: number
  uniqueReassembledVoxels: number
  totalBomBeads: number
}

function cloneBlueprint(part: Part): Part {
  return {
    ...part,
    grid: part.grid.map((row) => row.slice()),
    markers: part.markers.map((marker) => ({ ...marker })),
    connections: part.connections.map((connection) => ({
      ...connection,
      cells: connection.cells.map((cell) => ({ ...cell })),
    })),
    pose: { ...(part.pose ?? { x: part.originX ?? 0, y: part.originY ?? 0, z: part.layerIndex ?? 0 }) },
  }
}

function skipFrontProjection(part: Part, hasFrontPlate: boolean): boolean {
  if (part.calibration) return true
  if (
    part.type === 'bottom-support' ||
    part.type === 'base-plate' ||
    part.type === 'positioning-peg' ||
    part.type === 'side-stop' ||
    part.type === 'internal-brace' ||
    part.type === 'internal-support' ||
    part.type === 'side-brace' ||
    part.type === 'connector'
  ) {
    return true
  }
  return hasFrontPlate && part.type === 'back-plate'
}

export function projectFrontColors(parts: Part[], width: number, height: number): Array<string | null> {
  const hasFrontPlate = parts.some((part) => part.type === 'front-plate' && !part.calibration)
  const front: Array<{ z: number; color: string; rank: number } | null> = Array.from({ length: width * height }, () => null)
  for (const part of parts) {
    if (skipFrontProjection(part, hasFrontPlate)) continue
    const rank = part.type === 'front-plate' ? 2 : part.type === 'accessory' ? 3 : 1
    for (const bead of placePart(part)) {
      if (bead.x < 0 || bead.y < 0 || bead.x >= width || bead.y >= height) continue
      const i = bead.y * width + bead.x
      const current = front[i]
      const closer = hasFrontPlate ? !current || rank > current.rank || (rank === current.rank && bead.z <= current.z) : !current || bead.z >= current.z
      if (closer) front[i] = { z: bead.z, color: bead.code, rank }
    }
  }
  return front.map((cell) => cell?.color ?? null)
}

export function validateManufacturing(input: {
  parts: Part[]
  target: VoxelRecord[]
  bom: Bom
  expectedFront: Array<string | null>
  mask: Uint8Array
  width: number
  height: number
}): ValidationReport {
  const reassembled = voxelsFromParts(input.parts.map(cloneBlueprint))
  const owners = new Map<string, string[]>()
  for (const record of reassembled) {
    const key = voxelKey(record.x, record.y, record.z)
    const list = owners.get(key) ?? []
    list.push(record.partId)
    owners.set(key, list)
  }

  const duplicateOwnership: VoxelCoord[] = []
  for (const [key, partIds] of owners) {
    if (new Set(partIds).size > 1 || partIds.length > 1) {
      const [x, y, z] = key.split(',').map(Number)
      duplicateOwnership.push({ x, y, z })
    }
  }

  const targetKeys = new Set(input.target.map((record) => voxelKey(record.x, record.y, record.z)))
  const actualKeys = new Set(owners.keys())
  const missingVoxels: VoxelCoord[] = []
  const extraVoxels: VoxelCoord[] = []
  for (const key of targetKeys) {
    if (!actualKeys.has(key)) {
      const [x, y, z] = key.split(',').map(Number)
      missingVoxels.push({ x, y, z })
    }
  }
  for (const key of actualKeys) {
    if (!targetKeys.has(key)) {
      const [x, y, z] = key.split(',').map(Number)
      extraVoxels.push({ x, y, z })
    }
  }

  const uniqueReassembledVoxels = actualKeys.size
  const totalBomBeads = input.bom.modelBeads
  const bomMismatch = totalBomBeads === uniqueReassembledVoxels && duplicateOwnership.length === 0 ? 0 : Math.abs(totalBomBeads - uniqueReassembledVoxels) || duplicateOwnership.length

  const actualFront = projectFrontColors(input.parts, input.width, input.height)
  const frontGridMismatch: FrontGridMismatch[] = []
  const n = Math.min(input.mask.length, input.expectedFront.length, actualFront.length)
  for (let i = 0; i < n; i++) {
    if (!input.mask[i]) continue
    const expected = input.expectedFront[i]
    if (!expected) continue
    const actual = actualFront[i]
    if (actual !== expected) {
      frontGridMismatch.push({
        x: i % input.width,
        y: Math.floor(i / input.width),
        expectedColorId: expected,
        actualColorId: actual,
      })
    }
  }

  const sources = countSources(reassembled)
  return {
    missingVoxels,
    extraVoxels,
    duplicateOwnership,
    bomMismatch,
    frontGridMismatch,
    physicalVerification: 'PENDING',
    observedCount: sources.OBSERVED,
    inferredCount: sources.INFERRED,
    engineeredCount: sources.ENGINEERED,
    uniqueReassembledVoxels,
    totalBomBeads,
  }
}

export function voxelGatePassed(report: ValidationReport): boolean {
  return (
    report.missingVoxels.length === 0 &&
    report.extraVoxels.length === 0 &&
    report.duplicateOwnership.length === 0 &&
    report.bomMismatch === 0
  )
}
