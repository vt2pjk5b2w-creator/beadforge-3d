import { columnLabel } from '../manufacturing/grid.ts'
import type { FaceRefinePlate } from '../manufacturing/faceRefine.ts'
import type { IronablePart } from '../mesh3d/panelSplit.ts'
import { drawBoldBeadGrid, legendEntries, drawLegendTable } from './mardBlueprint.ts'
import type { Palette, Part } from '../types/project.ts'

export interface OverlayAlignment {
  pieceId: string
  underlayId: string
  leftColumn: number
  topRow: number
  startX: number
  startY: number
  pieceWidth: number
  pieceHeight: number
  underlayWidth: number
  underlayHeight: number
  underlayOriginX: number
  underlayOriginY: number
}

function partOrigin(part: Part): { originX: number; originY: number } {
  return { originX: part.originX ?? part.pose?.x ?? 0, originY: part.originY ?? part.pose?.y ?? 0 }
}

export function isSmallerThan(piece: { width: number; height: number }, underlay: { width: number; height: number }): boolean {
  return piece.width < underlay.width || piece.height < underlay.height
}

export function overlayOffset(
  piece: { id: string; width: number; height: number; originX: number; originY: number },
  underlay: { id: string; width: number; height: number; originX: number; originY: number },
): OverlayAlignment {
  return {
    pieceId: piece.id,
    underlayId: underlay.id,
    leftColumn: piece.originX - underlay.originX + 1,
    topRow: piece.originY - underlay.originY + 1,
    startX: piece.originX - underlay.originX,
    startY: piece.originY - underlay.originY,
    pieceWidth: piece.width,
    pieceHeight: piece.height,
    underlayWidth: underlay.width,
    underlayHeight: underlay.height,
    underlayOriginX: underlay.originX,
    underlayOriginY: underlay.originY,
  }
}

function underlayFor(part: Part, parts: Part[]): Part | null {
  const targetId = part.connections[0]?.targetId
  const target = targetId ? parts.find((item) => item.id === targetId) : null
  if (target) return target
  const origin = partOrigin(part)
  const candidates = parts.filter((item) => {
    if (item.id === part.id || item.calibration) return false
    const other = partOrigin(item)
    return (
      origin.originX >= other.originX &&
      origin.originY >= other.originY &&
      origin.originX + part.width <= other.originX + item.width &&
      origin.originY + part.height <= other.originY + item.height &&
      isSmallerThan(part, item)
    )
  })
  return candidates.sort((a, b) => a.width * a.height - b.width * b.height)[0] ?? null
}

function isOuterOrGlued(part: Part): boolean {
  if (part.overlay || part.type === 'accessory' || part.type === 'front-plate') return true
  return part.connections.some((connection) => connection.type === 'glue')
}

function fitsOnUnderlay(alignment: OverlayAlignment): boolean {
  return (
    alignment.startX >= 0 &&
    alignment.startY >= 0 &&
    alignment.leftColumn >= 1 &&
    alignment.topRow >= 1 &&
    alignment.startX + alignment.pieceWidth <= alignment.underlayWidth &&
    alignment.startY + alignment.pieceHeight <= alignment.underlayHeight
  )
}

export function collectOverlayAlignments(parts: Part[], face?: FaceRefinePlate | null): OverlayAlignment[] {
  const charts: OverlayAlignment[] = []
  for (const part of parts) {
    if (part.calibration || !isOuterOrGlued(part)) continue
    const underlay = underlayFor(part, parts)
    if (!underlay || !isSmallerThan(part, underlay)) continue
    const alignment = overlayOffset(
      { id: part.id, width: part.width, height: part.height, ...partOrigin(part) },
      { id: underlay.id, width: underlay.width, height: underlay.height, ...partOrigin(underlay) },
    )
    if (fitsOnUnderlay(alignment)) charts.push(alignment)
  }
  if (face) {
    const parent = parts.find((part) => part.id === face.parentPartId) ?? parts.find((part) => part.type === 'layer-plate' || part.type === 'front-plate')
    if (parent && isSmallerThan({ width: face.region.width, height: face.region.height }, parent)) {
      const alignment = overlayOffset(
        {
          id: face.id,
          width: face.region.width,
          height: face.region.height,
          originX: face.region.x,
          originY: face.region.y,
        },
        { id: parent.id, width: parent.width, height: parent.height, ...partOrigin(parent) },
      )
      if (fitsOnUnderlay(alignment)) charts.push(alignment)
    }
  }
  return charts
}

export function collectMeshFaceOverlay(
  face: FaceRefinePlate,
  front: { id: string; width: number; height: number; originX?: number; originY?: number },
): OverlayAlignment | null {
  if (!isSmallerThan({ width: face.region.width, height: face.region.height }, front)) return null
  return overlayOffset(
    { id: face.id, width: face.region.width, height: face.region.height, originX: face.region.x, originY: face.region.y },
    { id: front.id, width: front.width, height: front.height, originX: front.originX ?? 0, originY: front.originY ?? 0 },
  )
}

export function collectIronableOverlayAlignments(parts: IronablePart[], face?: FaceRefinePlate | null): OverlayAlignment[] {
  const charts: OverlayAlignment[] = []
  const ordered = [...parts].sort((a, b) => a.layerIndex - b.layerIndex || a.id.localeCompare(b.id))
  for (let i = 1; i < ordered.length; i++) {
    const piece = ordered[i]!
    const underlay = ordered[i - 1]!
    if (!isSmallerThan(piece, underlay)) continue
    const alignment = overlayOffset(
      { id: piece.id, width: piece.width, height: piece.height, originX: piece.originU, originY: piece.originV },
      { id: underlay.id, width: underlay.width, height: underlay.height, originX: underlay.originU, originY: underlay.originV },
    )
    if (fitsOnUnderlay(alignment)) charts.push(alignment)
  }
  if (face) {
    const parent = parts.find((part) => part.id === face.parentPartId) ?? ordered[ordered.length - 1]
    if (parent && isSmallerThan({ width: face.region.width, height: face.region.height }, parent)) {
      charts.push(
        overlayOffset(
          { id: face.id, width: face.region.width, height: face.region.height, originX: face.region.x, originY: face.region.y },
          { id: parent.id, width: parent.width, height: parent.height, originX: parent.originU, originY: parent.originV },
        ),
      )
    }
  }
  return charts
}

export function renderOverlayChart(
  alignment: OverlayAlignment,
  underlayGrid: Array<Array<string | null>>,
  pieceGrid: Array<Array<string | null>>,
  palette: Palette,
  lang: 'zh' | 'en' = 'zh',
): HTMLCanvasElement {
  const cell = Math.max(10, Math.min(18, Math.floor(520 / Math.max(alignment.underlayWidth, alignment.underlayHeight, 1))))
  const padL = 42
  const padT = 78
  const gridW = alignment.underlayWidth * cell
  const gridH = alignment.underlayHeight * cell
  const legend = legendEntries(
    pieceGrid.flat().reduce<Record<string, number>>((counts, code) => {
      if (code) counts[code] = (counts[code] ?? 0) + 1
      return counts
    }, {}),
    palette,
  )
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(480, padL + gridW + 24)
  canvas.height = padT + gridH + 36 + 36 + Math.ceil(legend.length / 4) * 22
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f7f1e6'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#1d1916'
  ctx.font = '600 16px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillText(
    lang === 'zh'
      ? `${alignment.pieceId} 叠在 ${alignment.underlayId} 上的对位图`
      : `${alignment.pieceId} overlay alignment on ${alignment.underlayId}`,
    12,
    24,
  )
  ctx.font = '13px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillText(
    lang === 'zh'
      ? `起始豆 ★  左列 X=${alignment.leftColumn}  上行 Y=${alignment.topRow}  (${columnLabel(alignment.leftColumn - 1)}${alignment.topRow})`
      : `Start bead ★  left-column X=${alignment.leftColumn}  top-row Y=${alignment.topRow}  (${columnLabel(alignment.leftColumn - 1)}${alignment.topRow})`,
    12,
    46,
  )
  drawBoldBeadGrid(ctx, underlayGrid, palette, padL, padT, cell, {
    labels: cell >= 12,
    fade: 0.38,
    columnOrigin: alignment.underlayOriginX,
    rowOrigin: alignment.underlayOriginY,
  })
  const pieceLeft = padL + alignment.startX * cell
  const pieceTop = padT + alignment.startY * cell
  drawBoldBeadGrid(ctx, pieceGrid, palette, pieceLeft, pieceTop, cell, {
    labels: cell >= 12,
    columnOrigin: alignment.underlayOriginX + alignment.startX,
    rowOrigin: alignment.underlayOriginY + alignment.startY,
  })
  ctx.strokeStyle = '#c4492c'
  ctx.lineWidth = 2.4
  ctx.strokeRect(pieceLeft + 1, pieceTop + 1, alignment.pieceWidth * cell - 2, alignment.pieceHeight * cell - 2)
  ctx.fillStyle = '#c4492c'
  ctx.font = '700 16px sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('★', pieceLeft + cell / 2, pieceTop + cell / 2)
  drawLegendTable(ctx, legend, 12, padT + gridH + 28, canvas.width - 24, lang)
  return canvas
}
