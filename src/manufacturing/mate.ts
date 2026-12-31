import { isConnected } from './connectivity.ts'
import { emptyGrid, fillGridHoles, refreshPartCounts } from './grid.ts'
import { assembleFromBlueprints, stabilizeBase } from './assembly3d.ts'
import { syncPartVoxelCounts } from './voxels.ts'
import type { AssembledModel, AttachMethod, Connection, InferenceParams, Marker, Part, VoxelModel } from '../types/project.ts'

interface Cell {
  x: number
  y: number
}

interface SlotPlan {
  peg: Cell[]
  left: Cell[]
  right: Cell[]
  brace: Cell[]
}

function key(cell: Cell): string {
  return `${cell.x},${cell.y}`
}

function worldOccupied(part: Part): Set<string> {
  const set = new Set<string>()
  const ox = part.originX ?? 0
  const oy = part.originY ?? 0
  for (let y = 0; y < part.height; y++) {
    for (let x = 0; x < part.width; x++) {
      if (part.grid[y][x]) set.add(`${ox + x},${oy + y}`)
    }
  }
  return set
}

function clonePart(part: Part): Part {
  return {
    ...part,
    grid: part.grid.map((row) => row.slice()),
    markers: part.markers.map((marker) => ({ ...marker })),
    connections: part.connections.map((connection) => ({ ...connection, cells: connection.cells.map((cell) => ({ ...cell })) })),
    pose: { ...(part.pose ?? { x: part.originX ?? 0, y: part.originY ?? 0, z: part.layerIndex ?? 0 }) },
  }
}

function cutWorldCells(part: Part, cells: Cell[]): boolean {
  const ox = part.originX ?? 0
  const oy = part.originY ?? 0
  for (const cell of cells) {
    const x = cell.x - ox
    const y = cell.y - oy
    if (y < 0 || x < 0 || y >= part.height || x >= part.width || !part.grid[y]?.[x]) return false
    part.grid[y][x] = null
  }
  return true
}

function layersStayConnected(layers: Part[], cells: Cell[]): boolean {
  return layers.every((layer) => {
    const copy = clonePart(layer)
    return cutWorldCells(copy, cells) && isConnected(copy.grid)
  })
}

function adjacent(a: Cell, b: Cell): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1
}

function pairsOf(cells: Cell[]): Cell[][] {
  const pairs: Cell[][] = []
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      if (adjacent(cells[i], cells[j])) pairs.push([cells[i], cells[j]])
    }
  }
  return pairs
}

function disjoint(groups: Cell[][]): boolean {
  const seen = new Set<string>()
  for (const group of groups) {
    for (const cell of group) {
      const id = key(cell)
      if (seen.has(id)) return false
      seen.add(id)
    }
  }
  return true
}

function avg(cells: Cell[], axis: 'x' | 'y'): number {
  return cells.reduce((sum, cell) => sum + cell[axis], 0) / cells.length
}

function interiorScore(cells: Cell[], occupied: Set<string>): number {
  let score = 0
  for (const cell of cells) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      if (occupied.has(`${cell.x + dx},${cell.y + dy}`)) score++
    }
  }
  return score
}

function minBandWidth(layer: Part): number {
  const y0 = Math.floor(layer.height * 0.22)
  const y1 = Math.max(y0, Math.floor(layer.height * 0.5))
  let minWidth = Infinity
  for (let y = y0; y <= y1; y++) {
    const occupied = layer.grid[y]?.filter(Boolean).length ?? 0
    if (occupied > 0) minWidth = Math.min(minWidth, occupied)
  }
  return Number.isFinite(minWidth) ? minWidth : 0
}

function cellsAreInterior(layers: Part[], cells: Cell[]): boolean {
  return layers.every((layer) => {
    const occupied = worldOccupied(layer)
    return cells.every((cell) =>
      ([[1, 0], [-1, 0], [0, 1], [0, -1]] as const).every(([dx, dy]) => occupied.has(`${cell.x + dx},${cell.y + dy}`)),
    )
  })
}

export interface AuxiliaryDecision {
  keepStops: boolean
  keepBrace: boolean
  neckWidth: number
  reason: string
  reasonEn: string
}

export function decideDepthAuxiliaries(parts: Part[]): AuxiliaryDecision {
  const layers = parts.filter((part) => part.type === 'layer-plate').sort((a, b) => (a.layerIndex ?? 0) - (b.layerIndex ?? 0))
  const back = layers[0]
  const neckWidth = back ? minBandWidth(back) : 0
  const smallest = layers.reduce((min, layer) => Math.min(min, layer.beadCount), Infinity)
  // Side stops in this stack are interior hole fillers. They do not carry head-body-leg-foot load,
  // and the extra slots thin every body layer, including the small front plate.
  const keepStops = false
  // A brace is kept only for a narrow neck, and only when every layer can host another interior slot
  // without dropping below a usable wall.
  const keepBrace = neckWidth > 0 && neckWidth <= 3 && smallest >= 24
  const dropped = [
    keepStops ? '' : '左右限位条',
    keepBrace ? '' : '内部加强条',
  ].filter(Boolean)
  return {
    keepStops,
    keepBrace,
    neckWidth,
    reason: dropped.length
      ? `已省略${dropped.join('、')}：不承担头-身-腿-脚竖向载荷，额外开槽会削弱层板最小壁厚。颈宽 ${neckWidth} 格。`
      : `保留辅件。颈宽 ${neckWidth} 格。`,
    reasonEn: dropped.length
      ? `Omitted side stops and/or the internal brace: they do not carry the head-body-leg-foot load, and extra slots weaken minimum wall thickness. Neck width ${neckWidth} cells.`
      : `Auxiliary parts retained. Neck width ${neckWidth} cells.`,
  }
}

function chooseSlots(layers: Part[], needBrace: boolean, needStops: boolean): SlotPlan | null {
  if (layers.length < 1) return null
  const sets = layers.map(worldOccupied)
  const shared = [...sets[0]].filter((id) => sets.every((set) => set.has(id))).map((id) => {
    const [x, y] = id.split(',').map(Number)
    return { x, y }
  })
  const minShared = 1 + (needStops ? 2 : 0) + (needBrace ? 1 : 0)
  if (shared.length < minShared) return null
  const occupied = sets[sets.length - 1]
  const minX = Math.min(...shared.map((cell) => cell.x))
  const maxX = Math.max(...shared.map((cell) => cell.x))

  const connectedCache = new Map<string, boolean>()
  const staysConnected = (cells: Cell[]) => {
    const id = cells.map(key).sort().join('|')
    const cached = connectedCache.get(id)
    if (cached !== undefined) return cached
    const ok = layersStayConnected(layers, cells)
    connectedCache.set(id, ok)
    return ok
  }

  const tryFeatures = (groups: Cell[][]): SlotPlan | null => {
    let best: { plan: SlotPlan; score: number } | null = null
    const lefts = needStops
      ? groups
          .filter((group) => Math.min(...group.map((cell) => cell.x)) <= minX + 1)
          .sort((a, b) => avg(a, 'x') - avg(b, 'x'))
          .slice(0, 8)
      : [[]]
    const rights = needStops
      ? groups
          .filter((group) => Math.max(...group.map((cell) => cell.x)) >= maxX - 1)
          .sort((a, b) => avg(b, 'x') - avg(a, 'x'))
          .slice(0, 8)
      : [[]]
    const pegs = [...groups].sort((a, b) => interiorScore(b, occupied) - interiorScore(a, occupied)).slice(0, 12)
    const braces = needBrace
      ? [...groups].sort((a, b) => interiorScore(b, occupied) - interiorScore(a, occupied)).slice(0, 12)
      : [[]]
    for (const peg of pegs) {
      for (const left of lefts) {
        if (needStops && !disjoint([peg, left])) continue
        for (const right of rights) {
          if (needStops && !disjoint([peg, left, right])) continue
          for (const brace of braces) {
            if (needBrace && !disjoint([peg, left, right, brace])) continue
            const cuts = [...peg, ...(needStops ? left : []), ...(needStops ? right : []), ...(needBrace ? brace : [])]
            if (!staysConnected(cuts)) continue
            const score =
              interiorScore(peg, occupied) * 4 +
              interiorScore(brace, occupied) * 2 +
              (cellsAreInterior(layers, cuts) ? 40 : 0) -
              (needStops ? avg(left, 'x') * 8 : 0) +
              (needStops ? avg(right, 'x') * 8 : 0) +
              peg.length +
              left.length +
              right.length +
              brace.length
            if (!best || score > best.score) best = { plan: { peg, left, right, brace }, score }
          }
        }
      }
    }
    return best?.plan ?? null
  }

  const pairPlan = tryFeatures(pairsOf(shared))
  if (pairPlan) return pairPlan
  return tryFeatures(shared.map((cell) => [cell]))
}

function markerFor(part: Part, cells: Cell[], label: string, kind: Marker['kind']): Marker | null {
  if (!cells.length) return null
  const ox = part.originX ?? 0
  const oy = part.originY ?? 0
  const xs = cells.map((cell) => cell.x - ox)
  const ys = cells.map((cell) => cell.y - oy)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { kind, x, y, w: Math.max(...xs) - x + 1, h: Math.max(...ys) - y + 1, label }
}

function gridFromCells(cells: Cell[], color: string): { grid: Array<Array<string | null>>; originX: number; originY: number } {
  const minX = Math.min(...cells.map((cell) => cell.x))
  const minY = Math.min(...cells.map((cell) => cell.y))
  const maxX = Math.max(...cells.map((cell) => cell.x))
  const maxY = Math.max(...cells.map((cell) => cell.y))
  const grid = emptyGrid(maxX - minX + 1, maxY - minY + 1)
  for (const cell of cells) grid[cell.y - minY][cell.x - minX] = color
  return { grid, originX: minX, originY: minY }
}

function connect(part: Part, targetId: string, type: Connection['type'], cells: Array<{ x: number; y: number }>, jointId: string) {
  part.connections.push({ targetId, type, cells, jointId })
}

function localCells(part: Part, cells: Cell[]): Array<{ x: number; y: number }> {
  const ox = part.originX ?? 0
  const oy = part.originY ?? 0
  return cells.map((cell) => ({ x: cell.x - ox, y: cell.y - oy }))
}

function overlapCells(a: Part, b: Part): Array<{ x: number; y: number }> {
  const cells: Array<{ x: number; y: number }> = []
  const aOcc = worldOccupied(a)
  const ox = b.originX ?? 0
  const oy = b.originY ?? 0
  for (let y = 0; y < b.height; y++) {
    for (let x = 0; x < b.width; x++) {
      if (!b.grid[y][x]) continue
      if (aOcc.has(`${ox + x},${oy + y}`)) cells.push({ x, y })
    }
  }
  return cells.slice(0, 12)
}

function addFootTabs(layers: Part[], footY: number, baseY: number): Array<{ x: number; z: number; partId: string }> {
  const tabs: Array<{ x: number; z: number; partId: string }> = []
  for (const layer of layers) {
    const ox = layer.originX ?? 0
    const oy = layer.originY ?? 0
    let bottom = -1
    for (let y = 0; y < layer.height; y++) {
      for (let x = 0; x < layer.width; x++) if (layer.grid[y][x]) bottom = Math.max(bottom, y)
    }
    if (bottom < 0 || oy + bottom < footY - 1) continue
    const needH = baseY - oy + 1
    const width = layer.width
    while (layer.grid.length < needH) layer.grid.push(Array.from({ length: width }, () => null))
    const tabLocals: Array<{ x: number; y: number }> = []
    for (let x = 0; x < width; x++) {
      let lowest = -1
      let color: string | null = null
      for (let y = 0; y < layer.grid.length; y++) {
        if (!layer.grid[y][x]) continue
        lowest = y
        color = layer.grid[y][x]
      }
      if (lowest < 0 || !color || oy + lowest < footY - 1) continue
      for (let y = lowest + 1; y <= baseY - oy; y++) {
        if (!layer.grid[y][x]) layer.grid[y][x] = color
        tabLocals.push({ x, y })
      }
      tabs.push({ x: ox + x, z: layer.layerIndex ?? 0, partId: layer.id })
    }
    for (const cell of tabLocals) {
      layer.markers.push({ kind: 'tab', x: cell.x, y: cell.y, w: 1, h: 1, label: `T-${layer.id}` })
    }
    layer.height = layer.grid.length
  }
  return tabs
}

function rewriteHardware(
  part: Part,
  cells: Cell[],
  color: string,
  thickness: number,
  method: AttachMethod,
  nameNote: string,
  nameNoteEn: string,
): Part {
  const shaped = gridFromCells(cells, color)
  const next = refreshPartCounts({
    ...part,
    grid: shaped.grid,
    originX: shaped.originX,
    originY: shaped.originY,
    thickness,
    orientation: 'front',
    pose: { x: shaped.originX, y: shaped.originY, z: 0 },
    method,
    markers: [{ kind: method === '插接' ? 'peg' : 'slot', x: 0, y: 0, w: shaped.grid[0].length, h: shaped.grid.length, label: part.id }],
    notes: nameNote,
    notesEn: nameNoteEn,
    connections: [],
  })
  return next
}

function mateDepth(parts: Part[]): Part[] {
  const next = parts.map(clonePart)
  const layers = next.filter((part) => part.type === 'layer-plate').sort((a, b) => (a.layerIndex ?? 0) - (b.layerIndex ?? 0))
  const peg = next.find((part) => part.type === 'positioning-peg')
  const stops = next.filter((part) => part.type === 'side-stop')
  const brace = next.find((part) => part.type === 'internal-brace')
  const base = next.find((part) => part.type === 'bottom-support')
  const accessories = next.filter((part) => part.type === 'accessory')
  if (layers.length < 2 || !peg || !base) return next

  const decision = decideDepthAuxiliaries(next)
  const useStops = decision.keepStops && stops.length >= 2
  const useBrace = decision.keepBrace && Boolean(brace)
  const frontLayer = layers[layers.length - 1]
  const rearLayers = layers.slice(0, -1)
  const slotHosts = rearLayers.length >= 1 ? rearLayers : layers
  const plan = chooseSlots(slotHosts, useBrace, useStops) ?? (useBrace ? chooseSlots(slotHosts, false, useStops) : null)
  if (!plan) return next
  const frontOccupied = worldOccupied(frontLayer)
  plan.peg = plan.peg.filter((cell) => frontOccupied.has(`${cell.x},${cell.y}`))
  if (!plan.peg.length) return next
  const braceKept = Boolean(useBrace && plan.brace.length)

  const slotGroups: Array<{ cells: Cell[]; label: string; kind: Marker['kind'] }> = [
    { cells: plan.peg, label: 'PEG', kind: 'peg' },
  ]
  if (useStops) {
    slotGroups.push({ cells: plan.left, label: 'L', kind: 'slot' }, { cells: plan.right, label: 'R', kind: 'slot' })
  }
  if (braceKept) slotGroups.push({ cells: plan.brace, label: 'BRACE', kind: 'slot' })

  for (const layer of layers) {
    const protectFront = layer.id === frontLayer.id
    for (const group of slotGroups) {
      if (protectFront) {
        const marker = markerFor(layer, group.cells, group.label, group.kind)
        if (marker) layer.markers.push({ ...marker, kind: 'label' })
        continue
      }
      if (!cutWorldCells(layer, group.cells)) {
        throw new Error(`${layer.id} slot cut failed for ${group.label}`)
      }
      const marker = markerFor(layer, group.cells, group.label, group.kind)
      if (marker) layer.markers.push(marker)
    }
    const protectedEmpty = new Set<string>()
    for (const marker of layer.markers) {
      if (marker.kind !== 'slot' && marker.kind !== 'peg') continue
      for (let y = marker.y; y < marker.y + marker.h; y++) {
        for (let x = marker.x; x < marker.x + marker.w; x++) protectedEmpty.add(`${x},${y}`)
      }
    }
    const filled = fillGridHoles(layer.grid, layer.grid.flat().find((cell) => cell) ?? 'BF06')
    for (const key of protectedEmpty) {
      const [x, y] = key.split(',').map(Number)
      if (filled[y]) filled[y][x] = null
    }
    layer.grid = filled
    if (!isConnected(layer.grid)) {
      throw new Error(`${layer.id} disconnected after slot cuts`)
    }
    layer.notes = '核心层保留连通截面，并只按保留配合件的截面开孔。层间配合公差未实物验证。'
    layer.notesEn = 'Core layer stays connected and is cut only for retained mating parts. Fit tolerance is physically unverified.'
  }

  let footY = -Infinity
  for (const layer of layers) {
    const oy = layer.originY ?? 0
    for (let y = 0; y < layer.height; y++) {
      for (let x = 0; x < layer.width; x++) if (layer.grid[y][x]) footY = Math.max(footY, oy + y)
    }
  }
  const baseY = footY + 1
  const tabs = addFootTabs(layers, footY, baseY)

  const span = Math.max(1, rearLayers.length || layers.length)
  const pegPart = rewriteHardware(
    peg,
    plan.peg,
    'BF06',
    span,
    '插接',
    `实心定位豆柱，截面与各层定位孔一致，沿 Z0–Z${span - 1} 插入。插接公差未实物验证。`,
    `Solid positioning dowel matching the layer holes, inserted through Z0–Z${span - 1}. Fit is physically unverified.`,
  )
  const leftPart = useStops
    ? rewriteHardware(
        stops[0],
        plan.left,
        'BF06',
        span,
        '卡槽',
        `左侧限位条，截面与各层左侧卡槽一致，沿 Z 向卡入。配合未实物验证。`,
        `Left side stop matching the left slots, seated along Z. Fit is physically unverified.`,
      )
    : null
  const rightPart = useStops
    ? rewriteHardware(
        stops[1],
        plan.right,
        'BF06',
        span,
        '卡槽',
        `右侧限位条，截面与各层右侧卡槽一致，沿 Z 向卡入。配合未实物验证。`,
        `Right side stop matching the right slots, seated along Z. Fit is physically unverified.`,
      )
    : null
  let bracePart = braceKept && brace
    ? rewriteHardware(
        brace,
        plan.brace,
        'BF04',
        span,
        '插接',
        `内部加强条，截面与各层加强槽一致，沿 Z 向插入。配合未实物验证。`,
        `Internal brace matching the brace slots, inserted along Z. Fit is physically unverified.`,
      )
    : null

  const tabXs = tabs.map((tab) => tab.x)
  const minX = Math.min(...tabXs) - 2
  const maxX = Math.max(...tabXs) + 2
  const minZ = -1
  const maxZ = span
  const baseGrid = emptyGrid(maxX - minX + 1, maxZ - minZ + 1)
  for (let y = 0; y < baseGrid.length; y++) for (let x = 0; x < baseGrid[0].length; x++) baseGrid[y][x] = 'BF04'
  const slotMarks: Marker[] = []
  for (const tab of tabs) {
    const x = tab.x - minX
    const y = tab.z - minZ
    if (y >= 0 && y < baseGrid.length && x >= 0 && x < baseGrid[0].length) {
      baseGrid[y][x] = null
      slotMarks.push({ kind: 'slot', x, y, w: 1, h: 1, label: tab.partId })
    }
  }
  const basePart = refreshPartCounts({
    ...base,
    grid: baseGrid,
    originX: minX,
    originY: minZ,
    thickness: 1,
    orientation: 'top',
    pose: { x: minX, y: baseY, z: minZ },
    method: '卡槽',
    markers: slotMarks,
    notes: '底部支撑座位于脚底之下。脚部插舌插入底座卡槽。站立与公差未实物验证。',
    notesEn: 'Display base sits below the feet. Foot tabs enter the base slots. Standing fit is physically unverified.',
    connections: [],
  })

  for (const layer of layers) {
    layer.pose = { x: layer.originX ?? 0, y: layer.originY ?? 0, z: layer.layerIndex ?? 0 }
    layer.thickness = 1
    layer.orientation = 'front'
    layer.method = layer.layerIndex === 0 ? '卡槽' : '正面叠粘'
    Object.assign(layer, refreshPartCounts(layer))
  }

  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i]
    const prev = layers[i - 1]
    const following = layers[i + 1]
    if (prev) connect(layer, prev.id, 'stack', overlapCells(layer, prev), `STACK-${i}`)
    if (following) connect(layer, following.id, 'stack', overlapCells(layer, following), `STACK-${i + 1}`)
    connect(layer, pegPart.id, layer.id === frontLayer.id ? 'brace' : 'peg', localCells(layer, plan.peg), 'PEG')
    if (leftPart) connect(layer, leftPart.id, 'slot-tab', localCells(layer, plan.left), 'LEFT')
    if (rightPart) connect(layer, rightPart.id, 'slot-tab', localCells(layer, plan.right), 'RIGHT')
    if (bracePart && plan.brace.length) connect(layer, bracePart.id, 'brace', localCells(layer, plan.brace), 'BRACE')
    const tabCells = layer.markers.filter((marker) => marker.kind === 'tab').map((marker) => ({ x: marker.x, y: marker.y }))
    if (tabCells.length) connect(layer, basePart.id, 'support', tabCells, 'FOOT')
  }

  for (const layer of layers) {
    connect(pegPart, layer.id, 'peg', plan.peg.map((cell) => ({ x: cell.x - pegPart.originX!, y: cell.y - pegPart.originY! })), 'PEG')
    if (leftPart) connect(leftPart, layer.id, 'slot-tab', plan.left.map((cell) => ({ x: cell.x - leftPart.originX!, y: cell.y - leftPart.originY! })), 'LEFT')
    if (rightPart) connect(rightPart, layer.id, 'slot-tab', plan.right.map((cell) => ({ x: cell.x - rightPart.originX!, y: cell.y - rightPart.originY! })), 'RIGHT')
    if (bracePart && plan.brace.length) {
      connect(bracePart, layer.id, 'brace', plan.brace.map((cell) => ({ x: cell.x - bracePart.originX!, y: cell.y - bracePart.originY! })), 'BRACE')
    }
  }
  for (const tab of tabs) connect(basePart, tab.partId, 'support', [{ x: tab.x - minX, y: tab.z - minZ }], `FOOT-${tab.partId}`)

  const front = layers[layers.length - 1]
  for (const accessory of accessories) {
    let host = front
    let hostZ = -1
    for (const layer of layers) {
      if (overlapCells(accessory, layer).length === 0) continue
      const z = layer.layerIndex ?? 0
      if (z >= hostZ) {
        host = layer
        hostZ = z
      }
    }
    let seatZ = hostZ + 1
    const occupiedAt = (z: number) =>
      layers.some((layer) => (layer.layerIndex ?? 0) === z && overlapCells(accessory, layer).length > 0)
    while (seatZ <= layers.length && occupiedAt(seatZ)) seatZ++
    accessory.pose = { x: accessory.originX ?? 0, y: accessory.originY ?? 0, z: seatZ }
    accessory.thickness = 1
    accessory.orientation = 'front'
    accessory.method = '正面叠粘'
    connect(accessory, host.id, 'glue', overlapCells(accessory, host), `GLUE-${accessory.id}`)
    connect(host, accessory.id, 'glue', overlapCells(host, accessory), `GLUE-${accessory.id}`)
    accessory.notes = '前凸浮雕件叠粘在对应主体层正面。粘接未实物验证。'
    accessory.notesEn = 'Front relief is stacked and glued onto the matching body layer. Bonding is physically unverified.'
  }

  const replaced = new Map<string, Part>([
    [peg.id, pegPart],
    [base.id, basePart],
  ])
  if (leftPart && stops[0]) replaced.set(stops[0].id, leftPart)
  if (rightPart && stops[1]) replaced.set(stops[1].id, rightPart)
  if (brace && bracePart) replaced.set(brace.id, bracePart)
  const drop = new Set<string>()
  if (!leftPart) for (const stop of stops) drop.add(stop.id)
  if (!bracePart && brace) drop.add(brace.id)
  return next.filter((part) => !drop.has(part.id)).map((part) => replaced.get(part.id) ?? part)
}

function seatBeside(parts: Part[]): Part[] {
  const next = parts.map(clonePart)
  const layers = next.filter((part) => part.type === 'layer-plate' || part.type === 'front-plate' || part.type === 'back-plate')
  let cursorZ = 0
  for (const part of next) {
    if (part.calibration) {
      part.pose = { x: 0, y: 80, z: 0 }
      part.method = '卡槽'
      continue
    }
    if (part.type === 'layer-plate') {
      if (part.orientation === 'top') {
        part.pose = { x: part.originX ?? 0, y: part.layerIndex ?? 0, z: part.originY ?? 0 }
      } else {
        part.pose = { x: part.originX ?? 0, y: part.originY ?? 0, z: part.layerIndex ?? 0 }
      }
      part.method = '正面叠粘'
      continue
    }
    if (part.type === 'front-plate' || part.type === 'back-plate') {
      part.pose = { x: part.originX ?? 0, y: part.originY ?? 0, z: part.type === 'front-plate' ? 0 : 4 }
      part.method = '卡槽'
      cursorZ = Math.max(cursorZ, part.pose.z + part.thickness)
      continue
    }
    if (part.type === 'accessory') {
      part.pose = { x: part.originX ?? 0, y: part.originY ?? 0, z: Math.max(1, layers.length) }
      part.method = '正面叠粘'
      continue
    }
    if (part.type === 'bottom-support' || part.type === 'base-plate') {
      part.orientation = 'top'
      part.method = '卡槽'
      continue
    }
    part.method = part.type === 'side-stop' || part.type === 'side-brace' ? '卡槽' : '插接'
  }
  return next
}

function tabBeads(part: Part): Array<{ x: number; y: number; z: number; lx: number; ly: number }> {
  const tabs = part.markers.filter((marker) => marker.kind === 'tab')
  const beads: Array<{ x: number; y: number; z: number; lx: number; ly: number }> = []
  for (const marker of tabs) {
    for (let y = marker.y; y < marker.y + marker.h; y++) {
      for (let x = marker.x; x < marker.x + marker.w; x++) {
        if (!part.grid[y]?.[x]) continue
        beads.push({
          x: (part.originX ?? 0) + x,
          y: (part.originY ?? 0) + y,
          z: part.pose.z,
          lx: x,
          ly: y,
        })
      }
    }
  }
  return beads
}

function placeModeBBase(parts: Part[]): void {
  const front = parts.find((part) => part.type === 'front-plate')
  const back = parts.find((part) => part.type === 'back-plate')
  const base = parts.find((part) => part.type === 'base-plate')
  if (!front || !back || !base) return
  const tabs = [...tabBeads(front), ...tabBeads(back)]
  if (!tabs.length) return
  const baseY = Math.min(...tabs.map((tab) => tab.y))
  const tabDepth = Math.max(...tabs.map((tab) => tab.y)) - baseY + 1
  const minX = Math.min(...tabs.map((tab) => tab.x), front.originX ?? 0, back.originX ?? 0) - 2
  const maxX = Math.max(...tabs.map((tab) => tab.x), (front.originX ?? 0) + front.width, (back.originX ?? 0) + back.width) + 2
  const minZ = Math.min(front.pose.z, back.pose.z) - 1
  const maxZ = Math.max(front.pose.z + front.thickness - 1, back.pose.z + back.thickness - 1) + 1
  const grid = emptyGrid(maxX - minX + 1, maxZ - minZ + 1)
  for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid[0].length; x++) grid[y][x] = 'BF04'
  const markers: Marker[] = []
  for (const tab of tabs) {
    const x = tab.x - minX
    const y = tab.z - minZ
    if (grid[y]?.[x] !== undefined) {
      grid[y][x] = null
      markers.push({ kind: 'slot', x, y, w: 1, h: 1, label: tab.z === front.pose.z ? 'S1' : 'S2' })
    }
  }
  const rebuilt = refreshPartCounts({
    ...base,
    grid,
    originX: minX,
    originY: minZ,
    thickness: tabDepth,
    orientation: 'top',
    pose: { x: minX, y: baseY, z: minZ },
    method: '卡槽',
    markers,
    connections: [],
  })
  Object.assign(base, rebuilt)
  base.connections = [
    { targetId: front.id, type: 'slot-tab', cells: tabs.filter((tab) => tab.z === front.pose.z).map((tab) => ({ x: tab.x - minX, y: tab.z - minZ })), jointId: 'T1-S1' },
    { targetId: back.id, type: 'slot-tab', cells: tabs.filter((tab) => tab.z === back.pose.z).map((tab) => ({ x: tab.x - minX, y: tab.z - minZ })), jointId: 'T2-S2' },
  ]
  front.connections = front.connections.filter((connection) => connection.jointId !== 'T1-S1')
  back.connections = back.connections.filter((connection) => connection.jointId !== 'T2-S2')
  front.connections.push({ targetId: base.id, type: 'slot-tab', cells: tabBeads(front).map((tab) => ({ x: tab.lx, y: tab.ly })), jointId: 'T1-S1' })
  back.connections.push({ targetId: base.id, type: 'slot-tab', cells: tabBeads(back).map((tab) => ({ x: tab.lx, y: tab.ly })), jointId: 'T2-S2' })
  front.method = '卡槽'
  back.method = '卡槽'
}

function firstBodyBead(parts: Part[]): { x: number; y: number; z: number; part: Part } | null {
  for (const part of parts) {
    if (part.calibration) continue
    if (!['layer-plate', 'front-plate', 'back-plate'].includes(part.type)) continue
    const bead = assembleFromBlueprints([part]).beads[0]
    if (bead) return { x: bead.x, y: bead.y, z: bead.z, part }
  }
  return null
}

function placeLooseHardware(parts: Part[]): void {
  const front = parts.find((part) => part.type === 'front-plate')
  const back = parts.find((part) => part.type === 'back-plate')
  const anchor = firstBodyBead(parts)
  const heightStack = parts.some((part) => part.type === 'layer-plate' && part.orientation === 'top')
  let side = 0
  for (const part of parts) {
    if (heightStack) continue
    if (part.calibration) continue
    if (!['internal-support', 'side-brace', 'internal-brace', 'side-stop', 'positioning-peg', 'connector'].includes(part.type)) continue
    if (part.type === 'internal-support' && front && back) {
      part.orientation = 'front'
      part.thickness = Math.max(1, back.pose.z - front.pose.z - front.thickness)
      part.pose = {
        x: (front.originX ?? 0) + Math.max(0, Math.floor((front.width - part.width) / 2)),
        y: (front.originY ?? 0) + Math.max(0, Math.floor((front.height - part.height) / 3)),
        z: front.pose.z + front.thickness,
      }
      part.method = '插接'
      part.connections = [
        { targetId: front.id, type: 'brace', cells: [{ x: 0, y: 0 }], jointId: `SUP-${part.id}` },
        { targetId: back.id, type: 'brace', cells: [{ x: 0, y: 0 }], jointId: `SUPB-${part.id}` },
      ]
      continue
    }
    if (part.type === 'side-brace' && front) {
      part.orientation = 'front'
      part.thickness = 1
      part.pose = {
        x: (front.originX ?? 0) - part.width,
        y: (front.originY ?? 0) + 2,
        z: front.pose.z,
      }
      part.method = '卡槽'
      part.connections = [{ targetId: front.id, type: 'brace', cells: [{ x: part.width - 1, y: 0 }], jointId: `BRACE-${part.id}` }]
      front.connections.push({ targetId: part.id, type: 'brace', cells: [{ x: 0, y: 2 }], jointId: `BRACE-${part.id}` })
      continue
    }
    const host = anchor
    part.orientation = 'front'
    part.thickness = 1
    part.pose = {
      x: (host?.x ?? 0) - part.width - side,
      y: host?.y ?? 0,
      z: host?.z ?? 0,
    }
    part.method = part.type === 'side-stop' ? '卡槽' : '插接'
    if (host) {
      part.connections = [{ targetId: host.part.id, type: 'brace', cells: [{ x: 0, y: 0 }], jointId: `SEAT-${part.id}` }]
      host.part.connections.push({ targetId: part.id, type: 'brace', cells: [{ x: 0, y: 0 }], jointId: `SEAT-${part.id}` })
    }
    side += part.width + 1
  }

  const base = parts.find((part) => part.type === 'bottom-support' || part.type === 'base-plate')
  if (base?.type === 'base-plate') placeModeBBase(parts)
  if (base?.type === 'bottom-support') {
    const alreadyPlaced = parts.some((part) => part.type === 'layer-plate' && part.markers.some((marker) => marker.label === 'PEG'))
    if (!alreadyPlaced) {
      let foot = -Infinity
      let minX = Infinity
      let minZ = Infinity
      let maxX = -Infinity
      let maxZ = -Infinity
      for (const part of parts) {
        if (part.type !== 'layer-plate') continue
        for (const bead of assembleFromBlueprints([part]).beads) {
          foot = Math.max(foot, bead.y)
          minX = Math.min(minX, bead.x)
          maxX = Math.max(maxX, bead.x)
          minZ = Math.min(minZ, bead.z)
          maxZ = Math.max(maxZ, bead.z)
        }
      }
      const grid = emptyGrid(Math.max(4, maxX - minX + 5), Math.max(3, maxZ - minZ + 3))
      for (let y = 0; y < grid.length; y++) for (let x = 0; x < grid[0].length; x++) grid[y][x] = 'BF04'
      Object.assign(
        base,
        refreshPartCounts({
          ...base,
          grid,
          originX: minX - 2,
          originY: minZ - 1,
          orientation: 'top',
          thickness: 1,
          pose: { x: minX - 2, y: Number.isFinite(foot) ? foot + 1 : 1, z: minZ - 1 },
          method: '卡槽',
        }),
      )
      const host = parts.find((part) => part.type === 'layer-plate')
      if (host) {
        base.connections = [{ targetId: host.id, type: 'support', cells: [{ x: 2, y: 1 }], jointId: 'BASE' }]
        host.connections.push({ targetId: base.id, type: 'support', cells: [{ x: 0, y: 0 }], jointId: 'BASE' })
      }
    }
  }

  if (heightStack && base) {
    let cursor = base.pose.x + base.width
    for (const part of parts) {
      if (!['internal-brace', 'side-stop', 'positioning-peg', 'connector'].includes(part.type)) continue
      part.orientation = 'top'
      part.thickness = 1
      part.pose = { x: cursor, y: base.pose.y, z: base.pose.z }
      part.method = part.type === 'side-stop' ? '卡槽' : '插接'
      part.connections = [{ targetId: base.id, type: 'support', cells: [{ x: 0, y: 0 }], jointId: `SEAT-${part.id}` }]
      base.connections.push({ targetId: part.id, type: 'support', cells: [{ x: base.width - 1, y: 0 }], jointId: `SEAT-${part.id}` })
      cursor += part.width
    }
  }
}

function ensureConnections(parts: Part[]): void {
  const model = parts.filter((part) => !part.calibration)
  for (const part of model) {
    if (part.connections.length) continue
    const other = model.find((candidate) => candidate.id !== part.id)
    if (!other) continue
    const jointId = `JOIN-${part.id}`
    const type = part.method === '正面叠粘' ? 'glue' : part.method === '卡槽' ? 'brace' : 'peg'
    part.connections.push({ targetId: other.id, type, cells: [{ x: 0, y: 0 }], jointId })
    other.connections.push({ targetId: part.id, type, cells: [{ x: 0, y: 0 }], jointId })
  }
  for (const part of parts) {
    if (!part.calibration) continue
    part.connections = []
    part.method = '卡槽'
  }
}

export function applyAssembly(parts: Part[], _voxels: VoxelModel, params: InferenceParams): { parts: Part[]; assembled: AssembledModel } {
  let next = parts.map(clonePart)
  if (params.mode === 'A' && params.stackAxis === 'depth') {
    next = mateDepth(next)
    const mated = next.some((part) => part.type === 'layer-plate' && part.markers.some((marker) => marker.label === 'PEG'))
    if (!mated) {
      const decision = decideDepthAuxiliaries(next)
      next = next.filter((part) => {
        if (part.type === 'side-stop' && !decision.keepStops) return false
        if (part.type === 'internal-brace' && !decision.keepBrace) return false
        return true
      })
      next = seatBeside(next)
      placeLooseHardware(next)
    }
  } else {
    next = seatBeside(next)
    placeLooseHardware(next)
    if (params.mode === 'B') placeModeBBase(next)
  }
  const liveIds = new Set(next.map((part) => part.id))
  for (const part of next) part.connections = part.connections.filter((connection) => liveIds.has(connection.targetId))
  ensureConnections(next)
  for (const part of next) {
    if (!part.pose) part.pose = { x: part.originX ?? 0, y: part.originY ?? 0, z: part.layerIndex ?? 0 }
    if (!part.method) part.method = '正面叠粘'
  }
  next = stabilizeBase(next)
  next = next.map((part) => syncPartVoxelCounts(part))
  return { parts: next, assembled: assembleFromBlueprints(next) }
}
