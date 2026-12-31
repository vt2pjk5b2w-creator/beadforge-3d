import { faceRefineSheetNotes, type FaceRefinePlate } from '../manufacturing/faceRefine.ts'
import { drawBoldBeadGrid, drawLegendTable, legendEntries, legendTableHeight } from './mardBlueprint.ts'
import type { Palette, Part } from '../types/project.ts'

export interface BlueprintOptions {
  cell?: number
  title?: string
  lang?: 'zh' | 'en'
}

export function renderPartBlueprint(part: Part, palette: Palette, options: BlueprintOptions = {}): HTMLCanvasElement {
  const cell = options.cell ?? 22
  const lang = options.lang ?? 'zh'
  const padL = 36
  const padT = 78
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
  const title = options.title ?? `${part.id}  ${lang === 'zh' ? part.name : part.nameEn}`
  ctx.fillText(title, 12, 22, width - 108)
  ctx.font = '12px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  const orient =
    part.orientation === 'back'
      ? lang === 'zh'
        ? '观察方向：背面'
        : 'View: back'
      : part.orientation === 'top'
        ? lang === 'zh'
          ? '观察方向：上'
          : 'View: top'
        : lang === 'zh'
          ? '观察方向：正面'
          : 'View: front'
  ctx.fillText(
    `${orient}   ${part.width}×${part.height}   ${lang === 'zh' ? '豆数' : 'Beads'} ${part.beadCount}   列${part.pose.x}/行${part.pose.y}/Z${part.pose.z}   ${part.method}   ${part.unverified ? (lang === 'zh' ? '未验证' : 'Untested') : ''}`,
    12,
    40,
    Math.max(80, width - 24),
  )
  ctx.fillText(lang === 'zh' ? '5×5 粗线网格 · 格心色号' : '5×5 bold grid · centered color codes', 12, 58)

  drawBoldBeadGrid(ctx, part.grid, palette, gridLeft, padT, cell, {
    labels: cell >= 12,
    columnOrigin: part.originX ?? 0,
    rowOrigin: part.originY ?? 0,
  })

  for (const m of part.markers) {
    ctx.strokeStyle = m.kind === 'slot' ? '#1d4f8f' : m.kind === 'tab' ? '#9e1f2a' : '#b56a3a'
    ctx.lineWidth = 2
    ctx.strokeRect(gridLeft + m.x * cell + 1, padT + m.y * cell + 1, m.w * cell - 2, m.h * cell - 2)
    ctx.fillStyle = ctx.strokeStyle
    ctx.font = '10px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText(m.label, gridLeft + (m.x + m.w / 2) * cell, padT + m.y * cell - 2)
  }

  ctx.fillStyle = '#1d1916'
  ctx.beginPath()
  ctx.moveTo(width - 28, 18)
  ctx.lineTo(width - 12, 18)
  ctx.lineTo(width - 16, 14)
  ctx.moveTo(width - 12, 18)
  ctx.lineTo(width - 16, 22)
  ctx.strokeStyle = '#1d1916'
  ctx.stroke()
  ctx.font = '11px sans-serif'
  ctx.textAlign = 'left'
  ctx.fillText(lang === 'zh' ? '朝向 →' : 'Facing →', width - 78, 22)

  drawLegendTable(ctx, legend, 12, padT + gridH + 24, width - 24, lang)
  return canvas
}

function wrapCanvasText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = []
  let current = ''
  for (const char of text) {
    const next = current + char
    if (current && ctx.measureText(next).width > maxWidth) {
      lines.push(current)
      current = char
    } else {
      current = next
    }
  }
  if (current) lines.push(current)
  return lines
}

export function renderFaceRefineBlueprint(face: FaceRefinePlate, palette: Palette, lang: 'zh' | 'en' = 'zh'): HTMLCanvasElement {
  const cell = Math.max(10, Math.min(16, Math.floor(640 / Math.max(face.width, face.height, 1))))
  const padL = 36
  const padT = 78
  const legend = legendEntries(face.colorCounts, palette)
  const notes = faceRefineSheetNotes(face, lang)
  const gridW = face.width * cell
  const gridH = face.height * cell
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(720, padL + gridW + 20)
  const measure = canvas.getContext('2d')!
  measure.font = '12px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  const noteLines = notes.flatMap((note) => wrapCanvasText(measure, note, canvas.width - 24))
  canvas.height = padT + gridH + 28 + noteLines.length * 18 + legendTableHeight(legend.length)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f7f1e6'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#1d1916'
  ctx.font = '600 16px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  const refined = face.width === face.region.width * 2 && face.height === face.region.height * 2
  ctx.fillText(
    lang === 'zh'
      ? refined
        ? 'FACE  2× 迷你豆脸部细化'
        : 'FACE  迷你豆脸部区域'
      : refined
        ? 'FACE  2× mini-bead face refinement'
        : 'FACE  mini-bead face region',
    12,
    22,
  )
  ctx.font = '12px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillText(
    lang === 'zh'
      ? `${face.width}×${face.height} 迷你豆 · ${face.pitchMm} mm · 覆盖 ${face.parentPitchMm} mm 正面脸区 · 不新增色号 · ${face.beadCount} 豆`
      : `${face.width}×${face.height} mini beads · ${face.pitchMm} mm · covers the ${face.parentPitchMm} mm front-face region · no extra colors · ${face.beadCount} beads`,
    12,
    44,
  )
  drawBoldBeadGrid(ctx, face.grid, palette, padL, padT, cell, { labels: cell >= 11 })
  ctx.fillStyle = '#1d1916'
  ctx.font = '12px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  noteLines.forEach((note, index) => {
    ctx.fillText(note, 12, padT + gridH + 22 + index * 18)
  })
  drawLegendTable(ctx, legend, 12, padT + gridH + 24 + noteLines.length * 18, canvas.width - 24, lang)
  return canvas
}

export function renderPartsOverview(parts: Part[], palette: Palette, lang: 'zh' | 'en' = 'zh'): HTMLCanvasElement {
  const cols = 3
  const thumb = 140
  const rows = Math.ceil(parts.length / cols)
  const canvas = document.createElement('canvas')
  canvas.width = 48 + cols * (thumb + 24)
  canvas.height = 64 + rows * (thumb + 48)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f4eee3'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#1d1916'
  ctx.font = '700 20px sans-serif'
  ctx.fillText(lang === 'zh' ? '全零件总览图' : 'Parts overview', 20, 32)
  parts.forEach((part, i) => {
    const c = i % cols
    const r = Math.floor(i / cols)
    const x = 24 + c * (thumb + 24)
    const y = 52 + r * (thumb + 48)
    const bp = renderPartBlueprint(part, palette, { cell: Math.max(4, Math.floor(thumb / Math.max(part.width, part.height))), lang })
    ctx.drawImage(bp, x, y, thumb, thumb)
    ctx.fillStyle = '#1d1916'
    ctx.font = '12px sans-serif'
    ctx.fillText(`${part.id}  ${lang === 'zh' ? part.name : part.nameEn}`, x, y + thumb + 16)
    ctx.fillStyle = '#5c534a'
    ctx.fillText(`${part.width}×${part.height} · ${part.beadCount}`, x, y + thumb + 32)
  })
  return canvas
}
