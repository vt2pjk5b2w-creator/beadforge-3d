import { z } from 'zod'
import type { Palette, PaletteColor } from '../types/project.ts'

const colorSchema = z.object({
  code: z.string().min(1),
  name: z.string().optional(),
  hex: z.string().min(3),
})

const jsonSchema = z.object({
  name: z.string().optional(),
  brand: z.string().optional(),
  colors: z.array(colorSchema).min(1),
})

function normalizeHex(hex: string): string {
  const raw = hex.trim().replace('#', '')
  if (!/^[0-9a-fA-F]{3}$|^[0-9a-fA-F]{6}$/.test(raw)) {
    throw new Error(`Invalid HEX: ${hex}`)
  }
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw
  return `#${full.toUpperCase()}`
}

function parseCsv(text: string): PaletteColor[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) throw new Error('Empty CSV')
  const header = lines[0].toLowerCase()
  const hasHeader = /code|hex|色号|颜色/.test(header)
  const rows = hasHeader ? lines.slice(1) : lines
  const colors: PaletteColor[] = []
  for (const row of rows) {
    const cols = row.split(/[,;\t]/).map((c) => c.trim().replace(/^"|"$/g, ''))
    if (cols.length < 2) continue
    let code = cols[0]
    let name = cols[1]
    let hex = cols[2] ?? cols[1]
    if (/^#?[0-9a-fA-F]{3,6}$/.test(cols[1]) && cols.length === 2) {
      hex = cols[1]
      name = cols[0]
    }
    if (!hex) continue
    colors.push({ code, name: name || code, hex: normalizeHex(hex) })
  }
  if (colors.length === 0) throw new Error('No colors parsed from CSV')
  return colors
}

export function importPaletteText(text: string, filename: string): Palette {
  const trimmed = text.trim()
  let colors: PaletteColor[]
  let name = filename.replace(/\.[^.]+$/, '')
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const parsed: unknown = JSON.parse(trimmed)
    if (Array.isArray(parsed)) {
      colors = z.array(colorSchema).parse(parsed).map((c) => ({
        code: c.code,
        name: c.name ?? c.code,
        hex: normalizeHex(c.hex),
      }))
    } else {
      const obj = jsonSchema.parse(parsed)
      name = obj.name ?? name
      colors = obj.colors.map((c) => ({
        code: c.code,
        name: c.name ?? c.code,
        hex: normalizeHex(c.hex),
      }))
    }
  } else {
    colors = parseCsv(trimmed)
  }
  return {
    id: `custom-${Date.now()}`,
    name,
    brand: 'custom',
    verification: 'unverified',
    provenance: 'USER_IMPORT',
    source: `User import: ${filename}. Supports Mard / Perler / Artkal / Hama style tables.`,
    license: 'User-supplied; redistribution rights remain with the original source.',
    colors,
  }
}
