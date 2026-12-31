import { describe, expect, it } from 'vitest'
import { DEFAULT_PARAMS } from '../src/manufacturing/pipeline.ts'
import { benchmarkColoredCube } from '../src/mesh3d/benchmarks.ts'
import {
  BUILD_SIZE_PRESETS,
  DEFAULT_BUILD_BEADS,
  RECOMMENDED_ASSEMBLY,
  clampBuildBeads,
  longestEdgeCm,
  presetIdForBeads,
} from '../src/mesh3d/buildPresets.ts'
import { DEFAULT_MESH_PARAMS } from '../src/mesh3d/pipeline.ts'
import { bomConserved, splitUnifiedToAssembly } from '../src/mesh3d/panelSplit.ts'
import { voxelizeMeshToUnified } from '../src/mesh3d/unifiedVoxel.ts'
import {
  COMPACT_MAX_PLATES_PER_PAGE,
  COMPACT_MIN_PLATES_PER_PAGE,
  COMPACT_PDF_PAGE_LIMIT,
  choosePlatesPerPage,
  compactPageSlots,
  compactPdfPageCount,
  ironableToCompactPlate,
  packCompactPages,
} from '../src/render/compactPlateLayout.ts'

describe('compact buildable calibration', () => {
  it('defaults to the 28-bead compact preset and keeps larger sizes available', () => {
    expect(DEFAULT_BUILD_BEADS).toBe(28)
    expect(DEFAULT_MESH_PARAMS.longestEdgeBeads).toBe(28)
    expect(DEFAULT_PARAMS.gridWidth).toBe(28)
    expect(BUILD_SIZE_PRESETS[0]?.id).toBe('compact')
    expect(BUILD_SIZE_PRESETS[0]?.labelEn).toBe('Compact Buildable (28 beads, ~2.5k–4.8k beads)')
    expect(BUILD_SIZE_PRESETS.map((preset) => preset.beads)).toEqual([28, 32, 40, 48, 60])
    expect(presetIdForBeads(28)).toBe('compact')
    expect(presetIdForBeads(40)).toBe('large')
    expect(clampBuildBeads(28)).toBe(28)
    expect(clampBuildBeads(20)).toBe(24)
    expect(clampBuildBeads(72)).toBe(60)
    expect(longestEdgeCm(28)).toBeCloseTo(7.28, 5)
    expect(RECOMMENDED_ASSEMBLY.mode).toBe('layers')
    expect(RECOMMENDED_ASSEMBLY.jointMode).toBe('rods')
  })

  it('voxelizes at 28 beads, keeps 30 available, and packs primary-axis plates under 10 PDF pages', () => {
    const unified = voxelizeMeshToUnified(benchmarkColoredCube(), 28)
    expect(Math.max(...unified.metadata.dimensions)).toBe(28)
    expect(unified.metadata.voxelCount).toBeGreaterThan(0)
    const stillThirty = voxelizeMeshToUnified(benchmarkColoredCube(), 30)
    expect(Math.max(...stillThirty.metadata.dimensions)).toBe(30)
    const plan = splitUnifiedToAssembly(unified, 'y')
    expect(bomConserved(unified, plan)).toBe(true)
    expect(plan.bom.rodCount).toBeGreaterThan(0)
    const plates = plan.parts.map(ironableToCompactPlate)
    const perPage = choosePlatesPerPage(plates)
    expect(perPage).toBeGreaterThanOrEqual(COMPACT_MIN_PLATES_PER_PAGE)
    expect(perPage).toBeLessThanOrEqual(COMPACT_MAX_PLATES_PER_PAGE)
    const pages = packCompactPages(plates, perPage)
    expect(pages.every((page) => page.length <= COMPACT_MAX_PLATES_PER_PAGE)).toBe(true)
    expect(pages.flat()).toHaveLength(plates.length)
    expect(compactPdfPageCount(plates.length, perPage)).toBeLessThanOrEqual(COMPACT_PDF_PAGE_LIMIT)
    expect(compactPdfPageCount(33, 6)).toBeLessThanOrEqual(COMPACT_PDF_PAGE_LIMIT)
    const slots = compactPageSlots(6, 6)
    expect(slots).toHaveLength(6)
    for (let i = 0; i < slots.length; i++) {
      for (let j = i + 1; j < slots.length; j++) {
        const a = slots[i]!
        const b = slots[j]!
        const overlap = a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
        expect(overlap).toBe(false)
      }
    }
  }, 60000)
})
