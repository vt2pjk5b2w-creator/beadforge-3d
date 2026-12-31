import type { IronablePart } from '../mesh3d/panelSplit.ts'
import { drawBoldBeadGrid, legendEntries } from './mardBlueprint.ts'
import type { Palette, Part } from '../types/project.ts'

export const COMPACT_MIN_PLATES_PER_PAGE = 4
export const COMPACT_MAX_PLATES_PER_PAGE = 6
export const COMPACT_PDF_PAGE_LIMIT = 10
export const COMPACT_PAGE_WIDTH = 1240
export const COMPACT_PAGE_HEIGHT = 1754

export interface CompactPlate {
  id: string
  title: string
  width: number
  height: number
  grid: Array<Array<string | null>>
  beadCount: number
  holes: Array<{ x: number; y: number }>
  pins: Array<{ x: number; y: number }>
  colorCounts: Record<string, number>
}

export interface CompactSlot {
  index: number
  x: number
  y: number
  width: number
  height: number
}

export function ironableToCompactPlate(part: IronablePart): CompactPlate {
  return {
    id: part.id,
    title: `${part.id}  L${part.layerIndex + 1}  ${part.beadCount}`,
    width: part.width,
    height: part.height,
    grid: part.grid,
    beadCount: part.beadCount,
    holes: part.holes.map((hole) => ({ x: hole.x, y: hole.y })),
    pins: (part.pins ?? []).map((pin) => ({ x: pin.x, y: pin.y })),
    colorCounts: part.colorCounts,
  }
}

export function projectPartToCompactPlate(part: Part, lang: 'zh' | 'en' = 'zh'): CompactPlate {
  return {
    id: part.id,
    title: `${part.id}  ${lang === 'zh' ? part.name : part.nameEn}`,
    width: part.width,
    height: part.height,
    grid: part.grid,
    beadCount: part.beadCount,
    holes: [],
    pins: [],
    colorCounts: part.colorCounts,
  }
}

export function choosePlatesPerPage(plates: Array<{ width: number; height: number }>): number {
  const maxEdge = plates.reduce((max, plate) => Math.max(max, plate.width, plate.height), 1)
  if (maxEdge <= 30) return COMPACT_MAX_PLATES_PER_PAGE
  if (maxEdge <= 40) return 5
  return COMPACT_MIN_PLATES_PER_PAGE
}

export function clampPlatesPerPage(perPage: number): number {
  if (!Number.isFinite(perPage)) return COMPACT_MAX_PLATES_PER_PAGE
  return Math.max(COMPACT_MIN_PLATES_PER_PAGE, Math.min(COMPACT_MAX_PLATES_PER_PAGE, Math.round(perPage)))
}

export function packCompactPages<T>(items: T[], perPage: number): T[][] {
  const size = clampPlatesPerPage(perPage)
  const pages: T[][] = []
  for (let i = 0; i < items.length; i += size) pages.push(items.slice(i, i + size))
  return pages
}

export function compactPlatePageCount(plateCount: number, perPage: number): number {
  if (plateCount <= 0) return 0
  return Math.ceil(plateCount / clampPlatesPerPage(perPage))
}

export function compactPdfPageCount(plateCount: number, perPage: number, extraPages = 2): number {
  return extraPages + compactPlatePageCount(plateCount, perPage)
}

export function compactPageSlots(
  countOnPage: number,
  capacity = COMPACT_MAX_PLATES_PER_PAGE,
  pageWidth = COMPACT_PAGE_WIDTH,
  pageHeight = COMPACT_PAGE_HEIGHT,
): CompactSlot[] {
  const count = Math.max(0, Math.min(clampPlatesPerPage(capacity), countOnPage))
  const cols = 2
  const rows = Math.max(1, Math.ceil(clampPlatesPerPage(capacity) / cols))
  const padX = 28
  const padTop = 78
  const padBottom = 28
  const gap = 16
  const slotW = (pageWidth - padX * 2 - gap * (cols - 1)) / cols
  const slotH = (pageHeight - padTop - padBottom - gap * (rows - 1)) / rows
  const slots: CompactSlot[] = []
  for (let i = 0; i < count; i++) {
    const col = i % cols
    const row = Math.floor(i / cols)
    slots.push({
      index: i,
      x: padX + col * (slotW + gap),
      y: padTop + row * (slotH + gap),
      width: slotW,
      height: slotH,
    })
  }
  return slots
}

function drawPlate(
  ctx: CanvasRenderingContext2D,
  plate: CompactPlate,
  palette: Palette,
  slot: CompactSlot,
): void {
  ctx.fillStyle = '#fffaf1'
  ctx.strokeStyle = '#d7cbb8'
  ctx.lineWidth = 1
  ctx.fillRect(slot.x, slot.y, slot.width, slot.height)
  ctx.strokeRect(slot.x, slot.y, slot.width, slot.height)

  ctx.fillStyle = '#1d1916'
  ctx.font = '600 16px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.fillText(plate.title, slot.x + 10, slot.y + 22, slot.width - 20)
  const legend = legendEntries(plate.colorCounts, palette)
  ctx.font = '11px ui-monospace, monospace'
  ctx.fillStyle = '#5c534a'
  ctx.fillText(
    legend
      .slice(0, 8)
      .map((entry) => `${entry.code}:${entry.count}`)
      .join('  '),
    slot.x + 10,
    slot.y + 38,
    slot.width - 20,
  )

  const padL = 28
  const padT = 52
  const padR = 10
  const padB = 10
  const availW = Math.max(8, slot.width - padL - padR)
  const availH = Math.max(8, slot.height - padT - padB)
  const cell = Math.max(4, Math.min(18, Math.floor(Math.min(availW / Math.max(plate.width, 1), availH / Math.max(plate.height, 1)))))
  const gridW = plate.width * cell
  const gridH = plate.height * cell
  const gridLeft = slot.x + padL + Math.max(0, Math.floor((availW - gridW) / 2))
  const gridTop = slot.y + padT + Math.max(0, Math.floor((availH - gridH) / 2))
  drawBoldBeadGrid(ctx, plate.grid, palette, gridLeft, gridTop, cell, {
    labels: cell >= 11,
    holes: new Set(plate.holes.map((hole) => `${hole.x},${hole.y}`)),
    pins: new Set(plate.pins.map((pin) => `${pin.x},${pin.y}`)),
  })
}

export function renderCompactPlatePage(
  plates: CompactPlate[],
  palette: Palette,
  lang: 'zh' | 'en' = 'zh',
  options: { pageIndex?: number; pageCount?: number; platesPerPage?: number; title?: string } = {},
): HTMLCanvasElement {
  const platesPerPage = clampPlatesPerPage(options.platesPerPage ?? choosePlatesPerPage(plates))
  const canvas = document.createElement('canvas')
  canvas.width = COMPACT_PAGE_WIDTH
  canvas.height = COMPACT_PAGE_HEIGHT
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f7f1e6'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#1d1916'
  ctx.font = '600 22px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  const pageIndex = options.pageIndex ?? 0
  const pageCount = options.pageCount ?? 1
  const title = options.title ?? (lang === 'zh' ? '紧凑多板图纸' : 'Compact multi-plate sheet')
  ctx.fillText(`${title}  ${pageIndex + 1}/${pageCount}`, 28, 36)
  ctx.font = '13px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillStyle = '#5c534a'
  ctx.fillText(
    lang === 'zh'
      ? `每页 ${platesPerPage} 块可熨烫平板 · 几何与未观察颜色保持 INFERRED · 实物配合未验证`
      : `${platesPerPage} ironable plates per page · geometry and unobserved colors stay INFERRED · physical fit unverified`,
    28,
    58,
  )
  const slots = compactPageSlots(plates.length, platesPerPage)
  plates.forEach((plate, index) => {
    const slot = slots[index]
    if (slot) drawPlate(ctx, plate, palette, slot)
  })
  return canvas
}
