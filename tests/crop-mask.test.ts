import { describe, expect, it } from 'vitest'
import { detectBlackBars } from '../src/image/crop.ts'
import { extractForegroundMask } from '../src/image/mask.ts'
import { createRaster } from '../src/image/raster.ts'
import { sampleChibiFigurine } from '../src/inference/samples.ts'

describe('screenshot crop and mask', () => {
  it('trims black phone-screenshot bars', () => {
    const r = createRaster(80, 160)
    for (let y = 0; y < 160; y++) {
      for (let x = 0; x < 80; x++) {
        const i = (y * 80 + x) * 4
        const bar = y < 24 || y > 130
        r.data[i] = bar ? 0 : 180
        r.data[i + 1] = bar ? 0 : 170
        r.data[i + 2] = bar ? 0 : 160
        r.data[i + 3] = 255
      }
    }
    const crop = detectBlackBars(r)
    expect(crop.y).toBeGreaterThanOrEqual(20)
    expect(crop.height).toBeLessThan(130)
  })

  it('trims phone chrome even when status-bar text breaks a pure black row', () => {
    const r = createRaster(90, 200)
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 90; x++) {
        const i = (y * 90 + x) * 4
        const chrome = y < 36 || y > 160
        const text = chrome && y > 8 && y < 16 && x > 10 && x < 28
        r.data[i] = text ? 240 : chrome ? 0 : 170
        r.data[i + 1] = text ? 240 : chrome ? 0 : 160
        r.data[i + 2] = text ? 240 : chrome ? 0 : 150
        r.data[i + 3] = 255
      }
    }
    const crop = detectBlackBars(r)
    expect(crop.y).toBeGreaterThanOrEqual(30)
    expect(crop.y + crop.height).toBeLessThanOrEqual(170)
  })

  it('does not treat transparent cutout margins as black screenshot bars', () => {
    const r = createRaster(80, 80)
    for (let y = 16; y < 64; y++) {
      for (let x = 16; x < 64; x++) {
        const i = (y * 80 + x) * 4
        r.data[i] = 220
        r.data[i + 1] = 48
        r.data[i + 2] = 42
        r.data[i + 3] = 255
      }
    }
    const crop = detectBlackBars(r)
    expect(crop).toEqual({ x: 0, y: 0, width: 80, height: 80 })
  })

  it('extracts a foreground mask from a sample figurine', () => {
    const sample = sampleChibiFigurine()
    const mask = extractForegroundMask(sample)
    const fg = mask.reduce((s, v) => s + v, 0)
    expect(fg).toBeGreaterThan(800)
    expect(fg).toBeLessThan(sample.width * sample.height * 0.85)
  })
})
