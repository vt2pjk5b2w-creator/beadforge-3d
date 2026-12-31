import type { IronablePart } from '../mesh3d/panelSplit.ts'
import { drawBoldBeadGrid, drawLegendTable, legendEntries, legendTableHeight } from './mardBlueprint.ts'
import type { Palette } from '../types/project.ts'

export function renderIronablePartDiagram(
  part: IronablePart,
  palette: Palette,
  lang: 'zh' | 'en' = 'zh',
): HTMLCanvasElement {
  const cell = Math.max(16, Math.min(28, Math.floor(520 / Math.max(part.width, part.height, 1))))
  const padL = 42
  const padT = 72
  const padR = 16
  const gridW = part.width * cell
  const gridH = part.height * cell
  const legend = legendEntries(part.colorCounts, palette)
  const width = Math.max(480, padL + gridW + padR)
  const height = padT + gridH + 28 + legendTableHeight(legend.length)
  const gridLeft = padL + Math.max(0, Math.floor((width - padL - padR - gridW) / 2))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f7f1e6'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#1d1916'
  ctx.font = '600 16px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillText(`${part.id}  L${part.layerIndex + 1}  ${part.beadCount} ${lang === 'zh' ? '豆' : 'beads'}`, 12, 22)
  ctx.font = '12px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillText(
    `${lang === 'zh' ? '几何' : 'geometry'}=${part.geometryStatus}  ${lang === 'zh' ? '颜色' : 'color'}=${part.colorStatus}  ${lang === 'zh' ? '孔位' : 'holes'}=${part.holes.length}  ${lang === 'zh' ? '5×5 粗线网格' : '5×5 bold grid'}  ${lang === 'zh' ? '实物未验证' : 'physical fit unverified'}`,
    12,
    42,
  )

  drawBoldBeadGrid(ctx, part.grid, palette, gridLeft, padT, cell, {
    labels: true,
    holes: new Set(part.holes.map((hole) => `${hole.x},${hole.y}`)),
    pins: new Set((part.pins ?? []).map((pin) => `${pin.x},${pin.y}`)),
    columnOrigin: part.originU,
    rowOrigin: part.originV,
  })
  drawLegendTable(ctx, legend, 12, padT + gridH + 24, width - 24, lang)
  return canvas
}
