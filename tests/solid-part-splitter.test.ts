import { describe, expect, it } from 'vitest'
import { splitUnifiedToAssembly } from '../src/mesh3d/panelSplit.ts'
import {
  chooseSliceAxis,
  fillEnclosedCavities,
  segmentSolidSubParts,
  solidPlanConserved,
  splitSolidSubParts,
} from '../src/mesh3d/solidPartSplitter.ts'
import type { UnifiedVoxel, UnifiedVoxelModel } from '../src/mesh3d/unifiedVoxel.ts'

function voxel(x: number, y: number, z: number, code: string, rgb: [number, number, number]): UnifiedVoxel {
  return { x, y, z, occupied: true, rgb, colorId: code, colorSource: 'fixture', status: 'INFERRED' }
}

function modelOf(voxels: UnifiedVoxel[], dimensions: [number, number, number]): UnifiedVoxelModel {
  return {
    metadata: {
      sourceType: 'fixture',
      dimensions,
      voxelCount: voxels.length,
      pitch: 1,
      geometryStatus: 'INFERRED',
    },
    voxels,
  }
}

function solidBox(
  origin: [number, number, number],
  size: [number, number, number],
  code: string,
  rgb: [number, number, number],
): UnifiedVoxel[] {
  const voxels: UnifiedVoxel[] = []
  for (let z = 0; z < size[2]; z++) {
    for (let y = 0; y < size[1]; y++) {
      for (let x = 0; x < size[0]; x++) {
        voxels.push(voxel(origin[0] + x, origin[1] + y, origin[2] + z, code, rgb))
      }
    }
  }
  return voxels
}

function shellBox(size: number, code: string, rgb: [number, number, number]): UnifiedVoxel[] {
  const voxels: UnifiedVoxel[] = []
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const surface = x === 0 || y === 0 || z === 0 || x === size - 1 || y === size - 1 || z === size - 1
        if (surface) voxels.push(voxel(x, y, z, code, rgb))
      }
    }
  }
  return voxels
}

describe('solid sub-part segmentation', () => {
  it('assigns every voxel to exactly one solid sub-part and merges tiny color fragments', () => {
    const voxels = solidBox([0, 0, 0], [4, 4, 4], 'A14', [209, 50, 44])
    voxels[0] = voxel(0, 0, 0, 'B5', [58, 126, 190])
    const model = modelOf(voxels, [4, 4, 4])
    const owner = segmentSolidSubParts(model, 4)
    expect(owner.size).toBe(64)
    expect(new Set(owner.values()).size).toBe(1)
  })

  it('splits two disconnected solids and two large touching color regions', () => {
    const left = solidBox([0, 0, 0], [3, 3, 3], 'A14', [209, 50, 44])
    const right = solidBox([5, 0, 0], [3, 3, 3], 'B5', [58, 126, 190])
    const disconnected = splitSolidSubParts(modelOf([...left, ...right], [8, 3, 3]), { minFragmentBeads: 4 })
    expect(disconnected.subPartCount).toBe(2)
    expect(disconnected.conserved).toBe(true)

    const body = [
      ...solidBox([0, 0, 0], [3, 4, 3], 'A14', [209, 50, 44]),
      ...solidBox([3, 0, 0], [3, 4, 3], 'B5', [58, 126, 190]),
    ]
    const colored = splitSolidSubParts(modelOf(body, [6, 4, 3]), { minFragmentBeads: 6 })
    expect(colored.subPartCount).toBe(2)
    expect(colored.plan.connectors?.length).toBe(1)
    expect(colored.plan.connectors?.[0].pins.length).toBeGreaterThan(0)
    expect(colored.conserved).toBe(true)
  })
})

describe('solid fill and per-part slicing', () => {
  it('merges a colored shell with its filled core so plates are solid sheets, not rings', () => {
    const voxels: UnifiedVoxel[] = []
    for (let z = 0; z < 5; z++) {
      for (let y = 0; y < 5; y++) {
        for (let x = 0; x < 5; x++) {
          const surface = x === 0 || y === 0 || z === 0 || x === 4 || y === 4 || z === 4
          voxels.push(surface ? voxel(x, y, z, 'B5', [58, 126, 190]) : voxel(x, y, z, 'A14', [209, 50, 44]))
        }
      }
    }
    const shell = modelOf(voxels, [5, 5, 5])
    const split = splitSolidSubParts(shell, { hollow: false, axis: 'y', minFragmentBeads: 4 })
    expect(split.model.metadata.voxelCount).toBe(125)
    expect(split.subPartCount).toBe(1)
    const mid = split.plan.parts.find((part) => part.layerIndex === 2)
    expect(mid?.beadCount).toBe(25)
    expect(mid?.grid.flat().every((code) => code !== null)).toBe(true)
    expect(split.conserved).toBe(true)
  })

  it('fills an enclosed cavity by default so mid-layer plates stay solid', () => {
    const shell = modelOf(shellBox(5, 'A14', [209, 50, 44]), [5, 5, 5])
    const filled = fillEnclosedCavities(shell)
    expect(filled.metadata.voxelCount).toBe(125)
    const solid = splitSolidSubParts(shell, { hollow: false, axis: 'y', minFragmentBeads: 4 })
    const mid = solid.plan.parts.find((part) => part.layerIndex === 2)
    expect(mid?.beadCount).toBe(25)
    expect(mid?.grid.flat().every((code) => code !== null)).toBe(true)
    expect(solid.plan.hollow).toBe(false)
    expect(solidPlanConserved(solid.model, solid.plan)).toBe(true)

    const hollow = splitSolidSubParts(shell, { hollow: true, axis: 'y', minFragmentBeads: 4 })
    const hollowMid = hollow.plan.parts.find((part) => part.layerIndex === 2)
    expect(hollowMid?.beadCount).toBe(16)
    expect(hollow.model.metadata.voxelCount).toBe(shell.metadata.voxelCount)
  })

  it('auto-selects the long axis of a tower and honors an explicit axis override', () => {
    const tower = solidBox([0, 0, 0], [2, 8, 2], 'A14', [209, 50, 44])
    expect(chooseSliceAxis(tower, 'auto')).toBe('y')
    expect(chooseSliceAxis(tower, 'x')).toBe('x')
    const split = splitSolidSubParts(modelOf(tower, [2, 8, 2]), { axis: 'auto', minFragmentBeads: 4 })
    expect(split.plan.subParts?.[0].axis).toBe('y')
    expect(split.plateCount).toBe(8)
    expect(split.plan.parts.every((part) => part.beadCount === 4)).toBe(true)
    expect(split.conserved).toBe(true)
  })

  it('keeps bead conservation and exact coordinate round-trip across plates', () => {
    const model = modelOf(solidBox([0, 0, 0], [4, 4, 4], 'A14', [209, 50, 44]), [4, 4, 4])
    const split = splitSolidSubParts(model, { axis: 'z', minFragmentBeads: 4 })
    expect(split.plan.mode).toBe('solid')
    expect(split.plan.bom.totalBeads).toBe(64)
    expect(split.plan.parts.reduce((sum, part) => sum + part.beadCount, 0)).toBe(64)
    expect(solidPlanConserved(split.model, split.plan)).toBe(true)
    const keys = new Set(split.plan.parts.flatMap((part) => part.cells.map((cell) => `${cell.x},${cell.y},${cell.z}:${cell.code}`)))
    expect(keys.size).toBe(64)
    const layered = splitUnifiedToAssembly(model, 'y')
    expect(layered.parts).toHaveLength(4)
  })
})
