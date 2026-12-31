import { describe, expect, it } from 'vitest'
import { importPaletteText } from '../src/palettes/importPalette.ts'

describe('custom palette import', () => {
  it('imports Mard-style CSV', () => {
    const csv = '色号,名称,HEX\nM01,White,#F7F7F5\nM02,Red,#D1322C\n'
    const palette = importPaletteText(csv, 'mard-sample.csv')
    expect(palette.colors).toHaveLength(2)
    expect(palette.verification).toBe('unverified')
    expect(palette.colors[1].hex).toBe('#D1322C')
  })

  it('imports Perler-style JSON', () => {
    const json = JSON.stringify({ name: 'My Perler', colors: [{ code: 'P01', name: 'Black', hex: '#1A1816' }] })
    const palette = importPaletteText(json, 'perler.json')
    expect(palette.colors[0].code).toBe('P01')
  })
})
