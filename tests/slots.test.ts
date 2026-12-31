import { describe, expect, it } from 'vitest'
import { computeSlotSpec } from '../src/manufacturing/slots.ts'

describe('whole-bead slot math', () => {
  it('uses measured board thickness rather than a hardcoded 2mm assumption in the formula', () => {
    const thin = computeSlotSpec({ gridPitchMm: 5, boardThicknessMm: 1.4, jointType: 'single', clearanceMm: 0.3 })
    const thick = computeSlotSpec({ gridPitchMm: 5, boardThicknessMm: 3.2, jointType: 'single', clearanceMm: 0.3 })
    expect(thin.singlePanelThicknessMm).toBe(1.4)
    expect(thick.singlePanelThicknessMm).toBe(3.2)
    expect(thin.slotWidthCells).toBe(1)
    expect(thick.tongueActualThicknessMm).toBe(3.2)
  })

  it('widens the slot for a double-layer tongue', () => {
    const single = computeSlotSpec({ gridPitchMm: 2.6, boardThicknessMm: 1.8, jointType: 'single', clearanceMm: 0.3 })
    const dbl = computeSlotSpec({ gridPitchMm: 2.6, boardThicknessMm: 1.8, jointType: 'double', clearanceMm: 0.3 })
    expect(dbl.tongueLayerCount).toBe(2)
    expect(dbl.slotWidthCells).toBeGreaterThanOrEqual(single.slotWidthCells)
    expect(dbl.unverified).toBe(true)
  })

  it('marks glue-assisted joints as adhesive and untested', () => {
    const glue = computeSlotSpec({ gridPitchMm: 5, boardThicknessMm: 2.1, jointType: 'glue', clearanceMm: 0.4 })
    expect(glue.fitType).toBe('adhesive-assisted')
    expect(glue.unverified).toBe(true)
  })
})
