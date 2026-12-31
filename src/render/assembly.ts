import { columnLabel } from '../manufacturing/grid.ts'
import type { Palette, Part } from '../types/project.ts'

function drawPartThumb(
  ctx: CanvasRenderingContext2D,
  part: Part,
  palette: Palette,
  x: number,
  y: number,
  size: number,
) {
  const hexOf = new Map(palette.colors.map((c) => [c.code, c.hex]))
  const cell = Math.max(3, Math.floor((size - 16) / Math.max(part.width, part.height, 1)))
  const gridW = part.width * cell
  const gridH = part.height * cell
  const ox = x + (size - gridW) / 2
  const oy = y + (size - gridH) / 2
  for (let gy = 0; gy < part.height; gy++) {
    for (let gx = 0; gx < part.width; gx++) {
      const code = part.grid[gy]?.[gx]
      ctx.fillStyle = code ? hexOf.get(code) ?? '#cccccc' : '#efe6d6'
      ctx.fillRect(ox + gx * cell, oy + gy * cell, cell, cell)
      ctx.strokeStyle = '#cbbba6'
      ctx.strokeRect(ox + gx * cell + 0.5, oy + gy * cell + 0.5, cell - 1, cell - 1)
    }
  }
  for (const marker of part.markers) {
    if (marker.kind !== 'slot' && marker.kind !== 'peg' && marker.kind !== 'tab') continue
    ctx.strokeStyle = marker.kind === 'tab' ? '#9e1f2a' : '#1d4f8f'
    ctx.lineWidth = 2
    ctx.strokeRect(ox + marker.x * cell + 1, oy + marker.y * cell + 1, marker.w * cell - 2, marker.h * cell - 2)
  }
}

function targetText(part: Part): string {
  const ids = [...new Set(part.connections.map((connection) => connection.targetId))]
  return ids.length ? ids.join('、') : ''
}

function coordText(part: Part, lang: 'zh' | 'en'): string {
  const pose = part.pose
  const z1 = pose.z + Math.max(1, part.thickness) - 1
  const cell = part.connections[0]?.cells[0]
  const local = cell ? `${columnLabel(cell.x)}${cell.y + 1}` : 'A1'
  if (lang === 'zh') {
    return `列${pose.x}/行${pose.y}/Z${pose.z}${z1 !== pose.z ? `–${z1}` : ''} · 图纸${local}`
  }
  return `col ${pose.x} / row ${pose.y} / Z${pose.z}${z1 !== pose.z ? `-${z1}` : ''} · sheet ${local}`
}

export function partFunction(part: Part, lang: 'zh' | 'en'): string {
  const zh: Record<string, string> = {
    'layer-plate': '主体承力层，把头身腿脚载荷传到下层和脚部插舌',
    accessory: '前凸外观件，叠在主体正面，不承担主承力',
    'positioning-peg': '层间定位豆柱，穿过各层定位孔约束错位',
    'side-stop': '侧向限位，仅在需要限制层间滑移时保留',
    'bottom-support': '底部支撑座，承接脚部插舌并提供站立足印',
    'internal-brace': '窄颈内部加强，仅在颈宽不足时保留',
    'front-plate': '正面主板',
    'back-plate': '背面主板',
    'base-plate': '底部支撑座，承接插舌并提供站立足印',
    'internal-support': '前后板之间的内部支撑',
    'side-brace': '侧向加强',
    connector: '连接件',
    calibration: '校准件，不计入成品',
  }
  const en: Record<string, string> = {
    'layer-plate': 'Load-bearing body layer; transfers head-body-leg-foot load to the layer below and the foot tabs',
    accessory: 'Front relief seated on the body; not a primary load path',
    'positioning-peg': 'Inter-layer dowel through the peg holes to limit slip',
    'side-stop': 'Side stop, kept only when it limits layer slip',
    'bottom-support': 'Bottom base that receives the foot tabs and provides the standing footprint',
    'internal-brace': 'Internal brace, kept only when the neck is narrow',
    'front-plate': 'Front plate',
    'back-plate': 'Back plate',
    'base-plate': 'Bottom base that receives the tabs and provides the standing footprint',
    'internal-support': 'Internal support between front and back plates',
    'side-brace': 'Side brace',
    connector: 'Connector',
    calibration: 'Calibration piece, excluded from the model',
  }
  return (lang === 'zh' ? zh : en)[part.type] ?? (lang === 'zh' ? part.notes : part.notesEn)
}

function worldCell(part: Part, lx: number, ly: number): { col: number; row: number; z0: number; z1: number } {
  const pose = part.pose
  const thick = Math.max(1, part.thickness)
  if (part.orientation === 'side') {
    return { col: pose.x, row: pose.y + ly, z0: pose.z + lx, z1: pose.z + lx + thick - 1 }
  }
  if (part.orientation === 'top' || part.orientation === 'bottom') {
    return { col: pose.x + lx, row: pose.y, z0: pose.z + ly, z1: pose.z + ly }
  }
  return { col: pose.x + lx, row: pose.y + ly, z0: pose.z, z1: pose.z + thick - 1 }
}

export interface ConnectionRow {
  partId: string
  functionNote: string
  targetId: string
  method: string
  joint: string
  sheet: string
  world: string
}

export function connectionTable(parts: Part[], lang: 'zh' | 'en'): ConnectionRow[] {
  const rows: ConnectionRow[] = []
  for (const part of parts) {
    const functionNote = partFunction(part, lang)
    if (!part.connections.length) {
      rows.push({
        partId: part.id,
        functionNote,
        targetId: '—',
        method: part.method,
        joint: '—',
        sheet: 'A1',
        world: coordText(part, lang),
      })
      continue
    }
    for (const connection of part.connections) {
      const cell = connection.cells[0] ?? { x: 0, y: 0 }
      const world = worldCell(part, cell.x, cell.y)
      const z = world.z0 === world.z1 ? `Z${world.z0}` : `Z${world.z0}–${world.z1}`
      rows.push({
        partId: part.id,
        functionNote,
        targetId: connection.targetId,
        method: part.method,
        joint: connection.jointId ?? connection.type,
        sheet: `${columnLabel(cell.x)}${cell.y + 1}`,
        world: lang === 'zh' ? `列${world.col}/行${world.row}/${z}` : `col ${world.col} / row ${world.row} / ${z}`,
      })
    }
  }
  return rows
}

export function assemblyCaption(part: Part, lang: 'zh' | 'en'): { title: string; functionNote: string; target: string; coord: string } {
  const name = lang === 'zh' ? part.name : part.nameEn
  const targets = targetText(part)
  return {
    title: `${part.id} ${name}`,
    functionNote: partFunction(part, lang),
    target: lang === 'zh' ? `目标 ${targets} · ${part.method}` : `Target ${targets} · ${part.method}`,
    coord: coordText(part, lang),
  }
}

export function renderExplodedAssembly(parts: Part[], palette: Palette, lang: 'zh' | 'en' = 'zh'): HTMLCanvasElement {
  const cols = 2
  const thumb = 220
  const caption = 96
  const gap = 24
  const rows = Math.ceil(parts.length / cols)
  const table = connectionTable(parts, lang)
  const tableTopGap = 28
  const rowH = 18
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(760, 40 + cols * (thumb + gap))
  canvas.height = 96 + rows * (thumb + caption) + tableTopGap + 36 + table.length * rowH + 24
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f6f0e6'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#1d1916'
  ctx.font = '700 22px sans-serif'
  ctx.fillText(lang === 'zh' ? '拆装图纸 · 爆炸装配顺序' : 'Exploded assembly / disassembly diagram', 20, 34)
  ctx.font = '13px sans-serif'
  ctx.fillStyle = '#5c534a'
  ctx.fillText(
    lang === 'zh'
      ? '每一步标出零件编号、功能、配合目标和列/行/Z 坐标。拆卸时逆序取下。'
      : 'Every step lists the part ID, function, mating target, and column/row/Z. Disassemble in reverse.',
    20,
    56,
  )

  parts.forEach((part, i) => {
    const c = i % cols
    const r = Math.floor(i / cols)
    const x = 20 + c * (thumb + gap)
    const y = 74 + r * (thumb + caption)
    ctx.fillStyle = '#fffaf2'
    ctx.fillRect(x, y, thumb, thumb)
    drawPartThumb(ctx, part, palette, x, y, thumb)
    ctx.strokeStyle = '#cbbba6'
    ctx.strokeRect(x + 0.5, y + 0.5, thumb - 1, thumb - 1)
    const captionLines = assemblyCaption(part, lang)
    ctx.fillStyle = '#1d1916'
    ctx.font = '600 13px sans-serif'
    ctx.fillText(`${i + 1}. ${captionLines.title}`, x, y + thumb + 16, thumb + gap - 8)
    ctx.fillStyle = '#5c534a'
    ctx.font = '12px sans-serif'
    ctx.fillText(captionLines.functionNote, x, y + thumb + 34, thumb + gap - 8)
    ctx.fillText(captionLines.target, x, y + thumb + 50, thumb + gap - 8)
    ctx.fillText(captionLines.coord, x, y + thumb + 66, thumb + gap - 8)
    ctx.fillText(`${part.beadCount} beads · ${part.orientation}`, x, y + thumb + 82, thumb + gap - 8)
  })

  let y = 96 + rows * (thumb + caption) + 8
  ctx.fillStyle = '#1d1916'
  ctx.font = '700 16px sans-serif'
  ctx.fillText(lang === 'zh' ? '零件功能与连接坐标表' : 'Part function and connection coordinates', 20, y)
  y += 22
  ctx.font = '11px sans-serif'
  ctx.fillStyle = '#5c534a'
  const header = lang === 'zh' ? '编号    目标    方式    图纸    世界坐标    功能' : 'ID    Target    Method    Sheet    World    Function'
  ctx.fillText(header, 20, y)
  y += 16
  ctx.fillStyle = '#1d1916'
  for (const row of table) {
    const line = `${row.partId}  →${row.targetId}  ${row.method}  ${row.sheet}  ${row.world}  ${row.functionNote}`
    ctx.fillText(line, 20, y, canvas.width - 40)
    y += rowH
  }
  return canvas
}

export function assemblySteps(parts: Part[], lang: 'zh' | 'en'): string[] {
  return parts.map((part, i) => {
    const name = lang === 'zh' ? part.name : part.nameEn
    const targets = targetText(part)
    const coords = coordText(part, lang)
    const joints = part.connections
      .map((connection) => {
        const cell = connection.cells[0]
        const local = cell ? `${columnLabel(cell.x)}${cell.y + 1}` : 'A1'
        const world = cell ? worldCell(part, cell.x, cell.y) : null
        const worldText = world
          ? lang === 'zh'
            ? `列${world.col}/行${world.row}/Z${world.z0}`
            : `col ${world.col}/row ${world.row}/Z${world.z0}`
          : coords
        return `${connection.jointId ?? connection.type}→${connection.targetId}@${local}/${worldText}`
      })
      .join(', ')
    if (lang === 'zh') {
      return `步骤 ${i + 1}：安装 ${part.id}「${name}」，功能 ${partFunction(part, lang)}，目标 ${targets}，坐标 ${coords}，方式 ${part.method}，连接 ${joints}。`
    }
    return `Step ${i + 1}: install ${part.id} “${name}”, function ${partFunction(part, lang)}, target ${targets}, coordinates ${coords}, method ${part.method}, joints ${joints}.`
  })
}
