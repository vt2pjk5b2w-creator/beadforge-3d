import { preparePalette, nearestColor } from '../color/quantize.ts'
import { STUDIO_PALETTE } from '../palettes/studio.ts'
import type { Palette } from '../types/project.ts'
import { clampBuildBeads } from './buildPresets.ts'
import { inspectMesh } from './inspect.ts'
import type { MeshModel, Rgb } from './types.ts'
import { buildVoxelGrid, voxelIndex } from './voxelize.ts'

export type ProvenanceStatus = 'INFERRED' | 'OBSERVED'

export interface UnifiedVoxel {
  x: number
  y: number
  z: number
  occupied: boolean
  rgb: [number, number, number]
  colorId?: string
  colorSource: string
  status: ProvenanceStatus
}

export interface UnifiedVoxelMetadata {
  sourceType: string
  dimensions: [number, number, number]
  voxelCount: number
  pitch: number
  geometryStatus: ProvenanceStatus
}

export interface UnifiedVoxelModel {
  metadata: UnifiedVoxelMetadata
  voxels: UnifiedVoxel[]
}

const FALLBACK: Rgb = { r: 196, g: 188, b: 176 }

function rgbTuple(color: Rgb): [number, number, number] {
  return [Math.round(color.r), Math.round(color.g), Math.round(color.b)]
}

function inBounds(x: number, y: number, z: number, dimensions: [number, number, number]): boolean {
  return x >= 0 && y >= 0 && z >= 0 && x < dimensions[0] && y < dimensions[1] && z < dimensions[2]
}

export function assertUnifiedVoxelModel(model: UnifiedVoxelModel): void {
  const { dimensions, voxelCount } = model.metadata
  if (dimensions.some((n) => !Number.isInteger(n) || n <= 0)) throw new Error('dimensions must be positive integers [W, H, D]')
  let occupied = 0
  const seen = new Set<string>()
  for (const voxel of model.voxels) {
    if (!inBounds(voxel.x, voxel.y, voxel.z, dimensions)) {
      throw new Error(`voxel (${voxel.x},${voxel.y},${voxel.z}) is outside [W, H, D]`)
    }
    const key = `${voxel.x},${voxel.y},${voxel.z}`
    if (seen.has(key)) throw new Error(`duplicate voxel ${key}`)
    seen.add(key)
    if (voxel.occupied) occupied++
    if (voxel.status !== 'INFERRED' && voxel.status !== 'OBSERVED') throw new Error('voxel status must be INFERRED or OBSERVED')
  }
  if (occupied !== voxelCount) throw new Error(`voxelCount ${voxelCount} does not match occupied voxels ${occupied}`)
  if (model.metadata.geometryStatus !== 'INFERRED' && model.metadata.geometryStatus !== 'OBSERVED') {
    throw new Error('geometryStatus must be INFERRED or OBSERVED')
  }
}

export function voxelizeMeshToUnified(
  model: MeshModel,
  targetResolution: number,
  palette: Palette = STUDIO_PALETTE,
): UnifiedVoxelModel {
  const resolution = clampBuildBeads(targetResolution)
  const health = inspectMesh(model)
  const fillMode = health.closed ? 'solid' : 'shell'
  const grid = buildVoxelGrid(model, resolution, fillMode, health.bbox)
  const prepared = preparePalette(palette)
  const voxels: UnifiedVoxel[] = []

  // Surface voxels intersect mesh triangles. Interior fill colors are inferred.
  for (let z = 0; z < grid.size.z; z++) {
    for (let y = 0; y < grid.size.y; y++) {
      for (let x = 0; x < grid.size.x; x++) {
        const i = voxelIndex(x, y, z, grid.size)
        if (!grid.material[i]) continue
        const sampled = grid.colors[i]
        const onSurface = Boolean(grid.surface[i])
        const rgb = sampled ?? FALLBACK
        const match = nearestColor(rgb.r, rgb.g, rgb.b, prepared)
        // Surface color from vertex/material/texture is observed from the mesh.
        // Interior fill and uncolored meshes stay INFERRED.
        const observedColor = onSurface && model.colorSource !== 'none' && Boolean(sampled)
        const status: ProvenanceStatus = observedColor ? 'OBSERVED' : 'INFERRED'
        voxels.push({
          x,
          y,
          z,
          occupied: true,
          rgb: rgbTuple(rgb),
          colorId: match.color.code,
          colorSource: observedColor ? model.colorSource : sampled ? 'inferred-nearest' : 'none',
          status,
        })
      }
    }
  }

  const unified: UnifiedVoxelModel = {
    metadata: {
      sourceType: model.format,
      dimensions: [grid.size.x, grid.size.y, grid.size.z],
      voxelCount: voxels.length,
      pitch: grid.voxelSize,
      // Voxel occupancy is a discretization of the imported mesh, not a measured bead solid.
      geometryStatus: 'INFERRED',
    },
    voxels,
  }
  assertUnifiedVoxelModel(unified)
  return unified
}

function asRgb(value: unknown): [number, number, number] {
  if (Array.isArray(value) && value.length >= 3) return [Number(value[0]), Number(value[1]), Number(value[2])]
  if (value && typeof value === 'object' && 'r' in value && 'g' in value && 'b' in value) {
    const rgb = value as Rgb
    return [rgb.r, rgb.g, rgb.b]
  }
  return [FALLBACK.r, FALLBACK.g, FALLBACK.b]
}

function statusOf(value: unknown, fallback: ProvenanceStatus): ProvenanceStatus {
  return value === 'OBSERVED' || value === 'INFERRED' ? value : fallback
}

export function importUnifiedVoxelJson(raw: unknown): UnifiedVoxelModel {
  if (!raw || typeof raw !== 'object') throw new Error('voxel JSON must be an object')
  const data = raw as Record<string, unknown>

  if (data.metadata && Array.isArray(data.voxels)) {
    const metadata = data.metadata as UnifiedVoxelMetadata
    const model: UnifiedVoxelModel = {
      metadata: {
        sourceType: String(metadata.sourceType ?? 'voxel-json'),
        dimensions: metadata.dimensions,
        voxelCount: Number(metadata.voxelCount),
        pitch: Number(metadata.pitch ?? 1),
        geometryStatus: statusOf(metadata.geometryStatus, 'INFERRED'),
      },
      voxels: (data.voxels as UnifiedVoxel[]).map((voxel) => ({
        x: Number(voxel.x),
        y: Number(voxel.y),
        z: Number(voxel.z),
        occupied: voxel.occupied !== false,
        rgb: asRgb(voxel.rgb),
        colorId: voxel.colorId,
        colorSource: String(voxel.colorSource ?? 'imported'),
        status: statusOf(voxel.status, 'INFERRED'),
      })),
    }
    // Imported hidden or unlabeled voxels cannot be upgraded to OBSERVED.
    if (model.metadata.geometryStatus !== 'OBSERVED') {
      for (const voxel of model.voxels) {
        if (voxel.status === 'OBSERVED' && voxel.colorSource.startsWith('inferred')) voxel.status = 'INFERRED'
      }
    }
    assertUnifiedVoxelModel(model)
    return model
  }

  // Estimation export: front OBSERVED beads may stay OBSERVED; rear/side stay INFERRED.
  if (Array.isArray(data.voxels) && typeof data.gridWidth === 'number' && typeof data.gridHeight === 'number') {
    const depth = Number(data.depth ?? data.layerCount ?? 1)
    const palette = Array.isArray(data.palette) ? (data.palette as Array<{ code: string; hex: string }>) : STUDIO_PALETTE.colors
    const hexOf = new Map(palette.map((color) => [color.code, color.hex]))
    const voxels: UnifiedVoxel[] = (data.voxels as Array<{ x: number; y: number; z: number; colorId?: string; source?: string }>).map((voxel) => {
      const hex = (voxel.colorId && hexOf.get(voxel.colorId)) || '#c4bcb0'
      const rgb: [number, number, number] = [
        Number.parseInt(hex.slice(1, 3), 16),
        Number.parseInt(hex.slice(3, 5), 16),
        Number.parseInt(hex.slice(5, 7), 16),
      ]
      const observed = voxel.source === 'OBSERVED'
      return {
        x: Number(voxel.x),
        y: Number(voxel.y),
        z: Number(voxel.z),
        occupied: true,
        rgb,
        colorId: voxel.colorId,
        colorSource: observed ? 'photo-front' : 'inferred-back-side',
        status: observed ? 'OBSERVED' : 'INFERRED',
      }
    })
    const model: UnifiedVoxelModel = {
      metadata: {
        sourceType: 'voxel-json',
        dimensions: [Number(data.gridWidth), Number(data.gridHeight), depth],
        voxelCount: voxels.length,
        pitch: 1,
        geometryStatus: 'INFERRED',
      },
      voxels,
    }
    assertUnifiedVoxelModel(model)
    return model
  }

  throw new Error('未识别的 voxel JSON。需要统一 schema 或估算模型 voxels。')
}
