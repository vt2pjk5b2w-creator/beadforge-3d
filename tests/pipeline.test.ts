import { describe, expect, it } from 'vitest'
import { sampleAsymmetricRobot, sampleChibiFigurine } from '../src/inference/samples.ts'
import { runPipeline } from '../src/manufacturing/pipeline.ts'
import { verifyCompleteness } from '../src/manufacturing/completeness.ts'
import { extractForegroundMask } from '../src/image/mask.ts'

describe('volume slicing and both build modes', () => {
  it('Mode A emits numbered layer plates, accessories or supports, and reconciles BOM', () => {
    const raster = sampleChibiFigurine()
    const result = runPipeline({
      raster,
      mask: extractForegroundMask(raster),
      params: { mode: 'A', layerCount: 4, gridWidth: 28, splitAccessories: true, stackAxis: 'depth' },
    })
    const layers = result.parts.filter((p) => p.type === 'layer-plate')
    expect(layers.length).toBeGreaterThanOrEqual(2)
    expect(result.parts.every((p) => /^P\d+$/.test(p.id))).toBe(true)
    expect(new Set(result.parts.map((p) => p.id)).size).toBe(result.parts.length)
    expect(result.parts.some((p) => p.type === 'bottom-support' || p.type === 'positioning-peg')).toBe(true)
    expect(result.report.integrityPassed).toBe(true)
    expect(result.bom.modelBeads).toBe(result.parts.filter((p) => !p.calibration).reduce((s, p) => s + p.beadCount, 0))
  })

  it('Mode A height slicing still produces stacked plates', () => {
    const raster = sampleChibiFigurine()
    const result = runPipeline({
      raster,
      mask: extractForegroundMask(raster),
      params: { mode: 'A', layerCount: 5, stackAxis: 'height', splitAccessories: false },
    })
    expect(result.parts.filter((p) => p.type === 'layer-plate').length).toBeGreaterThanOrEqual(2)
  })

  it('Mode B emits distinct front and back plates plus a slotted base', () => {
    const raster = sampleAsymmetricRobot()
    const result = runPipeline({
      raster,
      mask: extractForegroundMask(raster),
      params: { mode: 'B', gridWidth: 28, boardThicknessMm: 1.7, jointType: 'single', includeCalibration: true },
    })
    const front = result.parts.find((p) => p.type === 'front-plate')
    const back = result.parts.find((p) => p.type === 'back-plate')
    const base = result.parts.find((p) => p.type === 'base-plate')
    expect(front).toBeTruthy()
    expect(back).toBeTruthy()
    expect(base).toBeTruthy()
    expect(front!.id).not.toBe(back!.id)
    expect(JSON.stringify(front!.grid)).not.toBe(JSON.stringify(back!.grid))
    expect(result.slot?.unverified).toBe(true)
    expect(result.parts.some((p) => p.calibration)).toBe(true)
    expect(result.bom.calibrationBeads).toBeGreaterThan(0)
    expect(result.report.integrityPassed).toBe(true)
  })

  it('five-step completeness only marks complete after every required part is exported', () => {
    const raster = sampleChibiFigurine()
    const result = runPipeline({ raster, mask: extractForegroundMask(raster), params: { mode: 'A' } })
    const before = verifyCompleteness(result.parts, result.bom, null, result.quality, result.assembled, result.report.validation)
    expect(before.complete).toBe(false)
    expect(before.exportVerified).toBe(false)
    expect(before.exportInclusion.every((c) => c.ok)).toBe(false)
    expect(before.blueprintCoverage).toBe(1)
    const ids = result.parts.filter((p) => p.required).map((p) => p.id)
    const after = verifyCompleteness(result.parts, result.bom, ids, result.quality, result.assembled, result.report.validation)
    expect(after.exportCoverage).toBe(1)
    expect(after.complete).toBe(true)
    const missing = verifyCompleteness(result.parts, result.bom, ids.slice(1), result.quality, result.assembled, result.report.validation)
    expect(missing.complete).toBe(false)
    expect(missing.exportCoverage).toBeLessThan(1)
  })
})
