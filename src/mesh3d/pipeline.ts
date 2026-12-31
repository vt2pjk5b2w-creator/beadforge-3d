import { STUDIO_PALETTE } from '../palettes/studio.ts'
import type { Palette } from '../types/project.ts'
import { DEFAULT_BUILD_BEADS } from './buildPresets.ts'
import { inspectMesh } from './inspect.ts'
import { quantizeVoxelColors, sliceLayers } from './slice.ts'
import type { MeshModel, MeshPipelineParams, MeshPipelineResult, Rgb } from './types.ts'
import { checkManufacturability, verifyReassembly } from './validate.ts'
import { OCCUPANCY_RULE, OCCUPANCY_RULE_EN, buildVoxelGrid, countOccupancy, detectThinWalls } from './voxelize.ts'

export const DEFAULT_MESH_PARAMS: MeshPipelineParams = {
  longestEdgeBeads: DEFAULT_BUILD_BEADS,
  verticalAxis: 'y',
  fillMode: 'solid',
  fallbackColor: { r: 244, g: 239, b: 228 },
  allowShellForOpenMesh: false,
}

export function runMeshPipeline(model: MeshModel, paramsInput: Partial<MeshPipelineParams> = {}, palette: Palette = STUDIO_PALETTE): MeshPipelineResult {
  const params: MeshPipelineParams = { ...DEFAULT_MESH_PARAMS, ...paramsInput }
  const health = inspectMesh(model)
  const warnings = [...health.notes]
  const open = !health.closed
  if (open && !params.allowShellForOpenMesh) {
    throw new Error('网格非封闭。默认拒绝实体填充。请修复网格，或显式勾选表面壳层模式。')
  }
  const fillMode = open || params.fillMode === 'shell' ? 'shell' : 'solid'
  if (open) warnings.push('非封闭网格已按表面壳层模式处理，未静默填成实心。')

  const grid = buildVoxelGrid(model, params.longestEdgeBeads, fillMode, health.bbox)
  const occupancy = countOccupancy(grid)
  const thin = detectThinWalls(grid)
  if (thin.thin) warnings.push(thin.detail)

  if (model.colorSource === 'none') {
    for (let i = 0; i < grid.material.length; i++) {
      if (grid.material[i] && !grid.colors[i]) grid.colors[i] = params.fallbackColor
    }
  }

  const quantized = quantizeVoxelColors(grid, palette, params.fallbackColor)
  warnings.push(quantized.report.note)
  const sliced = sliceLayers(grid, quantized.codes, params.verticalAxis)
  const bodyVoxels = sliced.voxels
  const reassembly = verifyReassembly(bodyVoxels, sliced.layers, params.verticalAxis, bodyVoxels.length)
  const manufacturability = checkManufacturability(sliced.layers)
  if (!manufacturability.passed) warnings.push('物理可制造性检查发现悬空、孤立或无下层支撑的豆子。本体切片未被改写。')

  return {
    modelName: model.name,
    health,
    params: { ...params, fillMode },
    voxelSize: grid.voxelSize,
    gridSize: grid.size,
    occupancyRule: OCCUPANCY_RULE,
    occupancyRuleEn: OCCUPANCY_RULE_EN,
    materialCount: occupancy.material,
    cavityCount: occupancy.cavity,
    exteriorCount: occupancy.exterior,
    thinWallWarning: thin.thin,
    thinWallDetail: thin.detail,
    thinWallDetailEn: thin.detailEn,
    color: quantized.report,
    layers: sliced.layers,
    bodyVoxels,
    engineeredVoxels: [],
    reassembly,
    manufacturability,
    warnings,
  }
}

export function fallbackRgb(hex: string): Rgb {
  const raw = hex.replace('#', '')
  return { r: Number.parseInt(raw.slice(0, 2), 16), g: Number.parseInt(raw.slice(2, 4), 16), b: Number.parseInt(raw.slice(4, 6), 16) }
}
