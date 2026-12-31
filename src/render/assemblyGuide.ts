import { faceOverlayGrid, type FaceRefinePlate } from '../manufacturing/faceRefine.ts'
import { contrastInk } from './mardBlueprint.ts'
import type { Palette, Part } from '../types/project.ts'

export interface GuidePiece {
  id: string
  name: string
  nameEn: string
  width: number
  height: number
  grid: Array<Array<string | null>>
  originX: number
  originY: number
  z: number
  method: 'stack' | 'glue'
  dependsOn: string[]
}

function methodOf(part: Part): 'stack' | 'glue' {
  if (part.overlay || part.type === 'accessory') return 'glue'
  if (part.connections.some((connection) => connection.type === 'glue') && part.type !== 'layer-plate') return 'glue'
  return 'stack'
}

function supportingIds(part: Part, parts: Part[]): string[] {
  const byId = new Map(parts.map((item) => [item.id, item]))
  const supports = new Set<string>()
  const zOf = (item: Part) => item.pose?.z ?? item.layerIndex ?? 0
  if (part.overlay || part.type === 'accessory' || part.connections.some((connection) => connection.type === 'glue')) {
    for (const connection of part.connections) supports.add(connection.targetId)
  } else if (part.type === 'bottom-support' || part.type === 'base-plate' || part.type === 'side-stop' || part.type === 'internal-brace' || part.type === 'internal-support' || part.type === 'side-brace') {
    for (const connection of part.connections) supports.add(connection.targetId)
  } else if (part.type === 'positioning-peg' || part.type === 'connector') {
    const layers = part.connections
      .map((connection) => byId.get(connection.targetId))
      .filter((item): item is Part => Boolean(item))
      .sort((a, b) => zOf(a) - zOf(b) || a.id.localeCompare(b.id))
    if (layers[0]) supports.add(layers[0].id)
  } else {
    for (const connection of part.connections) {
      const target = byId.get(connection.targetId)
      if (!target) continue
      if (connection.type === 'stack' && zOf(target) < zOf(part)) supports.add(target.id)
    }
  }
  return [...supports]
}

export function partsToGuidePieces(parts: Part[], face?: FaceRefinePlate | null): GuidePiece[] {
  const usable = parts.filter((part) => !part.calibration)
  const pieces: GuidePiece[] = usable.map((part) => ({
    id: part.id,
    name: part.name,
    nameEn: part.nameEn,
    width: part.width,
    height: part.height,
    grid: part.grid,
    originX: part.originX ?? part.pose?.x ?? 0,
    originY: part.originY ?? part.pose?.y ?? 0,
    z: part.pose?.z ?? part.layerIndex ?? 0,
    method: methodOf(part),
    dependsOn: supportingIds(part, usable),
  }))
  if (face?.parentPartId && usable.some((part) => part.id === face.parentPartId)) {
    pieces.push({
      id: face.id,
      name: '正面迷你豆脸部细化',
      nameEn: 'Mini-bead face refinement',
      width: face.region.width,
      height: face.region.height,
      grid: faceOverlayGrid(face),
      originX: face.region.x,
      originY: face.region.y,
      z: Math.max(0, ...pieces.map((piece) => piece.z)) + 1,
      method: 'glue',
      dependsOn: [face.parentPartId],
    })
  }
  return pieces
}

export function orderAssemblyPieces(pieces: GuidePiece[]): GuidePiece[] {
  const remaining = new Map(pieces.map((piece) => [piece.id, piece]))
  const ordered: GuidePiece[] = []
  const placed = new Set<string>()
  const rank = (piece: GuidePiece) => {
    if (piece.method === 'stack') return piece.z
    return 1000 + piece.z
  }
  while (remaining.size) {
    const ready = [...remaining.values()]
      .filter((piece) => piece.dependsOn.every((id) => placed.has(id) || !remaining.has(id)))
      .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
    const next = ready[0] ?? [...remaining.values()].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))[0]
    if (!next) break
    ordered.push(next)
    placed.add(next.id)
    remaining.delete(next.id)
  }
  return ordered
}

function iso(x: number, y: number, z: number, cell: number): { x: number; y: number } {
  return {
    x: (x - z) * cell,
    y: (x + z) * cell * 0.5 - y * cell,
  }
}

function drawPiece(
  ctx: CanvasRenderingContext2D,
  piece: GuidePiece,
  palette: Palette,
  originX: number,
  originY: number,
  cell: number,
  options: { fade: number; pull: number; highlight: boolean; zNudge?: number },
) {
  const hexOf = new Map(palette.colors.map((color) => [color.code, color.hex]))
  const pullX = piece.method === 'glue' ? options.pull : 0
  const pullZ = (piece.method === 'stack' ? options.pull : piece.method === 'glue' ? -options.pull : 0) + (options.zNudge ?? 0)
  ctx.save()
  ctx.globalAlpha = options.fade
  for (let y = 0; y < piece.height; y++) {
    for (let x = 0; x < piece.width; x++) {
      const code = piece.grid[y]?.[x]
      if (!code) continue
      const hex = hexOf.get(code) ?? '#c4bcb0'
      const p = iso(piece.originX + x + pullX, piece.originY + y, piece.z + pullZ, cell)
      const sx = originX + p.x
      const sy = originY + p.y
      ctx.fillStyle = options.highlight ? hex : '#b7aa98'
      ctx.beginPath()
      ctx.moveTo(sx, sy)
      ctx.lineTo(sx + cell, sy + cell * 0.5)
      ctx.lineTo(sx, sy + cell)
      ctx.lineTo(sx - cell, sy + cell * 0.5)
      ctx.closePath()
      ctx.fill()
      if (options.highlight) {
        ctx.strokeStyle = '#1d1916'
        ctx.lineWidth = 1
        ctx.stroke()
        if (cell >= 10) {
          ctx.fillStyle = contrastInk(hex)
          ctx.font = '8px ui-monospace, monospace'
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.fillText(code, sx, sy + cell * 0.5)
        }
      }
    }
  }
  ctx.restore()
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
  method: 'stack' | 'glue',
) {
  ctx.save()
  ctx.strokeStyle = method === 'glue' ? '#c4492c' : '#1d4f8f'
  ctx.fillStyle = ctx.strokeStyle
  ctx.lineWidth = method === 'glue' ? 4 : 3
  ctx.setLineDash(method === 'glue' ? [6, 4] : [])
  ctx.beginPath()
  ctx.moveTo(from.x, from.y)
  ctx.lineTo(to.x, to.y)
  ctx.stroke()
  const angle = Math.atan2(to.y - from.y, to.x - from.x)
  ctx.beginPath()
  ctx.moveTo(to.x, to.y)
  ctx.lineTo(to.x - 14 * Math.cos(angle - 0.4), to.y - 14 * Math.sin(angle - 0.4))
  ctx.lineTo(to.x - 14 * Math.cos(angle + 0.4), to.y - 14 * Math.sin(angle + 0.4))
  ctx.closePath()
  ctx.fill()
  ctx.restore()
}

export function renderAssemblyStep(
  pieces: GuidePiece[],
  stepIndex: number,
  palette: Palette,
  lang: 'zh' | 'en' = 'zh',
): HTMLCanvasElement {
  const ordered = orderAssemblyPieces(pieces)
  const current = ordered[stepIndex]
  const canvas = document.createElement('canvas')
  canvas.width = 760
  canvas.height = 520
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f6f0e6'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  if (!current) return canvas
  ctx.fillStyle = '#1d1916'
  ctx.font = '700 18px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillText(
    lang === 'zh'
      ? `步骤 ${stepIndex + 1}/${ordered.length}  安装 ${current.id} ${current.name}`
      : `Step ${stepIndex + 1}/${ordered.length}  install ${current.id} ${current.nameEn}`,
    20,
    32,
  )
  ctx.font = '13px "IBM Plex Sans", "Noto Sans SC", sans-serif'
  ctx.fillStyle = '#5c534a'
  ctx.fillText(
    current.method === 'glue'
      ? lang === 'zh'
        ? '红色虚线箭头：正面叠粘。已装零件褪色，新零件拉出并高亮。'
        : 'Red dashed arrow: glue onto the face. Placed pieces are muted; the new piece is pulled out and highlighted.'
      : lang === 'zh'
        ? '蓝色实线箭头：层叠插入。已装零件褪色，新零件拉出并高亮。'
        : 'Blue solid arrow: stacked insertion. Placed pieces are muted; the new piece is pulled out and highlighted.',
    20,
    54,
  )

  const pull = Math.max(7, Math.round(Math.max(current.width, current.height) * 0.4))
  const visible = ordered.slice(0, stepIndex + 1)
  const corners: Array<{ x: number; y: number }> = []
  for (const piece of visible) {
    const pulls = piece.id === current.id ? [0, pull] : [0]
    const zNudge = piece.id === current.id ? 0 : -1.6
    for (const amount of pulls) {
      const pullX = piece.method === 'glue' ? amount : 0
      const pullZ = (piece.method === 'stack' ? amount : piece.method === 'glue' ? -amount : 0) + zNudge
      for (const [x, y] of [
        [0, 0],
        [piece.width, 0],
        [0, piece.height],
        [piece.width, piece.height],
      ] as const) {
        corners.push(iso(piece.originX + x + pullX, piece.originY + y, piece.z + pullZ, 1))
      }
    }
  }
  const minX = Math.min(...corners.map((point) => point.x))
  const maxX = Math.max(...corners.map((point) => point.x))
  const minY = Math.min(...corners.map((point) => point.y))
  const maxY = Math.max(...corners.map((point) => point.y))
  const cell = Math.max(6, Math.min(14, Math.floor(Math.min(680 / Math.max(maxX - minX, 1), 400 / Math.max(maxY - minY, 1)))))
  const originX = 40 + (680 - (maxX - minX) * cell) / 2 - minX * cell
  const originY = 78 + (400 - (maxY - minY) * cell) / 2 - minY * cell
  drawPiece(ctx, current, palette, originX, originY, cell, { fade: 0.18, pull: 0, highlight: false })
  for (let i = 0; i < stepIndex; i++) {
    drawPiece(ctx, ordered[i]!, palette, originX, originY, cell, { fade: 0.5, pull: 0, highlight: false, zNudge: -1.6 })
  }
  drawPiece(ctx, current, palette, originX, originY, cell, { fade: 1, pull, highlight: true })
  const start = iso(
    current.originX + current.width / 2 + (current.method === 'glue' ? pull : 0),
    current.originY + current.height / 2,
    current.z + (current.method === 'stack' ? pull : current.method === 'glue' ? -pull : 0),
    cell,
  )
  const end = iso(current.originX + current.width / 2, current.originY + current.height / 2, current.z, cell)
  const lift = current.method === 'glue' ? 18 : 0
  drawArrow(
    ctx,
    { x: originX + start.x, y: originY + start.y - lift },
    { x: originX + end.x, y: originY + end.y - lift },
    current.method,
  )
  return canvas
}

export function assemblyGuideCaptions(pieces: GuidePiece[], lang: 'zh' | 'en'): string[] {
  return orderAssemblyPieces(pieces).map((piece, index) => {
    const name = lang === 'zh' ? piece.name : piece.nameEn
    const deps = piece.dependsOn.length ? piece.dependsOn.join(', ') : lang === 'zh' ? '底座' : 'base'
    if (lang === 'zh') {
      return `步骤 ${index + 1}：安装 ${piece.id}「${name}」，${piece.method === 'glue' ? '正面叠粘' : '层叠'}，依赖 ${deps}。`
    }
    return `Step ${index + 1}: install ${piece.id} “${name}” by ${piece.method === 'glue' ? 'gluing' : 'stacking'} after ${deps}.`
  })
}
