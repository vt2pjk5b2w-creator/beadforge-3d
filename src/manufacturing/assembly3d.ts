import type { AssembledModel, Part, PlacedBead } from '../types/project.ts'

const NEIGHBORS: Array<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]

export function beadKey(x: number, y: number, z: number): string {
  return `${x},${y},${z}`
}

export function placePart(part: Part): PlacedBead[] {
  const pose = part.pose ?? { x: part.originX ?? 0, y: part.originY ?? 0, z: part.layerIndex ?? 0 }
  const beads: PlacedBead[] = []
  const thick = Math.max(1, part.thickness)
  for (let gy = 0; gy < part.height; gy++) {
    for (let gx = 0; gx < part.width; gx++) {
      const code = part.grid[gy]?.[gx]
      if (!code) continue
      for (let t = 0; t < thick; t++) {
        let x = pose.x
        let y = pose.y
        let z = pose.z
        if (part.orientation === 'side') {
          x = pose.x + t
          y = pose.y + gy
          z = pose.z + gx
        } else if (part.orientation === 'top' || part.orientation === 'bottom') {
          x = pose.x + gx
          y = pose.y + t
          z = pose.z + gy
        } else {
          x = pose.x + gx
          y = pose.y + gy
          z = pose.z + t
        }
        beads.push({ partId: part.id, x, y, z, code })
      }
    }
  }
  return beads
}

export function assembleFromBlueprints(parts: Part[]): AssembledModel {
  const beads = parts.filter((part) => !part.calibration).flatMap((part) => placePart(part))
  return { beads, beadCount: beads.length }
}

export interface PartMateResult {
  id: string
  ok: boolean
  beads: number
  collisions: number
  neighbors: string[]
  detail: string
  detailEn: string
}

export interface CenterOfGravity {
  x: number
  y: number
  z: number
}

export interface SupportCheck {
  ok: boolean
  cog: CenterOfGravity | null
  margin: number
  detail: string
  detailEn: string
}

export interface ReassemblyResult {
  ok: boolean
  model: AssembledModel
  collisions: Array<{ key: string; parts: string[] }>
  floating: string[]
  duplicates: number
  baseUnderFeet: boolean
  baseDetail: string
  baseDetailEn: string
  cogInsideBase: boolean
  cogDetail: string
  cogDetailEn: string
  cog: CenterOfGravity | null
  unionMatch: boolean
  unionDetail: string
  unionDetailEn: string
  parts: PartMateResult[]
}

function modelParts(parts: Part[]): Part[] {
  return parts.filter((part) => !part.calibration && part.beadCount > 0)
}

export function lowestFootRow(parts: Part[]): number | null {
  let foot: number | null = null
  for (const part of parts) {
    if (part.type !== 'layer-plate' && part.type !== 'front-plate' && part.type !== 'back-plate') continue
    const tabCells = new Set(
      part.markers
        .filter((marker) => marker.kind === 'tab')
        .flatMap((marker) => {
          const cells: string[] = []
          for (let y = marker.y; y < marker.y + marker.h; y++) {
            for (let x = marker.x; x < marker.x + marker.w; x++) cells.push(`${x},${y}`)
          }
          return cells
        }),
    )
    for (const bead of placePart(part)) {
      const localX = part.orientation === 'side' ? bead.z - part.pose.z : bead.x - part.pose.x
      const localY = part.orientation === 'top' || part.orientation === 'bottom' ? bead.z - part.pose.z : bead.y - part.pose.y
      if (tabCells.has(`${localX},${localY}`)) continue
      foot = foot === null ? bead.y : Math.max(foot, bead.y)
    }
  }
  return foot
}

export function centerOfGravity(parts: Part[]): CenterOfGravity | null {
  const beads = assembleFromBlueprints(parts).beads
  if (!beads.length) return null
  let x = 0
  let y = 0
  let z = 0
  for (const bead of beads) {
    x += bead.x
    y += bead.y
    z += bead.z
  }
  return { x: x / beads.length, y: y / beads.length, z: z / beads.length }
}

function cross(origin: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }): number {
  return (a.x - origin.x) * (b.z - origin.z) - (a.z - origin.z) * (b.x - origin.x)
}

function convexHull(points: Array<{ x: number; z: number }>): Array<{ x: number; z: number }> {
  const pts = [...points].sort((a, b) => a.x - b.x || a.z - b.z)
  const unique: Array<{ x: number; z: number }> = []
  for (const point of pts) {
    const prev = unique[unique.length - 1]
    if (!prev || prev.x !== point.x || prev.z !== point.z) unique.push(point)
  }
  if (unique.length <= 2) return unique
  const lower: Array<{ x: number; z: number }> = []
  for (const point of unique) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop()
    lower.push(point)
  }
  const upper: Array<{ x: number; z: number }> = []
  for (let i = unique.length - 1; i >= 0; i--) {
    const point = unique[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) upper.pop()
    upper.push(point)
  }
  lower.pop()
  upper.pop()
  return lower.concat(upper)
}

function distanceToSegment(point: { x: number; z: number }, a: { x: number; z: number }, b: { x: number; z: number }): number {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const length = dx * dx + dz * dz
  if (length === 0) return Math.hypot(point.x - a.x, point.z - a.z)
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.z - a.z) * dz) / length))
  return Math.hypot(point.x - (a.x + t * dx), point.z - (a.z + t * dz))
}

function distanceToHull(point: { x: number; z: number }, hull: Array<{ x: number; z: number }>): number {
  if (!hull.length) return Infinity
  if (hull.length === 1) return Math.hypot(point.x - hull[0].x, point.z - hull[0].z)
  let min = Infinity
  for (let i = 0; i < hull.length; i++) {
    min = Math.min(min, distanceToSegment(point, hull[i], hull[(i + 1) % hull.length]))
  }
  return min
}

function insideHull(point: { x: number; z: number }, hull: Array<{ x: number; z: number }>): boolean {
  if (hull.length < 3) return distanceToHull(point, hull) <= 0.51
  let sign = 0
  for (let i = 0; i < hull.length; i++) {
    const value = cross(hull[i], hull[(i + 1) % hull.length], point)
    if (Math.abs(value) < 1e-8) continue
    const next = value > 0 ? 1 : -1
    if (!sign) sign = next
    else if (next !== sign) return false
  }
  return true
}

export function checkBaseSupport(parts: Part[]): SupportCheck {
  const base = parts.find((part) => !part.calibration && (part.type === 'bottom-support' || part.type === 'base-plate'))
  const cog = centerOfGravity(parts)
  if (!base || !cog) {
    return {
      ok: false,
      cog,
      margin: 0,
      detail: '缺少底座或装配豆粒，无法计算重心投影',
      detailEn: 'Base or assembled beads missing; center of gravity cannot be projected',
    }
  }
  const footprint = placePart(base).map((bead) => ({ x: bead.x, z: bead.z }))
  const hull = convexHull(footprint)
  const point = { x: cog.x, z: cog.z }
  const inside = insideHull(point, hull) || distanceToHull(point, hull) <= 0.5
  const rawMargin = insideHull(point, hull) ? distanceToHull(point, hull) : -distanceToHull(point, hull)
  const margin = inside ? Math.max(0, rawMargin) + 0.5 : rawMargin
  const baseName = `${base.id} ${base.name}`
  return {
    ok: inside,
    cog,
    margin,
    detail: inside
      ? `${baseName} 数字重心投影 X${cog.x.toFixed(2)} / Z${cog.z.toFixed(2)} 落在支撑足印内，裕量 ${margin.toFixed(2)} 格。实物防倾倒未验证。`
      : `${baseName} 数字重心投影 X${cog.x.toFixed(2)} / Z${cog.z.toFixed(2)} 落在支撑足印外。实物防倾倒未验证。`,
    detailEn: inside
      ? `${base.id} digital center of gravity X${cog.x.toFixed(2)} / Z${cog.z.toFixed(2)} projects inside the support footprint, margin ${margin.toFixed(2)} cells. Physical tip resistance is unverified.`
      : `${base.id} digital center of gravity X${cog.x.toFixed(2)} / Z${cog.z.toFixed(2)} projects outside the support footprint. Physical tip resistance is unverified.`,
  }
}

function growBase(base: Part, growMinX: boolean, growMaxX: boolean, growMinZ: boolean, growMaxZ: boolean): Part {
  const addLeft = growMinX ? 1 : 0
  const addRight = growMaxX ? 1 : 0
  const addTop = growMinZ ? 1 : 0
  const addBottom = growMaxZ ? 1 : 0
  const width = base.width + addLeft + addRight
  const height = base.height + addTop + addBottom
  const grid = emptySupportGrid(width, height)
  for (let y = 0; y < base.height; y++) {
    for (let x = 0; x < base.width; x++) {
      grid[y + addTop][x + addLeft] = base.grid[y][x] ?? 'BF04'
    }
  }
  // Newly grown rim stays solid so the support footprint actually expands.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (grid[y][x] == null && (x < addLeft || y < addTop || x >= width - addRight || y >= height - addBottom)) grid[y][x] = 'BF04'
    }
  }
  const markers = base.markers.map((marker) => ({ ...marker, x: marker.x + addLeft, y: marker.y + addTop }))
  const originX = (base.originX ?? base.pose.x) - addLeft
  const originY = (base.originY ?? base.pose.z) - addTop
  const colorCounts: Record<string, number> = {}
  let beadCount = 0
  for (const row of grid) {
    for (const cell of row) {
      if (!cell) continue
      beadCount++
      colorCounts[cell] = (colorCounts[cell] ?? 0) + 1
    }
  }
  return {
    ...base,
    grid,
    width,
    height,
    originX,
    originY,
    pose: { x: base.pose.x - addLeft, y: base.pose.y, z: base.pose.z - addTop },
    markers,
    connections: base.connections.map((connection) => ({
      ...connection,
      cells: connection.cells.map((cell) => ({ x: cell.x + addLeft, y: cell.y + addTop })),
    })),
    beadCount,
    colorCounts,
  }
}

function emptySupportGrid(width: number, height: number): Array<Array<string | null>> {
  return Array.from({ length: height }, () => Array.from({ length: width }, () => null))
}

export function stabilizeBase(parts: Part[]): Part[] {
  let next = parts.map((part) => ({
    ...part,
    grid: part.grid.map((row) => row.slice()),
    markers: part.markers.map((marker) => ({ ...marker })),
    connections: part.connections.map((connection) => ({ ...connection, cells: connection.cells.map((cell) => ({ ...cell })) })),
    pose: { ...part.pose },
  }))
  for (let step = 0; step < 8; step++) {
    const support = checkBaseSupport(next)
    if (support.ok && support.margin >= 0.5) return next
    const index = next.findIndex((part) => part.type === 'bottom-support' || part.type === 'base-plate')
    if (index < 0 || !support.cog) return next
    const base = next[index]
    const beads = placePart(base)
    if (!beads.length) return next
    const minX = Math.min(...beads.map((bead) => bead.x))
    const maxX = Math.max(...beads.map((bead) => bead.x))
    const minZ = Math.min(...beads.map((bead) => bead.z))
    const maxZ = Math.max(...beads.map((bead) => bead.z))
    const cog = support.cog
    next[index] = growBase(
      base,
      cog.x < minX + 0.5 || support.margin < 0.5,
      cog.x > maxX - 0.5 || support.margin < 0.5,
      cog.z < minZ + 0.5 || support.margin < 0.5,
      cog.z > maxZ - 0.5 || support.margin < 0.5,
    )
  }
  return next
}

export function reassemble(parts: Part[], expected?: AssembledModel | null): ReassemblyResult {
  const active = modelParts(parts)
  const placed = active.map((part) => ({ part, beads: placePart(part) }))
  const occupancy = new Map<string, string[]>()
  for (const item of placed) {
    for (const bead of item.beads) {
      const key = beadKey(bead.x, bead.y, bead.z)
      const owners = occupancy.get(key) ?? []
      owners.push(item.part.id)
      occupancy.set(key, owners)
    }
  }

  const collisions: Array<{ key: string; parts: string[] }> = []
  let duplicates = 0
  for (const [key, owners] of occupancy) {
    if (owners.length > 1) {
      collisions.push({ key, parts: [...new Set(owners)] })
      duplicates += owners.length - 1
    }
  }

  const neighborMap = new Map<string, Set<string>>()
  for (const item of placed) neighborMap.set(item.part.id, new Set())
  for (const item of placed) {
    for (const bead of item.beads) {
      for (const [dx, dy, dz] of NEIGHBORS) {
        const owners = occupancy.get(beadKey(bead.x + dx, bead.y + dy, bead.z + dz))
        if (!owners) continue
        for (const other of owners) {
          if (other !== item.part.id) neighborMap.get(item.part.id)?.add(other)
        }
      }
    }
  }

  const floating = active.filter((part) => (neighborMap.get(part.id)?.size ?? 0) === 0).map((part) => part.id)
  const model = assembleFromBlueprints(parts)
  const unique = new Set(model.beads.map((bead) => beadKey(bead.x, bead.y, bead.z)))
  const expectedBeads = expected?.beads ?? model.beads
  const expectedKeys = new Set(expectedBeads.map((bead) => `${bead.partId}:${beadKey(bead.x, bead.y, bead.z)}:${bead.code}`))
  const actualKeys = new Set(model.beads.map((bead) => `${bead.partId}:${beadKey(bead.x, bead.y, bead.z)}:${bead.code}`))
  let unionMatch = expectedKeys.size === actualKeys.size && model.beadCount === (expected?.beadCount ?? model.beadCount)
  if (unionMatch) {
    for (const key of expectedKeys) {
      if (!actualKeys.has(key)) {
        unionMatch = false
        break
      }
    }
  }
  if (unique.size !== model.beadCount) unionMatch = false

  const base = active.find((part) => part.type === 'bottom-support' || part.type === 'base-plate')
  const foot = lowestFootRow(parts)
  let baseUnderFeet = true
  let baseDetail = '无底座零件'
  let baseDetailEn = 'No base part'
  if (base && foot !== null) {
    const baseBeads = placePart(base)
    const baseTop = Math.min(...baseBeads.map((bead) => bead.y))
    baseUnderFeet = baseBeads.length > 0 && baseTop > foot && baseBeads.every((bead) => bead.y > foot)
    baseDetail = baseUnderFeet
      ? `${base.id} 位于脚底行 ${foot} 之下，底座顶行 ${baseTop}`
      : `${base.id} 未完全位于脚底之下（脚底行 ${foot}，底座顶行 ${baseTop}）`
    baseDetailEn = baseUnderFeet
      ? `${base.id} sits below foot row ${foot}; base top row ${baseTop}`
      : `${base.id} is not fully below the feet (foot row ${foot}, base top row ${baseTop})`
  } else if (base) {
    baseUnderFeet = false
    baseDetail = `${base.id} 找不到脚底基准行`
    baseDetailEn = `${base.id} has no foot baseline`
  }

  const partResults: PartMateResult[] = active.map((part) => {
    const beads = placePart(part)
    const hit = collisions.filter((collision) => collision.parts.includes(part.id)).length
    const neighbors = [...(neighborMap.get(part.id) ?? [])].sort()
    const expectedBeadsForPart = beads.length
    const ok = hit === 0 && neighbors.length > 0 && beads.length === expectedBeadsForPart && beads.length > 0
    return {
      id: part.id,
      ok,
      beads: beads.length,
      collisions: hit,
      neighbors,
      detail: ok
        ? `${part.id} 放置 ${beads.length} 豆，碰撞 0，邻接 ${neighbors.join('、')}`
        : `${part.id} 放置 ${beads.length} 豆，碰撞 ${hit}，邻接 ${neighbors.join('、') || '无'}`,
      detailEn: ok
        ? `${part.id} placed ${beads.length} beads, 0 collisions, neighbors ${neighbors.join(', ')}`
        : `${part.id} placed ${beads.length} beads, collisions ${hit}, neighbors ${neighbors.join(', ') || 'none'}`,
    }
  })

  const support = checkBaseSupport(parts)
  const ok =
    collisions.length === 0 &&
    floating.length === 0 &&
    duplicates === 0 &&
    unionMatch &&
    baseUnderFeet &&
    support.ok &&
    partResults.every((part) => part.ok) &&
    unique.size === model.beadCount

  return {
    ok,
    model,
    collisions,
    floating,
    duplicates,
    baseUnderFeet,
    baseDetail,
    baseDetailEn,
    cogInsideBase: support.ok,
    cogDetail: support.detail,
    cogDetailEn: support.detailEn,
    cog: support.cog,
    unionMatch,
    unionDetail: unionMatch
      ? `图纸回装 ${model.beadCount} 豆，与装配模型坐标完全一致`
      : `图纸回装与装配模型不一致（回装 ${model.beadCount} 豆，对照 ${expected?.beadCount ?? model.beadCount}）`,
    unionDetailEn: unionMatch
      ? `Blueprint reassembly ${model.beadCount} beads matches the assembled coordinates`
      : `Blueprint reassembly does not match the assembled model (${model.beadCount} vs ${expected?.beadCount ?? model.beadCount})`,
    parts: partResults,
  }
}
