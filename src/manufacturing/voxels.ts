import { placePart } from './assembly3d.ts'
import type { Part } from '../types/project.ts'

export type VoxelSource = 'OBSERVED' | 'INFERRED' | 'ENGINEERED'

export interface VoxelCoord {
  x: number
  y: number
  z: number
}

export interface VoxelRecord {
  x: number
  y: number
  z: number
  colorId: string
  source: VoxelSource
  partId: string
}

export type VoxelCoordKey = string

export function voxelKey(x: number, y: number, z: number): VoxelCoordKey {
  return `${x},${y},${z}`
}

const ENGINEERED_TYPES = new Set([
  'positioning-peg',
  'side-stop',
  'bottom-support',
  'internal-brace',
  'internal-support',
  'side-brace',
  'base-plate',
  'connector',
  'calibration',
])

const SUBJECT_TYPES = new Set(['layer-plate', 'front-plate', 'accessory', 'back-plate'])

export function frontSubjectZ(parts: Part[]): number {
  const frontPlate = parts.find((part) => part.type === 'front-plate' && !part.calibration)
  if (frontPlate) return frontPlate.pose?.z ?? 0
  let front = Number.NEGATIVE_INFINITY
  for (const part of parts) {
    if (part.calibration || !SUBJECT_TYPES.has(part.type) || part.type === 'back-plate') continue
    for (const bead of placePart(part)) front = Math.max(front, bead.z)
  }
  return Number.isFinite(front) ? front : 0
}

function tabLocals(part: Part): Set<string> {
  const keys = new Set<string>()
  for (const marker of part.markers) {
    if (marker.kind !== 'tab') continue
    for (let y = marker.y; y < marker.y + marker.h; y++) {
      for (let x = marker.x; x < marker.x + marker.w; x++) keys.add(`${x},${y}`)
    }
  }
  return keys
}

export function voxelsFromParts(parts: Part[]): VoxelRecord[] {
  const frontZ = frontSubjectZ(parts)
  const records: VoxelRecord[] = []
  for (const part of parts) {
    if (part.calibration) continue
    const tabs = tabLocals(part)
    for (const bead of placePart(part)) {
      const localX = part.orientation === 'side' ? bead.z - part.pose.z : bead.x - part.pose.x
      const localY = part.orientation === 'top' || part.orientation === 'bottom' ? bead.z - part.pose.z : bead.y - part.pose.y
      let source: VoxelSource
      if (tabs.has(`${localX},${localY}`) || ENGINEERED_TYPES.has(part.type)) source = 'ENGINEERED'
      else if (part.type === 'back-plate') source = 'INFERRED'
      else if (part.type === 'front-plate') source = 'OBSERVED'
      else if (SUBJECT_TYPES.has(part.type)) source = bead.z >= frontZ ? 'OBSERVED' : 'INFERRED'
      else source = 'ENGINEERED'
      records.push({
        x: bead.x,
        y: bead.y,
        z: bead.z,
        colorId: bead.code,
        source,
        partId: part.id,
      })
    }
  }
  return records
}

export function voxelMap(records: VoxelRecord[]): Map<VoxelCoordKey, VoxelRecord> {
  const map = new Map<VoxelCoordKey, VoxelRecord>()
  for (const record of records) {
    const key = voxelKey(record.x, record.y, record.z)
    if (!map.has(key)) map.set(key, record)
  }
  return map
}

export function buildManufacturingVoxelMap(parts: Part[]): Map<VoxelCoordKey, VoxelRecord> {
  return voxelMap(voxelsFromParts(parts))
}

export function countSources(records: VoxelRecord[]): Record<VoxelSource, number> {
  const counts: Record<VoxelSource, number> = { OBSERVED: 0, INFERRED: 0, ENGINEERED: 0 }
  const seen = new Set<string>()
  for (const record of records) {
    const key = voxelKey(record.x, record.y, record.z)
    if (seen.has(key)) continue
    seen.add(key)
    counts[record.source]++
  }
  return counts
}

export function syncPartVoxelCounts(part: Part): Part {
  const beads = placePart(part)
  const colorCounts: Record<string, number> = {}
  for (const bead of beads) colorCounts[bead.code] = (colorCounts[bead.code] ?? 0) + 1
  return { ...part, beadCount: beads.length, colorCounts }
}
