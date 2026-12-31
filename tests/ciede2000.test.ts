import { describe, expect, it } from 'vitest'
import { ciede2000 } from '../src/color/ciede2000.ts'
import { rgbToLab } from '../src/color/lab.ts'
import { nearestColor, preparePalette } from '../src/color/quantize.ts'
import { STUDIO_PALETTE } from '../src/palettes/studio.ts'

describe('CIEDE2000', () => {
  it('returns 0 for identical colors', () => {
    const lab = rgbToLab(210, 40, 40)
    expect(ciede2000(lab, lab)).toBeCloseTo(0, 8)
  })

  it('matches published Sharma pair 1', () => {
    const d = ciede2000({ L: 50, a: 2.6772, b: -79.7751 }, { L: 50, a: 0, b: -82.7485 })
    expect(d).toBeCloseTo(2.0425, 3)
  })

  it('matches a red bead to the studio red family', () => {
    const palette = preparePalette(STUDIO_PALETTE)
    const match = nearestColor(209, 50, 44, palette)
    expect(match.color.code.startsWith('BF')).toBe(true)
    expect(match.deltaE).toBeLessThan(12)
  })
})
