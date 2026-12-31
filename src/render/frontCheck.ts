import type { Palette } from '../types/project.ts'

export function renderFrontComparison(
  expected: Array<string | null>,
  actual: Array<string | null>,
  mask: Uint8Array,
  width: number,
  height: number,
  palette: Palette,
  mismatchCount: number,
  lang: 'zh' | 'en' = 'zh',
): HTMLCanvasElement {
  const cell = Math.max(4, Math.min(10, Math.floor(520 / Math.max(width, height))))
  const gap = 24
  const canvas = document.createElement('canvas')
  canvas.width = 32 + width * cell * 2 + gap
  canvas.height = 64 + height * cell
  const ctx = canvas.getContext('2d')!
  const hexOf = new Map(palette.colors.map((color) => [color.code, color.hex]))
  ctx.fillStyle = '#f6f0e6'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#1d1916'
  ctx.font = '600 14px sans-serif'
  ctx.fillText(lang === 'zh' ? '正面量化原图' : 'Quantized front image', 16, 22)
  ctx.fillText(lang === 'zh' ? '回装正面投影' : 'Reassembled front projection', 16 + width * cell + gap, 22)
  ctx.font = '12px sans-serif'
  ctx.fillStyle = mismatchCount === 0 ? '#1d6b3a' : '#9e1f2a'
  ctx.fillText(
    lang === 'zh' ? `逐格差异 ${mismatchCount}` : `Cell mismatches ${mismatchCount}`,
    16,
    40,
  )

  const paint = (codes: Array<string | null>, ox: number) => {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x
        const code = mask[i] ? codes[i] : null
        ctx.fillStyle = code ? hexOf.get(code) ?? '#cccccc' : '#efe6d6'
        ctx.fillRect(ox + x * cell, 52 + y * cell, cell, cell)
      }
    }
  }
  paint(expected, 16)
  paint(actual, 16 + width * cell + gap)
  return canvas
}
