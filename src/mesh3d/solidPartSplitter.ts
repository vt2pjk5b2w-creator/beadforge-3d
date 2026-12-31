import type { ProvenanceStatus, UnifiedVoxel, UnifiedVoxelModel } from './unifiedVoxel.ts'
import {
  BEAD_PITCH_MM,
  ROD_DIAMETER_MM,
  planeAxes,
  type AssemblyPlan,
  type IronablePart,
  type MatingConnector,
  type PartCell,
  type SolidSubPartSummary,
  type SplitAxis,
} from './panelSplit.ts'

export type AxisChoice = SplitAxis | 'auto'

export interface SolidSplitOptions {
  hollow?: boolean
  axis?: AxisChoice
  minFragmentBeads?: number
}

export interface SolidSplitResult {
  model: UnifiedVoxelModel
  plan: AssemblyPlan
  conserved: boolean
  subPartCount: number
  plateCount: number
}

interface VoxelRef {
  x: number
  y: number
  z: number
  code: string
  rgb: [number, number, number]
  status: ProvenanceStatus
  colorSource: string
}

const NEIGHBORS: Array<[number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
]

const AXES: SplitAxis[] = ['x', 'y', 'z']

function keyOf(x: number, y: number, z: number): string {
  return `${x},${y},${z}`
}

function parseKey(key: string): { x: number; y: number; z: number } {
  const [x, y, z] = key.split(',').map(Number)
  return { x, y, z }
}

function inBounds(x: number, y: number, z: number, dimensions: [number, number, number]): boolean {
  return x >= 0 && y >= 0 && z >= 0 && x < dimensions[0] && y < dimensions[1] && z < dimensions[2]
}

function coordOf(cell: { x: number; y: number; z: number }, axis: SplitAxis): number {
  return cell[axis]
}

function occupiedMap(model: UnifiedVoxelModel): Map<string, VoxelRef> {
  const map = new Map<string, VoxelRef>()
  for (const voxel of model.voxels) {
    if (!voxel.occupied) continue
    map.set(keyOf(voxel.x, voxel.y, voxel.z), {
      x: voxel.x,
      y: voxel.y,
      z: voxel.z,
      code: voxel.colorId ?? 'UNK',
      rgb: voxel.rgb,
      status: voxel.status,
      colorSource: voxel.colorSource,
    })
  }
  return map
}

function majorityNeighbor(map: Map<string, VoxelRef>, x: number, y: number, z: number): VoxelRef | null {
  const counts = new Map<string, { n: number; sample: VoxelRef }>()
  for (const [dx, dy, dz] of NEIGHBORS) {
    const neighbor = map.get(keyOf(x + dx, y + dy, z + dz))
    if (!neighbor) continue
    const current = counts.get(neighbor.code)
    if (current) current.n++
    else counts.set(neighbor.code, { n: 1, sample: neighbor })
  }
  let best: { n: number; sample: VoxelRef } | null = null
  for (const entry of counts.values()) {
    if (!best || entry.n > best.n || (entry.n === best.n && entry.sample.code < best.sample.code)) best = entry
  }
  return best?.sample ?? null
}

export function fillEnclosedCavities(model: UnifiedVoxelModel): UnifiedVoxelModel {
  const dimensions = model.metadata.dimensions
  const occupied = occupiedMap(model)
  const exterior = new Set<string>()
  const queue: Array<{ x: number; y: number; z: number }> = []

  const tryEnqueue = (x: number, y: number, z: number) => {
    if (!inBounds(x, y, z, dimensions)) return
    const key = keyOf(x, y, z)
    if (occupied.has(key) || exterior.has(key)) return
    exterior.add(key)
    queue.push({ x, y, z })
  }

  for (let z = 0; z < dimensions[2]; z++) {
    for (let y = 0; y < dimensions[1]; y++) {
      for (let x = 0; x < dimensions[0]; x++) {
        if (x === 0 || y === 0 || z === 0 || x === dimensions[0] - 1 || y === dimensions[1] - 1 || z === dimensions[2] - 1) {
          tryEnqueue(x, y, z)
        }
      }
    }
  }
  while (queue.length) {
    const cell = queue.pop()!
    for (const [dx, dy, dz] of NEIGHBORS) tryEnqueue(cell.x + dx, cell.y + dy, cell.z + dz)
  }

  const filled = new Map(occupied)
  let progressed = true
  while (progressed) {
    progressed = false
    for (let z = 0; z < dimensions[2]; z++) {
      for (let y = 0; y < dimensions[1]; y++) {
        for (let x = 0; x < dimensions[0]; x++) {
          const key = keyOf(x, y, z)
          if (filled.has(key) || exterior.has(key)) continue
          const sample = majorityNeighbor(filled, x, y, z)
          if (!sample) continue
          filled.set(key, {
            x,
            y,
            z,
            code: sample.code,
            rgb: sample.rgb,
            status: 'INFERRED',
            colorSource: 'solid-cavity-fill',
          })
          progressed = true
        }
      }
    }
  }

  const voxels: UnifiedVoxel[] = [...filled.values()].map((cell) => ({
    x: cell.x,
    y: cell.y,
    z: cell.z,
    occupied: true,
    rgb: cell.rgb,
    colorId: cell.code,
    colorSource: cell.colorSource,
    status: cell.status,
  }))
  return {
    metadata: {
      ...model.metadata,
      voxelCount: voxels.length,
    },
    voxels,
  }
}

function connectedComponents(keys: Iterable<string>, allowed?: Set<string>): string[][] {
  const pool = allowed ?? new Set(keys)
  const seen = new Set<string>()
  const components: string[][] = []
  for (const start of pool) {
    if (seen.has(start)) continue
    const cells: string[] = []
    const stack = [start]
    seen.add(start)
    while (stack.length) {
      const key = stack.pop()!
      cells.push(key)
      const { x, y, z } = parseKey(key)
      for (const [dx, dy, dz] of NEIGHBORS) {
        const next = keyOf(x + dx, y + dy, z + dz)
        if (!pool.has(next) || seen.has(next)) continue
        seen.add(next)
        stack.push(next)
      }
    }
    cells.sort()
    components.push(cells)
  }
  components.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]))
  return components
}

function contactCount(cells: string[], owner: Map<string, number>, target: number): number {
  let n = 0
  const set = new Set(cells)
  for (const key of cells) {
    const { x, y, z } = parseKey(key)
    for (const [dx, dy, dz] of NEIGHBORS) {
      const next = keyOf(x + dx, y + dy, z + dz)
      if (set.has(next)) continue
      if (owner.get(next) === target) n++
    }
  }
  return n
}

export function segmentSolidSubParts(model: UnifiedVoxelModel, minFragmentBeads = 6): Map<string, number> {
  const voxels = occupiedMap(model)
  const keys = [...voxels.keys()]
  const owner = new Map<string, number>()
  let nextId = 1

  const spatial = connectedComponents(keys)
  for (const component of spatial) {
    const byColor = new Map<string, string[]>()
    for (const key of component) {
      const code = voxels.get(key)!.code
      const list = byColor.get(code) ?? []
      list.push(key)
      byColor.set(code, list)
    }
    const regions: string[][] = []
    for (const colorKeys of byColor.values()) {
      regions.push(...connectedComponents(colorKeys, new Set(colorKeys)))
    }
    regions.sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]))
    for (const region of regions) {
      const id = nextId++
      for (const key of region) owner.set(key, id)
    }

    let merged = true
    while (merged) {
      merged = false
      const groups = new Map<number, string[]>()
      for (const key of component) {
        const id = owner.get(key)!
        const list = groups.get(id) ?? []
        list.push(key)
        groups.set(id, list)
      }
      const small = [...groups.entries()].filter(([, cells]) => cells.length < minFragmentBeads).sort((a, b) => a[1].length - b[1].length)
      for (const [id, cells] of small) {
        let bestId = -1
        let bestContact = 0
        for (const [otherId, otherCells] of groups) {
          if (otherId === id || otherCells.length === 0) continue
          const contact = contactCount(cells, owner, otherId)
          if (contact > bestContact || (contact === bestContact && contact > 0 && otherCells.length > (groups.get(bestId)?.length ?? 0))) {
            bestContact = contact
            bestId = otherId
          }
        }
        if (bestId < 0 || bestContact === 0) continue
        for (const key of cells) owner.set(key, bestId)
        merged = true
        break
      }
    }
  }

  const remap = new Map<number, number>()
  let compact = 1
  const ordered = [...new Set(owner.values())].sort((a, b) => a - b)
  for (const id of ordered) remap.set(id, compact++)
  for (const [key, id] of owner) owner.set(key, remap.get(id)!)
  return owner
}

function groupOwner(owner: Map<string, number>): Map<number, string[]> {
  const groups = new Map<number, string[]>()
  for (const [key, id] of owner) {
    const list = groups.get(id) ?? []
    list.push(key)
    groups.set(id, list)
  }
  return groups
}

function interiorHoleKeys(cells: string[]): string[] {
  if (!cells.length) return []
  const members = new Set(cells)
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (const key of cells) {
    const cell = parseKey(key)
    minX = Math.min(minX, cell.x)
    minY = Math.min(minY, cell.y)
    minZ = Math.min(minZ, cell.z)
    maxX = Math.max(maxX, cell.x)
    maxY = Math.max(maxY, cell.y)
    maxZ = Math.max(maxZ, cell.z)
  }
  const exterior = new Set<string>()
  const queue: Array<{ x: number; y: number; z: number }> = []
  const tryEnqueue = (x: number, y: number, z: number) => {
    if (x < minX || y < minY || z < minZ || x > maxX || y > maxY || z > maxZ) return
    const key = keyOf(x, y, z)
    if (members.has(key) || exterior.has(key)) return
    exterior.add(key)
    queue.push({ x, y, z })
  }
  for (let z = minZ; z <= maxZ; z++) {
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        if (x === minX || y === minY || z === minZ || x === maxX || y === maxY || z === maxZ) tryEnqueue(x, y, z)
      }
    }
  }
  while (queue.length) {
    const cell = queue.pop()!
    for (const [dx, dy, dz] of NEIGHBORS) tryEnqueue(cell.x + dx, cell.y + dy, cell.z + dz)
  }
  const holes: string[] = []
  for (let z = minZ; z <= maxZ; z++) {
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const key = keyOf(x, y, z)
        if (!members.has(key) && !exterior.has(key)) holes.push(key)
      }
    }
  }
  return holes
}

export function mergeHollowSubParts(owner: Map<string, number>): Map<string, number> {
  let merged = true
  while (merged) {
    merged = false
    const groups = groupOwner(owner)
    for (const [id, cells] of groups) {
      const holes = interiorHoleKeys(cells)
      if (!holes.length) continue
      const votes = new Map<number, number>()
      for (const key of holes) {
        const other = owner.get(key)
        if (!other || other === id) continue
        votes.set(other, (votes.get(other) ?? 0) + 1)
      }
      let bestId = -1
      let bestVotes = 0
      for (const [other, count] of votes) {
        if (count > bestVotes) {
          bestVotes = count
          bestId = other
        }
      }
      if (bestId < 0) {
        for (const key of cells) {
          const cell = parseKey(key)
          for (const [dx, dy, dz] of NEIGHBORS) {
            const other = owner.get(keyOf(cell.x + dx, cell.y + dy, cell.z + dz))
            if (!other || other === id) continue
            votes.set(other, (votes.get(other) ?? 0) + 1)
          }
        }
        for (const [other, count] of votes) {
          if (count > bestVotes) {
            bestVotes = count
            bestId = other
          }
        }
      }
      if (bestId < 0) continue
      for (const key of cells) owner.set(key, bestId)
      merged = true
      break
    }
  }
  return owner
}

function layerIslands(cells: VoxelRef[], axis: SplitAxis): number {
  const axes = planeAxes(axis)
  const byLayer = new Map<number, Set<string>>()
  for (const cell of cells) {
    const layer = coordOf(cell, axis)
    const set = byLayer.get(layer) ?? new Set<string>()
    set.add(`${cell[axes.u]},${cell[axes.v]}`)
    byLayer.set(layer, set)
  }
  let islands = 0
  for (const set of byLayer.values()) {
    const seen = new Set<string>()
    for (const start of set) {
      if (seen.has(start)) continue
      islands++
      const stack = [start]
      seen.add(start)
      while (stack.length) {
        const [u, v] = stack.pop()!.split(',').map(Number)
        for (const [du, dv] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const next = `${u + du},${v + dv}`
          if (!set.has(next) || seen.has(next)) continue
          seen.add(next)
          stack.push(next)
        }
      }
    }
  }
  return islands
}

function axisScore(cells: VoxelRef[], axis: SplitAxis): { score: number; islands: number; variation: number; extent: number } {
  const layers = new Map<number, number>()
  for (const cell of cells) {
    const layer = coordOf(cell, axis)
    layers.set(layer, (layers.get(layer) ?? 0) + 1)
  }
  const coords = [...layers.keys()].sort((a, b) => a - b)
  const areas = coords.map((coord) => layers.get(coord)!)
  let variation = 0
  for (let i = 1; i < areas.length; i++) variation += Math.abs(areas[i] - areas[i - 1])
  const islands = layerIslands(cells, axis)
  const extent = coords.length
  const extraIslands = Math.max(0, islands - extent)
  const score = extraIslands * 1000 + variation * 10
  return { score, islands, variation, extent }
}

export function chooseSliceAxis(cells: Array<{ x: number; y: number; z: number }>, preferred: AxisChoice = 'auto'): SplitAxis {
  if (preferred !== 'auto') return preferred
  const refs = cells.map((cell) => ({ ...cell, code: '', rgb: [0, 0, 0] as [number, number, number], status: 'INFERRED' as const, colorSource: '' }))
  let best: SplitAxis = 'y'
  let bestScore = Number.POSITIVE_INFINITY
  let bestExtent = -1
  for (const axis of AXES) {
    const scored = axisScore(refs, axis)
    if (scored.score < bestScore || (scored.score === bestScore && scored.extent > bestExtent)) {
      bestScore = scored.score
      bestExtent = scored.extent
      best = axis
    }
  }
  return best
}

function findIslands(mask: Uint8Array, width: number, height: number): Array<Array<{ u: number; v: number }>> {
  const seen = new Uint8Array(mask.length)
  const islands: Array<Array<{ u: number; v: number }>> = []
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      const start = v * width + u
      if (!mask[start] || seen[start]) continue
      const cells: Array<{ u: number; v: number }> = []
      const stack = [{ u, v }]
      seen[start] = 1
      while (stack.length) {
        const cell = stack.pop()!
        cells.push(cell)
        for (const [du, dv] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nu = cell.u + du
          const nv = cell.v + dv
          if (nu < 0 || nv < 0 || nu >= width || nv >= height) continue
          const i = nv * width + nu
          if (!mask[i] || seen[i]) continue
          seen[i] = 1
          stack.push({ u: nu, v: nv })
        }
      }
      cells.sort((a, b) => a.v - b.v || a.u - b.u)
      islands.push(cells)
    }
  }
  islands.sort((a, b) => a[0].v - b[0].v || a[0].u - b[0].u)
  return islands
}

function sliceSubPart(
  subPartId: string,
  cells: VoxelRef[],
  axis: SplitAxis,
  geometryStatus: ProvenanceStatus,
): IronablePart[] {
  const axes = planeAxes(axis)
  const layers = [...new Set(cells.map((cell) => coordOf(cell, axis)))].sort((a, b) => a - b)
  const plates: IronablePart[] = []
  let plateNumber = 1
  for (const layer of layers) {
    const layerCells = cells.filter((cell) => coordOf(cell, axis) === layer)
    const us = layerCells.map((cell) => cell[axes.u])
    const vs = layerCells.map((cell) => cell[axes.v])
    const minU = Math.min(...us)
    const maxU = Math.max(...us)
    const minV = Math.min(...vs)
    const maxV = Math.max(...vs)
    const width = maxU - minU + 1
    const height = maxV - minV + 1
    const mask = new Uint8Array(width * height)
    const at = new Map<string, VoxelRef>()
    for (const cell of layerCells) {
      const u = cell[axes.u] - minU
      const v = cell[axes.v] - minV
      mask[v * width + u] = 1
      at.set(`${u},${v}`, cell)
    }
    const islands = findIslands(mask, width, height)
    islands.forEach((island, islandIndex) => {
      const islandMinU = Math.min(...island.map((cell) => cell.u))
      const islandMaxU = Math.max(...island.map((cell) => cell.u))
      const islandMinV = Math.min(...island.map((cell) => cell.v))
      const islandMaxV = Math.max(...island.map((cell) => cell.v))
      const partW = islandMaxU - islandMinU + 1
      const partH = islandMaxV - islandMinV + 1
      const grid: Array<Array<string | null>> = Array.from({ length: partH }, () => Array.from({ length: partW }, () => null))
      const colorCounts: Record<string, number> = {}
      const partCells: PartCell[] = []
      let inferred = false
      for (const cell of island) {
        const voxel = at.get(`${cell.u},${cell.v}`)!
        grid[cell.v - islandMinV][cell.u - islandMinU] = voxel.code
        colorCounts[voxel.code] = (colorCounts[voxel.code] ?? 0) + 1
        partCells.push({ x: voxel.x, y: voxel.y, z: voxel.z, code: voxel.code })
        if (voxel.status !== 'OBSERVED') inferred = true
      }
      plates.push({
        id: `${subPartId}-L${String(plateNumber).padStart(2, '0')}`,
        layerIndex: layer,
        islandIndex,
        axis,
        originU: minU + islandMinU,
        originV: minV + islandMinV,
        width: partW,
        height: partH,
        grid,
        holes: [],
        pins: [],
        beadCount: partCells.length,
        colorCounts,
        geometryStatus,
        colorStatus: inferred ? 'INFERRED' : 'OBSERVED',
        cells: partCells,
        subPartId,
      })
      plateNumber++
    })
  }
  return plates
}

function plateForCell(plates: IronablePart[], cell: { x: number; y: number; z: number }): IronablePart | undefined {
  return plates.find((plate) => plate.cells.some((item) => item.x === cell.x && item.y === cell.y && item.z === cell.z))
}

function localPin(plate: IronablePart, cell: { x: number; y: number; z: number }): { x: number; y: number } {
  const axes = planeAxes(plate.axis)
  return { x: cell[axes.u] - plate.originU, y: cell[axes.v] - plate.originV }
}

export function detectMatingConnectors(
  owner: Map<string, number>,
  plates: IronablePart[],
  subPartIds: Map<number, string>,
): MatingConnector[] {
  const pairContacts = new Map<string, Array<{ a: { x: number; y: number; z: number }; b: { x: number; y: number; z: number } }>>()
  for (const [key, id] of owner) {
    const cell = parseKey(key)
    for (const [dx, dy, dz] of NEIGHBORS) {
      const nextKey = keyOf(cell.x + dx, cell.y + dy, cell.z + dz)
      const other = owner.get(nextKey)
      if (!other || other <= id) continue
      const pair = `${id}|${other}`
      const list = pairContacts.get(pair) ?? []
      list.push({ a: cell, b: parseKey(nextKey) })
      pairContacts.set(pair, list)
    }
  }

  const connectors: MatingConnector[] = []
  let index = 1
  for (const [pair, contacts] of [...pairContacts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const [idA, idB] = pair.split('|').map(Number)
    const partA = subPartIds.get(idA)!
    const partB = subPartIds.get(idB)!
    const uniqueA = new Map<string, { x: number; y: number; z: number }>()
    for (const contact of contacts) uniqueA.set(keyOf(contact.a.x, contact.a.y, contact.a.z), contact.a)
    const surface = [...uniqueA.values()].sort((a, b) => a.y - b.y || a.x - b.x || a.z - b.z)
    const pins = surface.length <= 2 ? surface : [surface[Math.floor(surface.length / 3)], surface[Math.floor((surface.length * 2) / 3)]]
    const tabs = surface.filter((_, i) => i % 2 === 0).slice(0, 8)
    const connector: MatingConnector = {
      id: `C${String(index).padStart(2, '0')}`,
      partA,
      partB,
      contactBeads: contacts.length,
      pins,
      tabs,
    }
    connectors.push(connector)
    for (const pin of pins) {
      const mate = contacts.find((contact) => contact.a.x === pin.x && contact.a.y === pin.y && contact.a.z === pin.z)?.b
      const plateA = plateForCell(plates, pin)
      const plateB = mate ? plateForCell(plates, mate) : undefined
      if (plateA) {
        const local = localPin(plateA, pin)
        plateA.pins = [...(plateA.pins ?? []), { ...local, id: connector.id, mateId: partB }]
      }
      if (plateB && mate) {
        const local = localPin(plateB, mate)
        plateB.pins = [...(plateB.pins ?? []), { ...local, id: connector.id, mateId: partA }]
      }
    }
    index++
  }
  return connectors
}

function centroidOf(cells: VoxelRef[]): { x: number; y: number; z: number } {
  const n = Math.max(1, cells.length)
  return {
    x: cells.reduce((sum, cell) => sum + cell.x, 0) / n,
    y: cells.reduce((sum, cell) => sum + cell.y, 0) / n,
    z: cells.reduce((sum, cell) => sum + cell.z, 0) / n,
  }
}

export function solidPlanConserved(model: UnifiedVoxelModel, plan: AssemblyPlan): boolean {
  const occupied = new Map(model.voxels.filter((voxel) => voxel.occupied).map((voxel) => [keyOf(voxel.x, voxel.y, voxel.z), voxel.colorId ?? 'UNK']))
  const seen = new Map<string, string>()
  let beads = 0
  for (const part of plan.parts) {
    beads += part.beadCount
    if (part.cells.length !== part.beadCount) return false
    for (const cell of part.cells) {
      const key = keyOf(cell.x, cell.y, cell.z)
      if (seen.has(key)) return false
      seen.set(key, cell.code)
    }
  }
  if (beads !== occupied.size || plan.bom.totalBeads !== occupied.size) return false
  if (seen.size !== occupied.size) return false
  for (const [key, code] of occupied) {
    if (seen.get(key) !== code) return false
  }
  const subSum = (plan.subParts ?? []).reduce((sum, part) => sum + part.beadCount, 0)
  return subSum === occupied.size
}

export function splitSolidSubParts(model: UnifiedVoxelModel, options: SolidSplitOptions = {}): SolidSplitResult {
  const hollow = options.hollow === true
  const solidModel = hollow ? model : fillEnclosedCavities(model)
  const voxels = occupiedMap(solidModel)
  const minFragment = options.minFragmentBeads ?? Math.max(4, Math.round(voxels.size * 0.02))
  const owner = segmentSolidSubParts(solidModel, minFragment)
  if (!hollow) mergeHollowSubParts(owner)
  const grouped = new Map<number, VoxelRef[]>()
  for (const [key, id] of owner) {
    const list = grouped.get(id) ?? []
    list.push(voxels.get(key)!)
    grouped.set(id, list)
  }

  const orderedIds = [...grouped.keys()].sort((a, b) => {
    const ca = centroidOf(grouped.get(a)!)
    const cb = centroidOf(grouped.get(b)!)
    return ca.y - cb.y || ca.x - cb.x || ca.z - cb.z || a - b
  })

  const subPartIds = new Map<number, string>()
  const plates: IronablePart[] = []
  const subParts: SolidSubPartSummary[] = []
  orderedIds.forEach((id, index) => {
    const subPartId = `S${String(index + 1).padStart(2, '0')}`
    subPartIds.set(id, subPartId)
    const cells = grouped.get(id)!
    const axis = chooseSliceAxis(cells, options.axis ?? 'auto')
    const subPlates = sliceSubPart(subPartId, cells, axis, solidModel.metadata.geometryStatus)
    plates.push(...subPlates)
    subParts.push({
      id: subPartId,
      axis,
      beadCount: cells.length,
      plateIds: subPlates.map((plate) => plate.id),
      centroid: centroidOf(cells),
    })
  })

  const remappedOwner = new Map<string, number>()
  for (const [key, id] of owner) remappedOwner.set(key, orderedIds.indexOf(id) + 1)
  const compactIds = new Map<number, string>()
  orderedIds.forEach((id, index) => compactIds.set(index + 1, subPartIds.get(id)!))
  const connectors = detectMatingConnectors(remappedOwner, plates, compactIds)

  const colors: Record<string, number> = {}
  let totalBeads = 0
  for (const plate of plates) {
    totalBeads += plate.beadCount
    for (const [code, count] of Object.entries(plate.colorCounts)) colors[code] = (colors[code] ?? 0) + count
  }

  const plan: AssemblyPlan = {
    axis: subParts[0]?.axis ?? 'y',
    parts: plates,
    rods: [],
    assemblyOrder: plates.map((plate) => plate.id),
    bom: {
      totalBeads,
      partsCount: plates.length,
      rodCount: 0,
      rods: [],
      colors,
    },
    beadPitchMm: BEAD_PITCH_MM,
    rodDiameterMm: ROD_DIAMETER_MM,
    physicalFitVerified: false,
    geometryStatus: solidModel.metadata.geometryStatus,
    notes: [
      '实体分件：按连通域与颜色空间聚类拆成实心子零件，默认不掏空。每张图纸是实心平板。配合销为标记，实物未验证。',
    ],
    notesEn: [
      'Solid sub-parts: connected-component and color/spatial clustering keep each sub-part solid. Hollowing is off by default. Each sheet is a solid plate. Alignment pins are markers. Physical fit is unverified.',
    ],
    mode: 'solid',
    hollow,
    subParts,
    connectors,
  }

  return {
    model: solidModel,
    plan,
    conserved: solidPlanConserved(solidModel, plan),
    subPartCount: subParts.length,
    plateCount: plates.length,
  }
}

export function explodedSolidOffset(
  part: IronablePart,
  plan: AssemblyPlan,
  explode: number,
  modelCenter: { x: number; y: number; z: number },
  spacing = 2.4,
): { x: number; y: number; z: number } {
  const t = Math.max(0, Math.min(1, explode))
  if (t <= 0) return { x: 0, y: 0, z: 0 }
  const sub = plan.subParts?.find((item) => item.id === part.subPartId)
  const centroid = sub?.centroid ?? modelCenter
  const axis = part.axis
  const plates = plan.parts.filter((item) => item.subPartId === part.subPartId)
  const layers = [...new Set(plates.map((item) => item.layerIndex))].sort((a, b) => a - b)
  const layerCount = Math.max(1, layers.length)
  const layerRank = Math.max(0, layers.indexOf(part.layerIndex))
  const mid = (layerCount - 1) / 2
  const plateDelta = (layerRank - mid) * t * spacing
  const partShift = {
    x: (centroid.x - modelCenter.x) * t * 0.85,
    y: (centroid.y - modelCenter.y) * t * 0.85,
    z: (centroid.z - modelCenter.z) * t * 0.85,
  }
  if (axis === 'x') partShift.x += plateDelta
  else if (axis === 'z') partShift.z += plateDelta
  else partShift.y += plateDelta
  return partShift
}
