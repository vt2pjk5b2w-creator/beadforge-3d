import { describe, expect, it } from 'vitest'
import { hexToRgb } from '../src/color/lab.ts'
import { nearestColor, preparePalette } from '../src/color/quantize.ts'
import { importMeshBytes } from '../src/mesh3d/importThree.ts'
import { cubeGlbBuffer } from '../src/mesh3d/p0Fixtures.ts'
import { bomConserved, explodedPartOffset, splitUnifiedToAssembly } from '../src/mesh3d/panelSplit.ts'
import { voxelizeMeshToUnified, type UnifiedVoxelModel } from '../src/mesh3d/unifiedVoxel.ts'
import { mapUnifiedToPalette } from '../src/palettes/colorCap.ts'
import { MARD_221_CODE_GROUPS, MARD_221_PALETTE } from '../src/palettes/mard221.ts'
import { STUDIO_PALETTE } from '../src/palettes/studio.ts'

function cubeModel(size: number, rgb: [number, number, number] = [209, 50, 44]): UnifiedVoxelModel {
  const voxels = []
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        voxels.push({
          x,
          y,
          z,
          occupied: true,
          rgb,
          colorSource: 'fixture',
          status: 'INFERRED' as const,
        })
      }
    }
  }
  return {
    metadata: {
      sourceType: 'fixture',
      dimensions: [size, size, size],
      voxelCount: voxels.length,
      pitch: 1,
      geometryStatus: 'INFERRED',
    },
    voxels,
  }
}

function twoIslandModel(): UnifiedVoxelModel {
  const voxels = [
    { x: 0, y: 0, z: 0, occupied: true, rgb: [209, 50, 44] as [number, number, number], colorSource: 'fixture', status: 'INFERRED' as const },
    { x: 1, y: 0, z: 0, occupied: true, rgb: [209, 50, 44] as [number, number, number], colorSource: 'fixture', status: 'INFERRED' as const },
    { x: 4, y: 0, z: 0, occupied: true, rgb: [58, 126, 190] as [number, number, number], colorSource: 'fixture', status: 'INFERRED' as const },
    { x: 0, y: 1, z: 0, occupied: true, rgb: [209, 50, 44] as [number, number, number], colorSource: 'fixture', status: 'INFERRED' as const },
    { x: 1, y: 1, z: 0, occupied: true, rgb: [209, 50, 44] as [number, number, number], colorSource: 'fixture', status: 'INFERRED' as const },
  ]
  return {
    metadata: {
      sourceType: 'fixture',
      dimensions: [5, 2, 1],
      voxelCount: voxels.length,
      pitch: 1,
      geometryStatus: 'INFERRED',
    },
    voxels,
  }
}

describe('P4 MARD community palette and color cap', () => {
  it('loads 221 COMMUNITY_REFERENCE codes and never claims official MARD RGB', () => {
    expect(MARD_221_PALETTE.colors).toHaveLength(221)
    expect(MARD_221_PALETTE.provenance).toBe('COMMUNITY_REFERENCE')
    expect(MARD_221_PALETTE.verification).toBe('approximate')
    expect(MARD_221_PALETTE.source).toMatch(/community/i)
    expect(MARD_221_PALETTE.provenance).not.toBe('OFFICIAL')
    const codes = new Set(MARD_221_PALETTE.colors.map((color) => color.code))
    for (const [group, count] of Object.entries(MARD_221_CODE_GROUPS)) {
      for (let i = 1; i <= count; i++) expect(codes.has(`${group}${i}`)).toBe(true)
    }
    expect(STUDIO_PALETTE.colors).toHaveLength(36)
  })

  it('maps an exact community swatch with CIEDE2000 and caps by coverage', () => {
    const prepared = preparePalette(MARD_221_PALETTE)
    const swatch = MARD_221_PALETTE.colors.find((color) => color.code === 'A1')!
    const rgb = hexToRgb(swatch.hex)
    const match = nearestColor(rgb.r, rgb.g, rgb.b, prepared)
    expect(match.color.code).toBe('A1')
    expect(match.deltaE).toBeLessThan(1e-6)

    const mixed: UnifiedVoxelModel = {
      metadata: { sourceType: 'fixture', dimensions: [6, 1, 1], voxelCount: 6, pitch: 1, geometryStatus: 'INFERRED' },
      voxels: [
        { x: 0, y: 0, z: 0, occupied: true, rgb: [250, 245, 205], colorSource: 'fixture', status: 'INFERRED' },
        { x: 1, y: 0, z: 0, occupied: true, rgb: [250, 245, 205], colorSource: 'fixture', status: 'INFERRED' },
        { x: 2, y: 0, z: 0, occupied: true, rgb: [250, 245, 205], colorSource: 'fixture', status: 'INFERRED' },
        { x: 3, y: 0, z: 0, occupied: true, rgb: [20, 20, 20], colorSource: 'fixture', status: 'INFERRED' },
        { x: 4, y: 0, z: 0, occupied: true, rgb: [20, 20, 20], colorSource: 'fixture', status: 'INFERRED' },
        { x: 5, y: 0, z: 0, occupied: true, rgb: [40, 90, 180], colorSource: 'fixture', status: 'INFERRED' },
      ],
    }
    const full = mapUnifiedToPalette(mixed, MARD_221_PALETTE, 'full')
    const top25 = mapUnifiedToPalette(mixed, MARD_221_PALETTE, 'top25')
    const fullCodes = new Set(full.voxels.map((voxel) => voxel.colorId))
    const cappedCodes = new Set(top25.voxels.map((voxel) => voxel.colorId))
    expect(fullCodes.size).toBeGreaterThan(1)
    expect(cappedCodes.size).toBeLessThanOrEqual(25)
    expect(cappedCodes.size).toBeLessThanOrEqual(fullCodes.size)
    expect(top25.voxels.every((voxel) => voxel.status === 'INFERRED')).toBe(true)
  })
})

describe('P6 panel split, rods, assembly order, and BOM', () => {
  it('splits a cube into numbered ironable parts with conserved beads', () => {
    const model = mapUnifiedToPalette(cubeModel(6), MARD_221_PALETTE, 'full')
    const plan = splitUnifiedToAssembly(model, 'y')
    expect(plan.parts.map((part) => part.id)).toEqual(['P01', 'P02', 'P03', 'P04', 'P05', 'P06'])
    expect(plan.assemblyOrder).toEqual(plan.parts.map((part) => part.id))
    expect(plan.parts.every((part) => part.layerIndex === Number(part.id.slice(1)) - 1)).toBe(true)
    expect(plan.bom.totalBeads).toBe(6 * 6 * 6)
    expect(plan.bom.partsCount).toBe(6)
    expect(bomConserved(model, plan)).toBe(true)
    expect(plan.physicalFitVerified).toBe(false)
    expect(plan.geometryStatus).toBe('INFERRED')
    expect(plan.parts.every((part) => part.geometryStatus === 'INFERRED')).toBe(true)
  })

  it('numbers disconnected islands as distinct parts', () => {
    const model = mapUnifiedToPalette(twoIslandModel(), STUDIO_PALETTE, 'full')
    const plan = splitUnifiedToAssembly(model, 'y')
    expect(plan.parts).toHaveLength(3)
    expect(plan.parts[0].id).toBe('P01')
    expect(plan.parts[1].id).toBe('P02')
    expect(plan.parts[2].id).toBe('P03')
    expect(plan.parts[0].layerIndex).toBe(0)
    expect(plan.parts[1].layerIndex).toBe(0)
    expect(plan.parts[2].layerIndex).toBe(1)
    expect(bomConserved(model, plan)).toBe(true)
  })

  it('places at least two non-collinear rods through the core when geometry allows', () => {
    const model = mapUnifiedToPalette(cubeModel(6), MARD_221_PALETTE, 'top37')
    const plan = splitUnifiedToAssembly(model, 'y')
    expect(plan.rods.length).toBeGreaterThanOrEqual(2)
    expect(plan.rods[0].u !== plan.rods[1].u && plan.rods[0].v !== plan.rods[1].v).toBe(true)
    for (const rod of plan.rods) {
      expect(rod.layerStart).toBe(0)
      expect(rod.layerEnd).toBe(5)
      expect(rod.spanBeads).toBe(6)
      expect(rod.spanMm).toBeCloseTo(6 * 2.6, 5)
      expect(rod.beadPitchMm).toBe(2.6)
      expect(rod.rodDiameterMm).toBe(2)
    }
    expect(plan.parts.every((part) => part.holes.length >= 2)).toBe(true)
    expect(plan.bom.rodCount).toBe(plan.rods.length)
  })

  it('keeps GLB voxelization BOM conserved after P0 import', async () => {
    const mesh = await importMeshBytes('cube.glb', cubeGlbBuffer())
    const unified = voxelizeMeshToUnified(mesh, 30)
    const mapped = mapUnifiedToPalette(unified, MARD_221_PALETTE, 'top25')
    const plan = splitUnifiedToAssembly(mapped, 'z')
    expect(mapped.metadata.geometryStatus).toBe('INFERRED')
    expect(bomConserved(mapped, plan)).toBe(true)
    expect(plan.bom.totalBeads).toBe(unified.metadata.voxelCount)
    expect(new Set(mapped.voxels.map((voxel) => voxel.colorId)).size).toBeLessThanOrEqual(25)
  })
})

describe('P7 exploded offsets', () => {
  it('keeps assembled parts unshifted and separates layers at full explode', () => {
    expect(explodedPartOffset(0, 6, 0, 'y')).toEqual({ x: 0, y: 0, z: 0 })
    expect(explodedPartOffset(5, 6, 0, 'y')).toEqual({ x: 0, y: 0, z: 0 })
    const low = explodedPartOffset(0, 6, 1, 'y')
    const high = explodedPartOffset(5, 6, 1, 'y')
    expect(low.y).toBeLessThan(0)
    expect(high.y).toBeGreaterThan(0)
    expect(high.y - low.y).toBeCloseTo(5 * 2.2, 5)
    const front = explodedPartOffset(0, 4, 0.5, 'z')
    const back = explodedPartOffset(3, 4, 0.5, 'z')
    expect(front.z).toBeLessThan(back.z)
    expect(front.x).toBe(0)
    expect(back.y).toBe(0)
  })
})
