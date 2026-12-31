import { describe, expect, it } from 'vitest'
import { createRaster } from '../src/image/raster.ts'
import { carveSilhouettes } from '../src/inference/silhouetteCarver.ts'
import { colorMultiView } from '../src/inference/multiViewColoring.ts'
import { runMultiViewPhoto } from '../src/inference/multiViewPipeline.ts'
import { applyInterlockingTeethToModel, beadsConserved, coordinatesRoundTrip } from '../src/mesh3d/interlockingTeeth.ts'
import { insertionPartsFromPlan, verifyLinearInsertion, verifyPlanInsertion } from '../src/mesh3d/insertionVerifier.ts'
import { splitUnifiedToAssembly } from '../src/mesh3d/panelSplit.ts'
import type { UnifiedVoxelModel } from '../src/mesh3d/unifiedVoxel.ts'
import { MARD_221_PALETTE } from '../src/palettes/mard221.ts'
import type { Raster } from '../src/types/project.ts'
import { voxelIndex } from '../src/types/project.ts'

function paintRect(
  raster: Raster,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: [number, number, number],
) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * raster.width + x) * 4
      raster.data[i] = rgb[0]
      raster.data[i + 1] = rgb[1]
      raster.data[i + 2] = rgb[2]
      raster.data[i + 3] = 255
    }
  }
}

function solidView(width: number, height: number, rgb: [number, number, number], fill?: (x: number, y: number) => boolean): Raster {
  const raster = createRaster(width, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (fill && !fill(x, y)) continue
      paintRect(raster, x, y, x + 1, y + 1, rgb)
    }
  }
  return raster
}

function maskFromFill(width: number, height: number, fill: (x: number, y: number) => boolean): Uint8Array {
  const mask = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) mask[y * width + x] = fill(x, y) ? 1 : 0
  }
  return mask
}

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
          colorId: 'A14',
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

function occupiedBox(width: number, height: number, depth: number): Uint8Array {
  const occupied = new Uint8Array(width * height * depth)
  occupied.fill(1)
  return occupied
}

describe('multi-view silhouette carving', () => {
  it('falls back when only the Front view is supplied', () => {
    const front = solidView(32, 32, [220, 40, 40])
    const result = carveSilhouettes({ front: { raster: front }, gridWidth: 16 })
    expect(result).toEqual({ mode: 'fallback', reason: 'front-only' })
  })

  it('intersects Front and Side silhouettes and carves voxels outside the side profile', () => {
    const front = solidView(32, 32, [220, 40, 40])
    const side = solidView(32, 32, [40, 80, 200], (x) => x < 16)
    const carved = carveSilhouettes({
      front: { raster: front, mask: maskFromFill(32, 32, () => true) },
      side: { raster: side, mask: maskFromFill(32, 32, (x) => x < 16) },
      gridWidth: 16,
    })
    expect(carved.mode).toBe('carved')
    if (carved.mode !== 'carved') return
    expect(carved.viewsUsed).toEqual(['front', 'side'])
    expect(carved.width).toBe(16)
    expect(carved.height).toBe(16)
    expect(carved.depth).toBe(16)
    expect(carved.voxelCount).toBeGreaterThan(0)
    expect(carved.voxelCount).toBeLessThan(16 * 16 * 16)
    let frontHalf = 0
    let backHalf = 0
    for (let z = 0; z < carved.depth; z++) {
      for (let y = 0; y < carved.height; y++) {
        for (let x = 0; x < carved.width; x++) {
          if (!carved.occupied[voxelIndex(x, y, z, carved.width, carved.height)]) continue
          if (z < 8) frontHalf++
          else backHalf++
        }
      }
    }
    expect(frontHalf).toBeGreaterThan(0)
    expect(backHalf).toBe(0)
  })

  it('carves with Front and Back masks by mirroring the back projection', () => {
    const frontMask = maskFromFill(16, 16, (x) => x < 12)
    const backMask = maskFromFill(16, 16, (x) => x < 12)
    const carved = carveSilhouettes({
      front: { mask: frontMask, width: 16, height: 16 },
      back: { mask: backMask, width: 16, height: 16 },
      gridWidth: 16,
    })
    expect(carved.mode).toBe('carved')
    if (carved.mode !== 'carved') return
    expect(carved.viewsUsed).toEqual(['front', 'back'])
    // Front keeps x<12. Back is mirrored, so back image x<12 keeps voxel x>3. Intersection is 4<=x<12.
    let kept = 0
    for (let z = 0; z < carved.depth; z++) {
      for (let y = 0; y < carved.height; y++) {
        for (let x = 0; x < carved.width; x++) {
          const on = carved.occupied[voxelIndex(x, y, z, carved.width, carved.height)] === 1
          if (x < 4 || x >= 12) expect(on).toBe(false)
          if (on) kept++
        }
      }
    }
    expect(kept).toBe(carved.voxelCount)
    expect(kept).toBeGreaterThan(0)
  })

  it('rejects an empty visual hull instead of reporting a vacuous pass', () => {
    const front = maskFromFill(16, 16, (x) => x < 4)
    const back = maskFromFill(16, 16, (x) => x < 4)
    expect(() =>
      runMultiViewPhoto({
        front: { raster: solidView(16, 16, [220, 40, 40], (x) => x < 4), mask: front },
        back: { raster: solidView(16, 16, [40, 80, 200], (x) => x < 4), mask: back },
        gridWidth: 16,
      }),
    ).toThrow(/no voxels/)
  })

  it('accepts binary foreground masks without rasters', () => {
    const carved = carveSilhouettes({
      front: { mask: maskFromFill(16, 16, () => true), width: 16, height: 16 },
      side: { mask: maskFromFill(16, 16, () => true), width: 16, height: 16 },
      gridWidth: 16,
    })
    expect(carved.mode).toBe('carved')
    if (carved.mode !== 'carved') return
    expect(carved.voxelCount).toBe(16 * 16 * 16)
  })
})

describe('multi-view projection and front-only edge wrap', () => {
  it('projects Side colors onto side-facing surface voxels by normal', () => {
    const width = 8
    const height = 8
    const depth = 8
    const front = solidView(width, height, [220, 36, 36])
    const side = solidView(depth, height, [36, 72, 220])
    const colored = colorMultiView({
      width,
      height,
      depth,
      occupied: occupiedBox(width, height, depth),
      front: { raster: front, mask: maskFromFill(width, height, () => true) },
      side: { raster: side, mask: maskFromFill(depth, height, () => true) },
      palette: MARD_221_PALETTE,
      colorCap: 'full',
    })
    const left = colored.voxels.find((voxel) => voxel.x === 0 && voxel.y === 4 && voxel.z === 4)
    const face = colored.voxels.find((voxel) => voxel.x === 4 && voxel.y === 4 && voxel.z === 0)
    expect(left).toBeTruthy()
    expect(face).toBeTruthy()
    expect(left!.rgb[2]).toBeGreaterThan(left!.rgb[0])
    expect(face!.rgb[0]).toBeGreaterThan(face!.rgb[2])
    expect(colored.voxels.every((voxel) => Boolean(voxel.colorId))).toBe(true)
    expect(MARD_221_PALETTE.provenance).toBe('COMMUNITY_REFERENCE')
  })

  it('wraps front silhouette boundary colors across depth instead of darkening inferred sides', () => {
    const width = 8
    const height = 8
    const depth = 6
    const front = solidView(width, height, [232, 196, 64])
    const colored = colorMultiView({
      width,
      height,
      depth,
      occupied: occupiedBox(width, height, depth),
      front: { raster: front, mask: maskFromFill(width, height, () => true) },
      palette: MARD_221_PALETTE,
      colorCap: 'top37',
    })
    const inferred = colored.voxels.filter((voxel) => voxel.z > 0)
    expect(inferred.length).toBeGreaterThan(0)
    for (const voxel of inferred) {
      const luma = 0.2126 * voxel.rgb[0] + 0.7152 * voxel.rgb[1] + 0.0722 * voxel.rgb[2]
      expect(luma).toBeGreaterThan(80)
      expect(voxel.rgb[0] + voxel.rgb[1] + voxel.rgb[2]).toBeGreaterThan(180)
    }
    const codes = new Set(colored.voxels.map((voxel) => voxel.colorId))
    expect(codes.size).toBeLessThanOrEqual(37)
  })
})

describe('interlocking teeth conservation and round-trip', () => {
  it('reassigns alternating tabs without losing beads or coordinates', () => {
    const model = cubeModel(6)
    const split = splitUnifiedToAssembly(model, 'y')
    const teeth = applyInterlockingTeethToModel(model, split, 2)
    expect(teeth.transferredBeads).toBeGreaterThan(0)
    expect(teeth.plan.bom.rodCount).toBe(0)
    expect(teeth.plan.bom.totalBeads).toBe(model.metadata.voxelCount)
    expect(teeth.plan.parts.reduce((sum, part) => sum + part.beadCount, 0)).toBe(model.metadata.voxelCount)
    expect(beadsConserved(model, teeth.plan)).toBe(true)
    expect(coordinatesRoundTrip(model, teeth.plan)).toBe(true)
    expect(teeth.roundTrip).toBe(true)
    expect(teeth.conserved).toBe(true)
    const moved = teeth.plan.parts.some((part) => part.cells.some((cell) => cell.y !== part.layerIndex))
    expect(moved).toBe(true)
  })

  it('keeps 1-bead teeth lossless as well', () => {
    const model = cubeModel(5)
    const split = splitUnifiedToAssembly(model, 'z')
    const teeth = applyInterlockingTeethToModel(model, split, 1)
    expect(teeth.toothWidth).toBe(1)
    expect(coordinatesRoundTrip(model, teeth.plan)).toBe(true)
    expect(teeth.plan.bom.totalBeads).toBe(125)
  })
})

describe('linear insertion verification', () => {
  it('verifies a stacked cube assembly as collision-free', () => {
    const model = cubeModel(4)
    const plan = splitUnifiedToAssembly(model, 'y')
    const report = verifyPlanInsertion(plan, model.metadata.dimensions)
    expect(report.passed).toBe(true)
    expect(report.summary).toBe('4/4 parts verified collision-free')
    expect(report.steps[0].base).toBe(true)
    expect(report.steps.slice(1).every((step) => step.ok && step.axis)).toBe(true)
  })

  it('does not treat an empty assembly as collision-free', () => {
    const report = verifyLinearInsertion([], [], [1, 1, 1])
    expect(report.passed).toBe(false)
    expect(report.summary).toBe('0 parts to verify')
  })

  it('detects a blocked center bead that cannot slide in along any axis', () => {
    const shell = []
    for (let z = 0; z < 3; z++) {
      for (let y = 0; y < 3; y++) {
        for (let x = 0; x < 3; x++) {
          if (x === 1 && y === 1 && z === 1) continue
          shell.push({ x, y, z })
        }
      }
    }
    const report = verifyLinearInsertion(
      [
        { id: 'P01', voxels: shell },
        { id: 'P02', voxels: [{ x: 1, y: 1, z: 1 }] },
      ],
      ['P01', 'P02'],
      [3, 3, 3],
    )
    expect(report.passed).toBe(false)
    expect(report.verifiedCount).toBe(1)
    expect(report.summary).toBe('1/2 parts verified collision-free')
    expect(report.steps[1].ok).toBe(false)
    expect(report.steps[1].blockedAxes).toEqual(['+x', '-x', '+y', '-y', '+z', '-z'])
  })

  it('still reports insertion after interlocking teeth', () => {
    const model = cubeModel(4)
    const split = splitUnifiedToAssembly(model, 'y')
    const teeth = applyInterlockingTeethToModel(model, split, 2)
    const report = verifyPlanInsertion(teeth.plan, model.metadata.dimensions)
    expect(insertionPartsFromPlan(teeth.plan).reduce((sum, part) => sum + part.voxels.length, 0)).toBe(64)
    expect(report.total).toBe(teeth.plan.parts.length)
    expect(report.summary).toMatch(/parts verified collision-free/)
  })
})

describe('multi-view photo orchestrator', () => {
  it('carves, colors, splits, and checks insertion when Side is supplied', () => {
    const front = solidView(24, 24, [210, 48, 42])
    const side = solidView(24, 24, [48, 92, 196])
    const result = runMultiViewPhoto({
      front: { raster: front },
      side: { raster: side },
      gridWidth: 16,
      palette: MARD_221_PALETTE,
      colorCap: 'top25',
    })
    expect('carved' in result).toBe(true)
    if (!('carved' in result)) return
    expect(result.carved.viewsUsed).toContain('side')
    expect(result.model.metadata.voxelCount).toBe(result.carved.voxelCount)
    expect(result.plan.bom.totalBeads).toBe(result.model.metadata.voxelCount)
    expect(result.insertion.summary).toMatch(/parts verified collision-free/)
    expect(new Set(result.model.voxels.map((voxel) => voxel.colorId)).size).toBeLessThanOrEqual(25)
  })
})
