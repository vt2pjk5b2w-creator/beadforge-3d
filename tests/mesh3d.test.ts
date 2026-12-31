import { describe, expect, it } from 'vitest'
import { benchmarkCantilever, benchmarkColoredCube, benchmarkHollowBox, benchmarkThinShell } from '../src/mesh3d/benchmarks.ts'
import { parseObj, parseStl } from '../src/mesh3d/importMesh.ts'
import { inspectMesh } from '../src/mesh3d/inspect.ts'
import { runMeshPipeline } from '../src/mesh3d/pipeline.ts'

describe('true 3D mesh slicing benchmarks', () => {
  it('voxelizes a closed colored cube and reassembles with zero deviation', () => {
    const model = benchmarkColoredCube()
    const health = inspectMesh(model)
    expect(health.closed).toBe(true)
    expect(health.boundaryEdges).toBe(0)
    const result = runMeshPipeline(model, { longestEdgeBeads: 16, verticalAxis: 'y', fillMode: 'solid' })
    expect(result.materialCount).toBe(16 * 16 * 16)
    expect(result.cavityCount).toBe(0)
    expect(result.layers).toHaveLength(16)
    expect(result.reassembly.missing).toEqual([])
    expect(result.reassembly.extra).toEqual([])
    expect(result.reassembly.duplicate).toEqual([])
    expect(result.reassembly.colorMismatch).toEqual([])
    expect(result.reassembly.bomMismatch).toBe(0)
    expect(result.reassembly.passed).toBe(true)
    expect(result.color.exactMatchClaimed).toBe(false)
    expect(result.engineeredVoxels).toEqual([])
  })

  it('keeps the internal cavity empty instead of filling the bounding box', () => {
    const result = runMeshPipeline(benchmarkHollowBox(), { longestEdgeBeads: 16, verticalAxis: 'y', fillMode: 'solid' })
    expect(result.health.closed).toBe(true)
    expect(result.cavityCount).toBeGreaterThan(0)
    expect(result.materialCount).toBeLessThan(16 * 16 * 16)
    expect(result.materialCount + result.cavityCount + result.exteriorCount).toBe(result.gridSize.x * result.gridSize.y * result.gridSize.z)
    const mid = Math.floor(result.gridSize.y / 2)
    const layer = result.layers[mid]
    const cx = Math.floor(layer.width / 2)
    const cy = Math.floor(layer.height / 2)
    expect(layer.grid[cy][cx]).toBeNull()
    expect(result.reassembly.passed).toBe(true)
  })

  it('keeps thin walls via triangle-voxel intersection and warns when thickness is under one bead', () => {
    const result = runMeshPipeline(benchmarkThinShell(), { longestEdgeBeads: 16, verticalAxis: 'y', fillMode: 'solid' })
    expect(result.materialCount).toBeGreaterThan(0)
    expect(result.cavityCount).toBeGreaterThan(0)
    expect(result.thinWallWarning).toBe(true)
    expect(result.thinWallDetail).toContain('薄壁')
    expect(result.reassembly.passed).toBe(true)
  })

  it('slices a cantilever faithfully and reports floating or unsupported beads', () => {
    const result = runMeshPipeline(benchmarkCantilever(), { longestEdgeBeads: 16, verticalAxis: 'y', fillMode: 'solid' })
    expect(result.reassembly.passed).toBe(true)
    expect(result.engineeredVoxels).toEqual([])
    expect(result.manufacturability.passed).toBe(false)
    expect(result.manufacturability.issues.some((issue) => issue.kind === 'unsupported-bead' || issue.kind === 'floating-layer' || issue.kind === 'low-contact')).toBe(true)
    const warnedLayers = new Set(result.manufacturability.issues.map((issue) => issue.layer))
    expect(warnedLayers.size).toBeGreaterThan(0)
  })

  it('refuses to silently solid-fill an open mesh and accepts an explicit shell mode', () => {
    const open = parseObj(['v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'f 1 2 3'].join('\n'), 'open.obj')
    expect(inspectMesh(open).closed).toBe(false)
    expect(() => runMeshPipeline(open, { longestEdgeBeads: 16, allowShellForOpenMesh: false, fillMode: 'solid' })).toThrow(/非封闭/)
    const shell = runMeshPipeline(open, { longestEdgeBeads: 16, allowShellForOpenMesh: true, fillMode: 'shell' })
    expect(shell.params.fillMode).toBe('shell')
    expect(shell.materialCount).toBeGreaterThan(0)
    expect(shell.materialCount).toBeLessThan(shell.gridSize.x * shell.gridSize.y * shell.gridSize.z)
  })

  it('parses a binary STL cube without inventing colors', () => {
    const model = benchmarkColoredCube()
    const buffer = new ArrayBuffer(84 + model.triangles.length * 50)
    const view = new DataView(buffer)
    view.setUint32(80, model.triangles.length, true)
    let offset = 84
    for (const triangle of model.triangles) {
      offset += 12
      for (const p of [triangle.a, triangle.b, triangle.c]) {
        view.setFloat32(offset, p.x, true)
        view.setFloat32(offset + 4, p.y, true)
        view.setFloat32(offset + 8, p.z, true)
        offset += 12
      }
      offset += 2
    }
    const parsed = parseStl(buffer, 'cube.stl')
    expect(parsed.triangles).toHaveLength(model.triangles.length)
    expect(parsed.colorSource).toBe('none')
    const result = runMeshPipeline(parsed, { longestEdgeBeads: 16 })
    expect(result.reassembly.passed).toBe(true)
  })
})
