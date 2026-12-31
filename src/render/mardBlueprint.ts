import { columnLabel } from '../manufacturing/grid.ts'
import type { Palette } from '../types/project.ts'

export const BOLD_GRID_STRIDE = 5

export interface LegendEntry {
  code: string
  name: string
  hex: string
  count: number
}

export function contrastInk(hex: string): string {
  const h = hex.replace('#', '')
  const r = Number.parseInt(h.slice(0, 2), 16)
  const g = Number.parseInt(h.slice(2, 4), 16)
  const b = Number.parseInt(h.slice(4, 6), 16)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150 ? '#1a1816' : '#f7f3ea'
}

export function isMajorGridLine(index: number, stride = BOLD_GRID_STRIDE): boolean {
  return index % stride === 0
}

export function gridLineWidth(index: number, stride = BOLD_GRID_STRIDE): number {
  return isMajorGridLine(index, stride) ? 2.4 : 0.8
}

export function legendEntries(colorCounts: Record<string, number>, palette: Palette): LegendEntry[] {
  const meta = new Map(palette.colors.map((color) => [color.code, color]))
  return Object.entries(colorCounts)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], undefined, { numeric: true }))
    .map(([code, count]) => {
      const color = meta.get(code)
      return {
        code,
        name: color?.name ?? code,
        hex: color?.hex ?? '#c4bcb0',
        count,
      }
    })
}

export function legendTableHeight(entryCount: number, columns = 4): number {
  const rows = Math.max(1, Math.ceil(entryCount / columns))
  return 36 + rows * 22
}

export function drawBoldBeadGrid(
  ctx: CanvasRenderingContext2D,
  grid: Array<Array<string | null>>,
  palette: Palette,
  originX: number,
  originY: number,
  cell: number,
  options: {
    labels?: boolean
    holes?: Set<string>
    pins?: Set<string>
    columnOrigin?: number
    rowOrigin?: number
    fade?: number
  } = {},
): void {
  const height = grid.length
  const width = grid[0]?.length ?? 0
  const hexOf = new Map(palette.colors.map((color) => [color.code, color.hex]))
  const labels = options.labels ?? cell >= 12
  const fade = options.fade ?? 1
  ctx.save()
  ctx.globalAlpha = fade
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const code = grid[y]?.[x] ?? null
      const px = originX + x * cell
      const py = originY + y * cell
      ctx.fillStyle = code ? hexOf.get(code) ?? '#c4bcb0' : '#efe6d6'
      ctx.fillRect(px, py, cell, cell)
      if (code && labels) {
        ctx.fillStyle = contrastInk(hexOf.get(code) ?? '#c4bcb0')
        ctx.font = `${Math.max(7, Math.floor(cell * (code.length > 2 ? 0.32 : 0.4)))}px ui-monospace, monospace`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(code, px + cell / 2, py + cell / 2)
      }
      if (options.holes?.has(`${x},${y}`)) {
        ctx.beginPath()
        ctx.strokeStyle = '#1d1916'
        ctx.lineWidth = 1.6
        ctx.arc(px + cell / 2, py + cell / 2, Math.max(2, cell * 0.22), 0, Math.PI * 2)
        ctx.stroke()
      }
      if (options.pins?.has(`${x},${y}`)) {
        ctx.strokeStyle = '#c4492c'
        ctx.lineWidth = 1.6
        ctx.strokeRect(px + cell * 0.28, py + cell * 0.28, cell * 0.44, cell * 0.44)
      }
    }
  }

  const columnOrigin = options.columnOrigin ?? 0
  const rowOrigin = options.rowOrigin ?? 0
  for (let x = 0; x <= width; x++) {
    const worldX = columnOrigin + x
    ctx.beginPath()
    ctx.strokeStyle = isMajorGridLine(worldX) ? '#1d1916' : '#8a7b68'
    ctx.lineWidth = gridLineWidth(worldX)
    ctx.moveTo(originX + x * cell, originY)
    ctx.lineTo(originX + x * cell, originY + height * cell)
    ctx.stroke()
  }
  for (let y = 0; y <= height; y++) {
    const worldY = rowOrigin + y
    ctx.beginPath()
    ctx.strokeStyle = isMajorGridLine(worldY) ? '#1d1916' : '#8a7b68'
    ctx.lineWidth = gridLineWidth(worldY)
    ctx.moveTo(originX, originY + y * cell)
    ctx.lineTo(originX + width * cell, originY + y * cell)
    ctx.stroke()
  }
  ctx.restore()

  if (cell >= 10) {
    ctx.fillStyle = '#5c534a'
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    for (let x = 0; x < width; x++) {
      ctx.fillText(columnLabel(columnOrigin + x), originX + x * cell + cell / 2, originY - 12)
    }
    for (let y = 0; y < height; y++) {
      ctx.fillText(String(rowOrigin + y + 1), originX - 16, originY + y * cell + cell / 2)
    }
  }
}

export function drawLegendTable(
  ctx: CanvasRenderingContext2D,
  entries: LegendEntry[],
  x: number,
  y: number,
  width: number,
  lang: 'zh' | 'en',
  title?: string,
): number {
  const columns = Math.max(1, Math.min(4, Math.floor(width / 150)))
  ctx.fillStyle = '#1d1916'
  ctx.font = '600 13px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(title ?? (lang === 'zh' ? '色号图例与豆数' : 'Color legend and bead counts'), x, y)
  const total = entries.reduce((sum, entry) => sum + entry.count, 0)
  ctx.font = '12px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillStyle = '#5c534a'
  ctx.fillText(lang === 'zh' ? `合计 ${total} 豆` : `Total ${total} beads`, x + 180, y)
  const colW = width / columns
  entries.forEach((entry, index) => {
    const col = index % columns
    const row = Math.floor(index / columns)
    const cx = x + col * colW
    const cy = y + 16 + row * 22
    ctx.fillStyle = entry.hex
    ctx.fillRect(cx, cy, 14, 14)
    ctx.strokeStyle = '#1d1916'
    ctx.lineWidth = 1
    ctx.strokeRect(cx + 0.5, cy + 0.5, 13, 13)
    ctx.fillStyle = contrastInk(entry.hex)
    ctx.font = '8px ui-monospace, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(entry.code, cx + 7, cy + 7)
    ctx.fillStyle = '#1d1916'
    ctx.font = '12px ui-monospace, monospace'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(`${entry.code}  ${entry.count}`, cx + 20, cy + 12)
  })
  return legendTableHeight(entries.length, columns)
}
