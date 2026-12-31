import { describe, expect, it } from 'vitest'
import { sampleChibiFigurine } from '../src/inference/samples.ts'
import { extractForegroundMask } from '../src/image/mask.ts'
import { runPipeline } from '../src/manufacturing/pipeline.ts'
import { isConnected } from '../src/manufacturing/connectivity.ts'
import { lowestFootRow, placePart, reassemble } from '../src/manufacturing/assembly3d.ts'
import { assemblySteps } from '../src/render/assembly.ts'
import { completenessText } from '../src/export/files.ts'

function figurine() {
  const raster = sampleChibiFigurine()
  return runPipeline({
    raster,
    mask: extractForegroundMask(raster),
    params: { mode: 'A', layerCount: 4, gridWidth: 28, splitAccessories: true, stackAxis: 'depth' },
  })
}

describe('mode A mating, base placement, and 3D reassembly', () => {
  it('cuts connected peg holes and drops auxiliaries that only weaken the layers', () => {
    const result = figurine()
    const layers = result.parts.filter((part) => part.type === 'layer-plate')
    const peg = result.parts.find((part) => part.type === 'positioning-peg')
    const stops = result.parts.filter((part) => part.type === 'side-stop')
    const brace = result.parts.find((part) => part.type === 'internal-brace')
    expect(peg).toBeTruthy()
    expect(peg!.grid.flat().every((cell) => cell)).toBe(true)
    expect(peg!.beadCount).toBeGreaterThanOrEqual(1)
    expect(peg!.thickness).toBe(Math.max(1, layers.length - 1))
    expect(stops).toHaveLength(0)
    expect(brace).toBeUndefined()
    expect(new Set(result.parts.map((part) => part.id)).size).toBe(result.parts.length)
    expect(result.parts.some((part) => part.type === 'bottom-support' && part.name === '底部支撑座')).toBe(true)

    const occupied = (part: NonNullable<typeof peg>) => {
      const cells: string[] = []
      for (let y = 0; y < part.height; y++) {
        for (let x = 0; x < part.width; x++) {
          if (part.grid[y][x]) cells.push(`${(part.originX ?? 0) + x},${(part.originY ?? 0) + y}`)
        }
      }
      return cells.sort()
    }
    const holes = (layer: (typeof layers)[number], label: string) => {
      const marker = layer.markers.find((item) => item.label === label)
      expect(marker).toBeTruthy()
      const cells: string[] = []
      for (let y = marker!.y; y < marker!.y + marker!.h; y++) {
        for (let x = marker!.x; x < marker!.x + marker!.w; x++) {
          expect(layer.grid[y][x]).toBeNull()
          cells.push(`${(layer.originX ?? 0) + x},${(layer.originY ?? 0) + y}`)
        }
      }
      return cells.sort()
    }

    const front = layers[layers.length - 1]
    for (const layer of layers) {
      expect(isConnected(layer.grid)).toBe(true)
      expect(layer.markers.some((marker) => marker.label === 'L' || marker.label === 'R' || marker.label === 'BRACE')).toBe(false)
      if (layer.id === front.id) {
        const marker = layer.markers.find((item) => item.label === 'PEG')
        expect(marker).toBeTruthy()
        for (let y = marker!.y; y < marker!.y + marker!.h; y++) {
          for (let x = marker!.x; x < marker!.x + marker!.w; x++) expect(layer.grid[y][x]).toBeTruthy()
        }
      } else {
        expect(holes(layer, 'PEG')).toEqual(occupied(peg!))
      }
    }
  })

  it('reassembles every blueprint with no collisions and seats the base under the feet', () => {
    const result = figurine()
    const rebuilt = reassemble(result.parts, result.assembled)
    expect(rebuilt.collisions).toEqual([])
    expect(rebuilt.floating).toEqual([])
    expect(rebuilt.duplicates).toBe(0)
    expect(rebuilt.unionMatch).toBe(true)
    expect(rebuilt.model.beadCount).toBe(result.assembled.beadCount)
    expect(rebuilt.ok).toBe(true)
    expect(result.report.reassemblyPassed).toBe(true)
    expect(result.report.assembly.every((item) => item.ok)).toBe(true)
    expect(result.report.assemblyParts.every((item) => item.ok && item.neighbors.length > 0 && item.collisions === 0)).toBe(true)

    const base = result.parts.find((part) => part.type === 'bottom-support')
    const foot = lowestFootRow(result.parts)
    expect(base).toBeTruthy()
    expect(foot).not.toBeNull()
    const baseBeads = placePart(base!)
    expect(baseBeads.length).toBeGreaterThan(0)
    expect(Math.min(...baseBeads.map((bead) => bead.y))).toBeGreaterThan(foot!)
    expect(baseBeads.every((bead) => bead.y > foot!)).toBe(true)
    expect(base!.markers.some((marker) => marker.kind === 'slot')).toBe(true)
    expect(result.parts.some((part) => part.type === 'layer-plate' && part.markers.some((marker) => marker.kind === 'tab'))).toBe(true)
    expect(rebuilt.cogInsideBase).toBe(true)
    expect(rebuilt.cog).toBeTruthy()
    expect(result.report.assembly.some((item) => item.id === 'cog' && item.ok)).toBe(true)
  })

  it('labels every assembly step with a target, coordinates, and attachment method', () => {
    const result = figurine()
    const steps = assemblySteps(result.parts, 'zh')
    expect(steps).toHaveLength(result.parts.length)
    for (const [index, part] of result.parts.entries()) {
      const step = steps[index]
      expect(part.connections.length).toBeGreaterThan(0)
      expect(step).toContain(part.id)
      expect(step).toContain('目标 ')
      expect(step).toContain('功能 ')
      expect(step).toMatch(/列-?\d+\/行-?\d+\/Z-?\d+/)
      expect(step).toMatch(/方式 (插接|卡槽|正面叠粘)/)
      for (const connection of part.connections) expect(step).toContain(connection.targetId)
    }
    const text = completenessText(result.report, 'zh')
    expect(text).toContain('未实物验证')
    expect(text).toContain('单图背面、侧面和厚度为估算，不是实测')
    expect(text).toContain('数字核验')
    expect(text).toContain('reassemblyPassed=true')
    expect(text).toContain('# assembly-parts')
    expect(text).toContain('重心投影')
    expect(result.report.physicalVerificationPending).toBe(true)
    expect(result.report.exportVerified).toBe(false)
    expect(result.report.complete).toBe(false)
  })
})
