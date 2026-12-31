import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { importMeshBytes } from '../src/mesh3d/importThree.ts'
import { normalizeMesh } from '../src/mesh3d/normalize.ts'
import { cubeGlbBuffer, cubeObjText, cubeStlBuffer } from '../src/mesh3d/p0Fixtures.ts'
import { assertUnifiedVoxelModel, importUnifiedVoxelJson, voxelizeMeshToUnified } from '../src/mesh3d/unifiedVoxel.ts'

describe('P0 mesh import and unified voxels', () => {
  it('imports GLB, STL, and OBJ through the Three.js loaders', async () => {
    const obj = await importMeshBytes('cube.obj', cubeObjText())
    const stl = await importMeshBytes('cube.stl', cubeStlBuffer())
    const glb = await importMeshBytes('cube.glb', cubeGlbBuffer())
    expect(obj.format).toBe('obj')
    expect(stl.format).toBe('stl')
    expect(glb.format).toBe('glb')
    expect(obj.triangles.length).toBeGreaterThan(0)
    expect(stl.triangles.length).toBeGreaterThan(0)
    expect(glb.triangles.length).toBeGreaterThan(0)
    expect(obj.colorSource).toBe('vertex')
    expect(stl.colorSource).toBe('none')
    expect(glb.colorSource).toBe('material')
  })

  it('normalizes imported meshes to a centered standing preview', async () => {
    const models = await Promise.all([
      importMeshBytes('cube.obj', cubeObjText()),
      importMeshBytes('cube.stl', cubeStlBuffer()),
      importMeshBytes('cube.glb', cubeGlbBuffer()),
    ])
    for (const model of models) {
      const normalized = normalizeMesh(model)
      expect(normalized.stats.faceCount).toBe(model.triangles.length)
      expect(normalized.stats.vertexCount).toBeGreaterThan(0)
      expect(normalized.normalizedBounds.min.y).toBeCloseTo(0, 5)
      expect(normalized.normalizedBounds.min.x + normalized.normalizedBounds.max.x).toBeCloseTo(0, 5)
      expect(normalized.normalizedBounds.min.z + normalized.normalizedBounds.max.z).toBeCloseTo(0, 5)
      const longest = Math.max(
        normalized.normalizedBounds.size.x,
        normalized.normalizedBounds.size.y,
        normalized.normalizedBounds.size.z,
      )
      expect(longest).toBeCloseTo(2, 5)
    }
  })

  it('voxelizes GLB, STL, and OBJ at a 30-60 resolution with coordinates inside [W, H, D]', async () => {
    const models = await Promise.all([
      importMeshBytes('cube.obj', cubeObjText()),
      importMeshBytes('cube.stl', cubeStlBuffer()),
      importMeshBytes('cube.glb', cubeGlbBuffer()),
    ])
    for (const model of models) {
      const unified = voxelizeMeshToUnified(model, 32)
      expect(unified.metadata.sourceType).toBe(model.format)
      expect(unified.metadata.dimensions[0]).toBe(32)
      expect(unified.metadata.dimensions[1]).toBe(32)
      expect(unified.metadata.dimensions[2]).toBe(32)
      expect(unified.metadata.voxelCount).toBe(unified.voxels.filter((voxel) => voxel.occupied).length)
      expect(unified.metadata.voxelCount).toBeGreaterThan(0)
      expect(unified.metadata.geometryStatus).toBe('INFERRED')
      expect(unified.metadata.pitch).toBeGreaterThan(0)
      for (const voxel of unified.voxels) {
        expect(voxel.x).toBeGreaterThanOrEqual(0)
        expect(voxel.y).toBeGreaterThanOrEqual(0)
        expect(voxel.z).toBeGreaterThanOrEqual(0)
        expect(voxel.x).toBeLessThan(unified.metadata.dimensions[0])
        expect(voxel.y).toBeLessThan(unified.metadata.dimensions[1])
        expect(voxel.z).toBeLessThan(unified.metadata.dimensions[2])
      }
      if (model.colorSource === 'none') {
        expect(unified.voxels.every((voxel) => voxel.status === 'INFERRED')).toBe(true)
      } else {
        expect(unified.voxels.some((voxel) => voxel.status === 'OBSERVED')).toBe(true)
        expect(unified.voxels.some((voxel) => voxel.status === 'INFERRED')).toBe(true)
      }
      assertUnifiedVoxelModel(unified)
    }
  }, 120000)

  it('keeps STL voxels inferred when the mesh has no color', async () => {
    const model = await importMeshBytes('cube.stl', cubeStlBuffer())
    const unified = voxelizeMeshToUnified(model, 30)
    expect(unified.voxels.every((voxel) => voxel.status === 'INFERRED')).toBe(true)
    expect(unified.metadata.geometryStatus).toBe('INFERRED')
  })

  it('imports a unified voxel JSON and an estimation voxel model without upgrading inferred labels', () => {
    const unified = importUnifiedVoxelJson({
      metadata: {
        sourceType: 'voxel-json',
        dimensions: [2, 2, 2],
        voxelCount: 2,
        pitch: 1,
        geometryStatus: 'INFERRED',
      },
      voxels: [
        { x: 0, y: 0, z: 0, occupied: true, rgb: [200, 40, 40], colorSource: 'material', status: 'OBSERVED' },
        { x: 1, y: 0, z: 1, occupied: true, rgb: [40, 40, 40], colorSource: 'inferred-nearest', status: 'OBSERVED' },
      ],
    })
    expect(unified.voxels[1].status).toBe('INFERRED')
    expect(() =>
      importUnifiedVoxelJson({
        metadata: { sourceType: 'voxel-json', dimensions: [1, 1, 1], voxelCount: 1, pitch: 1, geometryStatus: 'INFERRED' },
        voxels: [{ x: 2, y: 0, z: 0, occupied: true, rgb: [1, 2, 3], colorSource: 'imported', status: 'INFERRED' }],
      }),
    ).toThrow(/outside/)

    const estimation = importUnifiedVoxelJson({
      gridWidth: 2,
      gridHeight: 2,
      depth: 2,
      palette: [{ code: 'BF10', hex: '#D1322C' }],
      voxels: [
        { x: 0, y: 0, z: 1, colorId: 'BF10', source: 'OBSERVED' },
        { x: 0, y: 0, z: 0, colorId: 'BF10', source: 'INFERRED' },
      ],
    })
    expect(estimation.metadata.geometryStatus).toBe('INFERRED')
    expect(estimation.voxels.find((voxel) => voxel.z === 1)?.status).toBe('OBSERVED')
    expect(estimation.voxels.find((voxel) => voxel.z === 0)?.status).toBe('INFERRED')
  })

  it('does not change the locked Phase 2A 50% and Phase 2B 5x5 estimation settings', () => {
    const run = readFileSync('scripts/run_estimation.py', 'utf8')
    const voxel = readFileSync('scripts/estimation_voxel.ts', 'utf8')
    expect(run).toContain('"coverageThreshold": 0.5')
    expect(run).toContain('"samplingMethod": "5x5"')
    expect(run).toContain('SCALE = 0.892')
    expect(voxel).toContain("meta.samplingMethod ?? '5x5'")
    expect(voxel).toContain('meta.coverageThreshold ?? 0.5')
  })
})
